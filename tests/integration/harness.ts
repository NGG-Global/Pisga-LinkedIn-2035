import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import {
  createHandler,
  type ApiConfig,
  type LogEntry,
} from '../../supabase/functions/pisga-2035-api/core.ts';
import { createActivityDb, POOLER_SAFE_OPTIONS, type SqlClient } from '../../supabase/functions/pisga-2035-api/db.ts';
import { adminUrl, apiUrl } from '../helpers/localDb.ts';

export const ADMIN_SECRET = 'integration-test-secret-0001';
export const ORIGIN = 'https://activity.example.test';

export interface CallOptions {
  token?: string;
  admin?: string;
  body?: unknown;
  rawBody?: string;
  origin?: string;
  ip?: string;
  /** Sent as the x-pisga-rev header, as the web app does. */
  rev?: number | string;
}

export interface CallResult {
  status: number;
  // The API's JSON bodies are loosely typed on purpose in tests.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function createHarness(overrides: Partial<ApiConfig> = {}) {
  const sql = postgres(apiUrl(), { ...POOLER_SAFE_OPTIONS, max: 8, onnotice: () => {} });
  const admin = postgres(adminUrl(), { prepare: false, max: 2, onnotice: () => {} });
  const notifications: Array<{ channelId: string; revision: number; urgent: boolean }> = [];
  const logs: LogEntry[] = [];
  const clock = { offsetMs: 0 };
  // Each harness call comes from its own address unless a test pins one, so the
  // per-address rate limits are exercised only by the tests written for them.
  const randomIp = () =>
    `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

  const handler = createHandler({
    db: createActivityDb(sql as unknown as SqlClient),
    config: {
      adminSecret: ADMIN_SECRET,
      allowedOrigins: [ORIGIN],
      shareCounts: true,
      maxParticipants: 300,
      adminTokenTtlMinutes: 60,
      photos: true,
      ...overrides,
    },
    notify: (channelId, revision, urgent) => notifications.push({ channelId, revision, urgent }),
    log: (entry) => logs.push(entry),
    now: () => Date.now() + clock.offsetMs,
  });

  async function call(method: string, path: string, options: CallOptions = {}): Promise<CallResult> {
    const headers = new Headers({ 'x-forwarded-for': options.ip ?? randomIp() });
    if (options.origin) headers.set('origin', options.origin);
    if (options.token) headers.set('x-pisga-token', options.token);
    if (options.admin) headers.set('x-pisga-admin', options.admin);
    if (options.rev !== undefined) headers.set('x-pisga-rev', String(options.rev));
    let body: string | undefined;
    if (options.rawBody !== undefined) body = options.rawBody;
    else if (options.body !== undefined) body = JSON.stringify(options.body);
    if (body !== undefined) headers.set('content-type', 'application/json');
    const response = await handler(
      new Request(`https://project.example.test/functions/v1/pisga-2035-api${path}`, { method, headers, body }),
    );
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
  }

  let adminToken: string | null = null;
  async function login(): Promise<string> {
    if (!adminToken) {
      const result = await call('POST', '/admin/login', { body: { secret: ADMIN_SECRET }, ip: `172.16.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
      if (result.status !== 200) throw new Error(`login failed: ${result.status}`);
      adminToken = result.body.token as string;
    }
    return adminToken;
  }

  async function createSession(title = 'LinkedIn 2035') {
    const result = await call('POST', '/sessions', { admin: await login(), body: { title } });
    if (result.status !== 200) throw new Error(`createSession failed: ${result.status}`);
    return result.body.snapshot.session as { id: string; code: string; revision: number; channelId: string };
  }

  async function joinMany(code: string, names: string[]) {
    const people: Array<{ name: string; token: string }> = [];
    for (const name of names) {
      const token = newToken();
      const result = await call('POST', `/sessions/${code}/join`, { token, body: { name } });
      if (result.status !== 200) throw new Error(`join failed: ${result.status} ${JSON.stringify(result.body)}`);
      people.push({ name, token });
    }
    return people;
  }

  const answers = (seed: string) => [`${seed} 1`, `${seed} 2`, `${seed} 3`, `${seed} 4`];

  async function submit(code: string, token: string, seed: string = randomUUID(), photo?: string) {
    return call('POST', `/sessions/${code}/me/submit`, {
      token,
      body: photo === undefined ? { answers: answers(seed) } : { answers: answers(seed), photo },
    });
  }

  async function adminSnapshot(sessionId: string) {
    const result = await call('GET', `/admin/sessions/${sessionId}`, { admin: await login() });
    return result.body.snapshot;
  }

  async function draw(sessionId: string, expectedRevision?: number) {
    const revision = expectedRevision ?? (await adminSnapshot(sessionId)).session.revision;
    return call('POST', `/admin/sessions/${sessionId}/draw`, { admin: await login(), body: { expectedRevision: revision } });
  }

  async function close() {
    await sql.end({ timeout: 2 });
    await admin.end({ timeout: 2 });
  }

  return { call, login, createSession, joinMany, submit, adminSnapshot, draw, close, answers, notifications, logs, clock, sql, admin };
}

export type Harness = ReturnType<typeof createHarness>;
