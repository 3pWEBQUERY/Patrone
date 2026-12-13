'use client';

import { useEffect, useState } from 'react';

/** How often the hours left on a deadline are counted again (template: «Noch N Std.»). */
export const NOW_EVERY_MS = 60_000;

/** The time now, renewed every `everyMs` while the view is open. */
export function useNow(everyMs: number = NOW_EVERY_MS): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
