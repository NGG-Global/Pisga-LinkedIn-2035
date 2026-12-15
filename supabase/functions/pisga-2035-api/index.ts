// LinkedIn 2035 | Pisga — Supabase Edge Function entry point (Deno).
//
// Secrets (set with `supabase secrets set`, never committed):
//   PISGA2035_DB_URL            connection string of the restricted role pisga_2035_api
//   PISGA2035_ADMIN_SECRET      facilitator secret, at least 16 characters
//   PISGA2035_ALLOWED_ORIGINS   comma-separated origins of the web app
// Optional:
//   PISGA2035_SHARE_COUNTS, PISGA2035_MAX_PARTICIPANTS,
//   PISGA2035_ADMIN_TOKEN_TTL_MINUTES,
//   PISGA2035_REALTIME                   set to "on" to send Realtime change notifications (default: none are sent)
//   PISGA2035_REALTIME_KEY               the project's publishable (or legacy anon) key, used when Realtime is on
//   PISGA2035_BROADCAST_MIN_INTERVAL_MS  minimum time between two notifications of one session (default 5000)
//   PISGA2035_DB_POOL_MAX                database connections held by one function instance (default 3, 1-10)
//
// SUPABASE_URL is provided by the platform. The key is used only to send the
// Realtime Broadcast notification; it is never a privileged key.

import postgres from 'npm:postgres@3.4.11';
import { broadcastBody, checkDbUrl, configFromEnv, createCoalescingNotifier, createHandler, type LogEntry } from './core.ts';
import { createActivityDb, POOLER_SAFE_OPTIONS, type SqlClient } from './db.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const env = (name: string) => Deno.env.get(name);

const dbUrl = env('PISGA2035_DB_URL')?.trim();
// Checked before any connection is made. With an unusable string, or one that
// names another role, the database is never contacted: see checkDbUrl.
const dbUrlProblem = checkDbUrl(dbUrl);
if (dbUrlProblem) {
  console.error(JSON.stringify({ level: 'error', detail: `PISGA2035_DB_URL:${dbUrlProblem}` }));
}

// POOLER_SAFE_OPTIONS keeps the client compatible with the transaction-mode
// pooler. A small pool protects the shared project's connection budget.
const poolMax = Number(env('PISGA2035_DB_POOL_MAX') ?? '3');
const sql = postgres(dbUrlProblem || !dbUrl ? 'postgres://invalid.invalid/none' : dbUrl, {
  ...POOLER_SAFE_OPTIONS,
  max: Number.isInteger(poolMax) && poolMax >= 1 && poolMax <= 10 ? poolMax : 3,
  idle_timeout: 20,
  connect_timeout: 10,
  onnotice: () => {},
  connection: { application_name: 'pisga-2035-api' },
});

/** The first publishable key of the project, from the platform's JSON dictionary. */
function publishableKey(): string | undefined {
  try {
    const parsed: unknown = JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS') ?? 'null');
    if (parsed && typeof parsed === 'object') {
      const values = Object.values(parsed as Record<string, unknown>).filter((v): v is string => typeof v === 'string');
      return (parsed as Record<string, unknown>).default as string | undefined ?? values[0];
    }
  } catch {
    // not set or not JSON
  }
  return undefined;
}

const supabaseUrl = env('SUPABASE_URL');
// Realtime is opt-in. Its quota belongs to the whole Supabase project, which
// this app shares with others, so nothing is sent unless an operator asks for it.
const realtimeOn = (env('PISGA2035_REALTIME') ?? '').toLowerCase() === 'on';
const realtimeKey = env('PISGA2035_REALTIME_KEY') ?? env('SUPABASE_ANON_KEY') ?? publishableKey();
const interval = Number(env('PISGA2035_BROADCAST_MIN_INTERVAL_MS') ?? '5000');

function log(entry: LogEntry): void {
  // Routine polling is not logged: a full room would write thousands of
  // identical lines. Changes, failures and slow requests always are.
  if (entry.level === 'info' && entry.method === 'GET' && entry.ms < 1000) return;
  console.log(JSON.stringify(entry));
}

async function sendBroadcast(channelId: string, revision: number): Promise<void> {
  if (!realtimeOn || !supabaseUrl || !realtimeKey) return;
  try {
    const response = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: realtimeKey,
        authorization: `Bearer ${realtimeKey}`,
      },
      body: broadcastBody(channelId, revision),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      console.warn(JSON.stringify({ level: 'warn', detail: 'broadcast_rejected', status: response.status }));
    }
  } catch {
    // Clients recover through their periodic snapshot refetch.
    console.warn(JSON.stringify({ level: 'warn', detail: 'broadcast_failed' }));
  }
}

const handler = createHandler({
  db: createActivityDb(sql as unknown as SqlClient),
  config: configFromEnv(env),
  dbUrlProblem,
  log,
  notify: createCoalescingNotifier(sendBroadcast, {
    intervalMs: Number.isFinite(interval) && interval >= 0 ? interval : 5000,
    keepAlive: (pending) => {
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime) EdgeRuntime.waitUntil(pending);
    },
  }),
});

Deno.serve(handler);
