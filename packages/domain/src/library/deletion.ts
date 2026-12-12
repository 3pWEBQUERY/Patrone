/**
 * Deleting an account (PRD F-7, section 12 «Datenschutz»; F-15, F-54). The
 * person's data is replaced by a placeholder at once; the ledger and the
 * receipts keep the pseudonymous reference, and their own content goes to
 * the trash, where it is removed for good after the retention period.
 *
 * What stops a deletion is listed here, in the order the account page names
 * it. The server checks every one of them; the page only explains.
 */

/** Why an account cannot be deleted yet. */
export type DeletionBlocker =
  /** One of the person's pages has running paid memberships (F-13, F-15). */
  | 'paid_members'
  /** A payout account at Stripe exists for one of the pages (F-54, point 1). */
  | 'payout_account'
  /** The person pays for a membership that still runs (F-54, point 2). */
  | 'paid_membership'
  /** An export of their data is still being written (F-7). */
  | 'export_running';

export const DELETION_BLOCKERS = [
  'paid_members',
  'payout_account',
  'paid_membership',
  'export_running',
] as const satisfies readonly DeletionBlocker[];

/** What the server found about the person before a deletion. */
export interface DeletionFacts {
  readonly ownsPageWithPaidMembers: boolean;
  readonly hasPayoutAccount: boolean;
  readonly holdsPaidMembership: boolean;
  readonly exportRunning: boolean;
}

/** Everything that stops the deletion, in the order of DELETION_BLOCKERS. */
export function deletionBlockers(facts: DeletionFacts): DeletionBlocker[] {
  const found: Record<DeletionBlocker, boolean> = {
    paid_members: facts.ownsPageWithPaidMembers,
    payout_account: facts.hasPayoutAccount,
    paid_membership: facts.holdsPaidMembership,
    export_running: facts.exportRunning,
  };
  return DELETION_BLOCKERS.filter((blocker) => found[blocker]);
}

const PLACEHOLDER_DOMAIN = '@deleted.invalid';

/**
 * The address of a deleted account: the account's own id at a domain that
 * never resolves (RFC 2606), so it names no one and receives nothing. The
 * database refuses this form for any account that is not deleted.
 */
export function deletedEmail(userId: string): string {
  return `${userId.toLowerCase()}${PLACEHOLDER_DOMAIN}`;
}

/** Whether an address is the placeholder of a deleted account. */
export function isDeletedEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(PLACEHOLDER_DOMAIN);
}

/**
 * The name a deleted creator's page keeps: the page is offline and its
 * profile gone, and only the platform's staff still see the row. The
 * views show their own words for it; this only fills the required column.
 */
export const DELETED_PAGE_NAME = 'Gelöschtes Konto';

/**
 * The person confirms with their own address, typed again (F-15): an
 * irreversible step is not taken with one click. Compared without case and
 * surrounding blanks, as addresses are stored.
 */
export function confirmsDeletion(typed: string, email: string): boolean {
  const wanted = email.trim().toLowerCase();
  return wanted.length > 0 && typed.trim().toLowerCase() === wanted;
}
