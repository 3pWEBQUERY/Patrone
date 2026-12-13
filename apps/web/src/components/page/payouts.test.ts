import { describe, expect, it } from 'vitest';
import {
  accountInMaking,
  accountNote,
  asksCountry,
  calendarDay,
  chosenCountry,
  hasDashboard,
  mainWaitOf,
  payoutReturnOf,
  payoutStep,
  returnNotice,
  withoutPayoutReturn,
  type PayoutAccountView,
  type PayoutsView,
} from './payouts';

const account = (change: Partial<PayoutAccountView> = {}): PayoutAccountView => ({
  holder: 'creator',
  country: 'CH',
  state: 'incomplete',
  payoutsPaused: false,
  actionNeeded: false,
  deadline: null,
  reasons: [],
  syncedAt: null,
  ...change,
});

const view = (change: Partial<PayoutsView> = {}): PayoutsView => ({
  available: true,
  holder: 'creator',
  blocked: null,
  countries: ['CH', 'DE', 'AT'],
  account: null,
  ownAccountDue: false,
  candidate: null,
  ready: false,
  interval: 'weekly',
  appliedInterval: null,
  nextPayoutOn: null,
  control: { waits: [], hold: null, supportEmail: null },
  payouts: [],
  ...change,
});

describe('the step of the payout', () => {
  it('waits while the platform has no payment provider', () => {
    expect(payoutStep(view({ available: false }))).toBe('unavailable');
  });

  it('is done once transfers arrive', () => {
    expect(payoutStep(view({ ready: true, account: account({ state: 'active' }) }))).toBe('done');
  });

  it('asks for the consent first under 18', () => {
    expect(payoutStep(view({ holder: 'guardian', blocked: 'consent_missing' }))).toBe('consent');
  });

  it('opens an account when there is none', () => {
    expect(payoutStep(view())).toBe('setup');
  });

  it('opens no new account once the provider rejected the holder (F-53)', () => {
    expect(payoutStep(view({ account: account({ state: 'rejected' }) }))).toBe('rejected');
  });

  it('goes on with details that are not finished', () => {
    expect(payoutStep(view({ account: account() }))).toBe('continue');
  });

  it('asks for more where the provider needs it', () => {
    expect(payoutStep(view({ account: account({ state: 'restricted' }) }))).toBe('fix');
    expect(payoutStep(view({ account: account({ state: 'verifying', actionNeeded: true }) }))).toBe(
      'fix',
    );
    expect(payoutStep(view({ account: account({ state: 'active', actionNeeded: true }) }))).toBe(
      'fix',
    );
  });

  it('lets the provider check in peace', () => {
    expect(payoutStep(view({ account: account({ state: 'verifying' }) }))).toBe('check');
  });

  it('opens a new account when the active one no longer fits the creator', () => {
    // Under 18, another guardian consented: the old account is not theirs.
    expect(payoutStep(view({ account: account({ state: 'active', holder: 'guardian' }) }))).toBe(
      'setup',
    );
  });

  it('leads to the own account at 18 while payouts still go to the guardian', () => {
    const guardians = account({ state: 'active', holder: 'guardian' });
    const due = view({ ready: true, account: guardians, ownAccountDue: true });
    expect(accountInMaking(due)).toBeNull();
    expect(payoutStep(due)).toBe('setup');
    const own = view({ ...due, candidate: account() });
    expect(accountInMaking(own)).toBe(own.candidate);
    expect(payoutStep(own)).toBe('continue');
    expect(accountInMaking(view({ account: guardians }))).toBe(guardians);
  });

  it('asks for the country only for a new account', () => {
    expect(asksCountry('setup')).toBe(true);
    for (const step of [
      'continue',
      'fix',
      'check',
      'done',
      'rejected',
      'consent',
      'unavailable',
    ] as const) {
      expect(asksCountry(step)).toBe(false);
    }
  });

  it('takes the one country there is, else the one chosen', () => {
    expect(chosenCountry(['CH'], '')).toBe('CH');
    expect(chosenCountry(['CH', 'DE'], '')).toBeNull();
    expect(chosenCountry(['CH', 'DE'], 'DE')).toBe('DE');
    expect(chosenCountry(['CH', 'DE'], 'FR')).toBeNull();
    expect(chosenCountry([], 'CH')).toBeNull();
  });
});

describe('the way back from the provider', () => {
  it('reads the address the provider sends back to', () => {
    expect(payoutReturnOf('zurueck')).toBe('back');
    expect(payoutReturnOf(['erneuern', 'zurueck'])).toBe('renew');
    expect(payoutReturnOf('anders')).toBeNull();
    expect(payoutReturnOf(undefined)).toBeNull();
  });

  it('leaves the rest of the address as it is', () => {
    expect(
      withoutPayoutReturn('http://aera.localhost:3000/studio/einnahmen?auszahlung=zurueck'),
    ).toBe('/studio/einnahmen');
    expect(
      withoutPayoutReturn('http://aera.localhost:3000/mein-bereich?a=1&auszahlung=x#top'),
    ).toBe('/mein-bereich?a=1#top');
  });

  it('says where the creator stands now', () => {
    expect(returnNotice(view({ ready: true, account: account({ state: 'active' }) }))).toBe(
      'ready',
    );
    expect(returnNotice(view({ account: account({ state: 'verifying' }) }))).toBe('checking');
    expect(returnNotice(view({ account: account({ state: 'restricted' }) }))).toBe('needed');
    expect(returnNotice(view({ account: account() }))).toBe('unfinished');
  });
});

describe('the studio card «Auszahlungen»', () => {
  it('tells the state of the account', () => {
    expect(accountNote(account({ state: 'active' }))).toBe('active');
    expect(accountNote(account({ state: 'active', payoutsPaused: true }))).toBe('paused');
    expect(accountNote(account({ state: 'verifying' }))).toBe('verifying');
    expect(accountNote(account())).toBe('incomplete');
    expect(accountNote(account({ state: 'restricted' }))).toBe('restricted');
    expect(accountNote(account({ state: 'rejected', actionNeeded: true }))).toBe('rejected');
    expect(accountNote(account({ state: 'active', actionNeeded: true }))).toBe('needed');
    expect(
      accountNote(
        account({ state: 'active', actionNeeded: true, deadline: '2027-01-05T00:00:00Z' }),
      ),
    ).toBe('neededBy');
  });

  it('opens the provider overview once the details are given', () => {
    expect(hasDashboard(null)).toBe(false);
    expect(hasDashboard(account())).toBe(false);
    expect(hasDashboard(account({ state: 'rejected' }))).toBe(false);
    expect(hasDashboard(account({ state: 'verifying' }))).toBe(true);
    expect(hasDashboard(account({ state: 'active' }))).toBe(true);
  });

  it('keeps a payout day the day it is', () => {
    const day = calendarDay('2026-12-14');
    expect(day.toISOString()).toBe('2026-12-14T12:00:00.000Z');
  });
});

describe('why the transfers wait (F-75)', () => {
  it('says nothing while transfers may go', () => {
    expect(mainWaitOf(view().control.waits)).toBeNull();
  });

  it('names a hold first, then a lock, then the review', () => {
    expect(mainWaitOf(['review'])).toBe('review');
    expect(mainWaitOf(['review', 'locked'])).toBe('locked');
    expect(mainWaitOf(['locked', 'hold'])).toBe('hold');
    expect(mainWaitOf(['hold', 'locked', 'review'])).toBe('hold');
  });
});
