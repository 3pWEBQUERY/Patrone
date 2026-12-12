import { isFinalOrderStatus, type OrderStatus, type SubscriptionStatus } from '@aera/domain';

/** What the buyer's page hears over its socket (M-10). */
export interface OrderMessage {
  readonly type: 'order';
  readonly status: OrderStatus;
}

/** What the page of a fan who joins hears over its socket (section 20). */
export interface MembershipMessage {
  readonly type: 'membership';
  readonly status: SubscriptionStatus;
}

/** The status is final, or the socket has stood its time. */
export const CLOSE_DONE = 1000;
/** The order or membership can no longer be read by this browser. */
export const CLOSE_GONE = 4404;
/** The server could not look at it. */
export const CLOSE_FAILED = 1011;

/** One socket that follows an order or a membership. */
export interface Follower<M extends { readonly type: string; readonly status: string }> {
  /** The status as its buyer or member may see it; null once they may not. */
  read(): Promise<M['status'] | null>;
  send(message: M): void;
  /** Keeps the socket alive through proxies. */
  ping(): void;
  close(code: number): void;
  /** Hears the worker's word about it (ChangeEvents.listen). */
  listen(onChange: () => void): Promise<() => void>;
  /** Between two looks without word from the worker. */
  readonly recheckMs: number;
  /** The socket closes after this long, whatever happens. */
  readonly lifetimeMs: number;
  onListenFailed(error: unknown): void;
  onReadFailed(error: unknown): void;
}

export type OrderFollower = Follower<OrderMessage>;

export interface FollowedOrder {
  /** Settles once it was first looked at. */
  readonly started: Promise<void>;
  /** For a socket closed from the other side: stops looking and listening. */
  release(): void;
}

/**
 * Follows one order or membership for one socket: says its status at once
 * and whenever it changes, looks again every `recheckMs` (Redis keeps no
 * message that nobody heard), and closes once the status is final, can no
 * longer be read, or the socket has stood `lifetimeMs`. Looks never overlap.
 */
export function follow<M extends { readonly type: string; readonly status: string }>(
  f: Follower<M>,
  message: (status: M['status']) => M,
  isFinal: (status: M['status']) => boolean,
): FollowedOrder {
  let sent: M['status'] | null = null;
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
          f.send(message(status));
        }
        if (isFinal(status)) finish(CLOSE_DONE);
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

/** Follows an order until it is final (section 19). */
export function followOrder(f: OrderFollower): FollowedOrder {
  return follow<OrderMessage>(f, (status) => ({ type: 'order', status }), isFinalOrderStatus);
}

/**
 * Follows a membership while it waits for its first payment: it is final
 * once paid (or the first payment never came).
 */
export function followMembership(f: Follower<MembershipMessage>): FollowedOrder {
  return follow<MembershipMessage>(
    f,
    (status) => ({ type: 'membership', status }),
    (status) => status !== 'incomplete',
  );
}
