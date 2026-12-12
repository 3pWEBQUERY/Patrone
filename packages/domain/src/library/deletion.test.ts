import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  confirmsDeletion,
  DELETED_PAGE_NAME,
  DELETION_BLOCKERS,
  deletedEmail,
  deletionBlockers,
  isDeletedEmail,
  type DeletionFacts,
} from './deletion';

const NONE: DeletionFacts = {
  ownsPageWithPaidMembers: false,
  hasPayoutAccount: false,
  holdsPaidMembership: false,
  exportRunning: false,
};

describe('what stops a deletion (F-15, F-54)', () => {
  it('lets an account without money or a running export go', () => {
    expect(deletionBlockers(NONE)).toEqual([]);
  });

  it.each([
    ['ownsPageWithPaidMembers', 'paid_members'],
    ['hasPayoutAccount', 'payout_account'],
    ['holdsPaidMembership', 'paid_membership'],
    ['exportRunning', 'export_running'],
  ] as const)('names %s as %s', (fact, blocker) => {
    expect(deletionBlockers({ ...NONE, [fact]: true })).toEqual([blocker]);
  });

  it('names every blocker once, in the fixed order', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), (a, b, c, d) => {
        const found = deletionBlockers({
          ownsPageWithPaidMembers: a,
          hasPayoutAccount: b,
          holdsPaidMembership: c,
          exportRunning: d,
        });
        expect(found).toEqual(DELETION_BLOCKERS.filter((_, index) => [a, b, c, d][index]));
        expect(new Set(found).size).toBe(found.length);
      }),
    );
  });
});

describe('the placeholder of a deleted account', () => {
  const id = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

  it('is the account id at a domain that never resolves', () => {
    expect(deletedEmail(id)).toBe(`${id}@deleted.invalid`);
    expect(deletedEmail(id.toUpperCase())).toBe(`${id}@deleted.invalid`);
  });

  it('is recognised, and ordinary addresses are not', () => {
    expect(isDeletedEmail(deletedEmail(id))).toBe(true);
    expect(isDeletedEmail(` ${id.toUpperCase()}@DELETED.INVALID `)).toBe(true);
    expect(isDeletedEmail('ruth@example.ch')).toBe(false);
    expect(isDeletedEmail('deleted.invalid@example.ch')).toBe(false);
  });

  it('fills the page name within its limits (2 to 60 characters)', () => {
    expect(DELETED_PAGE_NAME.length).toBeGreaterThanOrEqual(2);
    expect(DELETED_PAGE_NAME.length).toBeLessThanOrEqual(60);
    expect(DELETED_PAGE_NAME.trim()).toBe(DELETED_PAGE_NAME);
  });
});

describe('confirming with the own address', () => {
  it('takes the address in any case and with blanks around it', () => {
    expect(confirmsDeletion('ruth@example.ch', 'ruth@example.ch')).toBe(true);
    expect(confirmsDeletion('  Ruth@Example.CH ', 'ruth@example.ch')).toBe(true);
  });

  it('refuses anything else, an empty address too', () => {
    expect(confirmsDeletion('ruth@example.c', 'ruth@example.ch')).toBe(false);
    expect(confirmsDeletion('', 'ruth@example.ch')).toBe(false);
    expect(confirmsDeletion('', '')).toBe(false);
    expect(confirmsDeletion('   ', '  ')).toBe(false);
  });
});
