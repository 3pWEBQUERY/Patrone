/**
 * How far a scene of the start page has been scrolled, as a number from 0 to
 * 1. Plain sums on what `getBoundingClientRect` returns, so they can be tested
 * without a browser.
 */

export interface Box {
  readonly top: number;
  readonly height: number;
}

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * A pinned scene: a tall box whose stage sticks to the top of the window.
 * 0 while the box's top has not reached the window's top, 1 once the box's
 * bottom reaches the window's bottom. A box no taller than the window is not
 * pinned and stays at 0.
 */
export function pinProgress(box: Box, viewport: number): number {
  const distance = box.height - viewport;
  if (distance <= 0) return 0;
  return clamp01(-box.top / distance);
}

/**
 * A box crossing the window: 0 while its top is below `from` (a share of the
 * window's height, counted from the top), 1 once it has risen to `to`.
 */
export function crossProgress(box: Box, viewport: number, from: number, to: number): number {
  const span = (from - to) * viewport;
  if (span <= 0) return 0;
  return clamp01((from * viewport - box.top) / span);
}

/** Slow at both ends (cubic). */
export function easeInOut(t: number): number {
  const k = clamp01(t);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

/** The share of `value` between `start` and `end`, kept within 0 and 1. */
export function between(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  return clamp01((value - start) / (end - start));
}
