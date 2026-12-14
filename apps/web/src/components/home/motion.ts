'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * The movement of the start page: the reduced-motion preference, a number
 * counting up and a callback per scrolled frame. Every effect stands still
 * for people who ask for less motion.
 */

function mediaQuery(query: string) {
  return {
    subscribe(change: () => void) {
      const list = window.matchMedia(query);
      list.addEventListener('change', change);
      return () => list.removeEventListener('change', change);
    },
    snapshot: () => window.matchMedia(query).matches,
  };
}

const reduce = mediaQuery('(prefers-reduced-motion: reduce)');

/** The person asks for less motion; on the server, as if they did. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(reduce.subscribe, reduce.snapshot, () => true);
}

const never = () => () => {};

/** False on the server and while the page hydrates, true from then on. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}

const COUNT_MS = 280;

/** A number that counts to its new value in 280 ms, as the template's calculator does. */
export function useCountUp(value: number): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (reduced || start === value) {
      from.current = value;
      setShown(value);
      return;
    }
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - began) / COUNT_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      const current = Math.round(start + (value - start) * eased);
      from.current = current;
      setShown(current);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);
  return shown;
}

/**
 * Calls back once per frame while the page scrolls or resizes, once at the
 * start, and again whenever `again` changes (e.g. the motion preference).
 */
export function useScrollFrame(onFrame: () => void, again?: unknown): void {
  const latest = useRef(onFrame);
  useEffect(() => {
    latest.current = onFrame;
  });
  useEffect(() => {
    latest.current();
  }, [again]);
  useEffect(() => {
    let ticking = false;
    let frame = 0;
    const run = () => {
      ticking = false;
      latest.current();
    };
    const schedule = () => {
      if (ticking) return;
      ticking = true;
      frame = requestAnimationFrame(run);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
}
