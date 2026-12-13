import type { InboxChanged } from '@aera/email/inbox-events';

/**
 * One open page of the inbox (F-73 point 10): the team's inbox of a page,
 * or a fan's own conversations at every page. It hears which conversation
 * changed, never what is in it; it reads that afresh through the access
 * check.
 */
export type InboxMessage =
  /** The page is heard from now on: what it read before may be stale; read again. */
  | { readonly type: 'ready' }
  /** This conversation changed: a message, an answer, a read mark, a refund. */
  | { readonly type: 'conversation'; readonly creatorId: string; readonly conversationId: string };

/** The socket has stood its time; the page opens a new one. */
export const CLOSE_DONE = 1000;
/** The person may no longer hear this inbox (signed out, left the team). */
export const CLOSE_GONE = 4404;
/** The server could not listen or look. */
export const CLOSE_FAILED = 1011;

export interface InboxFollower {
  /** Hears every change on this side (InboxEvents.listen). */
  listen(onChange: (event: InboxChanged) => void): Promise<() => void>;
  /** Whether this person may hear of this conversation now (conversationAccess). */
  mayHear(event: InboxChanged): Promise<boolean>;
  /** Whether the socket may stay open: still signed in, still on the team. */
  stillOpen(): Promise<boolean>;
  send(message: InboxMessage): void;
  /** Keeps the socket alive through proxies. */
  ping(): void;
  close(code: number): void;
  /** Between two pings and two looks at `stillOpen`. */
  readonly recheckMs: number;
  /** The socket closes after this long, whatever happens. */
  readonly lifetimeMs: number;
  onFailed(error: unknown): void;
}

export interface FollowedInbox {
  /** Settles once the page is heard, or the socket closed. */
  readonly started: Promise<void>;
  /** For a socket closed from the other side: stops listening and looking. */
  release(): void;
}

/**
 * Follows one side of the inbox for one socket: says `ready` once it is
 * heard, then each conversation that changed and that the person may still
 * see, in the order heard. Every `recheckMs` it pings and asks whether the
 * socket may stay open; after `lifetimeMs` it closes. When it cannot
 * listen or look, it closes, and the page reads afresh when it opens again.
 */
export function followInbox(f: InboxFollower): FollowedInbox {
  let closed = false;
  let stop: (() => void) | null = null;
  let queue: Promise<void> = Promise.resolve();

  const heartbeat = setInterval(() => {
    f.ping();
    enqueue(async () => {
      if (!(await f.stillOpen())) finish(CLOSE_GONE);
    });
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
  /** One look at a time, in the order heard. */
  function enqueue(work: () => Promise<void>): void {
    queue = queue
      .then(async () => {
        if (!closed) await work();
      })
      .catch((error: unknown) => {
        f.onFailed(error);
        finish(CLOSE_FAILED);
      });
  }

  const started = (async () => {
    try {
      const stopListening = await f.listen((event) =>
        enqueue(async () => {
          if (!(await f.mayHear(event)) || closed) return;
          f.send({
            type: 'conversation',
            creatorId: event.creatorId,
            conversationId: event.conversationId,
          });
        }),
      );
      if (closed) {
        stopListening();
        return;
      }
      stop = stopListening;
      f.send({ type: 'ready' });
    } catch (error) {
      f.onFailed(error);
      finish(CLOSE_FAILED);
    }
  })();
  return { started, release };
}
