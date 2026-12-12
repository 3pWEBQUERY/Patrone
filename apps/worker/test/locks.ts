import type { ActionLocks } from '@aera/email';

/**
 * The API's locks in memory, for tests whose subject holds no membership
 * at the same time as anyone else: one holder per key, notes by key.
 */
export function memoryLocks(): ActionLocks & { readonly held: Set<string> } {
  const held = new Set<string>();
  const notes = new Map<string, string>();
  return {
    held,
    async hold(key, _seconds, work) {
      if (held.has(key)) return { held: false };
      held.add(key);
      try {
        return { held: true, value: await work() };
      } finally {
        held.delete(key);
      }
    },
    async note(key, value) {
      notes.set(key, value);
    },
    async take(key, value) {
      if (notes.get(key) !== value) return false;
      notes.delete(key);
      return true;
    },
  };
}
