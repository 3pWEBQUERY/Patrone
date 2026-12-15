import { describe, expect, it } from 'vitest';
import { canDelete, problemOf, typedRight, type DeletionView } from './deletion';

const view: DeletionView = {
  email: 'mira@example.test',
  pages: [],
  blockers: [],
  runningMemberships: 0,
  payoutAccounts: 0,
  trashDays: 30,
};

describe('deleting the account on «Daten»', () => {
  it('opens the dialog only while nothing stops the deletion', () => {
    expect(canDelete(view)).toBe(true);
    expect(canDelete({ ...view, blockers: ['payout_pending'] })).toBe(false);
  });

  it('takes the own address, typed again, without case or blanks', () => {
    expect(typedRight('mira@example.test', view)).toBe(true);
    expect(typedRight('  MIRA@example.TEST ', view)).toBe(true);
    expect(typedRight('', view)).toBe(false);
    expect(typedRight('mira@example.tes', view)).toBe(false);
  });

  it('says what a refused deletion means', () => {
    expect(problemOf('deletion_blocked')).toBe('blocked');
    expect(problemOf('confirmation_mismatch')).toBe('mismatch');
    expect(problemOf('unauthenticated')).toBe('gone');
    expect(problemOf('not_found')).toBe('gone');
    expect(problemOf('network')).toBe('other');
  });
});
