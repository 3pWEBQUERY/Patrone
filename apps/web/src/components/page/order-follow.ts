import { isFinalOrderStatus } from '@aera/domain';
import type { ApiResult } from '../../auth/api';
import { orderMessage, type OrderView } from './purchase';

/**
 * Follows an order on the buyer's open page until it is paid, failed or
 * expired (M-10). The socket only says that something changed; what the page
 * shows comes from the order itself (GET), through the one access check.
 * Without the socket (closed early, refused, not reachable), the page looks
 * again on its own every `pollMs`.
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
