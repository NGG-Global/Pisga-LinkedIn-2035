// Real adapter: talks to the dedicated activity API (Supabase Edge Function
// "pisga-2035-api") over HTTPS and listens to Supabase Realtime Broadcast for
// change hints. It holds no privileged key: the publishable key it may send is
// public by design, and every permission is checked on the server.

import { ActivityError, type ActivityService, type ChannelStatus } from '../ActivityService';
import { adminStore, tokenStore } from '../storage';
import type {
  AdminSessionSummary,
  AdminSnapshot,
  Answers,
  ErrorCode,
  MeSnapshot,
  PhotoSet,
  PublicSession,
} from '../../types';

export interface HttpActivityServiceOptions {
  apiUrl: string;
  supabaseUrl?: string;
  supabaseKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Delays before each retry of a request that failed for a temporary reason. */
  retryDelaysMs?: number[];
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  auth?: { participant: string } | { admin: true };
  retry?: boolean;
  /** Revision already held by this browser, sent as a header. */
  revision?: number;
}

interface Envelope {
  ok?: boolean;
  error?: { code?: string };
  requestId?: string;
  snapshot?: unknown;
  [key: string]: unknown;
}

const KNOWN_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  'SESSION_NOT_FOUND',
  'SESSION_CLOSED',
  'SESSION_FULL',
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'NO_SUBMISSIONS',
  'STALE_CONFIRMATION',
  'RATE_LIMITED',
  'SERVER_ERROR',
]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type RealtimeClient = {
  channel(name: string): {
    on(type: 'broadcast', filter: { event: string }, callback: () => void): unknown;
    subscribe(callback: (status: string) => void): unknown;
  };
  removeChannel(channel: unknown): unknown;
};

export class HttpActivityService implements ActivityService {
  readonly mode = 'real' as const;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  /** Last full snapshot per resource, so the server may answer "unchanged". */
  private readonly cache = new Map<string, { revision: number; value: unknown }>();
  private realtime: Promise<RealtimeClient | null> | null = null;

  constructor(private readonly options: HttpActivityServiceOptions) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.retryDelaysMs = options.retryDelaysMs ?? [400, 1200];
  }

  private async request(
    path: string,
    { method = 'GET', body, auth, retry = true, revision }: RequestOptions = {},
  ): Promise<Envelope> {
    const headers: Record<string, string> = {};
    if (revision !== undefined) headers['x-pisga-rev'] = String(revision);
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.options.supabaseKey) {
      // Lets the request through the gateway whether or not JWT verification is
      // enabled for the function. The function itself never relies on it.
      headers.apikey = this.options.supabaseKey;
      headers.authorization = `Bearer ${this.options.supabaseKey}`;
    }
    if (auth && 'participant' in auth) headers['x-pisga-token'] = auth.participant;
    if (auth && 'admin' in auth) {
      const stored = adminStore.get();
      if (!stored) throw new ActivityError('UNAUTHORIZED');
      headers['x-pisga-admin'] = stored.token;
    }

    const attempts = retry ? this.retryDelaysMs.length + 1 : 1;
    let lastError = new ActivityError('NETWORK_ERROR');
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) await sleep(this.retryDelaysMs[attempt - 1]);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(`${this.options.apiUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
        });
        const envelope = (await response.json().catch(() => null)) as Envelope | null;
        if (response.ok && envelope?.ok) return envelope;

        const rawCode = envelope?.error?.code;
        const code = (rawCode && KNOWN_CODES.has(rawCode) ? rawCode : 'SERVER_ERROR') as ErrorCode;
        const error = new ActivityError(code, {
          requestId: envelope?.requestId,
          snapshot: envelope?.snapshot as AdminSnapshot | undefined,
        });
        // Only gateway-level and server failures are worth another try.
        const temporary = response.status === 502 || response.status === 503 || response.status === 504;
        if (!temporary) {
          if (code === 'UNAUTHORIZED' && auth && 'admin' in auth) adminStore.set(null);
          throw error;
        }
        lastError = new ActivityError('NETWORK_ERROR', { requestId: envelope?.requestId });
      } catch (error) {
        if (error instanceof ActivityError) throw error;
        lastError = new ActivityError('NETWORK_ERROR');
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError;
  }

  /** GET with the revision shortcut: an "unchanged" answer returns the cached snapshot. */
  private async cachedGet<T>(
    cacheKey: string,
    path: string,
    field: 'snapshot' | 'session',
    revisionOf: (value: T) => number,
    auth?: RequestOptions['auth'],
  ): Promise<T> {
    const cached = this.cache.get(cacheKey);
    // With a token the request is preflighted anyway: a header keeps the URL
    // stable so the browser reuses that preflight. Without a token a query
    // parameter keeps the request "simple", with no preflight at all.
    const envelope = !cached
      ? await this.request(path, { auth })
      : auth
        ? await this.request(path, { auth, revision: cached.revision })
        : await this.request(`${path}?rev=${cached.revision}`);
    if (envelope.unchanged && cached) return cached.value as T;
    const value = envelope[field] as T;
    this.cache.set(cacheKey, { revision: revisionOf(value), value });
    return value;
  }

  private remember(cacheKey: string, revision: number, value: unknown): void {
    this.cache.set(cacheKey, { revision, value });
  }

  private participantAuth(code: string): { participant: string } {
    const token = tokenStore.get(code);
    if (!token) throw new ActivityError('UNAUTHORIZED');
    return { participant: token };
  }

  // --- participant -------------------------------------------------------

  hasIdentity(code: string): boolean {
    return tokenStore.get(code.toUpperCase()) !== null;
  }

  getPublicSession(rawCode: string): Promise<PublicSession> {
    const code = rawCode.toUpperCase();
    return this.cachedGet<PublicSession>(
      `public:${code}`,
      `/sessions/${encodeURIComponent(code)}/public`,
      'session',
      (value) => value.revision,
    );
  }

  async join(rawCode: string, name: string): Promise<MeSnapshot> {
    const code = rawCode.toUpperCase();
    // The token exists before the request leaves, so a retry after a lost
    // response reaches the same participant instead of creating a second one.
    const token = tokenStore.getOrCreate(code);
    const envelope = await this.request(`/sessions/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      body: { name },
      auth: { participant: token },
    });
    const snapshot = envelope.snapshot as MeSnapshot;
    this.remember(`me:${code}`, snapshot.session.revision, snapshot);
    return snapshot;
  }

  async getMe(rawCode: string): Promise<MeSnapshot> {
    const code = rawCode.toUpperCase();
    return this.cachedGet<MeSnapshot>(
      `me:${code}`,
      `/sessions/${encodeURIComponent(code)}/me`,
      'snapshot',
      (value) => value.session.revision,
      this.participantAuth(code),
    );
  }

  async submitCard(rawCode: string, answers: Answers, photo: string | null = null): Promise<MeSnapshot> {
    const code = rawCode.toUpperCase();
    const envelope = await this.request(`/sessions/${encodeURIComponent(code)}/me/submit`, {
      method: 'POST',
      body: photo ? { answers, photo } : { answers },
      auth: this.participantAuth(code),
    });
    const snapshot = envelope.snapshot as MeSnapshot;
    this.remember(`me:${code}`, snapshot.session.revision, snapshot);
    return snapshot;
  }

  async getPhotos(rawCode: string): Promise<PhotoSet> {
    const code = rawCode.toUpperCase();
    const envelope = await this.request(`/sessions/${encodeURIComponent(code)}/me/photos`, {
      auth: this.participantAuth(code),
    });
    return {
      me: typeof envelope.me === 'string' ? envelope.me : null,
      partners: Array.isArray(envelope.partners) ? (envelope.partners as PhotoSet['partners']) : [],
    };
  }

  // --- facilitator -------------------------------------------------------

  isAdmin(): boolean {
    return adminStore.get() !== null;
  }

  async adminLogin(secret: string): Promise<void> {
    const envelope = await this.request('/admin/login', { method: 'POST', body: { secret }, retry: false });
    adminStore.set({ token: String(envelope.token), expiresAt: String(envelope.expiresAt) });
  }

  adminLogout(): void {
    adminStore.set(null);
    this.cache.clear();
  }

  async listSessions(): Promise<AdminSessionSummary[]> {
    const envelope = await this.request('/admin/sessions', { auth: { admin: true } });
    return envelope.sessions as AdminSessionSummary[];
  }

  async createSession(title: string): Promise<AdminSnapshot> {
    // Not retried automatically: a lost response must not create two sessions.
    const envelope = await this.request('/sessions', { method: 'POST', body: { title }, auth: { admin: true }, retry: false });
    return envelope.snapshot as AdminSnapshot;
  }

  getAdminSession(id: string): Promise<AdminSnapshot> {
    return this.cachedGet<AdminSnapshot>(
      `admin:${id}`,
      `/admin/sessions/${encodeURIComponent(id)}`,
      'snapshot',
      (value) => value.session.revision,
      { admin: true },
    );
  }

  async draw(id: string, expectedRevision: number): Promise<AdminSnapshot> {
    // Safe to retry: the server runs the draw once and returns the same result afterwards.
    const envelope = await this.request(`/admin/sessions/${encodeURIComponent(id)}/draw`, {
      method: 'POST',
      body: { expectedRevision },
      auth: { admin: true },
    });
    const snapshot = envelope.snapshot as AdminSnapshot;
    this.remember(`admin:${id}`, snapshot.session.revision, snapshot);
    return snapshot;
  }

  // --- change hints ------------------------------------------------------

  private client(): Promise<RealtimeClient | null> {
    const { supabaseUrl, supabaseKey } = this.options;
    if (!supabaseUrl || !supabaseKey) return Promise.resolve(null);
    this.realtime ??= import('@supabase/supabase-js')
      .then(
        ({ createClient }) =>
          createClient(supabaseUrl, supabaseKey, {
            // Realtime only. No sign-in, no session storage, no Auth traffic.
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          }) as unknown as RealtimeClient,
      )
      .catch(() => null);
    return this.realtime;
  }

  subscribe(channelId: string, onChange: () => void, onStatus?: (status: ChannelStatus) => void): () => void {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void this.client().then((client) => {
      if (cancelled) return;
      if (!client) {
        onStatus?.('disconnected'); // polling takes over
        return;
      }
      // A public Broadcast channel with a unique, app-specific topic. The
      // payload is ignored on purpose: any event is only a hint to refetch.
      const channel = client.channel(`pisga2035:session:${channelId}`);
      channel.on('broadcast', { event: 'session_changed' }, () => onChange());
      channel.subscribe((status) => onStatus?.(status === 'SUBSCRIBED' ? 'connected' : 'disconnected'));
      cleanup = () => void client.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }
}
