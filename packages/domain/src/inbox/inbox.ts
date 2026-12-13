/**
 * Rules of the inbox (section 24; PRD D-1 to D-4, criterion 7; F-11, F-73).
 *
 * A fan writes to a creator in one conversation per page. Depending on the
 * creator's setting a message is free or costs the creator's price; a paid
 * message reaches the creator once it is paid and has a deadline. The
 * creator's next message in the conversation answers every paid message
 * still open; only then is the creator's share scheduled for transfer (PRD
 * section 9). A paid message nobody answered in time is refunded in full.
 *
 * Under 18 the inbox is closed altogether (areas.ts, ADULT_AREAS), so there
 * are no paid messages or attachments either (PRD section 2).
 */

const HOUR_MS = 3_600_000;
const DAY_HOURS = 24;

// ── Who may write (D-1, F-73 point 1) ─────────────────────────────────

/**
 * - `paid_all`: every fan, against payment (the template's default).
 * - `members_free`: members free of charge, everybody else against payment.
 * - `members_only`: members only, free of charge.
 */
export const INBOX_WRITERS = ['paid_all', 'members_free', 'members_only'] as const;
export type InboxWriters = (typeof INBOX_WRITERS)[number];

export function isInboxWriters(value: string): value is InboxWriters {
  return (INBOX_WRITERS as readonly string[]).includes(value);
}

/** The setting before a creator chose one (F-73, point 1). */
export const INBOX_WRITERS_DEFAULT: InboxWriters = 'paid_all';

/**
 * What writing costs a fan: nothing, the price, or it is not possible.
 * `blocked` fans cannot write at all (F-73, point 11).
 */
export type WriteTerms = 'free' | 'paid' | 'closed';

export function writeTermsOf(
  writers: InboxWriters,
  fan: { readonly member: boolean; readonly blocked: boolean },
): WriteTerms {
  if (fan.blocked) return 'closed';
  switch (writers) {
    case 'paid_all':
      return 'paid';
    case 'members_free':
      return fan.member ? 'free' : 'paid';
    case 'members_only':
      return fan.member ? 'free' : 'closed';
  }
}

// ── Text (F-73 point 2; template: 2 to 1200 characters) ───────────────

export const MESSAGE_TEXT_MIN = 2;
export const MESSAGE_TEXT_MAX = 1200;

export type MessageTextProblem = 'too_short' | 'too_long';

/**
 * A text as it is kept: line breaks as `\n`, no other control characters,
 * trimmed. Lengths count characters, not code units.
 */
export function normalizedMessageText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .trim()
  );
}

export function messageTextProblem(text: string): MessageTextProblem | null {
  const length = [...normalizedMessageText(text)].length;
  if (length < MESSAGE_TEXT_MIN) return 'too_short';
  if (length > MESSAGE_TEXT_MAX) return 'too_long';
  return null;
}

// ── Deadline (F-11, F-73 point 3) ─────────────────────────────────────

/** The range a creator can choose from, in hours; configuration. */
export interface DeadlineBounds {
  readonly minHours: number;
  readonly maxHours: number;
}

/**
 * The choices a creator has: whole days within the bounds (F-73: 1 to 7
 * days), in hours.
 */
export function deadlineChoices(bounds: DeadlineBounds): number[] {
  checkBounds(bounds);
  const choices: number[] = [];
  for (let hours = bounds.minHours; hours <= bounds.maxHours; hours += DAY_HOURS) {
    choices.push(hours);
  }
  return choices;
}

export function isDeadlineChoice(hours: number, bounds: DeadlineBounds): boolean {
  return deadlineChoices(bounds).includes(hours);
}

function checkBounds({ minHours, maxHours }: DeadlineBounds): void {
  if (
    !Number.isInteger(minHours) ||
    !Number.isInteger(maxHours) ||
    minHours < DAY_HOURS ||
    minHours % DAY_HOURS !== 0 ||
    maxHours % DAY_HOURS !== 0 ||
    maxHours < minHours
  ) {
    throw new RangeError('Deadline bounds are whole days, at least one, the lower first');
  }
}

/** The deadline of a paid message: from the moment its payment is booked. */
export function deadlineOf(paidAt: Date, hours: number): Date {
  if (!Number.isInteger(hours) || hours <= 0) {
    throw new RangeError('A deadline is a positive whole number of hours');
  }
  return new Date(paidAt.getTime() + hours * HOUR_MS);
}

/**
 * Filter «Frist läuft ab» (F-73, point 7): an open paid message whose
 * deadline ends within this many hours.
 */
export const EXPIRING_WITHIN_HOURS = 24;

export function isExpiring(deadlineAt: Date, now: Date): boolean {
  const left = deadlineAt.getTime() - now.getTime();
  return left > 0 && left < EXPIRING_WITHIN_HOURS * HOUR_MS;
}

/**
 * Whole hours left before the deadline, at least 1 while it runs (the
 * template: «Noch 1 Std.» in the last hour); 0 once it has passed.
 */
export function hoursLeft(deadlineAt: Date, now: Date): number {
  const left = deadlineAt.getTime() - now.getTime();
  if (left <= 0) return 0;
  return Math.max(1, Math.round(left / HOUR_MS));
}

/** When the reminder to the creator is due (F-73, point 9): `leadHours` before the deadline. */
export function reminderDueAt(deadlineAt: Date, leadHours: number): Date {
  if (!Number.isInteger(leadHours) || leadHours < 0) {
    throw new RangeError('The reminder lead is a whole number of hours, 0 or more');
  }
  return new Date(deadlineAt.getTime() - leadHours * HOUR_MS);
}

// ── State of a paid message ───────────────────────────────────────────

/**
 * - `open`: paid, waiting for the creator's answer.
 * - `answered`: the creator answered in time; the share is scheduled.
 * - `expired`: the deadline passed without an answer; Aera refunds it.
 * - `refunded`: refunded or charged back before an answer (by support or
 *   the provider); no answer pays it out any more.
 *
 * A message waiting for its payment is not a message yet: its text stays
 * with the order until the payment is booked.
 */
export const PAID_MESSAGE_STATES = ['open', 'answered', 'expired', 'refunded'] as const;
export type PaidMessageState = (typeof PAID_MESSAGE_STATES)[number];

export function isPaidMessageState(value: string): value is PaidMessageState {
  return (PAID_MESSAGE_STATES as readonly string[]).includes(value);
}

/** An open paid message, as far as an answer depends on it. */
export interface OpenPaidMessage {
  readonly id: string;
  readonly deadlineAt: Date;
}

/**
 * The paid messages an answer at `at` answers (F-73, point 4): every one
 * still open whose deadline has not passed. One that ran out is refunded
 * even if the sweep has not reached it yet.
 */
export function answeredBy<T extends OpenPaidMessage>(open: readonly T[], at: Date): T[] {
  return open.filter((message) => message.deadlineAt.getTime() > at.getTime());
}

/** Whether a paid message ran out unanswered at `now`. */
export function hasExpired(message: OpenPaidMessage, now: Date): boolean {
  return message.deadlineAt.getTime() <= now.getTime();
}

/**
 * When the share of an answered message goes out: at the answer, but not
 * before the delay for new creators counted from the payment (PRD section
 * 9; F-73, point 4). `transferDue` is the usual date from `transferDueAt`.
 */
export function transferDueAfterAnswer(answeredAt: Date, transferDue: Date): Date {
  return new Date(Math.max(answeredAt.getTime(), transferDue.getTime()));
}

// ── Conversations and filters (D-4, F-73 point 7) ─────────────────────

export const MESSAGE_AUTHORS = ['fan', 'creator'] as const;
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number];

export const INBOX_FILTERS = ['all', 'paid', 'unanswered', 'expiring'] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

export function isInboxFilter(value: string): value is InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(value);
}

/** A conversation as the filters see it. */
export interface ConversationFacts {
  /** Who wrote the last message. */
  readonly lastAuthor: MessageAuthor;
  /** Whether the fan ever paid for a message in it. */
  readonly hasPaid: boolean;
  /** Deadlines of its open paid messages. */
  readonly openDeadlines: readonly Date[];
}

export function matchesFilter(filter: InboxFilter, facts: ConversationFacts, now: Date): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'paid':
      return facts.hasPaid;
    case 'unanswered':
      return facts.lastAuthor === 'fan';
    case 'expiring':
      return facts.openDeadlines.some((deadline) => isExpiring(deadline, now));
  }
}

/** The earliest deadline among open paid messages, for «Noch N Std.»; null without one. */
export function nextDeadline(deadlines: readonly Date[], now: Date): Date | null {
  let next: Date | null = null;
  for (const deadline of deadlines) {
    if (deadline.getTime() <= now.getTime()) continue;
    if (next === null || deadline.getTime() < next.getTime()) next = deadline;
  }
  return next;
}

// ── Reply templates (D-4, F-73 point 8) ───────────────────────────────

export const TEMPLATES_MAX = 20;
export const QUICK_REPLIES_MAX = 3;
export const TEMPLATE_NAME_MAX = 60;

export type TemplateProblem = 'name_empty' | 'name_too_long' | 'text_too_short' | 'text_too_long';

/** A template's name: one line, trimmed. */
export function normalizedTemplateName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

export function templateProblem(template: {
  readonly name: string;
  readonly text: string;
}): TemplateProblem | null {
  const name = [...normalizedTemplateName(template.name)].length;
  if (name === 0) return 'name_empty';
  if (name > TEMPLATE_NAME_MAX) return 'name_too_long';
  // A template is inserted as a reply, so it follows the same length rules.
  const text = messageTextProblem(template.text);
  if (text === 'too_short') return 'text_too_short';
  if (text === 'too_long') return 'text_too_long';
  return null;
}
