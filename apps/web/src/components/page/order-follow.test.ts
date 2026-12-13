import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../auth/api';
import type { JoinState } from './join';
import { browserSocket, followMembership, followOrder, type SocketEvents } from './order-follow';
import type { OrderView } from './purchase';

const order = (status: OrderView['status']): OrderView => ({
  id: 'o1',
  kind: 'post',
  status,
  postId: 'p1',
  productId: null,
  amount: 500,
  currency: 'CHF',
  paidAt: status === 'paid' ? '2026-12-12T10:00:00.000Z' : null,
  receiptNumber: status === 'paid' ? '2026-000001' : null,
  licenseKey: null,
  files: [],
});

const ok = (view: OrderView): ApiResult<OrderView> => ({ ok: true, status: 200, data: view });
const failed = (status: number): ApiResult<OrderView> => ({ ok: false, status, code: 'x' });

/** A follower with a socket and answers the test controls. */
function setup(
  answers: ApiResult<OrderView>[],
  options: { noSocket?: boolean; first?: Promise<ApiResult<OrderView>> } = {},
) {
  let events: SocketEvents | null = null;
  const closed = vi.fn();
  const seen: OrderView['status'][] = [];
  const missing = vi.fn();
  let first = options.first;
  const read = vi.fn(async () => {
    if (first !== undefined) {
      const pending = first;
      first = undefined;
      return pending;
    }
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next === undefined) throw new Error('no answer');
    return next;
  });
  const stop = followOrder({
    open: (given) => {
      if (options.noSocket === true) throw new Error('no WebSocket here');
      events = given;
      return { close: closed };
    },
    read,
    onOrder: (view) => seen.push(view.status),
    onMissing: missing,
    pollMs: 3000,
    receiptLooks: 3,
    receiptMs: 500,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });
  return {
    stop,
    read,
    seen,
    missing,
    closed,
    socket: () => {
      if (events === null) throw new Error('no socket');
      return events;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('following an order on the page (M-10)', () => {
  it('looks once, then waits for the socket, and stops at paid', async () => {
    const f = setup([ok(order('open')), ok(order('paid'))]);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['open']);
    // With the socket open, the page does not look on its own.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.socket().message('{"type":"order","status":"paid"}');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['open', 'paid']);
    expect(f.closed).toHaveBeenCalledTimes(1);
    // Nothing after the end.
    f.socket().message('{"type":"order","status":"paid"}');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it('looks a few more times for the receipt number of a paid order', async () => {
    const unnumbered: OrderView = { ...order('paid'), receiptNumber: null };
    const f = setup([ok(order('open')), ok(unnumbered), ok(unnumbered), ok(order('paid'))]);
    await vi.advanceTimersByTimeAsync(0);
    f.socket().message('{"type":"order","status":"paid"}');
    await vi.advanceTimersByTimeAsync(0);
    // Paid without a number: the socket is done, the page looks again soon.
    expect(f.closed).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledTimes(2);
    f.socket().closed();
    await vi.advanceTimersByTimeAsync(500);
    expect(f.read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(500);
    expect(f.read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(4);

    // It gives up after `receiptLooks`; the e-mail and the library bring the receipt.
    const g = setup([ok(unnumbered)], { noSocket: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(g.read).toHaveBeenCalledTimes(4);
  });

  it('ignores frames that are not about the order', async () => {
    const f = setup([ok(order('open'))]);
    await vi.advanceTimersByTimeAsync(0);
    f.socket().message('{"type":"other"}');
    f.socket().message(new Blob());
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.stop();
  });

  it('looks itself every few seconds once the socket is gone', async () => {
    const f = setup([ok(order('open')), ok(order('processing')), ok(order('paid'))]);
    await vi.advanceTimersByTimeAsync(0);
    f.socket().closed();
    await vi.advanceTimersByTimeAsync(2999);
    expect(f.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.seen).toEqual(['open', 'processing']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(f.seen).toEqual(['open', 'processing', 'paid']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(3);
  });

  it('looks itself where there is no socket, and goes on after a failed look', async () => {
    const f = setup([failed(0), failed(502), ok(order('expired'))], { noSocket: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.seen).toEqual(['expired']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(3);
  });

  it('stops when the order is not this browser’s', async () => {
    const f = setup([failed(404)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.missing).toHaveBeenCalledTimes(1);
    expect(f.closed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it('looks once more when a change comes in during a look', async () => {
    let answer: (value: ApiResult<OrderView>) => void = () => undefined;
    const first = new Promise<ApiResult<OrderView>>((resolve) => {
      answer = resolve;
    });
    const f = setup([ok(order('paid'))], { first });
    f.socket().message('{"type":"order","status":"paid"}');
    // The socket closes while the first look still runs: no timer on top.
    f.socket().closed();
    answer(ok(order('open')));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['open', 'paid']);
    expect(f.read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it('stops on request, with a look on its way and a timer set', async () => {
    let answer: (value: ApiResult<OrderView>) => void = () => undefined;
    const f = setup([ok(order('open'))]);
    await vi.advanceTimersByTimeAsync(0);
    f.socket().closed();
    f.stop();
    f.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(1);

    const first = new Promise<ApiResult<OrderView>>((resolve) => {
      answer = resolve;
    });
    const g = setup([ok(order('open'))], { first });
    g.socket().message('{"type":"order","status":"paid"}');
    g.stop();
    answer(ok(order('paid')));
    await vi.advanceTimersByTimeAsync(0);
    expect(g.seen).toEqual([]);
  });
});

describe('the browser’s socket', () => {
  it('passes frames and the end with its code on, and closes only a socket that is still there', () => {
    class FakeSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static last: FakeSocket | null = null;
      readyState = 0;
      readonly close = vi.fn();
      constructor(readonly url: string) {
        super();
        FakeSocket.last = this;
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    try {
      const message = vi.fn();
      const closed = vi.fn();
      const socket = browserSocket('wss://mara.aera.test/v1/live')({ message, closed });
      const raw = FakeSocket.last;
      expect(raw?.url).toBe('wss://mara.aera.test/v1/live');
      raw?.dispatchEvent(Object.assign(new Event('message'), { data: 'hallo' }));
      expect(message).toHaveBeenCalledWith('hallo');
      socket.close();
      expect(raw?.close).toHaveBeenCalledWith(1000);
      if (raw !== null) raw.readyState = 3;
      raw?.dispatchEvent(Object.assign(new Event('close'), { code: 4404 }));
      expect(closed).toHaveBeenCalledTimes(1);
      expect(closed).toHaveBeenCalledWith(4404);
      socket.close();
      expect(raw?.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('following a membership until its first payment (M-10)', () => {
  const membership = (status: JoinState['status']): JoinState => ({
    id: 's1',
    status,
    tierId: 't1',
    amount: 500,
    currency: 'CHF',
    interval: 'month',
    startedAt: status === 'active' ? '2026-12-12T10:00:00.000Z' : null,
    paidThrough: status === 'active' ? '2027-01-12T10:00:00.000Z' : null,
  });

  function follow(answers: ApiResult<JoinState>[]) {
    let events: SocketEvents | null = null;
    const closed = vi.fn();
    const seen: JoinState['status'][] = [];
    const missing = vi.fn();
    const read = vi.fn(async () => {
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next === undefined) throw new Error('no answer');
      return next;
    });
    const stop = followMembership({
      open: (given) => {
        events = given;
        return { close: closed };
      },
      read,
      onMembership: (view) => seen.push(view.status),
      onMissing: missing,
      pollMs: 3000,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
    const socket = () => {
      if (events === null) throw new Error('no socket');
      return events;
    };
    return { stop, read, seen, missing, closed, socket };
  }

  it('waits while incomplete and stops once it is active', async () => {
    const f = follow([
      { ok: true, status: 200, data: membership('incomplete') },
      { ok: true, status: 200, data: membership('active') },
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['incomplete']);
    // Frames about something else change nothing.
    f.socket().message('{"type":"order","status":"paid"}');
    f.socket().message('{"type":"membership","status":"unknown"}');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.socket().message('{"type":"membership","status":"active"}');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['incomplete', 'active']);
    expect(f.closed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it('stops when the checkout ran out, and when the membership is not this browser’s', async () => {
    const f = follow([{ ok: true, status: 200, data: membership('expired') }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.seen).toEqual(['expired']);
    expect(f.closed).toHaveBeenCalledTimes(1);

    const g = follow([{ ok: false, status: 404, code: 'not_found' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(g.missing).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(g.read).toHaveBeenCalledTimes(1);
  });
});
