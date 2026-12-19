/**
 * The fan area (PRD F-4, F-7; section 12 «Datenschutz»): picking up audio
 * and video where a fan stopped, and the export of a person's data. No
 * template shows it (F-06); the open details are in F-50, and what is built
 * follows its proposal.
 */

// ── Resuming (F-4) ─────────────────────────────────────────────────────

/** How often a player saves the spot while it plays (F-50: every 10 seconds). */
export const SAVE_POSITION_EVERY_MS = 10_000;

/** How many unfinished items «Weiterhören» shows (F-50: the last 10). */
export const CONTINUE_LIMIT = 10;

/**
 * The end of a recording counts as heard (F-50): the last 5 % of it, or its
 * last 10 seconds, whichever is longer. Playback starts from the top again.
 */
export const FINISHED_SHARE = 0.05;
export const FINISHED_TAIL_MS = 10_000;

/** No upload of a post runs longer than a day; a larger spot is a mistake. */
export const POSITION_MAX_MS = 24 * 3_600_000;

export type PositionProblem = 'position_invalid' | 'past_end';

/**
 * Whether a spot can be stored: whole milliseconds from 0 up to a day, and
 * not past the end where the length of the recording is known.
 */
export function positionProblem(
  positionMs: number,
  durationMs: number | null,
): PositionProblem | null {
  if (!Number.isSafeInteger(positionMs) || positionMs < 0 || positionMs > POSITION_MAX_MS) {
    return 'position_invalid';
  }
  if (durationMs !== null && positionMs > durationMs) return 'past_end';
  return null;
}

/** Whether a recording of this length was heard to its end. Unknown length: never. */
export function isFinished(positionMs: number, durationMs: number | null): boolean {
  if (durationMs === null || durationMs <= 0) return false;
  const tail = Math.max(FINISHED_TAIL_MS, durationMs * FINISHED_SHARE);
  return positionMs >= durationMs - tail;
}

/** Where playback starts: the saved spot, or the top once it was heard to the end. */
export function resumeAt(
  saved: { readonly positionMs: number; readonly durationMs: number | null } | null,
): number {
  if (saved === null || isFinished(saved.positionMs, saved.durationMs)) return 0;
  return saved.positionMs;
}

/** How far along, from 0 to 1, for a progress bar; null where the length is unknown. */
export function playbackProgress(positionMs: number, durationMs: number | null): number | null {
  if (durationMs === null || durationMs <= 0) return null;
  return Math.min(1, Math.max(0, positionMs / durationMs));
}

// ── Data export (F-7, F-50) ────────────────────────────────────────────

/**
 * - `queued`: asked for, waiting for the worker.
 * - `running`: the worker writes the archive.
 * - `ready`: the archive can be downloaded until it expires.
 * - `failed`: the worker gave up; the person can ask again.
 * - `expired`: the archive is deleted.
 */
export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed', 'expired'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

/** Statuses of an export still in the works; one at a time per person (F-50). */
export const PENDING_EXPORT_STATUSES = [
  'queued',
  'running',
] as const satisfies readonly ExportStatus[];

export function isExportPending(status: ExportStatus): boolean {
  return (PENDING_EXPORT_STATUSES as readonly ExportStatus[]).includes(status);
}

/** Someone may ask for an export unless one of theirs is still in the works. */
export function canRequestExport(statuses: readonly ExportStatus[]): boolean {
  return !statuses.some(isExportPending);
}

const DAY_MS = 86_400_000;

/** When a finished archive is deleted (F-50: after 7 days, DATA_EXPORT_KEEP_DAYS). */
export function exportExpiresAt(finishedAt: Date, keepDays: number): Date {
  if (!Number.isSafeInteger(keepDays) || keepDays < 1) {
    throw new RangeError('keepDays must be a positive integer');
  }
  return new Date(finishedAt.getTime() + keepDays * DAY_MS);
}

/** Whether a ready archive may still be downloaded. */
export function isExportAvailable(
  entry: { readonly status: ExportStatus; readonly expiresAt: Date | null },
  now: Date,
): boolean {
  return entry.status === 'ready' && entry.expiresAt !== null && entry.expiresAt > now;
}

/**
 * The parts of the archive, one JSON file each, in this order (F-50). The
 * content and members of a page are in the Studio's export (section 12).
 */
export const EXPORT_PARTS = [
  'account',
  'sign-in',
  'teams',
  'pages',
  'entitlements',
  'purchases',
  'conversations',
  'polls',
  'comments',
  'forum',
  'channels',
  'emails',
  'notifications',
  'reports',
  'moderation',
  'activity',
  'uploads',
  'playback',
  'discover',
  'origins',
  'exports',
] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

/** The archive's name when downloaded, with the day it was made (UTC). */
export function exportFileName(finishedAt: Date): string {
  return `aera-${finishedAt.toISOString().slice(0, 10)}.zip`;
}
