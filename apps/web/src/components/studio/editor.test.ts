import { DEFAULT_GLASS } from '@aera/domain';
import { describe, expect, it } from 'vitest';
import type { PageEditorView, TierEditorView } from '../page/model';
import { ratesOf } from '../page/offers';
import { postForm, type PostForm, type PostFormSettings } from '../page/posts';
import {
  earlyStepsOf,
  fromTierOf,
  guestPreview,
  saleChoiceOf,
  shownGlass,
  tierSteps,
  withEarlyHours,
  withEarlyInStep,
  withFromTier,
  withOwnGlass,
  withSaleChoice,
} from './editor';

const MARK = '[Ab hier gesperrt]';
const now = new Date('2026-12-17T12:00:00.000Z');
const rates = ratesOf({ date: '2026-12-16', perEuro: { CHF: 936_500, USD: 1_081_200 } });
const atelier = 'a0000000-0000-4000-8000-000000000001';
const basis = 'a0000000-0000-4000-8000-000000000002';
const pass = 'a0000000-0000-4000-8000-000000000003';

function tier(id: string, name: string, chf: number | null): TierEditorView {
  return {
    id,
    kind: 'paid',
    name,
    benefits: [],
    seatLimit: null,
    prices:
      chf === null
        ? []
        : [
            { currency: 'CHF', amount: chf, interval: 'month', converted: false },
            { currency: 'CHF', amount: chf * 10, interval: 'year', converted: false },
            { currency: 'EUR', amount: chf + 100, interval: 'month', converted: false },
          ],
    members: 0,
  };
}

// Listed out of price order: the steps sort them as fans see them.
const tiers: TierEditorView[] = [
  tier(atelier, 'Atelier', 1200),
  tier(basis, 'Basis', 500),
  tier(pass, 'Studio-Pass', 2500),
  { ...tier('f', 'Follower', null), kind: 'free' },
];
const settings: PostFormSettings = {
  main: 'CHF',
  currencies: ['CHF', 'EUR'],
  rates,
  mark: MARK,
  offers: { paidTierIds: [atelier, basis, pass], freeTier: true },
};
const view: Pick<PageEditorView, 'glass' | 'tiers'> = { glass: DEFAULT_GLASS, tiers };
const steps = tierSteps(tiers, 'CHF');

const form = (changes: Partial<PostForm> = {}): PostForm => ({
  ...postForm(
    null,
    {
      postDefaults: { audience: 'public', tierIds: [], single: false, priceTemplateId: null },
      priceTemplates: [],
    },
    settings,
  ),
  title: 'Studio-Tagebuch',
  text: `Frei für alle.\n\n${MARK}\n\nNur für Mitglieder.`,
  ...changes,
});
const closed = (changes: Partial<PostForm> = {}) =>
  form({
    access: {
      audience: 'members',
      tierIds: [],
      single: false,
      later: form().access.later,
      early: null,
    },
    ...changes,
  });

describe('who may read, as the four choices of image 6 (V-1)', () => {
  it('reads the choice from the access', () => {
    const access = form().access;
    expect(saleChoiceOf({ ...access, audience: 'public' })).toBe('public');
    expect(saleChoiceOf({ ...access, audience: 'purchase' })).toBe('purchase');
    expect(saleChoiceOf({ ...access, audience: 'members', single: false })).toBe('members');
    expect(saleChoiceOf({ ...access, audience: 'tiers', single: true })).toBe('membersOrPurchase');
    expect(saleChoiceOf({ ...access, audience: 'followers', single: true })).toBe(
      'membersOrPurchase',
    );
  });

  it('sets the access from the choice, keeping which members it was', () => {
    const access = { ...form().access, audience: 'tiers' as const, tierIds: [pass] };
    expect(withSaleChoice(access, 'membersOrPurchase', settings.offers)).toMatchObject({
      audience: 'tiers',
      tierIds: [pass],
      single: true,
    });
    expect(withSaleChoice(access, 'public', settings.offers)).toMatchObject({
      audience: 'public',
      single: false,
    });
    expect(withSaleChoice(access, 'purchase', settings.offers)).toMatchObject({
      audience: 'purchase',
      single: false,
    });
    const fromPublic = withSaleChoice(form().access, 'members', settings.offers);
    expect(fromPublic).toMatchObject({ audience: 'members', single: false });
    const followersOnly = withSaleChoice(form().access, 'members', {
      paidTierIds: [],
      freeTier: true,
    });
    expect(followersOnly.audience).toBe('followers');
  });
});

describe('«Ab Stufe»', () => {
  it('orders the paid tiers by their monthly price, without the follower tier', () => {
    expect(steps.map((step) => step.name)).toEqual(['Basis', 'Atelier', 'Studio-Pass']);
    const unpriced = tierSteps([tier('x', 'Ohne Preis', null), ...tiers], 'CHF');
    expect(unpriced.map((step) => step.name)).toEqual([
      'Basis',
      'Atelier',
      'Studio-Pass',
      'Ohne Preis',
    ]);
  });

  it('opens a post to a tier and every dearer one', () => {
    const access = withFromTier(form().access, `tier:${atelier}`, steps);
    expect(access).toMatchObject({ audience: 'tiers', tierIds: [atelier, pass] });
    expect(fromTierOf(access, steps)).toBe(`tier:${atelier}`);
    expect(fromTierOf({ ...access, tierIds: [pass, atelier] }, steps)).toBe(`tier:${atelier}`);
  });

  it('knows followers, every paid tier and tiers chosen one by one', () => {
    const access = form().access;
    expect(fromTierOf(withFromTier(access, 'followers', steps), steps)).toBe('followers');
    expect(withFromTier(access, 'members', steps)).toMatchObject({
      audience: 'members',
      tierIds: [],
    });
    expect(fromTierOf({ ...access, audience: 'members' }, steps)).toBe('members');
    const chosen = { ...access, audience: 'tiers' as const, tierIds: [basis, pass] };
    expect(fromTierOf(chosen, steps)).toBe('chosen');
    expect(withFromTier(chosen, 'chosen', steps).tierIds).toEqual([basis, pass]);
    expect(withFromTier(access, 'chosen', steps)).toMatchObject({ audience: 'tiers', tierIds: [] });
    expect(withFromTier(access, 'tier:unknown', steps).tierIds).toEqual([]);
  });
});

describe('the glass of this post (M-7)', () => {
  it('shows the page’s until a change makes it the post’s own', () => {
    expect(shownGlass({ glass: null }, DEFAULT_GLASS)).toBe(DEFAULT_GLASS);
    const own = withOwnGlass({ glass: null }, DEFAULT_GLASS, { strength: 3 });
    expect(own).toEqual({ ...DEFAULT_GLASS, strength: 3 });
    expect(withOwnGlass({ glass: own }, DEFAULT_GLASS, { teaser: 'short' })).toEqual({
      ...own,
      teaser: 'short',
    });
  });
});

describe('«So sehen es Nicht-Mitglieder» (V-5, M-1 to M-9)', () => {
  it('shows a public post whole, without glass', () => {
    const preview = guestPreview(form(), view, settings, now);
    expect(preview.kind).toBe('post');
    if (preview.kind !== 'post') return;
    expect(preview.post).toMatchObject({ open: true, glass: null, unlock: null });
    expect(preview.post.body.free).toBe('Frei für alle.\n\nNur für Mitglieder.');
  });

  it('keeps the locked text out of a closed post and offers the cheapest tier', () => {
    const preview = guestPreview(closed(), view, settings, now);
    if (preview.kind !== 'post') throw new Error('hidden');
    const { post } = preview;
    expect(post.open).toBe(false);
    expect(post.body).toEqual({ free: 'Frei für alle.', locked: null });
    expect(JSON.stringify(post)).not.toContain('Nur für Mitglieder');
    expect(post.lockedLength).toBe([...'Nur für Mitglieder.'].length);
    expect(post.glass).toEqual({ visibility: 'glass', strength: 2, text: '' });
    expect(post.unlock?.tierPrices).toEqual([
      { currency: 'CHF', amount: 500 },
      { currency: 'EUR', amount: 600 },
    ]);
    expect(post.unlock?.single).toBeNull();
    expect(post.title).toBe('Studio-Tagebuch');
  });

  it('offers only the tiers from «Ab Stufe» on, and the single price', () => {
    const access = withFromTier(closed().access, `tier:${atelier}`, steps);
    const preview = guestPreview(
      closed({ access: { ...access, single: true } }),
      view,
      settings,
      now,
    );
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.unlock?.tierPrices[0]).toEqual({ currency: 'CHF', amount: 1200 });
    expect(preview.post.unlock?.single?.prices[0]).toMatchObject({ currency: 'CHF', amount: 300 });
  });

  it('cuts a post without the mark at the teaser of its glass', () => {
    const text = 'Erster Satz für alle. Zweiter Satz für alle. '.repeat(10).trim();
    const own = withOwnGlass({ glass: null }, DEFAULT_GLASS, { teaser: 'short', strength: 3 });
    const preview = guestPreview(closed({ text, glass: own }), view, settings, now);
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.body.free.length).toBeGreaterThan(0);
    expect(preview.post.body.free.length).toBeLessThanOrEqual(200);
    expect(preview.post.glass?.strength).toBe(3);
    const none = guestPreview(closed({ text }), view, settings, now);
    if (none.kind !== 'post') throw new Error('hidden');
    expect(none.post.body.free).toBe('');
  });

  it('shows whole paragraphs as «Sichtbarer Anfang» (image 6), never the last one', () => {
    const text = 'Diese Woche habe ich umgebaut.\n\nDas Licht kommt von links.\n\nDer Aufbauplan.';
    const two = withOwnGlass({ glass: null }, DEFAULT_GLASS, { teaser: 'paragraphs2' });
    const preview = guestPreview(closed({ text, glass: two }), view, settings, now);
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.body.free).toBe(
      'Diese Woche habe ich umgebaut.\n\nDas Licht kommt von links.',
    );
    expect(preview.post.body.locked).toBeNull();
    expect(JSON.stringify(preview)).not.toContain('Aufbauplan');
    const three = withOwnGlass({ glass: null }, DEFAULT_GLASS, { teaser: 'paragraphs3' });
    const capped = guestPreview(closed({ text, glass: three }), view, settings, now);
    if (capped.kind !== 'post') throw new Error('hidden');
    expect(capped.post.body.free).toBe(preview.post.body.free);
  });

  it('shows only the title, or nothing at all (M-8)', () => {
    const title = guestPreview(closed({ visibility: 'title' }), view, settings, now);
    if (title.kind !== 'post') throw new Error('hidden');
    expect(title.post.body.free).toBe('');
    expect(title.post.glass?.visibility).toBe('title');
    expect(title.post.lockedLength).toBe(0);
    expect(guestPreview(closed({ visibility: 'hidden' }), view, settings, now)).toEqual({
      kind: 'hidden',
    });
  });

  it('hides the title when the glass says so', () => {
    const glass = { ...DEFAULT_GLASS, showTitle: false, showDate: false };
    const preview = guestPreview(closed({ glass }), view, settings, now);
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.title).toBeNull();
    expect(preview.post.publishedAt).toBeNull();
  });

  it('blurs locked pictures and leaves open ones, only once checked', () => {
    const upload = (id: string, locked: boolean, status: 'ready' | 'processing' = 'ready') => ({
      id,
      fileName: `${id}.jpg`,
      byteSize: 1000,
      status,
      locked,
      description: '',
    });
    const preview = guestPreview(
      closed({
        kind: 'image',
        uploads: [upload('open', false), upload('locked', true), upload('new', true, 'processing')],
        glass: { ...DEFAULT_GLASS, strength: 1 },
      }),
      view,
      settings,
      now,
    );
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.media.map((media) => media.id)).toEqual(['open']);
    expect(preview.post.lockedMedia).toBe(1);
    expect(preview.post.lockedPreviews).toEqual([
      {
        purpose: 'image',
        picture: { id: 'locked', variant: 'blur-1', width: null, height: null },
        durationMs: null,
        file: null,
      },
    ]);
  });

  it('opens to followers for free, and tells of a later opening', () => {
    const later = { on: true, audience: 'public' as const, at: '2026-12-24T18:00' };
    const preview = guestPreview(
      closed({ access: { audience: 'followers', tierIds: [], single: false, later, early: null } }),
      view,
      settings,
      now,
    );
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.unlock?.followers).toBe(true);
    expect(preview.post.unlock?.later?.audience).toBe('public');
  });

  it('shows a scheduled post as it will be when it goes live', () => {
    const later = { on: true, audience: 'public' as const, at: '2026-12-20T10:00' };
    const preview = guestPreview(
      closed({
        schedule: '2026-12-21T10:00',
        access: { audience: 'members', tierIds: [], single: false, later, early: null },
      }),
      view,
      settings,
      now,
    );
    if (preview.kind !== 'post') throw new Error('hidden');
    // Public before it goes live: open for everyone from the start.
    expect(preview.post.open).toBe(true);
  });
});

describe('«Früher Zugang für …» (V-10, image 6)', () => {
  const access = closed().access;
  const fromBasis = withFromTier(access, `tier:${basis}`, steps);

  it('is for the tiers of the post but the cheapest, and for every tier before followers', () => {
    expect(earlyStepsOf(fromBasis, steps).map((step) => step.name)).toEqual([
      'Atelier',
      'Studio-Pass',
    ]);
    expect(earlyStepsOf(withFromTier(access, `tier:${atelier}`, steps), steps)).toEqual([
      { id: pass, name: 'Studio-Pass' },
    ]);
    expect(earlyStepsOf({ audience: 'members', tierIds: [] }, steps).map((s) => s.id)).toEqual([
      atelier,
      pass,
    ]);
    expect(earlyStepsOf({ audience: 'followers', tierIds: [] }, steps)).toHaveLength(3);
    expect(earlyStepsOf({ audience: 'tiers', tierIds: [pass] }, steps)).toEqual([]);
    expect(earlyStepsOf({ audience: 'public', tierIds: [] }, steps)).toEqual([]);
    expect(earlyStepsOf({ audience: 'purchase', tierIds: [] }, steps)).toEqual([]);
  });

  it('keeps its hours and follows «Ab Stufe», or goes where no tier comes first', () => {
    const early = withEarlyHours(fromBasis, 48, steps);
    expect(early.early).toEqual({ tierIds: [atelier, pass], hours: 48 });
    expect(withEarlyHours(early, null, steps).early).toBeNull();
    const fromAtelier = withEarlyInStep(withFromTier(early, `tier:${atelier}`, steps), steps);
    expect(fromAtelier.early).toEqual({ tierIds: [pass], hours: 48 });
    const top = withEarlyInStep(withFromTier(early, `tier:${pass}`, steps), steps);
    expect(top.early).toBeNull();
    expect(withEarlyInStep(fromBasis, steps)).toBe(fromBasis);
    expect(
      withEarlyHours({ ...fromBasis, audience: 'public', tierIds: [] }, 24, steps).early,
    ).toBeNull();
  });

  it('shows visitors the price of the tiers that read it first, and when it opens', () => {
    const preview = guestPreview(
      closed({ access: withEarlyHours(fromBasis, 48, steps) }),
      view,
      settings,
      now,
    );
    if (preview.kind !== 'post') throw new Error('hidden');
    expect(preview.post.unlock?.tierPrices).toEqual([
      { currency: 'CHF', amount: 1200 },
      { currency: 'EUR', amount: 1300 },
    ]);
    expect(preview.post.unlock?.early).toEqual({
      until: new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString(),
    });
    const plain = guestPreview(closed({ access: fromBasis }), view, settings, now);
    if (plain.kind !== 'post') throw new Error('hidden');
    expect(plain.post.unlock?.early).toBeNull();
    expect(plain.post.unlock?.tierPrices[0]).toEqual({ currency: 'CHF', amount: 500 });
  });
});
