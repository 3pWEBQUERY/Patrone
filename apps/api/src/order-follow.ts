import { isFinalOrderStatus, type OrderStatus } from '@aera/domain';

/** What the buyer's page hears over its socket (M-10). */
export interface OrderMessage {
  readonly type: 'order';
  readonly status: OrderStatus;
}

/** The order is final, or the socket has stood its time. */
export const CLOSE_DONE = 1000;
/** The order can no longer be read by this browser. */
export const CLOSE_GONE = 4404;
/** The server could not look at the order. */
export const CLOSE_FAILED = 1011;

export interface OrderFollower {
  /** The order's status as its buyer may see it; null once the buyer may not. */
  read(): Promise<OrderStatus | null>;
  send(message: OrderMessage): void;
  /** Keeps the socket alive through proxies. */
  ping(): void;
  close(code: number): void;
  /** Hears the worker's word about the order (OrderEvents.listen). */
  listen(onChange: () => void): Promise<() => void>;
  /** Between two looks without word from the worker. */
  readonly recheckMs: number;
  /** The socket closes after this long, whatever the order does. */
  readonly lifetimeMs: number;
  onListenFailed(error: unknown): void;
  onReadFailed(error: unknown): void;
}

export interface FollowedOrder {
  /** Settles once the order was first looked at. */
  readonly started: Promise<void>;
  /** For a socket closed from the other side: stops looking and listening. */
  release(): void;
}

/**
 * Follows one order for one socket: says its status at once and whenever it
 * changes, looks again every `recheckMs` (Redis keeps no message that nobody
 * heard), and closes once the order is final, can no longer be read, or the
 * socket has stood `lifetimeMs`. Looks never overlap.
 */
export function followOrder(f: OrderFollower): FollowedOrder {
  let sent: OrderStatus | null = null;
  let closed = false;
  let stop: (() => void) | null = null;
  let looking: Promise<void> = Promise.resolve();

  const heartbeat = setInterval(() => {
    f.ping();
    look();
  }, f.recheckMs);
  const deadline = setTimeout(() => finish(CLOSE_DONE), f.lifetimeMs);

  function release(): void {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(deadline);
    stop?.();
  }
  function finish(code: number): void {
    if (closed) return;
    release();
    f.close(code);
  }
  function look(): Promise<void> {
    looking = looking
      .then(async () => {
        if (closed) return;
        const status = await f.read();
        if (closed) return;
        if (status === null) return finish(CLOSE_GONE);
        if (status !== sent) {
          sent = status;
          f.send({ type: 'order', status });
        }
        if (isFinalOrderStatus(status)) finish(CLOSE_DONE);
      })
      .catch((error: unknown) => {
        f.onReadFailed(error);
        finish(CLOSE_FAILED);
      });
    return looking;
  }

  const started = (async () => {
    try {
      const stopListening = await f.listen(() => void look());
      if (closed) stopListening();
      else stop = stopListening;
    } catch (error) {
      f.onListenFailed(error);
    }
    await look();
  })();
  return { started, release };
}
