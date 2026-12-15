// The health route names the cause of a failed database connection, so an
// operator who works only in a browser can tell what to fix. It never
// contacts the database with a connection string it should not use.

import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  checkDbUrl,
  classifyDbError,
  createHandler,
  type LogEntry,
} from '../../supabase/functions/pisga-2035-api/core.ts';
import { createActivityDb, POOLER_SAFE_OPTIONS, type SqlClient } from '../../supabase/functions/pisga-2035-api/db.ts';
import { apiUrl } from '../helpers/localDb.ts';
import { ADMIN_SECRET, ORIGIN, newToken } from './harness.ts';

const REF = 'abcdefghijklmnopqrst';
const POOLER = 'aws-0-eu-central-1.pooler.supabase.com:6543/postgres';

function handlerFor(url: string) {
  const sql = postgres(url, { ...POOLER_SAFE_OPTIONS, max: 1, onnotice: () => {}, connect_timeout: 3 });
  const logs: LogEntry[] = [];
  const handler = createHandler({
    db: createActivityDb(sql as unknown as SqlClient),
    config: {
      adminSecret: ADMIN_SECRET,
      allowedOrigins: [ORIGIN],
      shareCounts: true,
      maxParticipants: 300,
      adminTokenTtlMinutes: 60,
      photos: true,
    },
    notify: () => {},
    log: (entry) => logs.push(entry),
  });
  const get = async (path: string) => {
    const response = await handler(new Request(`https://project.example.test/functions/v1/pisga-2035-api${path}`));
    return { status: response.status, body: await response.json() };
  };
  return { get, logs, close: () => sql.end({ timeout: 1 }) };
}

describe('connection string check', () => {
  it('accepts the restricted role, directly or through the pooler', () => {
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}:Abc123def456@${POOLER}?sslmode=require`)).toBeNull();
    expect(checkDbUrl('postgres://pisga_2035_api:Abc123def456@db.example.test:5432/postgres')).toBeNull();
    expect(checkDbUrl(`  postgresql://pisga_2035_api.${REF}:Abc123def456@${POOLER}\n`)).toBeNull();
  });

  it('names what is wrong without connecting', () => {
    expect(checkDbUrl(undefined)).toBe('url_not_set');
    expect(checkDbUrl('   ')).toBe('url_not_set');
    expect(checkDbUrl('not a url')).toBe('url_malformed');
    expect(checkDbUrl('https://example.test/')).toBe('url_malformed');
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}:%E0%A4%A@${POOLER}`)).toBe('url_malformed');
    // The project's main user holds rights over every application: refused.
    expect(checkDbUrl(`postgresql://postgres.${REF}:Abc123def456@${POOLER}`)).toBe('url_wrong_user');
    expect(checkDbUrl(`postgresql://pisga_2035_apix.${REF}:Abc123def456@${POOLER}`)).toBe('url_wrong_user');
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}@${POOLER}`)).toBe('url_placeholder_password');
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}:<PASSWORD>@${POOLER}`)).toBe('url_placeholder_password');
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}:[YOUR-PASSWORD]@${POOLER}`)).toBe('url_placeholder_password');
    expect(checkDbUrl(`postgresql://pisga_2035_api.${REF}:<Abc123def456>@${POOLER}`)).toBe('url_placeholder_password');
  });
});

describe('connection failure causes', () => {
  it('reads codes and fixed phrases only', () => {
    expect(classifyDbError({ code: '28P01', message: 'password authentication failed for user "x"' })).toEqual({ problem: 'login_refused', code: '28P01' });
    expect(classifyDbError({ code: 'XX000', message: 'Tenant or user not found' }).problem).toBe('user_not_known_to_pooler');
    expect(classifyDbError({ code: 'ENOTFOUND', message: '(ENOTFOUND) tenant/user postgres.x not found' }).problem).toBe('user_not_known_to_pooler');
    expect(classifyDbError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND nowhere.invalid' }).problem).toBe('address_not_found');
    expect(classifyDbError({ code: 'CONNECT_TIMEOUT' }).problem).toBe('timeout');
    expect(classifyDbError({ code: 'ECONNREFUSED' }).problem).toBe('connection_closed');
    expect(classifyDbError({ code: '53300' }).problem).toBe('too_many_connections');
    expect(classifyDbError(new Error('boom'))).toEqual({ problem: 'other', code: 'Error' });
    // A code is echoed only when it is a plain identifier.
    expect(classifyDbError({ code: 'postgresql://user:secret@host' }).code).toBe('error');
    expect(classifyDbError(null)).toEqual({ problem: 'other', code: 'error' });
  });
});

describe('GET /health with a broken connection', () => {
  it('reports a refused login, and logs the class of the error only', async () => {
    // The local server trusts local connections, so a wrong password alone is
    // not refused here. A role that does not exist is.
    const url = new URL(apiUrl());
    url.username = 'pisga_no_such_role';
    url.password = 'definitely-not-the-password';
    const h = handlerFor(url.toString());
    try {
      const health = await h.get('/health');
      expect(health.status).toBe(200);
      expect(health.body).toMatchObject({ ok: true, status: 'not_ready', database: 'unreachable', problem: 'login_refused' });
      expect(h.logs.at(-1)).toMatchObject({ level: 'warn', route: 'GET /health', detail: 'database:login_refused:28000' });
      expect(JSON.stringify([health.body, h.logs])).not.toContain('definitely-not-the-password');
    } finally {
      await h.close();
    }
  });

  it('reports an address that does not exist and a port that does not answer', async () => {
    const nowhere = handlerFor('postgres://pisga_2035_api:Abc123def456@pisga-nowhere.invalid:6543/postgres');
    const closed = handlerFor('postgres://pisga_2035_api:Abc123def456@127.0.0.1:9/postgres');
    try {
      expect((await nowhere.get('/health')).body).toMatchObject({ database: 'unreachable', problem: 'address_not_found' });
      expect((await closed.get('/health')).body).toMatchObject({ database: 'unreachable', problem: 'connection_closed' });
    } finally {
      await nowhere.close();
      await closed.close();
    }
  });

  it('never contacts the database when the connection string is unusable', async () => {
    let contacted = 0;
    const db = createActivityDb((() => {
      contacted += 1;
      return Promise.resolve([]);
    }) as unknown as SqlClient);
    const logs: LogEntry[] = [];
    const guarded = createHandler({
      db,
      config: { adminSecret: ADMIN_SECRET, allowedOrigins: [ORIGIN], shareCounts: true, maxParticipants: 300, adminTokenTtlMinutes: 60, photos: true },
      notify: () => {},
      log: (entry) => logs.push(entry),
      dbUrlProblem: 'url_wrong_user',
    });
    const call = (method: string, path: string, body?: unknown) =>
      guarded(new Request(`https://project.example.test/functions/v1/pisga-2035-api${path}`, {
        method,
        headers: { 'x-pisga-token': newToken(), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }));
    const health = await (await call('GET', '/health')).json();
    expect(health).toMatchObject({ status: 'not_ready', database: 'unreachable', problem: 'url_wrong_user' });
    expect((await call('POST', '/admin/login', { secret: ADMIN_SECRET })).status).toBe(500);
    expect((await call('POST', '/sessions/ABCD/join', { name: 'x' })).status).toBe(500);
    expect((await call('GET', '/sessions/ABCD/me')).status).toBe(500);
    expect(contacted).toBe(0);
    expect(logs.at(-1)).toMatchObject({ level: 'error', detail: 'PISGA2035_DB_URL:url_wrong_user' });
  });

  it('adds no "problem" field when the database answers', async () => {
    const h = handlerFor(apiUrl());
    try {
      const health = await h.get('/health');
      expect(health.body).toMatchObject({ status: 'ok', database: 'ok' });
      expect(health.body).not.toHaveProperty('problem');
    } finally {
      await h.close();
    }
  });
});
