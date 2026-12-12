import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '@aera/domain';
import {
  CLOSE_DONE,
  CLOSE_FAILED,
  CLOSE_GONE,
  followOrder,
  type OrderFollower,
  type OrderMessage,
} from '../src/order-follow.js';

const RECHECK = 1_000;
const LIFETIME = 60_000;

/** A socket and an order as the follower sees them; `status` is what a look reads. */
function scene(statuses: (OrderStatus | null | Error)[]) {
  const sent: OrderMessage[] = [];
  const closed: number[] = [];
  const failures: unknown[] = [];
  let pings = 0;
  let reads = 0;
  let onChange: (() => void) | null = null;
  let listening = 0;
  const follower: OrderFollower = {
    async read() {
      const next = statuses[Math.min(reads, statuses.length - 1)];
      reads += 1;
      if (next instanceof Error) throw next;
      return next ?? null;
    },
    send: (message) => void sent.push(message),
    ping: () => void (pings += 1),
    close: (code) => void closed.push(code),
    async listen(change) {
      onChange = change;
      listening += 1;
      return () => void (listening -= 1);
    },
    recheckMs: RECHECK,
    lifetimeMs: LIFETIME,
    onListenFailed: (error) => void failures.push(error),
    onReadFailed: (error) => void failures.push(error),
  };
  return {
    follower,
    sent,
    closed,
    failures,
    pings: () => pings,
    reads: () => reads,
    listening: () => listening,
    word: () => onChange?.(),
  };
}

const message = (status: OrderStatus): OrderMessage => ({ type: 'order', status });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('following one order for one page', () => {
  it('says the status at once, again only when it changes, and ends when final', async () => {
    const s = scene(['open', 'open', 'processing', 'paid']);
    const followed = followOrder(s.follower);
    await followed.started;
    expect(s.sent).toEqual([message('open')]);
    s.word();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([message('open')]);
    s.word();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([message('open'), message('processing')]);
    s.word();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([message('open'), message('processing'), message('paid')]);
    expect(s.closed).toEqual([CLOSE_DONE]);
    expect(s.listening()).toBe(0);
    // Nothing more once closed, from word or timer.
    s.word();
    await vi.advanceTimersByTimeAsync(10 * RECHECK);
    expect(s.reads()).toBe(4);
  });

  it('looks again by itself and keeps the socket alive', async () => {
    const s = scene(['open', 'open', 'paid']);
    await followOrder(s.follower).started;
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.pings()).toBe(1);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.sent).toEqual([message('open'), message('paid')]);
    expect(s.closed).toEqual([CLOSE_DONE]);
  });

  it('ends once a checkout could no longer be open', async () => {
    const s = scene(['processing']);
    await followOrder(s.follower).started;
    await vi.advanceTimersByTimeAsync(LIFETIME - 1);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.closed).toEqual([CLOSE_DONE]);
    expect(s.listening()).toBe(0);
  });

  it('ends when the buyer may no longer read the order', async () => {
    const s = scene(['open', null]);
    await followOrder(s.follower).started;
    s.word();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([message('open')]);
    expect(s.closed).toEqual([CLOSE_GONE]);
  });

  it('ends, and says why in the log, when the order cannot be read', async () => {
    const broken = new Error('database away');
    const s = scene([broken]);
    await followOrder(s.follower).started;
    expect(s.sent).toEqual([]);
    expect(s.closed).toEqual([CLOSE_FAILED]);
    expect(s.failures).toEqual([broken]);
  });

  it('looks by itself only, when the word from the worker cannot be heard', async () => {
    const s = scene(['open', 'paid']);
    const away = new Error('Redis away');
    const followed = followOrder({ ...s.follower, listen: () => Promise.reject(away) });
    await followed.started;
    expect(s.failures).toEqual([away]);
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([CLOSE_DONE]);
  });

  it('says nothing more when the page left during a look', async () => {
    for (const outcome of ['paid', new Error('database away')] as const) {
      const s = scene([]);
      const gate: { settle?: () => void } = {};
      const followed = followOrder({
        ...s.follower,
        read: () =>
          new Promise<OrderStatus>((resolve, reject) => {
            gate.settle = () => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
          }),
      });
      await vi.advanceTimersByTimeAsync(0);
      followed.release();
      gate.settle?.();
      await followed.started;
      expect(s.sent).toEqual([]);
      expect(s.closed).toEqual([]);
    }
  });

  it('stops listening when the page left while the channel was still being joined', async () => {
    const s = scene(['open']);
    const gate: { join?: () => void } = {};
    let listening = false;
    const followed = followOrder({
      ...s.follower,
      listen: () =>
        new Promise((resolve) => {
          gate.join = () => {
            listening = true;
            resolve(() => void (listening = false));
          };
        }),
    });
    followed.release();
    gate.join?.();
    await followed.started;
    expect(listening).toBe(false);
    expect(s.sent).toEqual([]);
    expect(s.closed).toEqual([]);
    // A second release, as the socket's close event, changes nothing.
    followed.release();
  });
});
