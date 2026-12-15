// The shared pooler in transaction mode does not support query pipelining:
// Supabase documents that with postgres.js it "can hang queries or return
// mismatched rows". This test watches the wire between the driver and the
// database and proves that, with the settings the API uses, no query is ever
// sent on a connection that is still waiting for an earlier answer.

import net from 'node:net';
import postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { createActivityDb, POOLER_SAFE_OPTIONS, type SqlClient } from '../../supabase/functions/pisga-2035-api/db.ts';
import { apiUrl } from '../helpers/localDb.ts';

interface WireStats {
  requests: number;
  pipelined: number;
}

/** A pass-through proxy that counts requests sent while another is unanswered. */
function startProxy(target: URL): Promise<{ port: number; stats: WireStats; close(): void }> {
  const stats: WireStats = { requests: 0, pipelined: 0 };
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(target.port), target.hostname);
    sockets.add(client).add(upstream);
    let outstanding = 0;
    let startupSeen = false;
    let fromClient = Buffer.alloc(0);
    let fromServer = Buffer.alloc(0);
    client.on('data', (chunk: Buffer) => {
      upstream.write(chunk);
      fromClient = Buffer.concat([fromClient, chunk]);
      for (;;) {
        if (!startupSeen) {
          // The startup message has a length and no type byte.
          if (fromClient.length < 4 || fromClient.length < fromClient.readInt32BE(0)) break;
          fromClient = fromClient.subarray(fromClient.readInt32BE(0));
          startupSeen = true;
          continue;
        }
        if (fromClient.length < 5 || fromClient.length < 1 + fromClient.readInt32BE(1)) break;
        const type = String.fromCharCode(fromClient[0]);
        fromClient = fromClient.subarray(1 + fromClient.readInt32BE(1));
        // Sync ends an extended-protocol request, Query is a simple one.
        if (type === 'S' || type === 'Q') {
          stats.requests += 1;
          if (outstanding > 0) stats.pipelined += 1;
          outstanding += 1;
        }
      }
    });
    upstream.on('data', (chunk: Buffer) => {
      client.write(chunk);
      fromServer = Buffer.concat([fromServer, chunk]);
      while (fromServer.length >= 5 && fromServer.length >= 1 + fromServer.readInt32BE(1)) {
        const type = String.fromCharCode(fromServer[0]);
        fromServer = fromServer.subarray(1 + fromServer.readInt32BE(1));
        // ReadyForQuery. The first one follows the startup, not a request.
        if (type === 'Z' && outstanding > 0) outstanding -= 1;
      }
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    for (const socket of [client, upstream]) socket.on('error', end).on('close', end);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        stats,
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        },
      });
    });
  });
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function throughProxy(options: Record<string, unknown>) {
  const target = new URL(apiUrl());
  const proxy = await startProxy(target);
  const url = new URL(target);
  url.port = String(proxy.port);
  const sql = postgres(url.toString(), { onnotice: () => {}, max: 3, ...options });
  cleanups.push(async () => {
    await sql.end({ timeout: 2 });
    proxy.close();
  });
  return { sql, stats: proxy.stats };
}

describe('driver and pooler', () => {
  it('the detector sees pipelining with the driver defaults', async () => {
    const { sql, stats } = await throughProxy({ prepare: false });
    const rows = await Promise.all(Array.from({ length: 120 }, () => sql`select 1 as r`));
    expect(rows).toHaveLength(120);
    expect(stats.pipelined).toBeGreaterThan(0);
  });

  it('the API settings never send a query on a connection that awaits an answer', async () => {
    const { sql, stats } = await throughProxy(POOLER_SAFE_OPTIONS);
    const db = createActivityDb(sql as unknown as SqlClient);
    // The two operations without parameters are the ones the driver would
    // pipeline; the others are mixed in as they are in a live session.
    const work: Array<Promise<unknown>> = [];
    for (let i = 0; i < 120; i += 1) {
      work.push(db.ping(), db.listSessions(), db.rateCheck(`pipelining-test:${i}`, 5, 60), db.publicSession('ZZZZ', null));
    }
    const results = await Promise.all(work);
    expect(results).toHaveLength(480);
    // Every caller got the answer to its own question.
    for (let i = 0; i < results.length; i += 4) {
      expect(results[i]).toBeUndefined();
      expect(results[i + 1]).toMatchObject({ ok: true });
      expect(results[i + 2]).toBe(true);
      expect(results[i + 3]).toMatchObject({ ok: false, code: 'SESSION_NOT_FOUND' });
    }
    expect(stats.requests).toBeGreaterThanOrEqual(480);
    expect(stats.pipelined).toBe(0);
  });
});
