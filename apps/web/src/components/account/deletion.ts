import { confirmsDeletion, type DeletionBlocker } from '@aera/domain';

/**
 * Deleting one's own account under «Daten» (PRD F-7; F-15, F-54; F-06: no
 * template). The server decides and checks everything again; these helpers
 * only say what the page shows.
 */

export const DELETION_API = '/v1/me/deletion';

/** Where the browser goes once the account is deleted: the session is gone. */
export const DELETED_PATH = '/konto/geloescht';

/** GET /v1/me/deletion */
export interface DeletionView {
  /** What the person types to confirm: their own address. */
  readonly email: string;
  readonly pages: readonly {
    readonly creatorId: string;
    readonly pageName: string | null;
    readonly pageHost: string;
  }[];
  readonly blockers: readonly DeletionBlocker[];
  /** Memberships the person pays for: they end at once, without a refund (F-54). */
  readonly runningMemberships: number;
  /** Payout accounts at Stripe, closed after the deletion (F-54). */
  readonly payoutAccounts: number;
  readonly trashDays: number;
}

/** Whether the button opens the dialog: only while nothing stops the deletion. */
export function canDelete(view: DeletionView): boolean {
  return view.blockers.length === 0;
}

/** Whether the typed address lets the dialog's button delete. */
export function typedRight(typed: string, view: DeletionView): boolean {
  return confirmsDeletion(typed, view.email);
}

/**
 * What the dialog says a failed deletion means: a blocker that arose
 * meanwhile reloads the list; a wrong address marks the field.
 */
export type DeletionProblem = 'blocked' | 'mismatch' | 'gone' | 'other';

export function problemOf(code: string): DeletionProblem {
  if (code === 'deletion_blocked') return 'blocked';
  if (code === 'confirmation_mismatch') return 'mismatch';
  // The session ended or the account is gone already: start afresh.
  if (code === 'not_found' || code === 'unauthenticated') return 'gone';
  return 'other';
}
