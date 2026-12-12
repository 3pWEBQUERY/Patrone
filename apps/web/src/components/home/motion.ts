'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';

/**
 * The movement of the start page, as the template's script has it: reveals
 * while scrolling, a number counting up, the reduced-motion and pointer
 * preferences. Every effect stands still for people who ask for less motion.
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
const fine = mediaQuery('(hover: hover) and (pointer: fine)');

/** The person asks for less motion; on the server, as if they did. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(reduce.subscribe, reduce.snapshot, () => true);
}

/** A mouse or trackpad that hovers; false on the server and on touch screens. */
export function useFinePointer(): boolean {
  return useSyncExternalStore(fine.subscribe, fine.snapshot, () => false);
}

/** useLayoutEffect in the browser, nothing on the server. */
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Lets the elements with `data-reveal` inside the root appear once they
 * scroll into view: the root gets `motionClass`, each element `inClass`.
 * Without IntersectionObserver or with reduced motion everything simply shows.
 */
export function useReveal(
  root: RefObject<HTMLElement | null>,
  motionClass: string,
  inClass: string,
): void {
  const reduced = useReducedMotion();
  useBrowserLayoutEffect(() => {
    const element = root.current;
    if (element === null || reduced || !('IntersectionObserver' in window)) return;
    element.classList.add(motionClass);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add(inClass);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.18, rootMargin: '0px 0px -6% 0px' },
    );
    const watch = (target: Element) => {
      if (!target.classList.contains(inClass)) observer.observe(target);
    };
    element.querySelectorAll('[data-reveal]').forEach(watch);
    // Parts that appear later (a dialog's content does not reveal) are watched too.
    const added = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches('[data-reveal]')) watch(node);
          node.querySelectorAll('[data-reveal]').forEach(watch);
        });
      }
    });
    added.observe(element, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      added.disconnect();
      element.classList.remove(motionClass);
      element.querySelectorAll(`.${inClass}`).forEach((target) => target.classList.remove(inClass));
    };
  }, [root, motionClass, inClass, reduced]);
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

/** Calls back once per frame while the page scrolls or resizes, and once at the start. */
export function useScrollFrame(onFrame: () => void): void {
  const latest = useRef(onFrame);
  useEffect(() => {
    latest.current = onFrame;
  });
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
    run();
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
}
