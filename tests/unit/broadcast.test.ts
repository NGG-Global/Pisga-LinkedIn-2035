import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { broadcastBody, createCoalescingNotifier } from '../../supabase/functions/pisga-2035-api/core';

describe('Realtime broadcast payload', () => {
  it('carries a topic, an event name and a revision, and nothing else', () => {
    const body = JSON.parse(broadcastBody('0b9c2f4e-1111-2222-3333-444455556666', 12));
    expect(body).toEqual({
      messages: [
        {
          topic: 'pisga2035:session:0b9c2f4e-1111-2222-3333-444455556666',
          event: 'session_changed',
          payload: { event: 'session_changed', revision: 12 },
          private: false,
        },
      ],
    });
  });
});

describe('coalescing notifier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (intervalMs = 5000) => {
    const sent: Array<[string, number]> = [];
    const kept: Promise<unknown>[] = [];
    const notify = createCoalescingNotifier(
      async (channelId, revision) => {
        sent.push([channelId, revision]);
      },
      { intervalMs, keepAlive: (pending) => kept.push(pending) },
    );
    return { sent, kept, notify };
  };

  it('sends the first change at once and merges a burst into one trailing notification', async () => {
    const { sent, notify } = setup();
    notify('a', 1, false);
    expect(sent).toEqual([['a', 1]]);
    for (let revision = 2; revision <= 60; revision += 1) notify('a', revision, false);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([
      ['a', 1],
      ['a', 60], // the latest revision: the last change is never lost
    ]);
  });

  it('keeps a full room within a small number of notifications', async () => {
    const { sent, notify } = setup();
    // 200 changes (100 joins and 100 saved cards) spread over five minutes
    for (let i = 1; i <= 200; i += 1) {
      notify('room', i, false);
      await vi.advanceTimersByTimeAsync(1500);
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent.length).toBeLessThanOrEqual(62);
    expect(sent[sent.length - 1]).toEqual(['room', 200]);
  });

  it('never delays the draw, and drops what was waiting behind it', async () => {
    const { sent, notify } = setup();
    notify('a', 1, false);
    notify('a', 2, false);
    notify('a', 3, true);
    expect(sent).toEqual([
      ['a', 1],
      ['a', 3],
    ]);
    await vi.advanceTimersByTimeAsync(10000);
    expect(sent).toHaveLength(2);
  });

  it('treats sessions separately and can be switched off', async () => {
    const { sent, notify } = setup();
    notify('a', 1, false);
    notify('b', 1, false);
    expect(sent).toHaveLength(2);

    const direct = setup(0);
    direct.notify('a', 1, false);
    direct.notify('a', 2, false);
    expect(direct.sent).toHaveLength(2);
  });

  it('keeps the runtime alive for the delayed send and survives a failing send', async () => {
    const kept: Promise<unknown>[] = [];
    const notify = createCoalescingNotifier(() => Promise.reject(new Error('down')), {
      intervalMs: 1000,
      keepAlive: (pending) => kept.push(pending),
    });
    notify('a', 1, false);
    notify('a', 2, false);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(Promise.all(kept)).resolves.toBeDefined();
    expect(kept.length).toBe(3); // first send, the timer, the trailing send
  });
});
