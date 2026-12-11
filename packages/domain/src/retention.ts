const DAY_MS = 86_400_000;

/**
 * Items deleted before this moment have been in the trash for at least
 * `retentionDays` full days and may be removed for good (PRD section 11:
 * 30 days, configured as TRASH_RETENTION_DAYS).
 */
export function trashCutoff(now: Date, retentionDays: number): Date {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
    throw new RangeError('retentionDays must be a positive integer');
  }
  return new Date(now.getTime() - retentionDays * DAY_MS);
}
