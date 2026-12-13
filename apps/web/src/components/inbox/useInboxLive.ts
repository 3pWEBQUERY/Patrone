'use client';

import { useEffect, useRef } from 'react';
import { browserSocket } from '../page/order-follow';
import { followInbox, liveUrl, type InboxChange } from './model';

/** Waits before the socket opens again after it ended early, growing to the last. */
const RETRY_MS: readonly number[] = [1_000, 3_000, 10_000, 30_000];
/** Without a socket, the inbox is read again this often. */
const POLL_MS = 30_000;

/**
 * Hears an inbox while the view is open (F-73 point 10): `onChange` for a
 * conversation that changed, or with `null` when everything may be stale.
 * `path` is the socket's path on the API (`inboxPaths.teamLive` or
 * `inboxPaths.myLive`); null hears nothing.
 */
export function useInboxLive(
  path: string | null,
  onChange: (change: InboxChange) => void,
  onGone?: () => void,
): void {
  const changed = useRef(onChange);
  const gone = useRef(onGone);
  useEffect(() => {
    changed.current = onChange;
    gone.current = onGone;
  });
  useEffect(() => {
    if (path === null) return;
    return followInbox({
      open: (events) => browserSocket(liveUrl(window.location.href, path))(events),
      onChange: (change) => changed.current(change),
      onGone: () => gone.current?.(),
      retryMs: RETRY_MS,
      pollMs: POLL_MS,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (timer) => window.clearTimeout(timer as number),
    });
  }, [path]);
}
