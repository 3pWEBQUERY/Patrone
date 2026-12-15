import { describe, expect, it } from 'vitest';
import {
  accountInMaking,
  accountNote,
  asksCountry,
  calendarDay,
  chosenCountry,
  followReturn,
  followsAfterReturn,
  hasDashboard,
  mainWaitOf,
  offersGuardianLink,
  payoutReturnOf,
  payoutStep,
  returnNotice,
  setupStepOf,
  withoutPayoutReturn,
  type PayoutAccountView,
  type PayoutSetupView,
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
  newAccountAllowed: false,
  ...change,
});

const view = (change: Partial<PayoutsView> = {}): PayoutsView => ({
  available: true,
  holder: 'creator',
  blocked: null,
  countries: ['CH', 'DE', 'AT'],
  account: null,
  guardian: null,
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

describe('following the account after the way back', () => {
  const ready = view({ ready: true, account: account({ state: 'active' }) });
  const needsMore = view({ account: account({ state: 'restricted', actionNeeded: true }) });
  const checking = view({ account: account({ state: 'verifying' }) });
  const unfinished = view({ account: account({ actionNeeded: true }) });
  const timing = { everyMs: 3000, settleMs: 15_000, limitMs: 60_000 };

  /** Runs the follow-up against `reads` (null: the look failed; past the end: as the last). */
  async function follow(first: PayoutsView, reads: (PayoutsView | null)[], gone = Infinity) {
    const events: string[] = [];
    let looks = 0;
    let elapsed = 0;
    await followReturn(
      {
        read: () => {
          const next = reads[Math.min(looks, reads.length - 1)] ?? null;
          looks += 1;
          return Promise.resolve(next);
        },
        wait: (ms) => {
          elapsed += ms;
          return Promise.resolve();
        },
        show: (shown) => events.push(`show ${payoutStep(shown)} @${elapsed}`),
        say: (notice) => events.push(`say ${notice} @${elapsed}`),
        alive: () => elapsed < gone,
      },
      first,
      timing,
    );
    return { events, looks };
  }

  it('looks again only while Stripe may still change the step', () => {
    expect(followsAfterReturn('continue')).toBe(true);
    expect(followsAfterReturn('fix')).toBe(true);
    expect(followsAfterReturn('check')).toBe(true);
    for (const step of ['setup', 'done', 'rejected', 'consent', 'unavailable'] as const) {
      expect(followsAfterReturn(step)).toBe(false);
    }
  });

  it('says at once that payouts are set up, without looking again', async () => {
    expect(await follow(ready, [])).toEqual({ events: ['say ready @0'], looks: 0 });
  });

  it('takes the state Stripe reaches seconds later, without «needs more» first', async () => {
    // The preview on 14.12.2026: restricted on the way back, active eight seconds later.
    const { events, looks } = await follow(needsMore, [needsMore, needsMore, ready]);
    expect(events).toEqual(['show done @9000', 'say ready @9000']);
    expect(looks).toBe(3);
  });

  it('says «needs more» once it stood long enough to be meant', async () => {
    const { events } = await follow(needsMore, [needsMore]);
    expect(events).toEqual(['say needed @15000']);
  });

  it('says «not finished» once it stood, as when the holder left the form early', async () => {
    const { events } = await follow(unfinished, [unfinished, null, unfinished]);
    expect(events).toEqual(['say unfinished @15000']);
  });

  it('counts the time a changed step stands from its change', async () => {
    const { events } = await follow(unfinished, [unfinished, needsMore]);
    expect(events).toEqual(['show fix @6000', 'say needed @21000']);
  });

  it('says at once that Stripe is checking, and then that payouts are set up', async () => {
    const { events } = await follow(needsMore, [checking, checking, ready]);
    expect(events).toEqual([
      'show check @3000',
      'say checking @3000',
      'show done @9000',
      'say ready @9000',
    ]);
  });

  it('keeps looking while Stripe checks, until the limit', async () => {
    const { events, looks } = await follow(checking, [checking]);
    expect(events).toEqual(['say checking @0']);
    expect(looks).toBe(20);
  });

  it('says «needs more» when the check ends with a question', async () => {
    const { events } = await follow(checking, [checking, needsMore, needsMore]);
    expect(events).toEqual(['say checking @0', 'show fix @6000', 'say needed @21000']);
  });

  it('stops without a word once the page is gone', async () => {
    expect(await follow(needsMore, [needsMore, ready], 3000)).toEqual({ events: [], looks: 0 });
  });

  it('says how it stands at once where Stripe changes nothing more', async () => {
    const rejected = view({ account: account({ state: 'rejected' }) });
    expect(await follow(rejected, [])).toEqual({ events: ['say unfinished @0'], looks: 0 });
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

describe('the guardian and a rejected account (F-53)', () => {
  const guardian = { name: 'Eva', email: 'eva@example.test', link: null };

  it('sets up a new account once an admin allowed it after a rejection', () => {
    const rejected = account({ state: 'rejected' });
    expect(payoutStep(view({ account: rejected }))).toBe('rejected');
    expect(payoutStep(view({ account: { ...rejected, newAccountAllowed: true } }))).toBe('setup');
  });

  it('offers the link to the guardian while the account in their name is to be set up', () => {
    const minor = view({ holder: 'guardian', guardian });
    expect(offersGuardianLink(minor, 'setup')).toBe(true);
    expect(offersGuardianLink(minor, 'continue')).toBe(true);
    expect(offersGuardianLink(minor, 'fix')).toBe(true);
    expect(offersGuardianLink(minor, 'check')).toBe(true);
    expect(offersGuardianLink(minor, 'done')).toBe(false);
    expect(offersGuardianLink(minor, 'rejected')).toBe(false);
    expect(offersGuardianLink(view({ holder: 'guardian' }), 'setup')).toBe(false);
    expect(offersGuardianLink(view({ guardian }), 'setup')).toBe(false);
    expect(offersGuardianLink({ ...minor, ownAccountDue: true }, 'setup')).toBe(false);
  });

  it('says an account of a replaced person after a lock and before the review', () => {
    expect(mainWaitOf(['holder', 'review'])).toBe('holder');
    expect(mainWaitOf(['locked', 'holder'])).toBe('locked');
  });
});

describe('the step on the page of the guardian link (F-53, point 1)', () => {
  const setup = (change: Partial<PayoutSetupView> = {}): PayoutSetupView => ({
    pageName: 'Mara',
    guardianName: 'Eva',
    expiresAt: '2026-12-22T10:00:00.000Z',
    available: true,
    countries: ['CH'],
    account: null,
    ready: false,
    ...change,
  });

  it('follows the account in their name', () => {
    expect(setupStepOf(setup({ available: false }))).toBe('unavailable');
    expect(setupStepOf(setup())).toBe('setup');
    expect(setupStepOf(setup({ ready: true, account: account({ state: 'active' }) }))).toBe('done');
    expect(setupStepOf(setup({ account: account() }))).toBe('continue');
    expect(setupStepOf(setup({ account: account({ state: 'restricted' }) }))).toBe('fix');
    expect(setupStepOf(setup({ account: account({ state: 'verifying' }) }))).toBe('check');
    expect(
      setupStepOf(setup({ account: account({ state: 'verifying', actionNeeded: true }) })),
    ).toBe('fix');
    expect(setupStepOf(setup({ account: account({ state: 'active' }) }))).toBe('check');
    expect(setupStepOf(setup({ account: account({ state: 'rejected' }) }))).toBe('rejected');
    expect(
      setupStepOf(setup({ account: account({ state: 'rejected', newAccountAllowed: true }) })),
    ).toBe('setup');
  });
});
