import {
  CLOSURE_MESSAGE_MAX,
  CLOSURE_SEND_GRACE_MS,
  closureMessageProblem,
  closureSendProblem,
  normalizedClosureMessage,
  type ClosureMessage,
  type ClosureMessageProblem,
  type ClosureSendProblem,
} from '@aera/domain';
import { fromLocalInput } from './posts';

/**
 * Letting a page run out (section 20a; F-13, F-69): the creator takes the
 * page offline while paid memberships run. Only its members see it until
 * the last membership ends; they get a message, Aera's suggestion or the
 * creator's own words, now or at a planned time.
 */

/** An open closure as the team sees it (apps/api/src/closure.ts). */
export interface ClosureView {
  readonly id: string;
  readonly requestedAt: string;
  readonly message: ClosureMessage;
  /** When the message goes out, or went out. */
  readonly sendAt: string;
  readonly sentAt: string | null;
  readonly runningMembers: number;
  /** The end of the last paid period that runs; the page goes offline then at the latest. */
  readonly lastEnd: string | null;
}

/** GET /v1/creators/:creatorId/page/closure */
export interface ClosureStateView {
  readonly status: 'draft' | 'live' | 'closing';
  readonly closure: ClosureView | null;
  /** What starting a closure means now; null unless the page is live. */
  readonly start: {
    /** Without anyone paying, the page goes offline at once instead. */
    readonly payingMembers: boolean;
    readonly runningMembers: number;
    /** The latest time the message can go out. */
    readonly latestSendAt: string;
    readonly messageMaxLength: number;
  } | null;
}

export type ClosureStart = NonNullable<ClosureStateView['start']>;

/** The dialog «Seite offline nehmen» as the creator fills it in. */
export interface ClosureForm {
  readonly message: ClosureMessage['kind'];
  /** The own words; kept while the suggestion is chosen. */
  readonly text: string;
  readonly when: 'now' | 'planned';
  /** The planned time as a datetime-local field holds it. */
  readonly at: string;
}

export const EMPTY_CLOSURE_FORM: ClosureForm = {
  message: 'suggested',
  text: '',
  when: 'now',
  at: '',
};

export type ClosureTimeProblem = ClosureSendProblem | 'invalid';

export interface ClosureFormProblems {
  readonly text: ClosureMessageProblem | null;
  readonly at: ClosureTimeProblem | null;
}

/** The message the form holds, as the API takes it. */
export function closureMessageOf(form: ClosureForm): ClosureMessage {
  return form.message === 'custom' ? { kind: 'custom', text: form.text } : { kind: 'suggested' };
}

/** Characters of the own words as they are kept: trimmed, line breaks as one. */
export function closureTextLength(text: string): number {
  const normalized = normalizedClosureMessage({ kind: 'custom', text });
  return normalized.kind === 'custom' ? [...normalized.text].length : 0;
}

/** Characters over the limit; 0 when the text fits. */
export function closureTextOver(text: string, max: number = CLOSURE_MESSAGE_MAX): number {
  return Math.max(0, closureTextLength(text) - max);
}

/**
 * Whether the message can be planned at all: only while the first paid
 * period ends later than the grace before «now». Paused and unpaid
 * memberships end as the page starts to run out, so it goes out at once.
 */
export function canPlanClosure(start: ClosureStart, now: Date): boolean {
  return Date.parse(start.latestSendAt) - now.getTime() > CLOSURE_SEND_GRACE_MS;
}

/** What is wrong with the form now; both null when it can be sent. */
export function closureFormProblems(
  form: ClosureForm,
  start: ClosureStart,
  now: Date,
): ClosureFormProblems {
  const text = closureMessageProblem(closureMessageOf(form));
  if (form.when === 'now') return { text, at: null };
  const at = fromLocalInput(form.at);
  if (at === null) return { text, at: 'invalid' };
  return { text, at: closureSendProblem(at, now, new Date(start.latestSendAt)) };
}

export function hasClosureProblems(problems: ClosureFormProblems): boolean {
  return problems.text !== null || problems.at !== null;
}

/** POST /v1/creators/:creatorId/page/closure */
export function closureBody(form: ClosureForm): {
  message: ClosureMessage;
  sendAt: string;
} {
  const at = form.when === 'planned' ? fromLocalInput(form.at) : null;
  return {
    message: normalizedClosureMessage(closureMessageOf(form)),
    sendAt: at === null ? 'now' : at.toISOString(),
  };
}

/** Where the message to the members is: planned, going out right now, or sent. */
export type ClosureMessageState = 'planned' | 'sending' | 'sent';

export function closureMessageState(closure: ClosureView, now: Date): ClosureMessageState {
  if (closure.sentAt !== null) return 'sent';
  return Date.parse(closure.sendAt) > now.getTime() ? 'planned' : 'sending';
}

/** API codes the dialog answers with a sentence of its own, by field. */
export function closureProblemField(code: string): 'text' | 'at' | null {
  if (code === 'message_empty' || code === 'message_too_long') return 'text';
  if (code === 'send_at_in_past' || code === 'send_at_too_late') return 'at';
  return null;
}
