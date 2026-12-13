import { isFinalOrderStatus } from '@aera/domain';
import type { ApiResult } from '../../auth/api';
import { joinOutcome, membershipMessage, type JoinState } from './join';
import { orderMessage, type OrderView } from './purchase';

/**
 * Follows an order on the buyer's open page until it is paid, failed or
 * expired (M-10), and a membership until its first payment. The socket only says that something changed; what the page
 * shows comes from the order itself (GET), through the one access check.
 * Without the socket (closed early, refused, not reachable), the page looks
 * again on its own every `pollMs`. A paid order gets its receipt number just
 * after its booking, when the socket has already said «paid»: the page looks
 * for it a few more times, `receiptMs` apart.
 */

export interface OrderSocket {
  close(): void;
}

export interface SocketEvents {
  /** A frame arrived; its data as the browser hands it over. */
  readonly message: (data: unknown) => void;
  /** The socket closed, for whatever reason; with its close code where known. */
  readonly closed: (code?: number) => void;
}

export interface OrderFollowDeps {
  /** Opens the socket; may throw where the browser has none. */
  readonly open: (events: SocketEvents) => OrderSocket;
  readonly read: () => Promise<ApiResult<OrderView>>;
  readonly onOrder: (order: OrderView) => void;
  /** The order is not this browser's, or no longer there. */
  readonly onMissing: () => void;
  readonly pollMs: number;
  /** How often to look again for the receipt number of a paid order, and how soon. */
  readonly receiptLooks: number;
  readonly receiptMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/** Starts following; the result stops it. */
export function followOrder(deps: OrderFollowDeps): () => void {
  const { onOrder, receiptLooks, receiptMs, ...rest } = deps;
  return followUntilSettled<OrderView>({
    ...rest,
    onView: onOrder,
    isMessage: (data) => orderMessage(data) !== null,
    // A paid order without its receipt number is settled but for that number.
    settled: (order) =>
      !isFinalOrderStatus(order.status)
        ? 'open'
        : order.status === 'paid' && order.receiptNumber === null
          ? 'nearly'
          : 'done',
    lateLooks: receiptLooks,
    lateMs: receiptMs,
  });
}

export interface MembershipFollowDeps {
  readonly open: (events: SocketEvents) => OrderSocket;
  readonly read: () => Promise<ApiResult<JoinState>>;
  readonly onMembership: (membership: JoinState) => void;
  /** The membership is not this browser's, or no longer there. */
  readonly onMissing: () => void;
  readonly pollMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/** Follows a membership on the page it was joined on until its first payment settles it. */
export function followMembership(deps: MembershipFollowDeps): () => void {
  const { onMembership, ...rest } = deps;
  return followUntilSettled<JoinState>({
    ...rest,
    onView: onMembership,
    isMessage: (data) => membershipMessage(data) !== null,
    settled: (membership) => (joinOutcome(membership.status) === 'waiting' ? 'open' : 'done'),
    lateLooks: 0,
    lateMs: 0,
  });
}

/** What a follower needs for any view it follows: an order or a membership. */
export interface FollowDeps<View> {
  /** Opens the socket; may throw where the browser has none. */
  readonly open: (events: SocketEvents) => OrderSocket;
  readonly read: () => Promise<ApiResult<View>>;
  readonly onView: (view: View) => void;
  /** The view is not this browser's, or no longer there. */
  readonly onMissing: () => void;
  /** A frame on the socket that says the view changed. */
  readonly isMessage: (data: unknown) => boolean;
  /** `nearly`: settled, but a detail is still to come; looked for `lateLooks` times. */
  readonly settled: (view: View) => 'open' | 'nearly' | 'done';
  readonly pollMs: number;
  readonly lateLooks: number;
  readonly lateMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/**
 * Follows a view until it settles: on every message of the socket, and
 * every `pollMs` without one; a view nearly settled is looked at a few more
 * times, `lateMs` apart, without the socket.
 */
export function followUntilSettled<View>(deps: FollowDeps<View>): () => void {
  let stopped = false;
  let socket: OrderSocket | null = null;
  let timer: unknown = null;
  let looking = false;
  let again = false;
  let lateLooks = 0;

  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    socket?.close();
    socket = null;
  }

  function poll() {
    if (stopped || socket !== null || timer !== null) return;
    timer = deps.setTimer(() => {
      timer = null;
      void look();
    }, deps.pollMs);
  }

  /** Only a late detail is still to come, and the socket is done. */
  function lookLate() {
    socket?.close();
    socket = null;
    again = false;
    // No timer runs here: one is only set while no look runs.
    timer = deps.setTimer(() => {
      timer = null;
      void look();
    }, deps.lateMs);
  }

  /** One look at a time; a change meanwhile asks for one more. */
  async function look(): Promise<void> {
    if (stopped) return;
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    const result = await deps.read();
    looking = false;
    if (stopped) return;
    if (result.ok) {
      deps.onView(result.data);
      const settled = deps.settled(result.data);
      if (settled === 'nearly' && lateLooks < deps.lateLooks) {
        lateLooks += 1;
        lookLate();
        return;
      }
      if (settled !== 'open') {
        stop();
        return;
      }
    } else if (result.status === 404) {
      deps.onMissing();
      stop();
      return;
    }
    if (again) {
      again = false;
      void look();
      return;
    }
    poll();
  }

  try {
    socket = deps.open({
      message: (data) => {
        if (deps.isMessage(data)) void look();
      },
      closed: () => {
        socket = null;
        // The socket ends with the view settled, or early: then the page looks itself.
        if (!looking) poll();
      },
    });
  } catch {
    socket = null;
  }
  void look();
  return stop;
}

/** The browser's WebSocket as the socket of an order or a membership. */
export function browserSocket(url: string) {
  return (events: SocketEvents): OrderSocket => {
    const socket = new WebSocket(url);
    socket.addEventListener('message', (event) => events.message(event.data));
    socket.addEventListener('close', (event) => events.closed(event.code));
    return {
      close: () => {
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close(1000);
        }
      },
    };
  };
}
