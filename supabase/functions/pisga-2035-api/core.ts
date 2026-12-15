// LinkedIn 2035 | Pisga — activity API, runtime-neutral core.
//
// This module uses only Web-standard APIs (Request, Response, WebCrypto), so the
// same code runs inside a Supabase Edge Function (Deno) and inside the local
// Node development server that the tests use.
//
// Authorisation model (the function does NOT rely on the gateway JWT):
//   * Facilitator: POST /admin/login exchanges the facilitator secret for a
//     short-lived HMAC-signed token, sent afterwards in the `x-pisga-admin` header.
//   * Participant: a random 256-bit resume token generated in the browser and
//     sent in the `x-pisga-token` header. Only its SHA-256 hash reaches the database.
// The database role used here can only EXECUTE pisga_2035.api_* functions.
//
// Nothing in this file logs tokens, names, card answers or secrets.

export type ErrorCode =
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CLOSED'
  | 'SESSION_FULL'
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'NO_SUBMISSIONS'
  | 'STALE_CONFIRMATION'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'SERVER_ERROR';

/** Result object returned by every pisga_2035.api_* SQL function. */
export interface DbResult {
  ok: boolean;
  code?: ErrorCode;
  [key: string]: unknown;
}

/** Thin, typed gateway to the SQL functions. Implemented in db.ts. */
export interface ActivityDb {
  ping(): Promise<void>;
  rateLimit(bucket: string, limit: number, windowSeconds: number): Promise<boolean>;
  /** Reads a counter without adding to it. */
  rateCheck(bucket: string, limit: number, windowSeconds: number): Promise<boolean>;
  createSession(title: string): Promise<DbResult>;
  listSessions(): Promise<DbResult>;
  adminSession(sessionId: string, knownRevision: number | null): Promise<DbResult>;
  publicSession(code: string, knownRevision: number | null): Promise<DbResult>;
  join(code: string, name: string, tokenHash: string, shareCounts: boolean, maxParticipants: number): Promise<DbResult>;
  me(code: string, tokenHash: string, knownRevision: number | null, shareCounts: boolean): Promise<DbResult>;
  submit(
    code: string,
    tokenHash: string,
    answers: [string, string, string, string],
    shareCounts: boolean,
    photo: string | null,
  ): Promise<DbResult>;
  photos(code: string, tokenHash: string): Promise<DbResult>;
  draw(sessionId: string, expectedRevision: number): Promise<DbResult>;
}

export interface ApiConfig {
  /** Facilitator secret. Must be at least 16 characters, otherwise the API fails closed. */
  adminSecret: string;
  /** Exact origins allowed by CORS, e.g. https://activity.example.org */
  allowedOrigins: string[];
  /** D2: share aggregate "ready of joined" counts with participants while the session is open. */
  shareCounts: boolean;
  maxParticipants: number;
  adminTokenTtlMinutes: number;
  /** D1: accept a profile photo with the card and show it to the partners after the draw. */
  photos: boolean;
}

export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  requestId: string;
  route: string;
  method: string;
  status: number;
  ms: number;
  code?: string;
  detail?: string;
}

export interface ApiDeps {
  db: ActivityDb;
  config: ApiConfig;
  /**
   * Fire-and-forget change notification. Must never throw. Carries no personal data.
   * `urgent` marks the draw: it must reach the phones at once and is never held back.
   */
  notify(channelId: string, revision: number, urgent: boolean): void;
  log(entry: LogEntry): void;
  now?(): number;
  /** Set when the connection string is unusable. The database is then never contacted. */
  dbUrlProblem?: DbUrlProblem | null;
}

/** What is wrong with the connection string itself, found without connecting. */
export type DbUrlProblem = 'url_not_set' | 'url_malformed' | 'url_wrong_user' | 'url_placeholder_password';

/** Why a connection attempt failed, in terms an operator can act on. */
export type DbConnectProblem =
  | 'login_refused'
  | 'user_not_known_to_pooler'
  | 'address_not_found'
  | 'timeout'
  | 'connection_closed'
  | 'too_many_connections'
  | 'other';

/** The only database role this API is allowed to run as. */
export const DB_ROLE = 'pisga_2035_api';

/**
 * Checks the connection string without connecting and without revealing it.
 * The API refuses to run as any role other than its own restricted one: with
 * the project's main user it would hold rights over every application.
 */
export function checkDbUrl(raw: string | undefined): DbUrlProblem | null {
  if (!raw || !raw.trim()) return 'url_not_set';
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return 'url_malformed';
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol) || !parsed.hostname) return 'url_malformed';
  let user: string;
  let password: string;
  try {
    user = decodeURIComponent(parsed.username);
    password = decodeURIComponent(parsed.password);
  } catch {
    return 'url_malformed';
  }
  // Direct connections use the bare role name, the pooler adds ".<project ref>".
  if (user !== DB_ROLE && !user.startsWith(`${DB_ROLE}.`)) return 'url_wrong_user';
  if (!password || /[<>[\]]/.test(password) || /password/i.test(password)) return 'url_placeholder_password';
  return null;
}

/** Maps a driver error to a cause. Only codes and fixed phrases are read; nothing is echoed. */
export function classifyDbError(error: unknown): { problem: DbConnectProblem; code: string } {
  const e = (error ?? {}) as { code?: unknown; name?: unknown; message?: unknown; errno?: unknown };
  const code = typeof e.code === 'string' ? e.code : typeof e.errno === 'string' ? e.errno : typeof e.name === 'string' ? e.name : 'error';
  const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  let problem: DbConnectProblem = 'other';
  if (message.includes('tenant or user not found') || message.includes('tenant/user')) problem = 'user_not_known_to_pooler';
  else if (code === '28P01' || code === '28000' || message.includes('password authentication failed')) problem = 'login_refused';
  else if (code === '53300') problem = 'too_many_connections';
  else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || message.includes('getaddrinfo') || message.includes('dns error')) problem = 'address_not_found';
  else if (code === 'CONNECT_TIMEOUT' || code === 'ETIMEDOUT' || code === 'TimedOut') problem = 'timeout';
  else if (['ECONNREFUSED', 'ECONNRESET', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'ConnectionRefused', 'ConnectionReset'].includes(code)) problem = 'connection_closed';
  return { problem, code: /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : 'error' };
}

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  SESSION_NOT_FOUND: 404,
  SESSION_CLOSED: 409,
  SESSION_FULL: 409,
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  NO_SUBMISSIONS: 409,
  STALE_CONFIRMATION: 409,
  RATE_LIMITED: 429,
  NOT_FOUND: 404,
  SERVER_ERROR: 500,
};

const MESSAGE_BY_CODE: Record<ErrorCode, string> = {
  SESSION_NOT_FOUND: 'The session was not found.',
  SESSION_CLOSED: 'The session is closed.',
  SESSION_FULL: 'The session has reached its participant limit.',
  INVALID_INPUT: 'The request is not valid.',
  UNAUTHORIZED: 'Not authorised.',
  NO_SUBMISSIONS: 'No cards have been submitted yet.',
  STALE_CONFIRMATION: 'The session changed since the confirmation was shown.',
  RATE_LIMITED: 'Too many requests. Try again shortly.',
  NOT_FOUND: 'Not found.',
  SERVER_ERROR: 'Something went wrong.',
};

export const FUNCTION_NAME = 'pisga-2035-api';
const MAX_BODY_BYTES = 32 * 1024;
/** The card request may carry a photo. */
const MAX_CARD_BODY_BYTES = 200 * 1024;
/** A photo is a JPEG data URL of at most ~100 KB, produced by the browser's own downscaling. */
const MAX_PHOTO_CHARS = 140_000;
const PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
/** Wrong session codes one address may try in ten minutes before it is turned away. */
const MAX_CODE_MISSES = 40;
const CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const ALLOWED_HEADERS = 'authorization, apikey, content-type, x-client-info, x-pisga-token, x-pisga-admin, x-pisga-rev';

const encoder = new TextEncoder();

class ApiError extends Error {
  constructor(
    public code: ErrorCode,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function hmacKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function deriveKey(secret: string, purpose: string): Promise<CryptoKey> {
  const root = await hmacKey(encoder.encode(secret));
  const derived = await crypto.subtle.sign('HMAC', root, encoder.encode(purpose));
  return hmacKey(new Uint8Array(derived));
}

/** Number of user-perceived code points, so the limit matches PostgreSQL's char_length. */
function codePoints(value: string): number {
  return Array.from(value).length;
}

function normaliseName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\s+/g, ' ').trim();
  const length = codePoints(name);
  return length >= 1 && length <= 40 ? name : null;
}

function normaliseAnswer(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const answer = value.replace(/\r\n/g, '\n').trim();
  const length = codePoints(answer);
  return length >= 1 && length <= 500 ? answer : null;
}

export function createHandler(deps: ApiDeps): (req: Request) => Promise<Response> {
  const { db, config } = deps;
  const now = deps.now ?? (() => Date.now());
  const configured = config.adminSecret.length >= 16;

  let tokenKeyPromise: Promise<CryptoKey> | null = null;
  let ipKeyPromise: Promise<CryptoKey> | null = null;
  const tokenKey = () => (tokenKeyPromise ??= deriveKey(config.adminSecret, 'pisga2035/admin-token/v1'));
  const ipKey = () => (ipKeyPromise ??= deriveKey(config.adminSecret, 'pisga2035/rate-limit/v1'));

  // A per-process random key lets us compare the submitted secret in constant time.
  const compareKeyPromise = hmacKey(crypto.getRandomValues(new Uint8Array(32)));

  async function secretsMatch(candidate: string): Promise<boolean> {
    const key = await compareKeyPromise;
    const expected = await crypto.subtle.sign('HMAC', key, encoder.encode(config.adminSecret));
    return crypto.subtle.verify('HMAC', key, expected, encoder.encode(candidate));
  }

  async function issueAdminToken(): Promise<{ token: string; expiresAt: string }> {
    const expiresMs = now() + config.adminTokenTtlMinutes * 60_000;
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
    const payload = `v1.${Math.floor(expiresMs / 1000)}.${nonce}`;
    const signature = await crypto.subtle.sign('HMAC', await tokenKey(), encoder.encode(payload));
    return { token: `${payload}.${toBase64Url(new Uint8Array(signature))}`, expiresAt: new Date(expiresMs).toISOString() };
  }

  async function requireAdmin(req: Request): Promise<void> {
    const token = req.headers.get('x-pisga-admin') ?? '';
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1' || !/^\d{1,12}$/.test(parts[1])) {
      throw new ApiError('UNAUTHORIZED');
    }
    const signature = fromBase64Url(parts[3]);
    if (!signature) throw new ApiError('UNAUTHORIZED');
    const valid = await crypto.subtle.verify(
      'HMAC',
      await tokenKey(),
      signature,
      encoder.encode(`${parts[0]}.${parts[1]}.${parts[2]}`),
    );
    if (!valid || Number(parts[1]) * 1000 <= now()) throw new ApiError('UNAUTHORIZED');
  }

  async function participantHash(req: Request): Promise<string> {
    const token = req.headers.get('x-pisga-token') ?? '';
    if (!TOKEN_RE.test(token)) throw new ApiError('UNAUTHORIZED');
    return sha256Hex(token);
  }

  async function bucket(req: Request, action: string): Promise<string> {
    const forwarded = req.headers.get('x-forwarded-for') ?? '';
    const ip = forwarded.split(',')[0].trim() || 'unknown';
    const digest = await crypto.subtle.sign('HMAC', await ipKey(), encoder.encode(ip));
    return `${action}:${toHex(digest).slice(0, 32)}`;
  }

  async function limit(req: Request, action: string, max: number, windowSeconds: number): Promise<void> {
    const allowed = await db.rateLimit(await bucket(req, action), max, windowSeconds);
    if (!allowed) throw new ApiError('RATE_LIMITED');
  }

  /**
   * A session code is short, so guessing must be made slow. Every wrong code
   * is counted per address; an address that has used up its allowance is
   * turned away BEFORE the lookup, so it cannot learn whether a code exists.
   */
  async function guarded<T>(req: Request, lookup: () => Promise<T>): Promise<T> {
    const key = await bucket(req, 'miss');
    if (!(await db.rateCheck(key, MAX_CODE_MISSES, 600))) throw new ApiError('RATE_LIMITED');
    try {
      return await lookup();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SESSION_NOT_FOUND') {
        await db.rateLimit(key, 1_000_000, 600);
      }
      throw error;
    }
  }

  /**
   * Requests that carry a participant token answer "not authorised" for an
   * unknown session too. Otherwise they would tell a guesser which codes exist.
   */
  async function asParticipant<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SESSION_NOT_FOUND') throw new ApiError('UNAUTHORIZED');
      throw error;
    }
  }

  /** Accepts only what the browser's own downscaling produces: a small JPEG data URL. */
  function parsePhoto(raw: unknown): string | null {
    if (raw === null || raw === undefined || !config.photos) return null;
    if (typeof raw !== 'string' || raw.length < 100 || raw.length > MAX_PHOTO_CHARS || !PHOTO_RE.test(raw)) {
      throw new ApiError('INVALID_INPUT');
    }
    // JPEG files start with FF D8 FF, which is "/9j/" in base64.
    if (!raw.startsWith('data:image/jpeg;base64,/9j/')) throw new ApiError('INVALID_INPUT');
    return raw;
  }

  async function readJson(req: Request, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
    const declared = Number(req.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError('INVALID_INPUT');
    const text = await req.text();
    if (encoder.encode(text).length > maxBytes) throw new ApiError('INVALID_INPUT');
    if (!text) return {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new ApiError('INVALID_INPUT');
  }

  /**
   * The revision the client already holds. Requests that carry a token send it
   * in a header: the address then stays the same from poll to poll, so the
   * browser reuses one CORS preflight instead of sending one per poll.
   */
  function knownRevision(req: Request, url: URL): number | null {
    const raw = req.headers.get('x-pisga-rev') ?? url.searchParams.get('rev');
    if (raw === null) return null;
    if (!/^\d{1,15}$/.test(raw)) throw new ApiError('INVALID_INPUT');
    return Number(raw);
  }

  function parseCode(raw: string): string {
    const code = raw.toUpperCase();
    // An impossible code is reported exactly like an unknown one.
    if (!CODE_RE.test(code)) throw new ApiError('SESSION_NOT_FOUND');
    return code;
  }

  function parseSessionId(raw: string): string {
    const id = raw.toLowerCase();
    if (!UUID_RE.test(id)) throw new ApiError('SESSION_NOT_FOUND');
    return id;
  }

  /** Turns a SQL-level failure into an ApiError; passes successful results through. */
  function unwrap(result: DbResult): DbResult {
    if (result.ok) return result;
    const { code, ok: _ok, ...extra } = result;
    throw new ApiError(code && code in STATUS_BY_CODE ? code : 'SERVER_ERROR', extra);
  }

  function announce(snapshot: unknown, urgent = false): void {
    const session = (snapshot as { session?: { channelId?: string; revision?: number } } | undefined)?.session;
    if (session?.channelId && typeof session.revision === 'number') {
      try {
        deps.notify(session.channelId, session.revision, urgent);
      } catch {
        // A lost notification is recovered by the clients' refetch.
      }
    }
  }

  function corsHeaders(req: Request): Record<string, string> {
    const origin = req.headers.get('origin');
    const headers: Record<string, string> = { vary: 'Origin' };
    if (origin && config.allowedOrigins.includes(origin)) {
      headers['access-control-allow-origin'] = origin;
      headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
      headers['access-control-allow-headers'] = ALLOWED_HEADERS;
      headers['access-control-expose-headers'] = 'x-request-id';
      headers['access-control-max-age'] = '600';
    }
    return headers;
  }

  type Route = { name: string; run: () => Promise<Record<string, unknown>>; detail?: string };

  function match(req: Request, url: URL, segments: string[]): Route | null {
    const method = req.method;
    const [a, b, c, d] = segments;

    if (method === 'GET' && segments.length === 1 && a === 'health') {
      const route: Route = {
        name: 'GET /health',
        run: async () => {
          // Tells an operator what is missing, without revealing anything else.
          let database: 'ok' | 'unreachable' | 'schema_missing' = 'ok';
          let problem: DbUrlProblem | DbConnectProblem | undefined;
          if (deps.dbUrlProblem) {
            database = 'unreachable';
            problem = deps.dbUrlProblem;
            route.detail = `database:${problem}`;
          } else {
            try {
              await db.ping();
            } catch (error) {
              const cause = classifyDbError(error);
              database = 'unreachable';
              problem = cause.problem;
              route.detail = `database:${cause.problem}:${cause.code}`;
            }
          }
          if (database === 'ok') {
            try {
              await db.rateCheck('health', 1, 60);
            } catch (error) {
              database = 'schema_missing';
              route.detail = `database:schema_missing:${classifyDbError(error).code}`;
            }
          }
          return {
            status: database === 'ok' && configured ? 'ok' : 'not_ready',
            configured,
            database,
            ...(problem ? { problem } : {}),
          };
        },
      };
      return route;
    }

    if (method === 'POST' && segments.length === 2 && a === 'admin' && b === 'login') {
      return {
        name: 'POST /admin/login',
        run: async () => {
          await limit(req, 'login', 8, 600);
          const allowedGlobally = await db.rateLimit('login:all', 60, 600);
          if (!allowedGlobally) throw new ApiError('RATE_LIMITED');
          const body = await readJson(req);
          const secret = typeof body.secret === 'string' ? body.secret : '';
          if (!secret || secret.length > 512 || !(await secretsMatch(secret))) throw new ApiError('UNAUTHORIZED');
          return issueAdminToken();
        },
      };
    }

    if (method === 'GET' && segments.length === 2 && a === 'admin' && b === 'sessions') {
      return {
        name: 'GET /admin/sessions',
        run: async () => {
          await requireAdmin(req);
          const result = unwrap(await db.listSessions());
          return { sessions: result.sessions };
        },
      };
    }

    if (method === 'POST' && segments.length === 1 && a === 'sessions') {
      return {
        name: 'POST /sessions',
        run: async () => {
          await requireAdmin(req);
          const body = await readJson(req);
          const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
          if (codePoints(title) < 1 || codePoints(title) > 80) throw new ApiError('INVALID_INPUT');
          const result = unwrap(await db.createSession(title));
          return { snapshot: result.snapshot };
        },
      };
    }

    if (segments.length === 3 && a === 'admin' && b === 'sessions' && method === 'GET') {
      return {
        name: 'GET /admin/sessions/:id',
        run: async () => {
          await requireAdmin(req);
          const result = unwrap(await db.adminSession(parseSessionId(c), knownRevision(req, url)));
          return result.unchanged ? { unchanged: true, revision: result.revision } : { snapshot: result.snapshot };
        },
      };
    }

    if (segments.length === 4 && a === 'admin' && b === 'sessions' && d === 'draw' && method === 'POST') {
      return {
        name: 'POST /admin/sessions/:id/draw',
        run: async () => {
          await requireAdmin(req);
          const body = await readJson(req);
          const expected = body.expectedRevision;
          if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 1) {
            throw new ApiError('INVALID_INPUT');
          }
          const result = unwrap(await db.draw(parseSessionId(c), expected));
          if (!result.alreadyDrawn) announce(result.snapshot, true);
          return { snapshot: result.snapshot, alreadyDrawn: result.alreadyDrawn === true };
        },
      };
    }

    if (segments.length === 3 && a === 'sessions' && c === 'public' && method === 'GET') {
      return {
        name: 'GET /sessions/:code/public',
        run: async () => {
          await limit(req, 'public', 600, 60);
          const result = await guarded(req, async () =>
            unwrap(await db.publicSession(parseCode(b), knownRevision(req, url))),
          );
          return result.unchanged ? { unchanged: true, revision: result.revision } : { session: result.session };
        },
      };
    }

    if (segments.length === 3 && a === 'sessions' && c === 'join' && method === 'POST') {
      return {
        name: 'POST /sessions/:code/join',
        run: async () => {
          await limit(req, 'join', 240, 60);
          const hash = await participantHash(req);
          const body = await readJson(req);
          const name = normaliseName(body.name);
          if (!name) throw new ApiError('INVALID_INPUT');
          const result = await guarded(req, async () =>
            unwrap(await db.join(parseCode(b), name, hash, config.shareCounts, config.maxParticipants)),
          );
          if (!result.resumed) announce(result.snapshot);
          return { snapshot: result.snapshot, resumed: result.resumed === true };
        },
      };
    }

    if (segments.length === 3 && a === 'sessions' && c === 'me' && method === 'GET') {
      return {
        name: 'GET /sessions/:code/me',
        run: async () => {
          const hash = await participantHash(req);
          const result = await asParticipant(async () =>
            unwrap(await db.me(parseCode(b), hash, knownRevision(req, url), config.shareCounts)),
          );
          return result.unchanged ? { unchanged: true, revision: result.revision } : { snapshot: result.snapshot };
        },
      };
    }

    if (segments.length === 4 && a === 'sessions' && c === 'me' && d === 'submit' && method === 'POST') {
      return {
        name: 'POST /sessions/:code/me/submit',
        run: async () => {
          const hash = await participantHash(req);
          const body = await readJson(req, MAX_CARD_BODY_BYTES);
          const raw = Array.isArray(body.answers) ? body.answers : [];
          const answers = raw.map(normaliseAnswer);
          if (raw.length !== 4 || answers.some((answer) => answer === null)) throw new ApiError('INVALID_INPUT');
          const photo = parsePhoto(body.photo);
          const result = await asParticipant(async () =>
            unwrap(
              await db.submit(
                parseCode(b),
                hash,
                answers as [string, string, string, string],
                config.shareCounts,
                photo,
              ),
            ),
          );
          if (!result.alreadySubmitted) announce(result.snapshot);
          return { snapshot: result.snapshot, alreadySubmitted: result.alreadySubmitted === true };
        },
      };
    }

    if (segments.length === 4 && a === 'sessions' && c === 'me' && d === 'photos' && method === 'GET') {
      return {
        name: 'GET /sessions/:code/me/photos',
        run: async () => {
          const hash = await participantHash(req);
          if (!config.photos) return { me: null, partners: [] };
          const result = await asParticipant(async () => unwrap(await db.photos(parseCode(b), hash)));
          return { me: result.me ?? null, partners: result.partners ?? [] };
        },
      };
    }

    return null;
  }

  return async function handle(req: Request): Promise<Response> {
    const started = now();
    const requestId = crypto.randomUUID();
    const cors = corsHeaders(req);
    const baseHeaders: Record<string, string> = {
      ...cors,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-request-id': requestId,
    };

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(req.url);
    const all = url.pathname.split('/').filter(Boolean);
    const at = all.lastIndexOf(FUNCTION_NAME);
    const segments = at >= 0 ? all.slice(at + 1) : all;
    const route = match(req, url, segments);
    const routeName = route?.name ?? 'unmatched';

    let status = 200;
    let body: Record<string, unknown>;
    let code: string | undefined;
    let detail: string | undefined;
    try {
      if (!route) throw new ApiError('NOT_FOUND');
      if (!configured && routeName !== 'GET /health') {
        detail = 'PISGA2035_ADMIN_SECRET is missing or shorter than 16 characters';
        throw new ApiError('SERVER_ERROR');
      }
      if (deps.dbUrlProblem && routeName !== 'GET /health') {
        detail = `PISGA2035_DB_URL:${deps.dbUrlProblem}`;
        throw new ApiError('SERVER_ERROR');
      }
      body = { ok: true, ...(await route.run()), requestId };
      detail = route.detail;
    } catch (error) {
      const apiError = error instanceof ApiError ? error : new ApiError('SERVER_ERROR');
      if (!(error instanceof ApiError)) {
        // Keep the database error class for operators; never send it to the client.
        const pgCode = (error as { code?: unknown } | null)?.code;
        detail = `unexpected:${typeof pgCode === 'string' ? pgCode : (error as Error)?.name ?? 'error'}`;
      }
      code = apiError.code;
      status = STATUS_BY_CODE[apiError.code];
      body = {
        ok: false,
        error: { code: apiError.code, message: MESSAGE_BY_CODE[apiError.code] },
        ...apiError.extra,
        requestId,
      };
    }

    deps.log({
      level: status >= 500 ? 'error' : status >= 400 || detail ? 'warn' : 'info',
      requestId,
      route: routeName,
      method: req.method,
      status,
      ms: now() - started,
      ...(code ? { code } : {}),
      ...(detail ? { detail } : {}),
    });

    return new Response(JSON.stringify(body), { status, headers: baseHeaders });
  };
}

/** Parses the environment into an ApiConfig. Shared by the Deno entry and the dev server. */
export function configFromEnv(env: (name: string) => string | undefined): ApiConfig {
  const ttl = Number(env('PISGA2035_ADMIN_TOKEN_TTL_MINUTES') ?? '480');
  const max = Number(env('PISGA2035_MAX_PARTICIPANTS') ?? '300');
  return {
    adminSecret: env('PISGA2035_ADMIN_SECRET') ?? '',
    allowedOrigins: (env('PISGA2035_ALLOWED_ORIGINS') ?? '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    shareCounts: (env('PISGA2035_SHARE_COUNTS') ?? 'true').toLowerCase() !== 'false',
    photos: (env('PISGA2035_PHOTOS') ?? 'on').toLowerCase() !== 'off',
    maxParticipants: Number.isFinite(max) && max >= 1 ? Math.min(Math.floor(max), 900) : 300,
    adminTokenTtlMinutes: Number.isFinite(ttl) && ttl >= 5 ? Math.min(Math.floor(ttl), 24 * 60) : 480,
  };
}

/** Builds the Realtime Broadcast request body: a revision number and nothing else. */
export function broadcastBody(channelId: string, revision: number): string {
  return JSON.stringify({
    messages: [
      {
        topic: `pisga2035:session:${channelId}`,
        event: 'session_changed',
        payload: { event: 'session_changed', revision },
        // A public channel: the topic is unguessable and the payload says nothing.
        private: false,
      },
    ],
  });
}

/**
 * Limits how often one session is announced. In a full room every join and
 * every saved card would otherwise be delivered to every phone, and Realtime
 * counts each delivery against the quota of the whole (shared) project.
 *
 * The first change goes out at once. Changes that follow within `intervalMs`
 * are merged into one notification at the end of the interval, carrying the
 * latest revision, so the last change is never lost. An urgent notification
 * (the draw) always goes out immediately.
 */
export function createCoalescingNotifier(
  send: (channelId: string, revision: number) => Promise<void>,
  options: {
    intervalMs: number;
    /** Keeps the runtime alive until a delayed notification has been sent (EdgeRuntime.waitUntil). */
    keepAlive?: (pending: Promise<unknown>) => void;
    now?: () => number;
  },
): (channelId: string, revision: number, urgent: boolean) => void {
  const now = options.now ?? (() => Date.now());
  const keepAlive = options.keepAlive ?? (() => {});
  const channels = new Map<string, { lastSent: number; pending: number | null }>();

  const dispatch = (channelId: string, revision: number) => {
    keepAlive(send(channelId, revision).catch(() => {}));
  };

  return (channelId, revision, urgent) => {
    const state = channels.get(channelId) ?? { lastSent: Number.NEGATIVE_INFINITY, pending: null };
    channels.set(channelId, state);
    const elapsed = now() - state.lastSent;

    if (urgent || options.intervalMs <= 0 || (elapsed >= options.intervalMs && state.pending === null)) {
      state.lastSent = now();
      state.pending = null; // an urgent notification supersedes anything waiting
      dispatch(channelId, revision);
      return;
    }
    if (state.pending !== null) {
      state.pending = Math.max(state.pending, revision);
      return;
    }
    state.pending = revision;
    const wait = Math.max(0, options.intervalMs - elapsed);
    keepAlive(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          const latest = state.pending;
          state.pending = null;
          if (latest !== null) {
            state.lastSent = now();
            dispatch(channelId, latest);
          }
          resolve();
        }, wait);
      }),
    );
  };
}
