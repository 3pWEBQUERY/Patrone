import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxChanged } from '@aera/email/inbox-events';
import {
  CLOSE_DONE,
  CLOSE_FAILED,
  CLOSE_GONE,
  followInbox,
  type InboxFollower,
  type InboxMessage,
} from '../src/inbox-follow.js';

/**
 * One open page of the inbox (F-73 point 10): what it hears, what it is
 * told, and when its socket closes.
 */

const RECHECK = 1_000;
const LIFETIME = 60_000;

/** A socket and one side of the inbox; `mayHear` answers per conversation. */
function scene(options: { hidden?: Set<string>; open?: (boolean | Error)[] } = {}) {
  const sent: InboxMessage[] = [];
  const closed: number[] = [];
  const failures: unknown[] = [];
  let pings = 0;
  let looks = 0;
  let listening = 0;
  let onChange: ((event: InboxChanged) => void) | null = null;
  const open = options.open ?? [true];
  const follower: InboxFollower = {
    async listen(change) {
      onChange = change;
      listening += 1;
      return () => void (listening -= 1);
    },
    mayHear: async (event) => !(options.hidden ?? new Set()).has(event.conversationId),
    async stillOpen() {
      const next = open[Math.min(looks, open.length - 1)];
      looks += 1;
      if (next instanceof Error) throw next;
      return next ?? true;
    },
    send: (message) => void sent.push(message),
    ping: () => void (pings += 1),
    close: (code) => void closed.push(code),
    recheckMs: RECHECK,
    lifetimeMs: LIFETIME,
    onFailed: (error) => void failures.push(error),
  };
  return {
    follower,
    sent,
    closed,
    failures,
    pings: () => pings,
    listening: () => listening,
    hear: (event: InboxChanged) => onChange?.(event),
  };
}

const creatorId = randomUUID();
const event = (conversationId = randomUUID()): InboxChanged => ({
  creatorId,
  fanId: randomUUID(),
  conversationId,
});
const told = (e: InboxChanged): InboxMessage => ({
  type: 'conversation',
  creatorId: e.creatorId,
  conversationId: e.conversationId,
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('following one side of the inbox for one page', () => {
  it('says ready once heard, then each conversation it may see, in the order heard', async () => {
    const secret = event();
    const s = scene({ hidden: new Set([secret.conversationId]) });
    await followInbox(s.follower).started;
    expect(s.sent).toEqual([{ type: 'ready' }]);
    const [first, second] = [event(), event()];
    s.hear(first);
    s.hear(secret);
    s.hear(second);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([{ type: 'ready' }, told(first), told(second)]);
  });

  it('pings and looks again by itself, and closes after its lifetime', async () => {
    const s = scene();
    await followInbox(s.follower).started;
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.pings()).toBe(1);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(LIFETIME - RECHECK);
    expect(s.closed).toEqual([CLOSE_DONE]);
    expect(s.listening()).toBe(0);
    // Nothing more once closed.
    s.hear(event());
    await vi.advanceTimersByTimeAsync(10 * RECHECK);
    expect(s.sent).toEqual([{ type: 'ready' }]);
    expect(s.closed).toEqual([CLOSE_DONE]);
  });

  it('closes when the person may no longer hear this inbox', async () => {
    const s = scene({ open: [true, false] });
    await followInbox(s.follower).started;
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([CLOSE_GONE]);
    expect(s.listening()).toBe(0);
  });

  it('closes, and says why in the log, when it cannot look', async () => {
    const broken = new Error('database away');
    const s = scene({ open: [broken] });
    await followInbox(s.follower).started;
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([CLOSE_FAILED]);
    expect(s.failures).toEqual([broken]);
  });

  it('closes, and says why in the log, when it cannot listen', async () => {
    const s = scene();
    const away = new Error('Redis away');
    await followInbox({ ...s.follower, listen: () => Promise.reject(away) }).started;
    expect(s.sent).toEqual([]);
    expect(s.closed).toEqual([CLOSE_FAILED]);
    expect(s.failures).toEqual([away]);
  });

  it('says nothing of a conversation when the page left during its look', async () => {
    const s = scene();
    const gate: { settle?: () => void } = {};
    const followed = followInbox({
      ...s.follower,
      mayHear: () =>
        new Promise<boolean>((resolve) => {
          gate.settle = () => resolve(true);
        }),
    });
    await followed.started;
    s.hear(event());
    await vi.advanceTimersByTimeAsync(0);
    followed.release();
    gate.settle?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([{ type: 'ready' }]);
    expect(s.closed).toEqual([]);
  });

  it('stops listening when the page left while the channel was still being joined', async () => {
    const s = scene();
    const gate: { join?: () => void } = {};
    let listening = false;
    const followed = followInbox({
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
