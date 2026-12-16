import { describe, expect, it } from 'vitest';
import { tokenOf } from '../guardian/token';
import {
  areaChoicesOf,
  canOpen,
  checklistOf,
  draftsAfterSave,
  draftsFrom,
  hasPicture,
  nextStep,
  offerDraftFrom,
  pictureUrl,
  previousStep,
  priceText,
  progressOf,
  readPrice,
  stageTone,
  stepOfPathname,
  stepOfSegment,
  stepPath,
  STEP_SEGMENTS,
  tipAmountsText,
  type CreatorView,
  type OnboardingState,
} from './model';

const SETTINGS: OnboardingState['settings'] = {
  domain: 'aera.test',
  currency: 'CHF',
  feeBasisPoints: 1000,
  priceMin: 100,
  priceMax: 99_900,
  pictureMaxBytes: 10 * 1024 * 1024,
  measurementConsentVersion: 'messung-2026-12',
  supportEmail: null,
};

function creator(overrides: Partial<CreatorView> = {}): CreatorView {
  return {
    id: 'creator-1',
    address: 'mara',
    name: 'Mara',
    accentColor: '#f4a37a',
    avatar: null,
    cover: null,
    types: ['music'],
    areaChoices: { on: [], off: [] },
    areasOn: ['posts', 'membership', 'tips'],
    patreonMovePlanned: false,
    offer: null,
    guardian: null,
    stepReached: 'types',
    completedAt: null,
    ...overrides,
  };
}

function state(
  overrides: { creator?: CreatorView | null; minor?: boolean | null } = {},
): OnboardingState {
  const minor = overrides.minor === undefined ? false : overrides.minor;
  return {
    person: {
      email: 'mara@example.test',
      birthDate: minor === null ? null : { year: minor ? 2010 : 1990, month: 3, day: 7 },
      birthDateLocked: false,
      minor,
      measurementConsent: true,
    },
    creator: overrides.creator === undefined ? creator() : overrides.creator,
    resume: 'types',
    settings: SETTINGS,
  };
}

describe('paths of the steps', () => {
  it('maps every step to its address and back', () => {
    for (const [step, segment] of Object.entries(STEP_SEGMENTS)) {
      expect(stepPath(step as keyof typeof STEP_SEGMENTS)).toBe(`/start/${segment}`);
      expect(stepOfSegment(segment)).toBe(step);
      expect(stepOfPathname(`/start/${segment}`)).toBe(step);
      expect(stepOfPathname(`/start/${segment}/`)).toBe(step);
    }
  });

  it('knows no other addresses', () => {
    expect(stepOfSegment('unbekannt')).toBeNull();
    expect(stepOfPathname('/start')).toBeNull();
    expect(stepOfPathname('/anmelden/typ')).toBeNull();
  });
});

describe('flow and progress', () => {
  it('opens only step 1 before the page exists', () => {
    const fresh = state({ creator: null });
    expect(canOpen('name', fresh)).toBe(true);
    expect(canOpen('types', fresh)).toBe(false);
  });

  it('opens the steps reached, and the consent only under 18', () => {
    const adult = state({ creator: creator({ stepReached: 'areas' }) });
    expect(canOpen('areas', adult)).toBe(true);
    expect(canOpen('look', adult)).toBe(false);
    expect(canOpen('consent', adult)).toBe(false);
    const minor = state({ minor: true, creator: creator({ stepReached: 'consent' }) });
    expect(canOpen('consent', minor)).toBe(true);
    expect(canOpen('types', minor)).toBe(false);
  });

  it('puts the consent between step 1 and 2 under 18', () => {
    const adult = state();
    const minor = state({ minor: true });
    expect(nextStep('name', adult)).toBe('types');
    expect(nextStep('name', minor)).toBe('consent');
    expect(nextStep('consent', minor)).toBe('types');
    expect(previousStep('types', adult)).toBe('name');
    expect(previousStep('types', minor)).toBe('consent');
    expect(previousStep('name', adult)).toBe('name');
    expect(nextStep('offer', adult)).toBe('done');
  });

  it('fills the bar as the template does', () => {
    const reachedLook = state({ creator: creator({ stepReached: 'look' }) });
    expect(progressOf('types', reachedLook)).toEqual({ current: 1, filled: 1, reached: 3 });
    const minor = state({ minor: true, creator: creator({ stepReached: 'consent' }) });
    expect(progressOf('consent', minor)).toEqual({ current: -1, filled: 0, reached: 0 });
    const done = state({ creator: creator({ stepReached: 'done' }) });
    expect(progressOf('done', done)).toEqual({ current: -1, filled: 4, reached: 4 });
  });
});

describe('stage and pictures', () => {
  it('takes the chosen colour on «look» and a tone elsewhere', () => {
    expect(stageTone('look', '#123456')).toBe('#123456');
    expect(stageTone('offer', '#123456')).toBe('#f6ae88');
  });

  it('shows the public variants and no refused picture', () => {
    expect(pictureUrl('c', 'avatar', 'm')).toBe('/v1/creators/c/media/m/files/s400');
    expect(pictureUrl('c', 'cover', 'm')).toBe('/v1/creators/c/media/m/files/w900');
    expect(hasPicture(null)).toBe(false);
    expect(hasPicture({ id: 'm', status: 'rejected' })).toBe(false);
    expect(hasPicture({ id: 'm', status: 'processing' })).toBe(true);
  });
});

describe('prices', () => {
  it('writes prices as the template shows them', () => {
    expect(priceText(500)).toBe('5');
    expect(priceText(750)).toBe('7.50');
    expect(priceText(99_900)).toBe('999');
    expect(tipAmountsText([300, 500, 1000], 'CHF')).toBe('CHF 3, 5, 10');
    expect(tipAmountsText([250], 'CHF')).toBe('CHF 2.50');
  });

  it('reads the field in francs, in Rappen without fractions', () => {
    expect(readPrice('7.50')).toEqual({ ok: true, amount: 750 });
    expect(readPrice('7,5')).toEqual({ ok: true, amount: 750 });
    expect(readPrice(' 12 ')).toEqual({ ok: true, amount: 1200 });
    expect(readPrice('7.53')).toEqual({ ok: true, amount: 755 });
    expect(readPrice('fünf')).toEqual({ ok: false, problem: 'invalid' });
    expect(readPrice('0.50')).toEqual({ ok: false, problem: 'too_low' });
    expect(readPrice('1000')).toEqual({ ok: false, problem: 'too_high' });
  });
});

describe('drafts', () => {
  it('starts the offer with the suggestion and no kind', () => {
    expect(offerDraftFrom(null, 'Mitglied')).toEqual({
      kind: null,
      tierName: 'Mitglied',
      priceText: '5',
      tipSet: '3-5-10',
    });
    expect(offerDraftFrom({ kind: 'none' }, 'Mitglied').kind).toBeNull();
  });

  it('takes a saved tier or tip set', () => {
    const tier = offerDraftFrom(
      {
        kind: 'tier',
        tierId: 't',
        name: 'Freundeskreis',
        price: { amount: 750, currency: 'CHF' },
      },
      'Mitglied',
    );
    expect(tier).toMatchObject({ kind: 'tier', tierName: 'Freundeskreis', priceText: '7.50' });
    const tip = offerDraftFrom(
      { kind: 'tip', tipSet: '5-10-20', amounts: [500, 1000, 2000], currency: 'CHF' },
      'Mitglied',
    );
    expect(tip).toMatchObject({ kind: 'tip', tipSet: '5-10-20' });
    const ownAmounts = offerDraftFrom(
      { kind: 'tip', tipSet: null, amounts: [700], currency: 'CHF' },
      'Mitglied',
    );
    expect(ownAmounts.tipSet).toBe('3-5-10');
  });

  it('fills the forms from the server', () => {
    const drafts = draftsFrom(
      state({
        creator: creator({ areaChoices: { on: ['shop'], off: ['tips'] } }),
      }),
      'Mitglied',
    );
    expect(drafts.name).toMatchObject({
      name: 'Mara',
      address: 'mara',
      addressEdited: true,
      birthDate: { day: '07', month: '03', year: '1990' },
    });
    expect(drafts.areas).toEqual({ shop: true, tips: false });
    const empty = draftsFrom(state({ creator: null, minor: null }), 'Mitglied');
    expect(empty.name).toMatchObject({
      name: '',
      addressEdited: false,
      birthDate: { day: '', month: '', year: '' },
    });
    expect(empty.color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('keeps what was typed in the saved step and follows the server elsewhere', () => {
    const before = draftsFrom(state(), 'Mitglied');
    const typed = {
      ...before,
      name: { ...before.name, name: 'Mara Live' },
      types: ['music', 'video'] as const,
      color: '#000000',
    };
    const after = state({ creator: creator({ types: ['music'], accentColor: '#ffffff' }) });
    const savedTypes = draftsAfterSave(typed, after, 'types', 'Mitglied');
    expect(savedTypes.name.name).toBe('Mara Live');
    expect(savedTypes.types).toEqual(['music', 'video']);
    expect(savedTypes.color).toBe('#ffffff');
    const savedLook = draftsAfterSave(typed, after, 'look', 'Mitglied');
    expect(savedLook.types).toEqual(['music']);
    expect(savedLook.color).toBe('#000000');
  });

  it('never sends a closed area as on', () => {
    const choices = { inbox: true, courses: true, shop: true, tips: false } as const;
    // In the order of AREAS.
    expect(areaChoicesOf(choices, false)).toEqual({ on: ['shop', 'inbox'], off: ['tips'] });
    expect(areaChoicesOf(choices, true)).toEqual({ on: ['shop'], off: ['tips'] });
  });
});

describe('the checklist of the draft', () => {
  it('lists what is missing for an adult without pictures and offer', () => {
    const items = checklistOf(state({ creator: creator({ stepReached: 'done' }) }));
    expect(items.map((item) => [item.id, item.done])).toEqual([
      ['nameAddress', true],
      ['areas', true],
      ['pictures', false],
      ['firstOffer', false],
      ['payout', false],
      ['firstPost', false],
      ['publish', false],
    ]);
    expect(items[0]).toMatchObject({ host: 'mara.aera.test' });
  });

  it('counts pictures, a tier and the Patreon move', () => {
    const items = checklistOf(
      state({
        creator: creator({
          avatar: { id: 'a', status: 'ready' },
          cover: { id: 'c', status: 'rejected' },
          offer: {
            kind: 'tier',
            tierId: 't',
            name: 'Mitglied',
            price: { amount: 500, currency: 'CHF' },
          },
          patreonMovePlanned: true,
          areasOn: ['membership'],
        }),
      }),
    );
    expect(items.map((item) => item.id)).toEqual([
      'nameAddress',
      'areas',
      'look',
      'offerTier',
      'tiers',
      'payout',
      'patreon',
      'publish',
    ]);
    expect(items[2]).toMatchObject({ avatar: true, cover: false });
    expect(items[3]).toMatchObject({ name: 'Mitglied', amount: 500, currency: 'CHF' });
  });

  it('shows the consent under 18, done once given', () => {
    const guardian = {
      name: 'Eva',
      email: 'eva@example.test',
      requestedAt: '2026-12-01T10:00:00.000Z',
      givenAt: null,
      revokedAt: null,
    };
    const asked = checklistOf(
      state({
        minor: true,
        creator: creator({
          guardian: { ...guardian, status: 'requested' },
          offer: { kind: 'tip', tipSet: '3-5-10', amounts: [300, 500, 1000], currency: 'CHF' },
        }),
      }),
    );
    expect(asked.find((item) => item.id === 'consent')).toMatchObject({ done: false });
    expect(asked.find((item) => item.id === 'payout')).toMatchObject({ minor: true });
    expect(asked.some((item) => item.id === 'firstOffer' || item.id === 'tiers')).toBe(false);
    const given = checklistOf(
      state({
        minor: true,
        creator: creator({
          guardian: { ...guardian, status: 'given', givenAt: '2026-12-02T10:00:00.000Z' },
        }),
      }),
    );
    expect(given.find((item) => item.id === 'consent')).toMatchObject({ done: true });
  });

  it('is empty before the page exists', () => {
    expect(checklistOf(state({ creator: null }))).toEqual([]);
  });
});

describe('the link of the consent e-mail', () => {
  it('reads the token from the fragment only', () => {
    expect(tokenOf('#token=abc_DEF-123')).toBe('abc_DEF-123');
    expect(tokenOf('token=abc')).toBe('abc');
    expect(tokenOf('')).toBeNull();
    expect(tokenOf('#token=')).toBeNull();
    expect(tokenOf('#other=1')).toBeNull();
  });
});
