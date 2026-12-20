/**
 * Moderation of the platform (PRD A-2 to A-5, A-7, A-9, A-10; roles
 * «Plattform-Moderation» and «Plattform-Admin»): who may do what, what can
 * be reported and locked, the deadlines of the queue, spot checks of uploads
 * and the system messages. Open details are in F-49; what is built follows
 * its proposal where it says so.
 */

// ── Roles ──────────────────────────────────────────────────────────────

/** Platform staff (PRD «Rollen»). Both need a second factor (F-07). */
export const PLATFORM_ROLES = ['admin', 'moderator'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/**
 * - `moderate`: work the queue, lock and unlock content and accounts.
 * - `administer`: switches, system messages, the support view and the audit log.
 */
export type StaffPermission = 'moderate' | 'administer';

const PERMISSIONS: Record<PlatformRole, readonly StaffPermission[]> = {
  admin: ['moderate', 'administer'],
  moderator: ['moderate'],
};

export function isPlatformRole(value: string): value is PlatformRole {
  return (PLATFORM_ROLES as readonly string[]).includes(value);
}

export function staffMay(role: PlatformRole | null, permission: StaffPermission): boolean {
  return role !== null && PERMISSIONS[role].includes(permission);
}

// ── Reports and locks ──────────────────────────────────────────────────

/**
 * What a person can report from a page: a creator's page, a post, a
 * product. A message of the inbox is reported from its conversation, where
 * the access check decides who sees it (section 24, F-73 point 11).
 */
export const REPORT_TARGETS = ['page', 'post', 'product'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

/**
 * Content the moderation reviews and locks: what a page offers, a message
 * with its attachment, a comment under a post (F-46), a topic or an
 * answer of a forum (F-95), and a message in a channel (F-98). A comment is
 * reported from under its post, a topic or an answer from its forum, a
 * channel message from its channel, where the access check decides who
 * sees it.
 */
export const CONTENT_TARGETS = [
  ...REPORT_TARGETS,
  'message',
  'comment',
  'forum_topic',
  'forum_reply',
  'channel_message',
] as const;
export type ContentTarget = (typeof CONTENT_TARGETS)[number];

/** What the moderation can lock (A-4): content, and whole accounts. */
export const LOCK_TARGETS = [...CONTENT_TARGETS, 'user'] as const;
export type LockTarget = (typeof LOCK_TARGETS)[number];

/**
 * Where a report comes from: a person (A-3), a rights holder (A-5), or a
 * spot check of an upload drawn by the moderation (A-2).
 */
export const REPORT_KINDS = ['report', 'copyright', 'spot_check'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** Open until someone locks the target or dismisses the report. */
export const REPORT_STATUSES = ['open', 'locked', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/**
 * Why a person reports content (F-49, point 1), after the content policy:
 * «Verboten oder gefährlich», «Belästigung oder Hass», «Sexuelle Inhalte»,
 * «Betrug oder Spam», «Etwas anderes». A description always goes with it.
 */
export const REPORT_REASONS = ['illegal', 'harassment', 'sexual', 'fraud', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function isReportReason(value: string): value is ReportReason {
  return (REPORT_REASONS as readonly string[]).includes(value);
}

/** What a person writes about the problem. */
export const REPORT_TEXT_MAX_LENGTH = 2000;
/** The person or company that holds the rights (A-5). */
export const RIGHTS_HOLDER_MAX_LENGTH = 200;
/** Which work is concerned (A-5). */
export const WORK_MAX_LENGTH = 500;
/** The reason sent to the person concerned, or the note on a dismissed report. */
export const DECISION_MAX_LENGTH = 2000;

/** Text as stored: lines as typed, without blank space around them. */
export function normalizeModerationText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

/** Counted as people see it: in characters, not code units. */
function longerThan(text: string, max: number): boolean {
  return [...text].length > max;
}

export type ReportInput =
  | {
      readonly kind: 'report';
      /** Null until the person chose one. */
      readonly reason: ReportReason | null;
      readonly description: string;
    }
  | {
      readonly kind: 'copyright';
      readonly description: string;
      readonly rightsHolder: string;
      readonly work: string;
    };

export type ReportProblem =
  | 'reason_missing'
  | 'description_missing'
  | 'description_too_long'
  | 'rights_holder_missing'
  | 'rights_holder_too_long'
  | 'work_missing'
  | 'work_too_long';

/** What keeps a report from being sent, field by field; empty when it can go. */
export function reportProblems(input: ReportInput): ReportProblem[] {
  const problems: ReportProblem[] = [];
  if (input.kind === 'report' && input.reason === null) problems.push('reason_missing');
  const check = (
    value: string,
    max: number,
    missing: ReportProblem,
    tooLong: ReportProblem,
  ): void => {
    const text = normalizeModerationText(value);
    if (text === '') problems.push(missing);
    else if (longerThan(text, max)) problems.push(tooLong);
  };
  check(input.description, REPORT_TEXT_MAX_LENGTH, 'description_missing', 'description_too_long');
  if (input.kind === 'copyright') {
    check(
      input.rightsHolder,
      RIGHTS_HOLDER_MAX_LENGTH,
      'rights_holder_missing',
      'rights_holder_too_long',
    );
    check(input.work, WORK_MAX_LENGTH, 'work_missing', 'work_too_long');
  }
  return problems;
}

/** What keeps the words of a report from being sent; null when they can go. */
export function reportTextProblem(
  description: string,
): 'description_missing' | 'description_too_long' | null {
  const text = normalizeModerationText(description);
  if (text === '') return 'description_missing';
  return longerThan(text, REPORT_TEXT_MAX_LENGTH) ? 'description_too_long' : null;
}

export type DecisionProblem = 'reason_missing' | 'reason_too_long';

/** A lock, an unlock and a dismissal always carry a reason. */
export function decisionProblem(reason: string): DecisionProblem | null {
  const text = normalizeModerationText(reason);
  if (text === '') return 'reason_missing';
  return longerThan(text, DECISION_MAX_LENGTH) ? 'reason_too_long' : null;
}

// ── Appeals (F-49, point 5) ─────────────────────────────────────────────

/** What the person concerned writes against a lock. */
export const APPEAL_TEXT_MAX_LENGTH = 2000;

/** Allowed: the lock is lifted. Rejected: it stays. */
export const APPEAL_OUTCOMES = ['granted', 'rejected'] as const;
export type AppealOutcome = (typeof APPEAL_OUTCOMES)[number];

export type AppealProblem = 'text_missing' | 'text_too_long';

export function appealProblem(text: string): AppealProblem | null {
  const value = normalizeModerationText(text);
  if (value === '') return 'text_missing';
  return longerThan(value, APPEAL_TEXT_MAX_LENGTH) ? 'text_too_long' : null;
}

/**
 * Until when the person concerned can appeal a lock: the same day of the
 * month, this many months later (configuration, 6 by the proposal). A day the
 * month lacks becomes its last day (31 August, 6 months: 28 or 29 February).
 */
export function appealExpiresAt(lockedAt: Date, months: number): Date {
  const target = new Date(lockedAt.getTime());
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target;
}

/**
 * Whether an appeal can still be filed: within its time, and while the lock
 * it answers holds. Filed once; a decided one is done.
 */
export function appealOpen(
  appeal: { readonly expiresAt: Date; readonly filedAt: Date | null },
  lockHolds: boolean,
  now: Date,
): boolean {
  return appeal.filedAt === null && lockHolds && now.getTime() < appeal.expiresAt.getTime();
}

// ── Deadlines (A-3; configuration, F-49 proposal 2) ────────────────────

export interface ReportDeadlines {
  /** Reports of people and of rights holders. */
  readonly reportHours: number;
  /** Spot checks of uploads. */
  readonly spotCheckHours: number;
}

const HOUR_MS = 60 * 60 * 1000;

/** When a report must be dealt with. */
export function reportDueAt(kind: ReportKind, createdAt: Date, deadlines: ReportDeadlines): Date {
  const hours = kind === 'spot_check' ? deadlines.spotCheckHours : deadlines.reportHours;
  return new Date(createdAt.getTime() + hours * HOUR_MS);
}

/** An open report is overdue from its deadline on. */
export function isOverdue(report: { readonly dueAt: Date }, now: Date): boolean {
  return report.dueAt.getTime() <= now.getTime();
}

// ── System messages (A-9) ──────────────────────────────────────────────

/** A system message is one short line, in German and in English. */
export const SYSTEM_MESSAGE_MAX_LENGTH = 300;

export interface SystemMessageInput {
  readonly textDe: string;
  readonly textEn: string;
  readonly startsAt: Date;
  /** Null: until someone ends it. */
  readonly endsAt: Date | null;
}

export type SystemMessageProblem =
  | 'text_de_missing'
  | 'text_de_too_long'
  | 'text_en_missing'
  | 'text_en_too_long'
  | 'ends_before_start';

export function systemMessageProblems(input: SystemMessageInput): SystemMessageProblem[] {
  const problems: SystemMessageProblem[] = [];
  for (const [text, missing, tooLong] of [
    [input.textDe, 'text_de_missing', 'text_de_too_long'],
    [input.textEn, 'text_en_missing', 'text_en_too_long'],
  ] as const) {
    const line = text.trim();
    if (line === '') problems.push(missing);
    else if (/[\r\n]/.test(line) || longerThan(line, SYSTEM_MESSAGE_MAX_LENGTH)) {
      problems.push(tooLong);
    }
  }
  if (input.endsAt !== null && input.endsAt.getTime() <= input.startsAt.getTime()) {
    problems.push('ends_before_start');
  }
  return problems;
}

// ── Switches (A-9; F-49 proposal 7) ────────────────────────────────────

/**
 * Functions the platform admin can switch off for everyone at once. Each is
 * on until switched off; an unknown or missing switch counts as on, so that a
 * fresh database runs everything.
 */
export const PLATFORM_SWITCHES = [
  'creator_signup',
  'uploads',
  'post_mailings',
  'broadcasts',
  'forum',
  'channels',
] as const;
export type PlatformSwitch = (typeof PLATFORM_SWITCHES)[number];

export function isPlatformSwitch(value: string): value is PlatformSwitch {
  return (PLATFORM_SWITCHES as readonly string[]).includes(value);
}
