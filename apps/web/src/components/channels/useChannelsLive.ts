'use client';

import { useEffect, useRef } from 'react';
import { followLive, liveUrl } from '../inbox/model';
import { browserSocket } from '../page/order-follow';
import { channelPaths, channelSocketMessage, type ChannelFrame } from './model';

/** Waits before the socket opens again after it ended early, growing to the last. */
const RETRY_MS: readonly number[] = [1_000, 3_000, 10_000, 30_000];
/** Without a socket, the channel is read again this often. */
const POLL_MS = 30_000;

/**
 * Hears a page's channels while they are open (F-98 point 1): `onFrame` for
 * a message that was written, edited or deleted, or with `null` when
 * everything may be stale. Off hears nothing.
 */
export function useChannelsLive(
  creatorId: string,
  on: boolean,
  onFrame: (frame: ChannelFrame | null) => void,
): void {
  const heard = useRef(onFrame);
  useEffect(() => {
    heard.current = onFrame;
  });
  useEffect(() => {
    if (!on) return;
    return followLive<ChannelFrame>({
      open: (events) =>
        browserSocket(liveUrl(window.location.href, channelPaths.live(creatorId)))(events),
      parse: channelSocketMessage,
      onFrame: (frame) => heard.current(frame),
      // Signed out meanwhile: what the page reads next tells the viewer.
      onGone: () => heard.current(null),
      retryMs: RETRY_MS,
      pollMs: POLL_MS,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (timer) => window.clearTimeout(timer as number),
    });
  }, [creatorId, on]);
}
