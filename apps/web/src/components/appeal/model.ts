import type { AppealOutcome } from '@aera/domain';

/**
 * The page of an appeal against a lock (F-49, point 5), as
 * GET /v1/appeals/:token gives it.
 */
export type AppealTargetType =
  | 'page'
  | 'post'
  | 'product'
  | 'message'
  | 'comment'
  | 'forum_topic'
  | 'forum_reply'
  | 'channel_message'
  | 'user';
export type AppealState = 'open' | 'filed' | 'decided' | 'expired' | 'lifted';

export interface AppealPageView {
  readonly target: { readonly type: AppealTargetType };
  readonly targetName: string | null;
  readonly lockReason: string;
  readonly lockedAt: string;
  readonly expiresAt: string;
  readonly state: AppealState;
  readonly text: string | null;
  readonly filedAt: string | null;
  readonly outcome: AppealOutcome | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
}

export const appealPath = (token: string) => `/v1/appeals/${encodeURIComponent(token)}`;

/** The `type` of the texts: an account is their «other». */
export function typeOfTexts(type: AppealTargetType): Exclude<AppealTargetType, 'user'> | 'other' {
  return type === 'user' ? 'other' : type;
}

/** The codes of a refused appeal that have a text of their own; null for the general ones. */
const APPEAL_ERRORS = ['text_missing', 'text_too_long', 'appeal_closed', 'rate_limited'] as const;
export type AppealError = (typeof APPEAL_ERRORS)[number];

export function appealErrorOf(code: string): AppealError | null {
  return (APPEAL_ERRORS as readonly string[]).includes(code) ? (code as AppealError) : null;
}

/** Errors that belong to the text field, not under the form. */
export function isTextError(code: AppealError): boolean {
  return code === 'text_missing' || code === 'text_too_long';
}
