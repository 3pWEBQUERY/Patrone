'use client';

import {
  browserStorage,
  DEVICE_WATCHLIST_KEY,
  readDeviceWatchlist,
  writeDeviceWatchlist,
} from './model';

/**
 * The watch list kept on this device (F-29: without an account), as a store
 * that React reads with useSyncExternalStore: the server renders it empty,
 * the browser fills it, and other tabs of the same browser stay in step.
 */

const NONE: readonly string[] = Object.freeze([]);
let cache: readonly string[] | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== DEVICE_WATCHLIST_KEY) return;
  cache = null;
  emit();
}

export const deviceWatchlist = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (listeners.size === 1) window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) window.removeEventListener('storage', onStorage);
    };
  },
  snapshot(): readonly string[] {
    cache ??= Object.freeze(readDeviceWatchlist(browserStorage()));
    return cache;
  },
  serverSnapshot(): readonly string[] {
    return NONE;
  },
  /** Keeps the list; false where the browser refuses (it then lasts for this visit). */
  write(ids: readonly string[]): boolean {
    const stored = writeDeviceWatchlist(browserStorage(), ids);
    cache = Object.freeze([...ids]);
    emit();
    return stored;
  },
};
