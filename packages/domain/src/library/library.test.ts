import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canRequestExport,
  EXPORT_PARTS,
  EXPORT_STATUSES,
  exportExpiresAt,
  exportFileName,
  FINISHED_TAIL_MS,
  isExportAvailable,
  isExportPending,
  isFinished,
  POSITION_MAX_MS,
  positionProblem,
  playbackProgress,
  resumeAt,
} from './library';

const MINUTE = 60_000;

describe('a saved spot (F-4)', () => {
  it.each([
    [0, null, null],
    [90_000, 180_000, null],
    [180_000, 180_000, null],
    [POSITION_MAX_MS, null, null],
    [-1, null, 'position_invalid'],
    [1.5, null, 'position_invalid'],
    [Number.NaN, null, 'position_invalid'],
    [POSITION_MAX_MS + 1, null, 'position_invalid'],
    [180_001, 180_000, 'past_end'],
  ] as const)('%s ms of %s ms: %s', (position, duration, problem) => {
    expect(positionProblem(position, duration)).toBe(problem);
  });
});

describe('heard to the end (F-50)', () => {
  it('counts the last 10 seconds of a short recording', () => {
    // 3 minutes: 5 % are 9 seconds, so the last 10 seconds count.
    expect(isFinished(169_999, 3 * MINUTE)).toBe(false);
    expect(isFinished(170_000, 3 * MINUTE)).toBe(true);
  });

  it('counts the last 5 % of a long recording', () => {
    // 60 minutes: 5 % are 3 minutes.
    expect(isFinished(56 * MINUTE, 60 * MINUTE)).toBe(false);
    expect(isFinished(57 * MINUTE, 60 * MINUTE)).toBe(true);
  });

  it('never counts a recording of unknown length as heard', () => {
    expect(isFinished(10 * MINUTE, null)).toBe(false);
    expect(isFinished(10 * MINUTE, 0)).toBe(false);
  });

  it('starts from the top once heard, and where it stopped otherwise', () => {
    expect(resumeAt(null)).toBe(0);
    expect(resumeAt({ positionMs: 42_000, durationMs: 3 * MINUTE })).toBe(42_000);
    expect(resumeAt({ positionMs: 175_000, durationMs: 3 * MINUTE })).toBe(0);
    expect(resumeAt({ positionMs: 42_000, durationMs: null })).toBe(42_000);
  });

  it('never resumes past the end or inside the last stretch', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: POSITION_MAX_MS }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (duration, share) => {
          const position = Math.floor(duration * share);
          const start = resumeAt({ positionMs: position, durationMs: duration });
          expect(start).toBeGreaterThanOrEqual(0);
          expect(start).toBeLessThan(Math.max(1, duration - FINISHED_TAIL_MS + 1));
          expect(start === 0 || start === position).toBe(true);
        },
      ),
    );
  });

  it('is finished from some spot on and stays finished (monotone)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: POSITION_MAX_MS }),
        fc.integer({ min: 0, max: POSITION_MAX_MS }),
        fc.integer({ min: 0, max: POSITION_MAX_MS }),
        (duration, a, b) => {
          const [early, late] = a <= b ? [a, b] : [b, a];
          if (isFinished(early, duration)) expect(isFinished(late, duration)).toBe(true);
        },
      ),
    );
  });

  it('shows progress from 0 to 1, or none without a length', () => {
    expect(playbackProgress(30_000, 120_000)).toBe(0.25);
    expect(playbackProgress(130_000, 120_000)).toBe(1);
    expect(playbackProgress(30_000, null)).toBeNull();
    expect(playbackProgress(30_000, 0)).toBeNull();
  });
});

describe('the data export (F-7, F-50)', () => {
  it('runs one at a time', () => {
    expect(EXPORT_STATUSES.filter(isExportPending)).toEqual(['queued', 'running']);
    expect(canRequestExport([])).toBe(true);
    expect(canRequestExport(['ready', 'failed', 'expired'])).toBe(true);
    expect(canRequestExport(['ready', 'queued'])).toBe(false);
    expect(canRequestExport(['running'])).toBe(false);
  });

  it('keeps an archive for the days set, then no longer', () => {
    const finished = new Date('2026-12-11T10:00:00Z');
    const expires = exportExpiresAt(finished, 7);
    expect(expires.toISOString()).toBe('2026-12-18T10:00:00.000Z');
    expect(() => exportExpiresAt(finished, 0)).toThrow(RangeError);
    expect(() => exportExpiresAt(finished, 1.5)).toThrow(RangeError);

    const ready = { status: 'ready', expiresAt: expires } as const;
    expect(isExportAvailable(ready, new Date('2026-12-18T09:59:59Z'))).toBe(true);
    expect(isExportAvailable(ready, expires)).toBe(false);
    expect(isExportAvailable({ status: 'expired', expiresAt: expires }, finished)).toBe(false);
    expect(isExportAvailable({ status: 'ready', expiresAt: null }, finished)).toBe(false);
  });

  it('names its parts and the archive', () => {
    expect(new Set(EXPORT_PARTS).size).toBe(EXPORT_PARTS.length);
    expect(exportFileName(new Date('2026-12-11T23:30:00Z'))).toBe('aera-2026-12-11.zip');
  });
});
