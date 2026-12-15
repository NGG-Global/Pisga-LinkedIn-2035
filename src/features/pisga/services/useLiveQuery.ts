import { useCallback, useEffect, useRef, useState } from 'react';
import { config } from '../config';
import type { ActivityService } from './ActivityService';
import { LiveQuery, type LiveState } from './liveQuery';

const IDLE = { data: null, error: null, loading: false, connection: 'ok', updatedAt: null } as const;
const LOADING = { ...IDLE, loading: true } as const;

export interface UseLiveQueryOptions<T> {
  /** Restart key. `null` keeps the query idle. */
  key: string | null;
  service: ActivityService;
  fetch: () => Promise<T>;
  channelId: (data: T) => string | null;
  isSettled?: (data: T) => boolean;
  /**
   * `relaxed` is for the many participant phones: hints are answered with a
   * random delay and at most once every two seconds. `fast` is for the single
   * facilitator screen.
   */
  pace?: 'fast' | 'relaxed';
}

export interface LiveQueryResult<T> extends LiveState<T> {
  refresh(): void;
  setData(data: T): void;
}

/** Thin React binding of the LiveQuery engine. */
export function useLiveQuery<T>(options: UseLiveQueryOptions<T>): LiveQueryResult<T> {
  const { key, service, pace = 'fast' } = options;
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const [entry, setEntry] = useState<{ key: string | null; state: LiveState<T> }>({ key, state: LOADING });
  const query = useRef<LiveQuery<T> | null>(null);

  useEffect(() => {
    if (key === null) return undefined;
    const live = new LiveQuery<T>({
      fetch: () => latest.current.fetch(),
      channelId: (data) => latest.current.channelId(data),
      isSettled: (data) => latest.current.isSettled?.(data) ?? false,
      subscribe: (id, onChange, onStatus) => service.subscribe(id, onChange, onStatus),
      pollMs: config.pollMs,
      livePollMs: config.livePollMs,
      hintJitterMs: pace === 'relaxed' ? 1200 : 0,
      minGapMs: pace === 'relaxed' ? 2000 : 400,
      onChange: (state) => setEntry({ key, state }),
    });
    query.current = live;
    live.start();
    return () => {
      live.stop();
      query.current = null;
    };
  }, [key, service, pace]);

  const refresh = useCallback(() => void query.current?.refresh(), []);
  const setData = useCallback((data: T) => query.current?.setData(data), []);
  // State from a previous key must never be shown under a new one.
  const state: LiveState<T> = key === null ? IDLE : entry.key === key ? entry.state : LOADING;
  return { ...state, refresh, setData };
}
