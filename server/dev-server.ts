// Local development server for the activity API.
//
// It runs the exact handler that the Supabase Edge Function runs, against a
// LOCAL PostgreSQL database. It never connects to the shared Supabase project.
// There is no Realtime here: the web app falls back to polling, which is also
// how it behaves when the WebSocket is unavailable in production.
//
//   scripts/local-db.sh start
//   npm run dev:api

import { createServer } from 'node:http';
import postgres from 'postgres';
import { configFromEnv, createHandler } from '../supabase/functions/pisga-2035-api/core.ts';
import { createActivityDb, POOLER_SAFE_OPTIONS, type SqlClient } from '../supabase/functions/pisga-2035-api/db.ts';
import { apiUrl, ensureLocalDatabase } from '../tests/helpers/localDb.ts';

const port = Number(process.env.PISGA_DEV_API_PORT ?? '8787');
const quiet = process.env.PISGA_DEV_API_QUIET === '1';

process.env.PISGA2035_ADMIN_SECRET ??= 'local-development-secret';
process.env.PISGA2035_ALLOWED_ORIGINS ??= 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173';

await ensureLocalDatabase(process.argv.includes('--fresh'));

const sql = postgres(apiUrl(), { ...POOLER_SAFE_OPTIONS, max: 5, onnotice: () => {} });

const handler = createHandler({
  db: createActivityDb(sql as unknown as SqlClient),
  config: configFromEnv((name) => process.env[name]),
  notify: () => {},
  log: (entry) => {
    if (!quiet) console.log(JSON.stringify(entry));
  },
});

const server = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(key, value);
      else if (Array.isArray(value)) headers.set(key, value.join(', '));
    }
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress ?? 'unknown');
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const response = await handler(
      new Request(`http://${req.headers.host ?? `127.0.0.1:${port}`}${req.url ?? '/'}`, {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: { code: 'SERVER_ERROR', message: 'Something went wrong.' } }));
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`pisga-2035-api (local) listening on http://127.0.0.1:${port}`);
});

const shutdown = () => {
  server.close();
  void sql.end({ timeout: 2 }).then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
