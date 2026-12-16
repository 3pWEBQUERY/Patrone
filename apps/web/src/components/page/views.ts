'use client';

import { POST_VIEWS_PER_REPORT } from '@aera/domain';
import { useEffect, useRef, type RefObject } from 'react';
import type { FanPostsSource } from './PostCards';

/**
 * Reports the posts a visitor was shown (F-72, V-8). A card counts once it
 * is half on screen, or fills half the screen, and only once per visit,
 * with what it showed then: a preview stays a preview when the post opens
 * after a purchase. The server decides whether it counts (not for the team,
 * not for programs) and never counts a whole view for someone without
 * access. Nothing is stored in the browser.
 */

export function viewsPath(address: string): string {
  return `/v1/pages/${encodeURIComponent(address)}/views`;
}

/** How long views wait to go out together. */
export const VIEW_FLUSH_MS = 1500;

/** Whether a card is shown enough to count: half of it, or half of the screen. */
export function shownEnough(ratio: number, visibleHeight: number, screenHeight: number): boolean {
  return ratio >= 0.5 || (screenHeight > 0 && visibleHeight >= screenHeight / 2);
}

/** A post shown, and whether its card showed only the preview then. */
export interface ShownPost {
  readonly id: string;
  readonly preview: boolean;
}

/** The posts shown on this visit, each once, sent in batches the API takes. */
export class ViewQueue {
  private readonly seen = new Set<string>();
  private pending: ShownPost[] = [];

  constructor(
    private readonly send: (posts: ShownPost[]) => void,
    private readonly batch: number = POST_VIEWS_PER_REPORT,
  ) {}

  /** Notes a post as shown; true the first time on this visit. */
  add(post: ShownPost): boolean {
    if (this.seen.has(post.id)) return false;
    this.seen.add(post.id);
    this.pending.push(post);
    return true;
  }

  /** Sends what waits. */
  flush(): void {
    while (this.pending.length > 0) this.send(this.pending.splice(0, this.batch));
  }
}

/** Sends one report; a lost report is a lost count, nothing more. */
function sendViews(address: string, csrfToken: string | undefined, posts: ShownPost[]): void {
  void fetch(viewsPath(address), {
    method: 'POST',
    credentials: 'same-origin',
    // The last report still goes out when the visitor leaves.
    keepalive: true,
    headers: {
      'content-type': 'application/json',
      ...(csrfToken === undefined ? {} : { 'x-csrf-token': csrfToken }),
    },
    body: JSON.stringify({ posts }),
  }).catch(() => undefined);
}

/**
 * Watches the cards (`article[data-post]`) in `list` and reports them as
 * they are shown. Off in «Ansehen als», which is the team's preview.
 */
export function useViewReports(
  list: RefObject<HTMLElement | null>,
  source: FanPostsSource,
  postIds: readonly string[],
): void {
  const { address, csrfToken } = source;
  const on = source.as === undefined;
  const observer = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (!on || typeof IntersectionObserver === 'undefined') return;
    const queue = new ViewQueue((posts) => sendViews(address, csrfToken, posts));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      queue.flush();
    };
    const watching = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const shown = shownEnough(
            entry.intersectionRatio,
            entry.intersectionRect.height,
            window.innerHeight,
          );
          const card = entry.target instanceof HTMLElement ? entry.target : null;
          const id = card?.dataset.post;
          if (!shown || card === null || id === undefined) continue;
          watching.unobserve(card);
          const preview = card.dataset.preview === 'true';
          if (queue.add({ id, preview }) && timer === null) {
            timer = setTimeout(flush, VIEW_FLUSH_MS);
          }
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    observer.current = watching;
    const leaving = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', leaving);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', leaving);
      window.removeEventListener('pagehide', flush);
      watching.disconnect();
      observer.current = null;
      flush();
    };
  }, [on, address, csrfToken]);

  // New cards (more posts, a search) are watched as they appear.
  useEffect(() => {
    const watching = observer.current;
    const element = list.current;
    if (watching === null || element === null) return;
    for (const card of element.querySelectorAll('article[data-post]')) watching.observe(card);
  }, [list, postIds, on, address, csrfToken]);
}
