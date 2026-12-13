import type { StreamAlertCursor, StreamAlertRow } from '@aera/db';
import type { StreamAlertShown } from '@aera/domain';
import type { StreamAlertEvent } from '@aera/payments';

/**
 * One open browser source of a page (section 25, F-74): it hears that its
 * page has a new alert, reads it through the database, and gets what to
 * show, never a name. The source opens with its link; every look asks the
 * access check again whether that link still holds.
 */
export type StreamSourceMessage =
  /** The source is heard from now on; alerts follow. */
  | { readonly type: 'ready' }
  /** Show this alert, after the ones before it. */
  | {
      readonly type: 'alert';
      readonly id: string;
      readonly test: boolean;
      readonly createdAt: string;
      readonly shown: StreamAlertShown;
    }
  /** The settings changed: load the look again. */
  | { readonly type: 'settings' };

/** The socket has stood its time; the source opens a new one. */
export const CLOSE_DONE = 1000;
/** The first message was not a hello, or none came in time. */
export const CLOSE_BAD_HELLO = 4400;
/** The link no longer holds: renewed, page locked, area «Stream» off. */
export const CLOSE_GONE = 4404;
/** The server could not listen or look. */
export const CLOSE_FAILED = 1011;

/**
 * How far back each look reads again past the last alert read: two workers
 * can commit alerts a moment out of the order of their times. An alert read
 * before is not sent twice.
 */
export const STREAM_LOOKBACK_MS = 10_000;

export interface StreamFollower {
  /** Hears the events of the page (StreamAlertEvents.listen). */
  listen(onEvent: (event: StreamAlertEvent) => void): Promise<() => void>;
  /** Whether the link still holds (`streamAlertSource`, same link). */
  stillValid(): Promise<boolean>;
  /** The page's alerts after `from`, oldest first; at most `pageSize`. */
  read(from: Date | StreamAlertCursor): Promise<readonly StreamAlertRow[]>;
  /** What the source shows of these alerts, in their order; the rest is left out. */
  show(
    alerts: readonly StreamAlertRow[],
  ): Promise<readonly { readonly alert: StreamAlertRow; readonly shown: StreamAlertShown }[]>;
  send(message: StreamSourceMessage): void;
  ping(): void;
  close(code: number): void;
  /** The first alerts: those since the replay, or those after the last one the source showed. */
  readonly start: Date | StreamAlertCursor;
  readonly pageSize: number;
  readonly recheckMs: number;
  readonly lifetimeMs: number;
  onFailed(error: unknown): void;
}

export interface FollowedSource {
  /** Settles once the source is heard and has its first alerts, or the socket closed. */
  readonly started: Promise<void>;
  /** For a socket closed from the other side: stops listening and looking. */
  release(): void;
}

const timeOf = (from: Date | StreamAlertCursor) =>
  from instanceof Date ? from.getTime() : from.createdAt.getTime();

/**
 * Follows the alerts of one page for one source: says `ready` once heard,
 * sends the alerts since `start`, then each new one in order. A changed
 * link closes the source unless it still holds; changed settings tell it
 * to load its look again. Every `recheckMs` it pings, asks again and reads
 * what it may have missed; after `lifetimeMs` it closes.
 */
export function followStreamAlerts(f: StreamFollower): FollowedSource {
  let closed = false;
  let stop: (() => void) | null = null;
  let queue: Promise<void> = Promise.resolve();
  /** The last alert read, shown or not. */
  let high: StreamAlertCursor | null = null;
  /** Alerts read within the lookback, by id. */
  const seen = new Map<string, number>();

  const heartbeat = setInterval(() => {
    f.ping();
    enqueue(async () => {
      if (await gone()) return;
      await pull();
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
  async function gone(): Promise<boolean> {
    if (await f.stillValid()) return false;
    finish(CLOSE_GONE);
    return true;
  }

  /** Where a look begins: a little before the last alert read, never before the start. */
  function lookFrom(): Date | StreamAlertCursor {
    if (high === null) return f.start;
    const back = high.createdAt.getTime() - STREAM_LOOKBACK_MS;
    return back > timeOf(f.start) ? new Date(back) : f.start;
  }

  /** Reads every alert past the last look and sends those the source shows. */
  async function pull(): Promise<void> {
    let from = lookFrom();
    for (;;) {
      const rows = await f.read(from);
      const fresh = rows.filter((row) => !seen.has(row.id));
      for (const row of fresh) seen.set(row.id, row.createdAt.getTime());
      const last = rows.at(-1);
      if (last !== undefined && (high === null || timeOf(last) >= high.createdAt.getTime())) {
        high = { createdAt: last.createdAt, id: last.id };
      }
      const shown = fresh.length === 0 ? [] : await f.show(fresh);
      if (closed) return;
      for (const { alert, shown: what } of shown) {
        f.send({
          type: 'alert',
          id: alert.id,
          test: alert.test,
          createdAt: alert.createdAt.toISOString(),
          shown: what,
        });
      }
      if (last === undefined || rows.length < f.pageSize) break;
      from = { createdAt: last.createdAt, id: last.id };
    }
    forget();
  }
  /** Keeps only the ids a later look can read again. */
  function forget(): void {
    if (high === null) return;
    const before = high.createdAt.getTime() - STREAM_LOOKBACK_MS;
    for (const [id, at] of seen) if (at < before) seen.delete(id);
  }

  function heard(event: StreamAlertEvent): void {
    enqueue(async () => {
      if (await gone()) return;
      if (event.type === 'raised') await pull();
      else if (event.change === 'settings') f.send({ type: 'settings' });
    });
  }

  const started = (async () => {
    try {
      const stopListening = await f.listen(heard);
      if (closed) {
        stopListening();
        return;
      }
      stop = stopListening;
      if (!(await f.stillValid())) {
        finish(CLOSE_GONE);
        return;
      }
      if (closed) return;
      f.send({ type: 'ready' });
    } catch (error) {
      f.onFailed(error);
      finish(CLOSE_FAILED);
      return;
    }
    enqueue(pull);
    await queue;
  })();
  return { started, release };
}

/** The hello of a source: its link's token and the last alert it showed. */
export interface StreamHello {
  readonly token: string;
  readonly after: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The hello in the first message, or null for anything else. */
export function parseStreamHello(message: string): StreamHello | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { type, token, after } = value as Record<string, unknown>;
  if (type !== 'hello' || typeof token !== 'string' || token.length > 64) return null;
  if (after === undefined || after === null) return { token, after: null };
  if (typeof after !== 'string' || !UUID.test(after)) return null;
  return { token, after };
}
