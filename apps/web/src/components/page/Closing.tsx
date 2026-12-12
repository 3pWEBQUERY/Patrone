'use client';

import { createContext, useContext } from 'react';

/**
 * The page runs out (section 20a; F-13, F-69): only its members and team
 * still see it, and nothing on it can be joined, bought or tipped any more.
 * The API refuses all of it as well; the buttons go so that nobody tries.
 */
export const PageClosingContext = createContext(false);

export function usePageClosing(): boolean {
  return useContext(PageClosingContext);
}
