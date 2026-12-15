// Framework-free synchronisation engine.
//
// The database is the source of truth. Realtime only says "something changed";
// the engine answers every hint with an authorised snapshot refetch, coalesces
// bursts, and falls back to polling with backoff when the WebSocket is down or
// a hint is lost. A forged hint can therefore do nothing but cause a
// rate-limited refetch.

import { ActivityError, toActivityError, type ActivityService, type ChannelStatus } from './ActivityService';

export interface LiveState<T> {
  data: T | null;
  /** A terminal error (session not found, not authorised) or the first-load failure. */
  error: ActivityError | null;
  loading: boolean;
  /** `reconnecting` while the last refetch failed for a temporary reason. */
  connection: 'ok' | 'reconnecting';
  updatedAt: number | null;
}

export interface LiveQueryOptions<T> {
  fetch(): Promise<T>;
  channelId(data: T): string | null;
  subscribe: ActivityService['subscribe'];
  /** Polling stops once the data can no longer change (for example after the draw). */
  isSettled?(data: T): boolean;
  pollMs: number;
  livePollMs: number;
  /**
   * Extra random delay before a hint is answered. With many phones in one
   * room every change reaches all of them at the same instant; the jitter
   * spreads their refetches instead of sending them as one burst.
   */
  hintJitterMs?: number;
  /** Minimum time between two refetches caused by hints. */
  minGapMs?: number;
  onChange(state: LiveState<T>): void;
}

const TERMINAL = new Set(['SESSION_NOT_FOUND', 'UNAUTHORIZED', 'INVALID_INPUT']);
const HINT_DEBOUNCE_MS = 250;
const DEFAULT_MIN_GAP_MS = 400;
const MAX_BACKOFF_MS = 30_000;

export class LiveQuery<T> {
  private state: LiveState<T> = { data: null, error: null, loading: true, connection: 'ok', updatedAt: null };
  private stopped = true;
  private inFlight: Promise<void> | null = null;
  private queued = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private lastFetchAt = 0;
  private channel: { id: string; off: () => void } | null = null;
  private channelStatus: ChannelStatus = 'disconnected';
  private readonly options: LiveQueryOptions<T>;
  private readonly minGapMs: number;
  private readonly hintJitterMs: number;

  constructor(options: LiveQueryOptions<T>) {
    this.options = options;
    this.minGapMs = options.minGapMs ?? DEFAULT_MIN_GAP_MS;
    this.hintJitterMs = options.hintJitterMs ?? 0;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('online', this.onWake);
    window.addEventListener('focus', this.onWake);
    void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.onWake);
    window.removeEventListener('focus', this.onWake);
    if (this.timer) clearTimeout(this.timer);
    if (this.hintTimer) clearTimeout(this.hintTimer);
    this.timer = null;
    this.hintTimer = null;
    this.channel?.off();
    this.channel = null;
  }

  getState(): LiveState<T> {
    return this.state;
  }

  /** Accepts a snapshot that a mutation just returned, so the UI does not wait for a refetch. */
  setData(data: T): void {
    if (this.stopped) return;
    this.failures = 0;
    this.emit({ data, error: null, loading: false, connection: 'ok', updatedAt: Date.now() });
    this.syncChannel(data);
    this.schedule();
  }

  /** Fetches a fresh snapshot. Calls made while one is in flight are coalesced into one follow-up. */
  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.inFlight) {
      this.queued = true;
      return this.inFlight;
    }
    this.inFlight = this.run().finally(() => {
      this.inFlight = null;
      if (this.queued && !this.stopped) {
        this.queued = false;
        const wait = Math.max(0, this.minGapMs - (Date.now() - this.lastFetchAt));
        setTimeout(() => void this.refresh(), wait);
      }
    });
    return this.inFlight;
  }

  private async run(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.lastFetchAt = Date.now();
    try {
      const data = await this.options.fetch();
      if (this.stopped) return;
      this.failures = 0;
      this.emit({ data, error: null, loading: false, connection: 'ok', updatedAt: Date.now() });
      this.syncChannel(data);
    } catch (raw) {
      if (this.stopped) return;
      const error = toActivityError(raw);
      this.failures += 1;
      if (TERMINAL.has(error.code)) {
        this.emit({ ...this.state, error, loading: false });
        return; // nothing to wait for: do not poll
      }
      // Temporary: keep what we have, show "reconnecting", try again later.
      this.emit({
        ...this.state,
        error: this.state.data === null ? error : null,
        loading: false,
        connection: 'reconnecting',
      });
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped || document.visibilityState === 'hidden') return;
    const { data } = this.state;
    if (this.failures === 0 && data !== null && this.options.isSettled?.(data)) return;
    const base = this.channelStatus === 'connected' ? this.options.livePollMs : this.options.pollMs;
    const delay = this.failures === 0 ? base : Math.min(this.options.pollMs * 2 ** this.failures, MAX_BACKOFF_MS);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  private syncChannel(data: T): void {
    const id = this.options.channelId(data);
    if (id === (this.channel?.id ?? null)) return;
    this.channel?.off();
    this.channel = null;
    this.channelStatus = 'disconnected';
    if (!id) return;
    const off = this.options.subscribe(id, this.onHint, (status) => {
      if (this.stopped) return;
      const wasConnected = this.channelStatus === 'connected';
      this.channelStatus = status;
      // A change may have happened between the first snapshot and the moment
      // the subscription became active: look again.
      if (status === 'connected' && !wasConnected) void this.refresh();
      else this.schedule();
    });
    this.channel = { id, off };
  }

  private onHint = (): void => {
    if (this.stopped || this.hintTimer) return;
    const debounce = HINT_DEBOUNCE_MS + Math.random() * this.hintJitterMs;
    const delay = Math.max(debounce, this.minGapMs - (Date.now() - this.lastFetchAt));
    this.hintTimer = setTimeout(() => {
      this.hintTimer = null;
      void this.refresh();
    }, delay);
  };

  private onVisibility = (): void => {
    if (document.visibilityState === 'visible') this.onWake();
    else if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  };

  private onWake = (): void => {
    if (this.stopped || document.visibilityState === 'hidden') return;
    if (this.state.error && TERMINAL.has(this.state.error.code)) return;
    if (Date.now() - this.lastFetchAt < 1000) return;
    void this.refresh();
  };

  private emit(state: LiveState<T>): void {
    this.state = state;
    this.options.onChange(state);
  }
}
