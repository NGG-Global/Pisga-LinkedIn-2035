import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityError, type ChannelStatus } from '../../src/features/pisga/services/ActivityService';
import { LiveQuery, type LiveState } from '../../src/features/pisga/services/liveQuery';

interface Snap {
  revision: number;
  settled?: boolean;
}

function setup(options: { settledAt?: number } = {}) {
  let revision = 1;
  let fail: ActivityError | null = null;
  let hint: (() => void) | null = null;
  let status: ((status: ChannelStatus) => void) | null = null;
  const states: LiveState<Snap>[] = [];
  const fetch = vi.fn(async (): Promise<Snap> => {
    if (fail) throw fail;
    return { revision, settled: options.settledAt !== undefined && revision >= options.settledAt };
  });
  const unsubscribe = vi.fn();
  const query = new LiveQuery<Snap>({
    fetch,
    channelId: () => 'channel-1',
    isSettled: (data) => data.settled === true,
    subscribe: (_id, onChange, onStatus) => {
      hint = onChange;
      status = onStatus ?? null;
      return unsubscribe;
    },
    pollMs: 4000,
    livePollMs: 20000,
    onChange: (state) => states.push(state),
  });
  return {
    query,
    fetch,
    unsubscribe,
    states,
    last: () => states[states.length - 1],
    bump: () => {
      revision += 1;
    },
    setFail: (error: ActivityError | null) => {
      fail = error;
    },
    hint: () => hint?.(),
    status: (value: ChannelStatus) => status?.(value),
  };
}

describe('LiveQuery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads a snapshot and polls while the channel is not connected', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetch).toHaveBeenCalledTimes(1);
    expect(t.last().data).toEqual({ revision: 1, settled: false });

    t.bump();
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(t.last().data?.revision).toBe(2);
    t.query.stop();
    expect(t.unsubscribe).toHaveBeenCalled();
  });

  it('recovers a missed event through polling alone', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.bump(); // the change happens, but no hint ever arrives
    await vi.advanceTimersByTimeAsync(4100);
    expect(t.last().data?.revision).toBe(2);
    t.query.stop();
  });

  it('slows the safety-net polling once the channel is connected, and refetches on connect', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.status('connected');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetch).toHaveBeenCalledTimes(2); // catches a change that raced the subscription
    await vi.advanceTimersByTimeAsync(19000);
    expect(t.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.fetch).toHaveBeenCalledTimes(3);
    t.query.stop();
  });

  it('coalesces a burst of hints into one refetch', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.status('connected');
    await vi.advanceTimersByTimeAsync(1000);
    const before = t.fetch.mock.calls.length;
    for (let i = 0; i < 50; i += 1) t.hint();
    await vi.advanceTimersByTimeAsync(300);
    expect(t.fetch.mock.calls.length).toBe(before + 1);
    t.query.stop();
  });

  it('treats a forged hint as nothing more than a reason to refetch', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    const seen = t.last().data;
    t.hint(); // nothing changed on the server
    await vi.advanceTimersByTimeAsync(300);
    expect(t.last().data).toEqual(seen); // the data comes from the fetch, never from the hint
    t.query.stop();
  });

  it('keeps the last snapshot and backs off while the network is down, then recovers', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.setFail(new ActivityError('NETWORK_ERROR'));
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.last().connection).toBe('reconnecting');
    expect(t.last().data?.revision).toBe(1);
    expect(t.last().error).toBeNull();

    const calls = t.fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(7900); // first backoff step is 8 s
    expect(t.fetch.mock.calls.length).toBe(calls);
    t.setFail(null);
    t.bump();
    await vi.advanceTimersByTimeAsync(200);
    expect(t.last().connection).toBe('ok');
    expect(t.last().data?.revision).toBe(2);
    t.query.stop();
  });

  it('reports a first-load failure as an error', async () => {
    const t = setup();
    t.setFail(new ActivityError('NETWORK_ERROR'));
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last().data).toBeNull();
    expect(t.last().error?.code).toBe('NETWORK_ERROR');
    t.query.stop();
  });

  it('stops for good on a terminal error', async () => {
    const t = setup();
    t.setFail(new ActivityError('SESSION_NOT_FOUND'));
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last().error?.code).toBe('SESSION_NOT_FOUND');
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.fetch).toHaveBeenCalledTimes(1);
    t.query.stop();
  });

  it('stops polling once the data is settled', async () => {
    const t = setup({ settledAt: 2 });
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.bump();
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.last().data?.settled).toBe(true);
    const calls = t.fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.fetch.mock.calls.length).toBe(calls);
    t.query.stop();
  });

  it('accepts a snapshot returned by a mutation and ignores work after stop', async () => {
    const t = setup();
    t.query.start();
    await vi.advanceTimersByTimeAsync(0);
    t.query.setData({ revision: 9 });
    expect(t.last().data?.revision).toBe(9);
    t.query.stop();
    const count = t.states.length;
    t.query.setData({ revision: 10 });
    t.hint();
    await vi.advanceTimersByTimeAsync(10000);
    expect(t.states.length).toBe(count);
  });
});

describe('LiveQuery pacing for a full room', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a stream of hints at most once per minimum gap', async () => {
    const fetch = vi.fn(async () => ({ revision: 1 }));
    const channel: { hint: () => void } = { hint: () => {} };
    const query = new LiveQuery<{ revision: number }>({
      fetch,
      channelId: () => 'c',
      subscribe: (_id, onChange, onStatus) => {
        channel.hint = onChange;
        setTimeout(() => onStatus?.('connected'), 0);
        return () => {};
      },
      pollMs: 4000,
      livePollMs: 60000,
      hintJitterMs: 1200,
      minGapMs: 2000,
      onChange: () => {},
    });
    query.start();
    await vi.advanceTimersByTimeAsync(50);
    const start = fetch.mock.calls.length;
    // 10 seconds of hints, one every 100 ms (a room where cards keep arriving)
    for (let i = 0; i < 100; i += 1) {
      channel.hint();
      await vi.advanceTimersByTimeAsync(100);
    }
    const extra = fetch.mock.calls.length - start;
    expect(extra).toBeGreaterThanOrEqual(3);
    expect(extra).toBeLessThanOrEqual(5);
    query.stop();
  });
});
