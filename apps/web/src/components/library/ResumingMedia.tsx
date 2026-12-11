'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import { callApi } from '../../auth/api';
import { positionPath, spotOf, type PositionView } from './model';

export interface ResumingMediaProps {
  readonly kind: 'audio' | 'video';
  readonly src: string;
  readonly label: string;
  readonly className?: string | undefined;
  readonly creatorId: string;
  readonly postId: string;
  readonly mediaId: string;
  /** A signed-in visitor's token; without one the player keeps no spot. */
  readonly csrfToken?: string | undefined;
}

/**
 * Audio or video of a post that picks up where the person stopped (PRD F-4,
 * F-50): on the first play it asks for the saved spot and jumps there, then
 * saves the spot every few seconds while it plays and whenever it stops. A
 * spot that cannot be saved is tried again with the next one; playback never
 * waits for it.
 */
export function ResumingMedia(props: ResumingMediaProps) {
  const { kind, src, label, className, creatorId, postId, mediaId, csrfToken } = props;
  const element = useRef<HTMLAudioElement & HTMLVideoElement>(null);
  /** What the API said on the first play; null until then or if it could not say. */
  const known = useRef<PositionView | null>(null);
  const asked = useRef<Promise<void> | null>(null);
  const timer = useRef<number | null>(null);
  const saved = useRef<number | null>(null);
  /** The person moved the playhead themselves: the saved spot no longer counts. */
  const byHand = useRef(false);
  const path = positionPath({ creatorId, postId, mediaId });

  const stop = () => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
  };

  async function load() {
    const result = await callApi<PositionView>(path);
    if (!result.ok) return;
    known.current = result.data;
    const media = element.current;
    const at = result.data.resumeAtMs / 1000;
    // Forward only, and only where the person has not moved the playhead.
    if (media !== null && !byHand.current && media.currentTime < at) media.currentTime = at;
  }

  async function save() {
    const media = element.current;
    if (csrfToken === undefined || media === null || known.current === null) return;
    const spot = spotOf(media.currentTime, known.current.durationMs);
    if (spot === saved.current) return;
    saved.current = spot;
    const result = await callApi(path, {
      method: 'PUT',
      body: { positionMs: spot },
      csrfToken,
    });
    if (!result.ok) saved.current = null;
  }

  function played() {
    asked.current ??= load();
    void asked.current.then(() => {
      const media = element.current;
      if (media === null || media.paused || known.current === null) return;
      stop();
      timer.current = window.setInterval(() => void save(), known.current.saveEveryMs);
    });
  }

  function stopped() {
    stop();
    void save();
  }

  // Play pressed before this script ran, on a slow line: React saw no event.
  const caughtUp = useEffectEvent(() => {
    const media = element.current;
    if (media !== null && !media.paused) played();
  });

  useEffect(() => stop, []);
  useEffect(() => caughtUp(), []);

  if (csrfToken === undefined) {
    return kind === 'video' ? (
      <video className={className} controls preload="metadata" src={src} aria-label={label} />
    ) : (
      <audio className={className} controls preload="none" src={src} aria-label={label} />
    );
  }

  const handlers = {
    onPlay: played,
    onPause: stopped,
    onEnded: stopped,
    onSeeking: () => {
      byHand.current = true;
    },
  };
  return kind === 'video' ? (
    <video
      ref={element}
      className={className}
      controls
      preload="metadata"
      src={src}
      aria-label={label}
      {...handlers}
    />
  ) : (
    <audio
      ref={element}
      className={className}
      controls
      preload="none"
      src={src}
      aria-label={label}
      {...handlers}
    />
  );
}
