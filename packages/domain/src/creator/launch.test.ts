import { describe, expect, it } from 'vitest';
import type { Area } from './areas';
import {
  checklist,
  hasPaidOffers,
  missingForLaunch,
  progressOf,
  type LaunchFacts,
  type OfferFacts,
} from './launch';

const facts = (change: Partial<LaunchFacts> = {}): LaunchFacts => ({
  minor: false,
  consent: null,
  look: false,
  areas: ['posts'],
  paidOffers: false,
  payoutAvailable: false,
  payoutReady: false,
  livePosts: 0,
  tierBenefits: [],
  patreonPlanned: false,
  streamer: false,
  ...change,
});

const ids = (input: LaunchFacts) => checklist(input).map((item) => item.id);
const item = (input: LaunchFacts, id: string) => checklist(input).find((entry) => entry.id === id);

describe('the checklist until the page is live (MB-5, MB-6)', () => {
  it('starts with the page made and its look, in the order of the template', () => {
    const all = facts({
      minor: true,
      areas: ['posts', 'membership', 'stream'],
      patreonPlanned: true,
      streamer: true,
    });
    expect(ids(all)).toEqual([
      'setup',
      'look',
      'consent',
      'payout',
      'post',
      'tiers',
      'patreon',
      'channel',
    ]);
    expect(item(all, 'setup')).toEqual({ id: 'setup', required: false, done: true, later: false });
  });

  it('ticks what the onboarding did: a picture, the tiers with benefits, the consent', () => {
    const done = facts({
      minor: true,
      consent: 'given',
      look: true,
      areas: ['membership'],
      tierBenefits: [2, 1],
    });
    expect(item(done, 'look')?.done).toBe(true);
    expect(item(done, 'consent')?.done).toBe(true);
    expect(item(done, 'tiers')?.done).toBe(true);
  });

  it.each([
    ['no tier yet', [] as number[], false],
    ['a tier without benefits', [3, 0], false],
    ['every tier with benefits', [1], true],
  ])('calls the tiers complete only with %s → %s', (_, tierBenefits, done) => {
    expect(item(facts({ areas: ['membership'], tierBenefits }), 'tiers')).toEqual({
      id: 'tiers',
      required: false,
      done,
      later: false,
    });
  });

  it('leaves out what does not concern the page', () => {
    expect(ids(facts({ areas: [] }))).toEqual(['setup', 'look', 'payout']);
  });

  it('asks for consent under 18 only, and a revoked one is open again', () => {
    expect(ids(facts())).not.toContain('consent');
    for (const consent of [null, 'requested', 'revoked'] as const) {
      expect(item(facts({ minor: true, consent }), 'consent')).toEqual({
        id: 'consent',
        required: true,
        done: false,
        later: false,
      });
    }
  });

  it('keeps the move from Patreon and linking channels for later', () => {
    const later = facts({ patreonPlanned: true, streamer: true });
    expect(item(later, 'patreon')).toEqual({
      id: 'patreon',
      required: false,
      done: false,
      later: true,
    });
    expect(item(later, 'channel')).toEqual({
      id: 'channel',
      required: false,
      done: false,
      later: true,
    });
  });
});

describe('what publishing waits for (MB-8)', () => {
  // The table of BAUPLAN section 11: under 18, with and without anything
  // paid, without posts.
  it.each<[string, Partial<LaunchFacts>, string[]]>([
    ['an adult without paid offers and without a post', {}, ['post']],
    ['an adult without paid offers, with a post', { livePosts: 1 }, []],
    ['an adult without the posts area', { areas: [] }, []],
    ['an adult with paid offers', { paidOffers: true, livePosts: 1 }, ['payout']],
    [
      'an adult with paid offers and payouts set up',
      { paidOffers: true, payoutReady: true, livePosts: 1 },
      [],
    ],
    ['someone under 18 without consent', { minor: true, livePosts: 1 }, ['consent', 'payout']],
    [
      'someone under 18 with consent, without paid offers',
      { minor: true, consent: 'given', livePosts: 1 },
      ['payout'],
    ],
    [
      'someone under 18 with consent and payouts',
      { minor: true, consent: 'given', payoutReady: true, livePosts: 1 },
      [],
    ],
    [
      'someone under 18 whose consent was revoked',
      { minor: true, consent: 'revoked', payoutReady: true, livePosts: 1 },
      ['consent'],
    ],
  ])('%s: %j', (_, change, missing) => {
    expect(missingForLaunch(checklist(facts(change)))).toEqual(missing);
  });

  it('never waits for the picture, the tiers, Patreon or channels', () => {
    const page = facts({
      livePosts: 1,
      areas: ['posts', 'membership'],
      tierBenefits: [0],
      patreonPlanned: true,
      streamer: true,
    });
    expect(missingForLaunch(checklist(page))).toEqual([]);
  });

  it('shows the payout as coming later until it can be set up, required or not', () => {
    expect(item(facts({ paidOffers: true }), 'payout')).toEqual({
      id: 'payout',
      required: true,
      done: false,
      later: true,
    });
    expect(item(facts({ payoutAvailable: true }), 'payout')).toEqual({
      id: 'payout',
      required: false,
      done: false,
      later: false,
    });
    expect(item(facts({ payoutReady: true }), 'payout')?.later).toBe(false);
  });
});

describe('progress', () => {
  it('counts every item but those for later', () => {
    const page = facts({
      look: true,
      livePosts: 1,
      areas: ['posts', 'membership'],
      tierBenefits: [],
      patreonPlanned: true,
    });
    // setup, look and post done; tiers open; payout and Patreon for later.
    expect(progressOf(checklist(page))).toEqual({ done: 3, total: 4 });
  });
});

describe('paid offers (template: hasPaidOffers)', () => {
  const offers = (change: Partial<OfferFacts>): OfferFacts => ({
    areas: [],
    paidTiers: 0,
    products: 0,
    paidPosts: 0,
    ...change,
  });

  it.each<[string, Partial<OfferFacts>, boolean]>([
    ['nothing', {}, false],
    ['the membership area without a paid tier', { areas: ['membership'] }, false],
    ['a paid tier', { areas: ['membership'], paidTiers: 1 }, true],
    ['a paid tier with the area off', { paidTiers: 1 }, false],
    ['tips', { areas: ['tips'] }, true],
    ['paid messages', { areas: ['inbox'] }, true],
    ['the shop without products', { areas: ['shop'] }, false],
    ['a product', { areas: ['shop'], products: 2 }, true],
    ['a post that is not free', { paidPosts: 1 }, true],
    ['only free areas', { areas: ['posts', 'stream', 'courses', 'forum'] as Area[] }, false],
  ])('%s → %s', (_, change, paid) => {
    expect(hasPaidOffers(offers(change))).toBe(paid);
  });
});
