import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamAlertCursor, StreamAlertRow } from '@aera/db';
import type { StreamAlertKind } from '@aera/domain';
import type { StreamAlertEvent } from '@aera/payments';
import {
  CLOSE_DONE,
  CLOSE_FAILED,
  CLOSE_GONE,
  followStreamAlerts,
  parseStreamHello,
  STREAM_LOOKBACK_MS,
  type StreamFollower,
  type StreamSourceMessage,
} from '../src/stream-follow.js';

/**
 * One open browser source of a page (F-74): which alerts it gets, in which
 * order, never twice, and when its socket closes.
 */

const RECHECK = 1_000;
const LIFETIME = 60_000;
const PAGE = 3;
const T0 = new Date('2026-12-13T12:00:00.000Z');

const creatorId = randomUUID();
const at = (ms: number) => new Date(T0.getTime() + ms);

/** Ids that sort as they are made, as the database's uuid v7. */
let serial = 0;
const nextId = () => {
  serial += 1;
  return `00000000-0000-7000-8000-${String(serial).padStart(12, '0')}`;
};

function alert(ms: number, kind: StreamAlertKind = 'purchase', test = false): StreamAlertRow {
  return { id: nextId(), kind, test, paymentId: test ? null : randomUUID(), createdAt: at(ms) };
}

const order = (a: StreamAlertRow, b: StreamAlertRow) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/** The page's alerts as the database holds them, and a socket. */
function scene(
  options: {
    alerts?: StreamAlertRow[];
    hidden?: Set<string>;
    valid?: (boolean | Error)[];
    start?: Date | StreamAlertCursor;
  } = {},
) {
  const alerts = [...(options.alerts ?? [])];
  const sent: StreamSourceMessage[] = [];
  const closed: number[] = [];
  const failures: unknown[] = [];
  const reads: (Date | StreamAlertCursor)[] = [];
  let pings = 0;
  let looks = 0;
  let listening = 0;
  let onEvent: ((event: StreamAlertEvent) => void) | null = null;
  const valid = options.valid ?? [true];
  const follower: StreamFollower = {
    async listen(listener) {
      onEvent = listener;
      listening += 1;
      return () => void (listening -= 1);
    },
    async stillValid() {
      const next = valid[Math.min(looks, valid.length - 1)];
      looks += 1;
      if (next instanceof Error) throw next;
      return next ?? true;
    },
    async read(from) {
      reads.push(from);
      return [...alerts]
        .sort(order)
        .filter((row) =>
          from instanceof Date
            ? row.createdAt >= from
            : row.createdAt > from.createdAt ||
              (row.createdAt.getTime() === from.createdAt.getTime() && row.id > from.id),
        )
        .slice(0, PAGE);
    },
    async show(rows) {
      return rows
        .filter((row) => !(options.hidden ?? new Set()).has(row.id))
        .map((row) => ({ alert: row, shown: { kind: 'purchase' as const, name: null } }));
    },
    send: (message) => void sent.push(message),
    ping: () => void (pings += 1),
    close: (code) => void closed.push(code),
    start: options.start ?? T0,
    pageSize: PAGE,
    recheckMs: RECHECK,
    lifetimeMs: LIFETIME,
    onFailed: (error) => void failures.push(error),
  };
  return {
    follower,
    alerts,
    sent,
    closed,
    failures,
    reads,
    pings: () => pings,
    listening: () => listening,
    hear: (event: StreamAlertEvent) => onEvent?.(event),
    raise(row: StreamAlertRow) {
      alerts.push(row);
      onEvent?.({ type: 'raised', creatorId, alertId: row.id });
    },
    /** The ids of the alerts sent, in order. */
    shownIds: () => sent.flatMap((m) => (m.type === 'alert' ? [m.id] : [])),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at(0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('following the alerts of one page for one browser source', () => {
  it('says ready, then sends the alerts since its start in order, and only those it shows', async () => {
    const before = alert(-1);
    const [a, hidden, b] = [alert(1), alert(2), alert(3)];
    const s = scene({ alerts: [b, before, hidden, a], hidden: new Set([hidden.id]) });
    await followStreamAlerts(s.follower).started;
    expect(s.sent[0]).toEqual({ type: 'ready' });
    expect(s.shownIds()).toEqual([a.id, b.id]);
    expect(s.sent[1]).toEqual({
      type: 'alert',
      id: a.id,
      test: false,
      createdAt: a.createdAt.toISOString(),
      shown: { kind: 'purchase', name: null },
    });
  });

  it('pages through more alerts than one read holds', async () => {
    const rows = Array.from({ length: PAGE * 2 + 1 }, (_, i) => alert(i + 1));
    const s = scene({ alerts: rows });
    await followStreamAlerts(s.follower).started;
    expect(s.shownIds()).toEqual(rows.map((row) => row.id));
    expect(s.reads).toHaveLength(3);
  });

  it('sends a new alert once heard, and never twice', async () => {
    const s = scene();
    await followStreamAlerts(s.follower).started;
    const fresh = alert(5);
    s.raise(fresh);
    s.hear({ type: 'raised', creatorId, alertId: fresh.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.shownIds()).toEqual([fresh.id]);
  });

  it('still sends an alert committed a moment out of the order of its time', async () => {
    const s = scene();
    await followStreamAlerts(s.follower).started;
    const later = alert(20_000);
    s.raise(later);
    await vi.advanceTimersByTimeAsync(0);
    // Made before `later` by another worker, committed after it.
    const earlier = alert(20_000 - STREAM_LOOKBACK_MS + 1);
    s.raise(earlier);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.shownIds()).toEqual([later.id, earlier.id]);
    // One older than the lookback is past.
    s.raise(alert(20_000 - STREAM_LOOKBACK_MS - 1_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.shownIds()).toEqual([later.id, earlier.id]);
  });

  it('starts after the last alert the source showed, and never reaches back before it', async () => {
    const shownBefore = alert(1);
    const last = alert(2);
    const next = alert(3);
    const s = scene({
      alerts: [shownBefore, last, next],
      start: { createdAt: last.createdAt, id: last.id },
    });
    await followStreamAlerts(s.follower).started;
    expect(s.shownIds()).toEqual([next.id]);
    const newer = alert(4);
    s.raise(newer);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.shownIds()).toEqual([next.id, newer.id]);
  });

  it('tells the source to load its look when the settings changed', async () => {
    const s = scene();
    await followStreamAlerts(s.follower).started;
    s.hear({ type: 'changed', creatorId, change: 'settings' });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([{ type: 'ready' }, { type: 'settings' }]);
    expect(s.closed).toEqual([]);
  });

  it('closes when the link was renewed, and stays open while its own link holds', async () => {
    const s = scene({ valid: [true, true, false] });
    await followStreamAlerts(s.follower).started;
    s.hear({ type: 'changed', creatorId, change: 'link' });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.closed).toEqual([]);
    s.hear({ type: 'changed', creatorId, change: 'link' });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.closed).toEqual([CLOSE_GONE]);
    expect(s.listening()).toBe(0);
  });

  it('shows nothing more once the page is locked or «Stream» is off', async () => {
    const s = scene({ valid: [true, false] });
    await followStreamAlerts(s.follower).started;
    s.raise(alert(5));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.shownIds()).toEqual([]);
    expect(s.closed).toEqual([CLOSE_GONE]);
  });

  it('pings, looks again and reads what it missed by itself, and closes after its lifetime', async () => {
    const s = scene();
    await followStreamAlerts(s.follower).started;
    // An alert whose word was lost (Redis keeps nothing).
    const missed = alert(500);
    s.alerts.push(missed);
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.pings()).toBe(1);
    expect(s.shownIds()).toEqual([missed.id]);
    await vi.advanceTimersByTimeAsync(LIFETIME - RECHECK);
    expect(s.closed).toEqual([CLOSE_DONE]);
    expect(s.listening()).toBe(0);
    s.raise(alert(LIFETIME + 1));
    await vi.advanceTimersByTimeAsync(10 * RECHECK);
    expect(s.shownIds()).toEqual([missed.id]);
    expect(s.closed).toEqual([CLOSE_DONE]);
  });

  it('closes on its heartbeat once the link no longer holds', async () => {
    const s = scene({ valid: [true, true, false] });
    await followStreamAlerts(s.follower).started;
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(RECHECK);
    expect(s.closed).toEqual([CLOSE_GONE]);
  });

  it('opens no stream for a link that no longer holds', async () => {
    const s = scene({ alerts: [alert(1)], valid: [false] });
    await followStreamAlerts(s.follower).started;
    expect(s.sent).toEqual([]);
    expect(s.closed).toEqual([CLOSE_GONE]);
    expect(s.listening()).toBe(0);
  });

  it('closes, and says why in the log, when it cannot read', async () => {
    const broken = new Error('database away');
    const s = scene();
    await followStreamAlerts({ ...s.follower, read: () => Promise.reject(broken) }).started;
    expect(s.sent).toEqual([{ type: 'ready' }]);
    expect(s.closed).toEqual([CLOSE_FAILED]);
    expect(s.failures).toEqual([broken]);
  });

  it('closes, and says why in the log, when it cannot listen or look', async () => {
    const away = new Error('Redis away');
    const s = scene();
    await followStreamAlerts({ ...s.follower, listen: () => Promise.reject(away) }).started;
    expect(s.closed).toEqual([CLOSE_FAILED]);
    expect(s.failures).toEqual([away]);

    const broken = new Error('database away');
    const t = scene({ valid: [broken] });
    await followStreamAlerts(t.follower).started;
    expect(t.sent).toEqual([]);
    expect(t.closed).toEqual([CLOSE_FAILED]);
    expect(t.failures).toEqual([broken]);
  });

  it('sends nothing when the source left during a look', async () => {
    const s = scene();
    const gate: { settle?: () => void } = {};
    const followed = followStreamAlerts({
      ...s.follower,
      show: (rows) =>
        new Promise((resolve) => {
          gate.settle = () =>
            resolve(
              rows.map((row) => ({ alert: row, shown: { kind: 'purchase' as const, name: null } })),
            );
        }),
    });
    await followed.started;
    s.raise(alert(5));
    await vi.advanceTimersByTimeAsync(0);
    followed.release();
    gate.settle?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.sent).toEqual([{ type: 'ready' }]);
    expect(s.closed).toEqual([]);
  });

  it('stops listening when the source left while the channel was still being joined', async () => {
    const s = scene();
    const gate: { join?: () => void } = {};
    let listening = false;
    const followed = followStreamAlerts({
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
    followed.release();
  });
});

describe('the hello of a browser source', () => {
  const token = 'a'.repeat(43);
  const after = randomUUID();

  it('carries the token and the last alert the source showed', () => {
    expect(parseStreamHello(JSON.stringify({ type: 'hello', token }))).toEqual({
      token,
      after: null,
    });
    expect(parseStreamHello(JSON.stringify({ type: 'hello', token, after: null }))).toEqual({
      token,
      after: null,
    });
    expect(parseStreamHello(JSON.stringify({ type: 'hello', token, after }))).toEqual({
      token,
      after,
    });
  });

  it('is nothing else', () => {
    for (const message of [
      'kein json',
      'null',
      '[]',
      JSON.stringify({ token }),
      JSON.stringify({ type: 'ping', token }),
      JSON.stringify({ type: 'hello', token: 7 }),
      JSON.stringify({ type: 'hello', token: 'x'.repeat(65) }),
      JSON.stringify({ type: 'hello', token, after: 'keine-uuid' }),
    ]) {
      expect(parseStreamHello(message), message).toBeNull();
    }
  });
});
