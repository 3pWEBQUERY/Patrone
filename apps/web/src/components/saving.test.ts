import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveState } from '@aera/ui';
import type { ApiResult } from '../auth/api';
import {
  isTransient,
  SAVE_RETRY_DELAYS_MS,
  SAVED_VISIBLE_MS,
  SaveTracker,
  withRetries,
} from './saving';

const ok: ApiResult<string> = { ok: true, status: 200, data: 'gespeichert' };
const offline: ApiResult<string> = { ok: false, status: 0, code: 'network' };
const busy: ApiResult<string> = { ok: false, status: 503, code: 'unknown' };
const refused: ApiResult<string> = { ok: false, status: 422, code: 'name_too_long' };

/** A request that answers with these results, one per call. */
function answers(...results: ApiResult<string>[]) {
  const job = vi.fn(async () => results.shift() ?? ok);
  return job;
}

const noWait = async () => undefined;

describe('which failures pass (F-32)', () => {
  it('tries again without a connection, when the server is busy or failing', () => {
    expect(isTransient(offline)).toBe(true);
    expect(isTransient(busy)).toBe(true);
    expect(isTransient({ ok: false, status: 429, code: 'rate_limited' })).toBe(true);
    expect(isTransient({ ok: false, status: 408, code: 'unknown' })).toBe(true);
    expect(isTransient(refused)).toBe(false);
    expect(isTransient({ ok: false, status: 409, code: 'address_taken' })).toBe(false);
    expect(isTransient(ok)).toBe(false);
  });

  it('sends the same request up to three times, waiting 2 and then 5 seconds', async () => {
    const waits: number[] = [];
    const retrying = vi.fn();
    const job = answers(offline, busy, ok);
    expect(await withRetries(job, retrying, async (ms) => void waits.push(ms))).toBe(ok);
    expect(job).toHaveBeenCalledTimes(3);
    expect(retrying).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([...SAVE_RETRY_DELAYS_MS]);

    const lost = answers(offline, offline, offline, ok);
    expect(await withRetries(lost, retrying, noWait)).toBe(offline);
    expect(lost).toHaveBeenCalledTimes(3);
  });

  it('never repeats a refusal', async () => {
    const job = answers(refused, ok);
    expect(await withRetries(job, () => undefined, noWait)).toBe(refused);
    expect(job).toHaveBeenCalledOnce();
  });
});

describe('the state next to the wordmark', () => {
  let states: SaveState[];
  let tracker: SaveTracker;
  beforeEach(() => {
    vi.useFakeTimers();
    states = [];
    tracker = new SaveTracker((state) => states.push(state), noWait);
  });
  afterEach(() => {
    tracker.dispose();
    vi.useRealTimers();
  });

  it('says «Speichert …», then «Gespeichert» for a moment', async () => {
    const result = await tracker.track(answers(ok));
    expect(result).toBe(ok);
    expect(states).toEqual(['saving', 'saved']);
    vi.advanceTimersByTime(SAVED_VISIBLE_MS);
    expect(tracker.state).toBe('idle');
  });

  it('tries an autosave again, then waits for «Erneut versuchen»', async () => {
    const retry = vi.fn();
    const job = answers(offline, offline, offline);
    expect(await tracker.track(job, { autosave: { key: 'text', retry } })).toBe(offline);
    expect(states).toEqual(['saving', 'error', 'error', 'failed']);
    // It stays until the person acts.
    vi.advanceTimersByTime(60_000);
    expect(tracker.state).toBe('failed');

    tracker.retry();
    expect(retry).toHaveBeenCalledOnce();
    expect(tracker.state).toBe('idle');
  });

  it('clears a failure once a later save of the same kind goes through', async () => {
    await tracker.track(answers(offline, offline, offline), {
      autosave: { key: 'text', retry: () => undefined },
    });
    // Another kind of save does not clear it.
    await tracker.track(answers(ok), { autosave: { key: 'look', retry: () => undefined } });
    expect(tracker.state).toBe('failed');
    await tracker.track(answers(ok), { autosave: { key: 'text', retry: () => undefined } });
    expect(tracker.state).toBe('saved');
  });

  it('leaves a refusal and a save by button to the view, without trying again', async () => {
    const job = answers(refused);
    await tracker.track(job, { autosave: { key: 'name', retry: () => undefined } });
    expect(job).toHaveBeenCalledOnce();
    expect(tracker.state).toBe('idle');

    const clicked = answers(offline, ok);
    expect(await tracker.track(clicked)).toBe(offline);
    expect(clicked).toHaveBeenCalledOnce();
    expect(tracker.state).toBe('idle');
  });

  it('keeps «Speichert …» while another save still runs', async () => {
    let finish: (result: ApiResult<string>) => void = () => undefined;
    const slow = tracker.track(
      () => new Promise<ApiResult<string>>((resolve) => (finish = resolve)),
    );
    await tracker.track(answers(ok));
    expect(tracker.state).toBe('saving');
    finish(ok);
    await slow;
    expect(tracker.state).toBe('saved');
  });
});
