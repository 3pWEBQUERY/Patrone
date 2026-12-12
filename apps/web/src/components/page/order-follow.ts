import { isFinalOrderStatus } from '@aera/domain';
import type { ApiResult } from '../../auth/api';
import { orderMessage, type OrderView } from './purchase';

/**
 * Follows an order on the buyer's open page until it is paid, failed or
 * expired (M-10). The socket only says that something changed; what the page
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
  /** The socket closed, for whatever reason. */
  readonly closed: () => void;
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
  let stopped = false;
  let socket: OrderSocket | null = null;
  let timer: unknown = null;
  let looking = false;
  let again = false;
  let receiptLooks = 0;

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

  /** The order is paid; only its receipt number is still to come, and the socket is done. */
  function lookForReceipt() {
    socket?.close();
    socket = null;
    again = false;
    // No timer runs here: one is only set while no look runs.
    timer = deps.setTimer(() => {
      timer = null;
      void look();
    }, deps.receiptMs);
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
      deps.onOrder(result.data);
      if (isFinalOrderStatus(result.data.status)) {
        const numbered = result.data.status !== 'paid' || result.data.receiptNumber !== null;
        if (!numbered && receiptLooks < deps.receiptLooks) {
          receiptLooks += 1;
          lookForReceipt();
          return;
        }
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
        if (orderMessage(data) !== null) void look();
      },
      closed: () => {
        socket = null;
        // The socket ends with the order, or early: then the page looks itself.
        if (!looking) poll();
      },
    });
  } catch {
    socket = null;
  }
  void look();
  return stop;
}

/** The browser's WebSocket as an order socket. */
export function browserSocket(url: string) {
  return (events: SocketEvents): OrderSocket => {
    const socket = new WebSocket(url);
    socket.addEventListener('message', (event) => events.message(event.data));
    socket.addEventListener('close', () => events.closed());
    return {
      close: () => {
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close(1000);
        }
      },
    };
  };
}
