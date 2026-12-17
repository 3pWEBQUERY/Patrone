'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaveState } from '@aera/ui';
import type { ApiResult } from '../auth/api';

/**
 * Saving with its state next to the wordmark (F-32): «Speichert …» while a
 * request runs; on a failure that may pass (no connection, the server busy
 * or failing) «Nicht gespeichert. Wir versuchen es erneut.» and the same
 * request again; after three failed attempts «Nicht gespeichert. Prüfe deine
 * Verbindung.» with «Erneut versuchen». A refusal of the content (a
 * validation error and the like) is told where it happened and not repeated.
 */

/** Attempts of one save before it waits for the person. */
export const SAVE_ATTEMPTS = 3;
/** Waits before the second and the third attempt. */
export const SAVE_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000];
/** How long «Gespeichert» stays, as in the template. */
export const SAVED_VISIBLE_MS = 2_200;

/** A failure that may pass if the same request is sent again. */
export function isTransient(result: ApiResult<unknown>): boolean {
  if (result.ok) return false;
  return (
    result.status === 0 || result.status === 408 || result.status === 429 || result.status >= 500
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs the request, and again after a transient failure, up to SAVE_ATTEMPTS times. */
export async function withRetries<T>(
  job: () => Promise<ApiResult<T>>,
  onRetrying: () => void,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<ApiResult<T>> {
  let result = await job();
  for (let attempt = 1; attempt < SAVE_ATTEMPTS && isTransient(result); attempt += 1) {
    onRetrying();
    await wait(SAVE_RETRY_DELAYS_MS[attempt - 1] ?? 0);
    result = await job();
  }
  return result;
}

export interface TrackOptions {
  /**
   * Saves on its own (typing that rests, a field left): repeated after a
   * transient failure. Under this key the last failure waits for «Erneut
   * versuchen»; a later save under the same key that goes through clears it.
   */
  readonly autosave?: { readonly key: string; readonly retry: () => void };
}

/** The state of all saves of a view; plain, so that it can be tested without a browser. */
export class SaveTracker {
  private current: SaveState = 'idle';
  private readonly failed = new Map<string, () => void>();
  private running = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly onChange: (state: SaveState) => void,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  get state(): SaveState {
    return this.current;
  }

  private set(state: SaveState) {
    clearTimeout(this.timer);
    this.current = state;
    this.onChange(state);
  }

  /** What shows once no request runs. */
  private settle(saved: boolean) {
    if (this.running > 0) return this.set('saving');
    if (this.failed.size > 0) return this.set('failed');
    if (!saved) return this.set('idle');
    this.set('saved');
    this.timer = setTimeout(() => this.set('idle'), SAVED_VISIBLE_MS);
  }

  async track<T>(
    job: () => Promise<ApiResult<T>>,
    options: TrackOptions = {},
  ): Promise<ApiResult<T>> {
    this.running += 1;
    this.set('saving');
    const { autosave } = options;
    const result =
      autosave === undefined
        ? await job()
        : await withRetries(job, () => this.set('error'), this.wait);
    this.running -= 1;
    if (autosave !== undefined) {
      if (isTransient(result)) this.failed.set(autosave.key, autosave.retry);
      else this.failed.delete(autosave.key);
    }
    this.settle(result.ok);
    return result;
  }

  /** «Erneut versuchen»: every save that waits runs again. */
  retry(): void {
    const waiting = [...this.failed.values()];
    this.failed.clear();
    this.settle(false);
    for (const again of waiting) again();
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}

/** The tracker of a view, with its state for <SaveStatus>. */
export function useSaving(): {
  readonly state: SaveState;
  /** When the last save of this visit went through («Zuletzt gespeichert»). */
  readonly savedAt: Date | null;
  readonly track: SaveTracker['track'];
  readonly retry: () => void;
} {
  const [state, setState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const tracker = useRef<SaveTracker | null>(null);
  tracker.current ??= new SaveTracker((next) => {
    setState(next);
    if (next === 'saved') setSavedAt(new Date());
  });
  useEffect(() => () => tracker.current?.dispose(), []);
  const track = useCallback<SaveTracker['track']>(
    (job, options) => (tracker.current as SaveTracker).track(job, options),
    [],
  );
  const retry = useCallback(() => tracker.current?.retry(), []);
  return { state, savedAt, track, retry };
}
