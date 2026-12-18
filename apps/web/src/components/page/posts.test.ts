import { describe, expect, it } from 'vitest';
import type {
  GlassSettings,
  LockedPreview,
  PostDefaults,
  PostEditView,
  PostFanView,
  PriceTemplate,
} from './model';
import { fieldOf, ratesOf, typeMainAmount } from './offers';
import {
  accessForm,
  accessLabel,
  earlyKept,
  earlyNoteFor,
  bodyOf,
  changeKind,
  chooseFront,
  defaultAccess,
  durationText,
  emailSwitchable,
  filtering,
  NO_POST_FILTER,
  postAnchor,
  pagePostPath,
  postsPath,
  firstPostProblem,
  fromLocalInput,
  frontAudience,
  glassLines,
  glassTiles,
  imageSources,
  insertMark,
  membersPossible,
  pollShares,
  postDate,
  postForm,
  postOffersOf,
  priceIn,
  purposeOf,
  paywallSelector,
  readAccess,
  readGlass,
  readPostForm,
  readTemplateName,
  scriptJson,
  showsGlass,
  structuredData,
  toLocalInput,
  unlockOffer,
  postTeaser,
  withAccess,
  withCollection,
  type PostForm,
  type PostFormSettings,
} from './posts';

const MARK = '[Ab hier gesperrt]';
const HOUR = 3_600_000;
const now = new Date('2026-12-11T12:00:00.000Z');
const rates = ratesOf({ date: '2026-12-10', perEuro: { CHF: 936_500, USD: 1_081_200 } });
const gold = 'a0000000-0000-4000-8000-000000000001';
const silver = 'a0000000-0000-4000-8000-000000000002';
const settings: PostFormSettings = {
  main: 'CHF',
  currencies: ['CHF', 'EUR', 'USD'],
  rates,
  mark: MARK,
  offers: { paidTierIds: [gold, silver], freeTier: true },
};
const publicDefaults: PostDefaults = {
  audience: 'public',
  tierIds: [],
  single: false,
  priceTemplateId: null,
};
const noTemplates = { postDefaults: publicDefaults, priceTemplates: [] };

function stored(overrides: Partial<PostEditView> = {}): PostEditView {
  return {
    id: 'p1',
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Frei lesbar.', locked: 'Nur für Mitglieder.' },
    status: 'published',
    publishAt: null,
    publishedAt: '2026-12-10T08:00:00.000Z',
    demotedWithTierId: null,
    access: { audience: 'members', tierIds: [], single: true, later: null, early: null },
    priceKind: 'fixed',
    prices: [{ currency: 'CHF', amount: 400, suggestedAmount: null, converted: false }],
    media: [],
    poll: null,
    linkUrl: null,
    visibility: 'glass',
    glass: null,
    tags: [],
    collectionIds: [],
    email: null,
    lockedAt: null,
    pinnedAt: null,
    sold: false,
    createdAt: '2026-12-10T07:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    ...overrides,
  };
}

const fresh = (changes: Partial<PostForm> = {}): PostForm => ({
  ...postForm(null, noTemplates, settings),
  title: 'Neue Demo',
  text: 'Ein paar Sätze.',
  ...changes,
});

describe('who may read', () => {
  it('folds followers and chosen tiers into the template’s «Mitglieder»', () => {
    expect(frontAudience('public')).toBe('public');
    expect(frontAudience('purchase')).toBe('purchase');
    expect(frontAudience('members')).toBe('members');
    expect(frontAudience('tiers')).toBe('members');
    expect(frontAudience('followers')).toBe('members');
  });

  it('knows the paid tiers and whether there is a follower tier', () => {
    const offers = postOffersOf({
      tiers: [
        {
          id: gold,
          kind: 'paid',
          name: 'Gold',
          benefits: [],
          seatLimit: null,
          prices: [],
          members: 0,
        },
        {
          id: 'f',
          kind: 'free',
          name: 'Follower',
          benefits: [],
          seatLimit: null,
          prices: [],
          members: 0,
        },
      ],
    });
    expect(offers).toEqual({ paidTierIds: [gold], freeTier: true });
    expect(membersPossible(offers)).toBe(true);
    expect(membersPossible({ paidTierIds: [], freeTier: false })).toBe(false);
  });

  it('starts new posts from the defaults while the tiers allow them', () => {
    const offers = settings.offers;
    expect(defaultAccess({ ...publicDefaults, audience: 'members', single: true }, offers)).toEqual(
      {
        audience: 'members',
        tierIds: [],
        single: true,
        later: { on: false, audience: 'public', at: '' },
        early: null,
      },
    );
    // A tier gone from the defaults is left out; with none left, all members.
    expect(
      defaultAccess({ ...publicDefaults, audience: 'tiers', tierIds: [gold, 'weg'] }, offers),
    ).toMatchObject({ audience: 'tiers', tierIds: [gold] });
    expect(
      defaultAccess({ ...publicDefaults, audience: 'tiers', tierIds: ['weg'] }, offers),
    ).toMatchObject({ audience: 'members', tierIds: [] });
    // Template: without a tier, «Mitglieder» falls back.
    expect(
      defaultAccess(
        { ...publicDefaults, audience: 'members', single: true },
        { paidTierIds: [], freeTier: true },
      ),
    ).toMatchObject({ audience: 'followers', single: true });
    expect(
      defaultAccess(
        { ...publicDefaults, audience: 'followers', single: true },
        { paidTierIds: [], freeTier: false },
      ),
    ).toMatchObject({ audience: 'public', single: false });
    expect(
      defaultAccess({ ...publicDefaults, audience: 'purchase', single: true }, offers),
    ).toMatchObject({ audience: 'purchase', single: false });
  });
});

describe('the form', () => {
  it('starts a new post as the template does, with CHF 3 for a single sale', () => {
    const form = postForm(null, noTemplates, settings);
    expect(form).toMatchObject({
      kind: 'text',
      title: '',
      text: '',
      uploads: [],
      answers: ['', ''],
      link: '',
      schedule: '',
      access: { audience: 'public', single: false },
      tags: '',
      collectionIds: [],
      email: false,
    });
    expect(fieldOf(form.sale.prices, 'CHF', 'amount').text).toBe('3');
    // 3 CHF / 0.9365 = 3.20 EUR.
    expect(fieldOf(form.sale.prices, 'EUR', 'amount').text).toBe('3.20');
  });

  it('takes the prices of the default template', () => {
    const template: PriceTemplate = {
      id: 't1',
      name: 'Standard',
      priceKind: 'flexible',
      prices: [{ currency: 'CHF', amount: 500, suggestedAmount: 800, converted: false }],
    };
    const form = postForm(
      null,
      { postDefaults: { ...publicDefaults, priceTemplateId: 't1' }, priceTemplates: [template] },
      settings,
    );
    expect(form.sale.priceKind).toBe('flexible');
    expect(fieldOf(form.sale.prices, 'CHF', 'amount').text).toBe('5');
    expect(fieldOf(form.sale.prices, 'CHF', 'suggested').text).toBe('8');
  });

  it('puts the mark between the parts of a post that is not public', () => {
    const form = postForm(stored(), noTemplates, settings);
    expect(form.text).toBe(`Frei lesbar.\n\n${MARK}\n\nNur für Mitglieder.`);
    expect(form.access).toMatchObject({ audience: 'members', single: true });
    expect(fieldOf(form.sale.prices, 'CHF', 'amount').text).toBe('4');

    const open = postForm(
      stored({
        access: { audience: 'public', tierIds: [], single: false, later: null, early: null },
        prices: [],
      }),
      noTemplates,
      settings,
    );
    expect(open.text).toBe('Frei lesbar.\n\nNur für Mitglieder.');
  });

  it('keeps uploads, answers, link, later access and the time of a scheduled post', () => {
    const publishAt = new Date(now.getTime() + 24 * HOUR).toISOString();
    const from = new Date(now.getTime() + 48 * HOUR).toISOString();
    const form = postForm(
      stored({
        kind: 'poll',
        status: 'scheduled',
        publishAt,
        access: {
          audience: 'members',
          tierIds: [],
          single: false,
          later: { audience: 'public', from },
          early: null,
        },
        poll: {
          options: [
            { id: 'o1', label: 'Ja', votes: 0 },
            { id: 'o2', label: 'Nein', votes: 0 },
          ],
          votes: 0,
        },
      }),
      noTemplates,
      settings,
    );
    expect(form.answers).toEqual(['Ja', 'Nein']);
    expect(form.schedule).toBe(toLocalInput(publishAt));
    expect(form.access.later).toEqual({ on: true, audience: 'public', at: toLocalInput(from) });

    const image = postForm(
      stored({
        kind: 'image',
        media: [
          {
            id: 'm1',
            purpose: 'image',
            fileName: 'a.jpg',
            byteSize: 10,
            status: 'ready',
            locked: true,
            description: 'Mara am Flügel',
          },
        ],
        linkUrl: null,
      }),
      noTemplates,
      settings,
    );
    expect(image.uploads).toEqual([
      {
        id: 'm1',
        fileName: 'a.jpg',
        byteSize: 10,
        status: 'ready',
        locked: true,
        description: 'Mara am Flügel',
      },
    ]);
    expect(
      postForm(stored({ kind: 'link', linkUrl: 'https://x.ch/' }), noTemplates, settings).link,
    ).toBe('https://x.ch/');
  });

  it('turns times into what a datetime field holds and back', () => {
    const at = new Date(2026, 11, 24, 18, 5);
    expect(toLocalInput(at)).toBe('2026-12-24T18:05');
    expect(fromLocalInput('2026-12-24T18:05')?.getTime()).toBe(at.getTime());
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('morgen')).toBeNull();
    expect(fromLocalInput('2026-13-45T99:99')).toBeNull();
    expect(toLocalInput('kein Datum')).toBe('');
  });

  it('drops uploads of another sort when the kind changes', () => {
    const form = fresh({
      kind: 'image',
      uploads: [
        {
          id: 'm1',
          fileName: 'a.jpg',
          byteSize: 1,
          status: 'ready',
          locked: false,
          description: '',
        },
      ],
    });
    expect(changeKind(form, 'image')).toBe(form);
    expect(changeKind(form, 'audio').uploads).toEqual([]);
    expect(changeKind(form, 'text')).toMatchObject({ kind: 'text', uploads: [] });
    expect(purposeOf('video')).toBe('video');
    expect(purposeOf('poll')).toBeNull();
  });

  it('keeps which members a post was for when «Mitglieder» is chosen again', () => {
    const access = fresh().access;
    const both = { paidTierIds: [gold], freeTier: true };
    expect(chooseFront(access, 'purchase', both).audience).toBe('purchase');
    expect(chooseFront(access, 'members', both).audience).toBe('members');
    expect(chooseFront(access, 'members', { paidTierIds: [], freeTier: true }).audience).toBe(
      'followers',
    );
    const tiers = { ...access, audience: 'tiers' as const, tierIds: [gold] };
    expect(chooseFront(tiers, 'members', both)).toBe(tiers);
  });

  it('locks the uploads of a post everyone read once it closes', () => {
    const upload = {
      id: 'm1',
      fileName: 'a.jpg',
      byteSize: 1,
      status: 'ready' as const,
      locked: false,
      description: '',
    };
    const form = fresh({ kind: 'image', uploads: [upload] });
    const closed = withAccess(form, { ...form.access, audience: 'members' });
    expect(closed.uploads.map((entry) => entry.locked)).toEqual([true]);
    // Between closed audiences each upload keeps its lock.
    const open = { ...closed, uploads: [upload] };
    expect(withAccess(open, { ...open.access, audience: 'purchase' }).uploads[0]?.locked).toBe(
      false,
    );
    expect(withAccess(open, { ...open.access, audience: 'public' }).uploads[0]?.locked).toBe(false);
  });

  it('splits the text at the mark, and keeps a public post whole', () => {
    expect(bodyOf(`Frei\n\n${MARK}\n\nGesperrt`, 'members', MARK)).toEqual({
      free: 'Frei',
      locked: 'Gesperrt',
    });
    // Without a mark the whole text is locked, as in the template.
    expect(bodyOf('Alles', 'members', MARK)).toEqual({ free: '', locked: 'Alles' });
    expect(bodyOf(`Frei\n\n${MARK}\n\nAuch frei`, 'public', MARK)).toEqual({
      free: 'Frei\n\nAuch frei',
      locked: '',
    });
  });

  it('puts the mark on a line of its own where the cursor is, once', () => {
    expect(insertMark('Erster Teil.  Zweiter Teil.', 12, 14, MARK)).toEqual({
      text: `Erster Teil.\n\n${MARK}\n\nZweiter Teil.`,
      caret: 14 + MARK.length + 2,
    });
    expect(insertMark('', 0, 0, MARK)).toEqual({ text: `${MARK}\n\n`, caret: MARK.length + 2 });
    expect(insertMark(`a ${MARK}`, 0, 0, MARK)).toBeNull();
  });
});

describe('reading the form', () => {
  it('reads a public text post as the API takes it', () => {
    const result = readPostForm(fresh({ title: '  Neue \n Demo ' }), settings, 'publish', now);
    expect(result).toEqual({
      ok: true,
      body: {
        kind: 'text',
        title: 'Neue Demo',
        body: { free: 'Ein paar Sätze.', locked: '' },
        media: [],
        pollOptions: [],
        linkUrl: null,
        access: { audience: 'public', tierIds: [], single: false, later: null, early: null },
        priceKind: 'fixed',
        prices: [],
        status: 'published',
        publishAt: null,
        visibility: 'glass',
        glass: null,
        tags: [],
        collectionIds: [],
        email: false,
      },
    });
    expect(readPostForm(fresh(), settings, 'draft', now)).toMatchObject({
      ok: true,
      body: { status: 'draft', publishAt: null },
    });
  });

  it('says what is missing (template: title and a few sentences)', () => {
    const result = readPostForm(fresh({ title: ' ', text: MARK }), settings, 'publish', now);
    expect(result).toMatchObject({ ok: false, errors: { title: 'empty', body: 'empty' } });
    if (!result.ok) expect(firstPostProblem(result.errors, 'CHF')).toBe('title');
    expect(readPostForm(fresh({ title: 'x'.repeat(121) }), settings, 'publish', now)).toMatchObject(
      { ok: false, errors: { title: 'too_long', body: null } },
    );
  });

  it('needs uploads, answers or a link as the kind asks', () => {
    const image = readPostForm(fresh({ kind: 'image', text: '' }), settings, 'publish', now);
    expect(image).toMatchObject({ ok: false, errors: { uploads: 'too_few', body: null } });
    if (!image.ok) expect(firstPostProblem(image.errors, 'CHF')).toBe('uploads');

    const poll = readPostForm(
      fresh({ kind: 'poll', answers: ['Ja', '  ', 'ja'] }),
      settings,
      'publish',
      now,
    );
    expect(poll).toMatchObject({ ok: false, errors: { answers: 'repeated' } });
    expect(
      readPostForm(
        fresh({ kind: 'poll', answers: [' Ja ', '', 'Nein'] }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({ ok: true, body: { pollOptions: ['Ja', 'Nein'] } });

    expect(
      readPostForm(fresh({ kind: 'link', link: 'ftp://x.ch' }), settings, 'publish', now),
    ).toMatchObject({ ok: false, errors: { link: 'invalid' } });
    expect(
      readPostForm(fresh({ kind: 'link', link: ' https://x.ch/a ' }), settings, 'publish', now),
    ).toMatchObject({ ok: true, body: { linkUrl: 'https://x.ch/a', pollOptions: [] } });
  });

  it('locks uploads only on posts that are not public', () => {
    const uploads = [
      {
        id: 'm1',
        fileName: 'a.jpg',
        byteSize: 1,
        status: 'ready' as const,
        locked: true,
        description: '  Mara\n am Flügel ',
      },
      {
        id: 'm2',
        fileName: 'b.jpg',
        byteSize: 1,
        status: 'processing' as const,
        locked: false,
        description: ' ',
      },
    ];
    expect(readPostForm(fresh({ kind: 'image', uploads }), settings, 'publish', now)).toMatchObject(
      {
        ok: true,
        body: {
          media: [
            // F-43: one trimmed line; nothing typed is none.
            { id: 'm1', locked: false, description: 'Mara am Flügel' },
            { id: 'm2', locked: false, description: null },
          ],
        },
      },
    );
    // Only pictures have a description.
    expect(
      readPostForm(
        fresh({
          kind: 'audio',
          uploads: uploads.slice(0, 1).map((upload) => ({ ...upload, description: 'Ein Lied' })),
        }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({ ok: true, body: { media: [{ id: 'm1', description: null }] } });
    const members = fresh({
      kind: 'image',
      uploads,
      access: { ...fresh().access, audience: 'members' },
    });
    expect(readPostForm(members, settings, 'publish', now)).toMatchObject({
      ok: true,
      body: {
        media: [
          { id: 'm1', locked: true },
          { id: 'm2', locked: false },
        ],
        body: { free: '', locked: 'Ein paar Sätze.' },
      },
    });
    // Uploads of a text post are not sent.
    expect(readPostForm(fresh({ uploads }), settings, 'publish', now)).toMatchObject({
      ok: true,
      body: { media: [] },
    });
  });

  it('sells a post on its own with prices in every currency', () => {
    const form = fresh({ access: { ...fresh().access, audience: 'purchase', single: true } });
    expect(readPostForm(form, settings, 'publish', now)).toMatchObject({
      ok: true,
      body: {
        access: { audience: 'purchase', single: false },
        priceKind: 'fixed',
        prices: [
          { currency: 'CHF', amount: 300, suggestedAmount: null, converted: false },
          { currency: 'EUR', amount: 320, converted: true },
          { currency: 'USD', amount: 346, converted: true },
        ],
      },
    });
    const empty = {
      ...form,
      sale: { ...form.sale, prices: typeMainAmount(form.sale.prices, 'amount', '', rates) },
    };
    const result = readPostForm(empty, settings, 'publish', now);
    expect(result).toMatchObject({ ok: false, errors: { prices: { 'CHF:amount': 'invalid' } } });
    if (!result.ok) expect(firstPostProblem(result.errors, 'CHF')).toBe('CHF:amount');
  });

  it('checks the tiers, the single sale and the later access', () => {
    const access = fresh().access;
    const noTiers = readPostForm(
      fresh({ access: { ...access, audience: 'tiers', tierIds: [] } }),
      settings,
      'publish',
      now,
    );
    expect(noTiers).toMatchObject({
      ok: false,
      errors: { access: 'no_tiers', later: null },
    });
    if (!noTiers.ok) expect(firstPostProblem(noTiers.errors, 'CHF')).toBe('audience');

    expect(
      readPostForm(
        fresh({ access: { ...access, audience: 'tiers', tierIds: [gold], single: true } }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({
      ok: true,
      body: {
        access: { audience: 'tiers', tierIds: [gold], single: true },
        prices: [{ amount: 300 }, { amount: 320 }, { amount: 346 }],
      },
    });

    const later = (on: boolean, audience: 'public' | 'followers' | 'members', at: string) =>
      readPostForm(
        fresh({ access: { ...access, audience: 'members', later: { on, audience, at } } }),
        settings,
        'publish',
        now,
      );
    const soon = toLocalInput(new Date(now.getTime() + 2 * HOUR));
    expect(later(true, 'public', soon)).toMatchObject({
      ok: true,
      body: {
        access: {
          later: { audience: 'public', from: fromLocalInput(soon)?.toISOString() },
        },
      },
    });
    expect(later(false, 'public', '')).toMatchObject({
      ok: true,
      body: { access: { later: null, early: null } },
    });
    const narrow = later(true, 'members', soon);
    expect(narrow).toMatchObject({ ok: false, errors: { later: 'later_not_wider', access: null } });
    if (!narrow.ok) expect(firstPostProblem(narrow.errors, 'CHF')).toBe('later');
    expect(later(true, 'public', toLocalInput(new Date(now.getTime() - HOUR)))).toMatchObject({
      ok: false,
      errors: { later: 'later_too_early' },
    });
    expect(later(true, 'public', '')).toMatchObject({ ok: false, errors: { later: 'invalid' } });
    // A post everyone reads does not open later.
    expect(
      readPostForm(
        fresh({ access: { ...access, later: { on: true, audience: 'public', at: '' } } }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({
      ok: true,
      body: { access: { audience: 'public', later: null, early: null } },
    });
  });

  it('sends early access with the post, but not for a post everyone reads (V-10)', () => {
    const access = fresh().access;
    const early = { tierIds: [gold], hours: 48 as const };
    expect(
      readPostForm(
        fresh({ access: { ...access, audience: 'followers', early } }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({ ok: true, body: { access: { audience: 'followers', early } } });
    expect(
      readPostForm(
        fresh({ access: { ...access, audience: 'public', early } }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({ ok: true, body: { access: { audience: 'public', early: null } } });
    // Early access for every tier the post is for is no early access.
    expect(
      readPostForm(
        fresh({
          access: { ...access, audience: 'members', early: { ...early, tierIds: [gold, silver] } },
        }),
        settings,
        'publish',
        now,
      ),
    ).toMatchObject({ ok: false, errors: { access: 'early_not_narrower' } });
    expect(
      accessForm({ audience: 'followers', tierIds: [], single: false, later: null, early }).early,
    ).toEqual(early);
    expect(
      accessForm({
        audience: 'followers',
        tierIds: [],
        single: false,
        later: null,
        early: { tierIds: [gold], hours: 5 },
      }).early,
    ).toBeNull();
    // The dialog keeps it while the audience stays, and drops it with a new one.
    const kept = { ...access, audience: 'tiers' as const, tierIds: [gold, silver], early };
    expect(earlyKept(kept, { ...kept, single: true }).early).toEqual(early);
    expect(earlyKept(kept, { ...kept, tierIds: [silver, gold] }).early).toEqual(early);
    expect(earlyKept(kept, { ...kept, tierIds: [gold] }).early).toBeNull();
    expect(earlyKept(kept, { ...kept, audience: 'members', tierIds: [] }).early).toBeNull();
    expect(earlyKept(kept, { ...kept, early: null }).early).toBeNull();
    expect(earlyNoteFor('tiers')).toBe('tiers');
    expect(earlyNoteFor('followers')).toBe('followers');
    expect(earlyNoteFor('public')).toBeNull();
    expect(earlyNoteFor('purchase')).toBeNull();
  });

  it('schedules a post for later, within a year', () => {
    const at = (hours: number) => toLocalInput(new Date(now.getTime() + hours * HOUR));
    expect(readPostForm(fresh({ schedule: at(3) }), settings, 'publish', now)).toMatchObject({
      ok: true,
      body: { status: 'scheduled', publishAt: fromLocalInput(at(3))?.toISOString() },
    });
    // «Als Entwurf speichern» keeps no time.
    expect(readPostForm(fresh({ schedule: at(3) }), settings, 'draft', now)).toMatchObject({
      ok: true,
      body: { status: 'draft', publishAt: null },
    });
    const past = readPostForm(fresh({ schedule: at(-3) }), settings, 'publish', now);
    expect(past).toMatchObject({ ok: false, errors: { schedule: 'in_past' } });
    if (!past.ok) expect(firstPostProblem(past.errors, 'CHF')).toBe('schedule');
    expect(readPostForm(fresh({ schedule: at(24 * 400) }), settings, 'publish', now)).toMatchObject(
      {
        ok: false,
        errors: { schedule: 'too_far' },
      },
    );
    expect(readPostForm(fresh({ schedule: 'bald' }), settings, 'publish', now)).toMatchObject({
      ok: false,
      errors: { schedule: 'invalid' },
    });
  });

  it('checks a later access from the scheduled time on', () => {
    const at = (hours: number) => toLocalInput(new Date(now.getTime() + hours * HOUR));
    const form = fresh({
      schedule: at(10),
      access: {
        ...fresh().access,
        audience: 'members',
        later: { on: true, audience: 'public', at: at(5) },
      },
    });
    expect(readPostForm(form, settings, 'publish', now)).toMatchObject({
      ok: false,
      errors: { later: 'later_too_early' },
    });
  });

  it('reads access and price alone, for several posts at once', () => {
    const form = fresh({ access: { ...fresh().access, audience: 'members', single: true } });
    expect(readAccess(form.access, form.sale, settings, now)).toMatchObject({
      ok: true,
      body: {
        access: { audience: 'members', single: true },
        prices: [{ currency: 'CHF', amount: 300 }, { currency: 'EUR' }, { currency: 'USD' }],
      },
    });
    const wrong = readAccess(
      { ...form.access, audience: 'tiers', tierIds: [] },
      form.sale,
      settings,
      now,
    );
    expect(wrong).toMatchObject({ ok: false, errors: { access: 'no_tiers' } });
    if (!wrong.ok) expect(firstPostProblem(wrong.errors, 'CHF')).toBe('audience');
    if (!wrong.ok)
      expect(
        firstPostProblem(
          { ...wrong.errors, access: null, prices: { 'EUR:amount': 'invalid' } },
          'CHF',
        ),
      ).toBe('EUR:amount');
    if (!wrong.ok) expect(firstPostProblem({ ...wrong.errors, access: null }, 'CHF')).toBeNull();
  });

  it('reads keywords typed with commas, and says what is wrong with them (I-5)', () => {
    const result = readPostForm(
      fresh({ tags: ' #Analog, Kamera  Tipps ,, Film\nNacht ' }),
      settings,
      'publish',
      now,
    );
    expect(result).toMatchObject({
      ok: true,
      body: { tags: ['Analog', 'Kamera Tipps', 'Film', 'Nacht'] },
    });
    const cases: [string, string][] = [
      ['Analog, analog', 'repeated'],
      ['x'.repeat(31), 'too_long'],
      ['Licht!', 'invalid'],
      [Array.from({ length: 11 }, (_, index) => `t${index}`).join(','), 'too_many'],
    ];
    for (const [tags, problem] of cases) {
      const wrong = readPostForm(fresh({ tags }), settings, 'publish', now);
      expect(wrong).toMatchObject({ ok: false, errors: { tags: problem } });
      if (!wrong.ok) expect(firstPostProblem(wrong.errors, 'CHF')).toBe('tags');
    }
  });

  it('puts the post in collections in the order of the page, and sends it as an e-mail', () => {
    const order = ['c3', 'c2', 'c1'];
    let form = withCollection(fresh(), 'c1', true, order);
    form = withCollection(form, 'c3', true, order);
    expect(form.collectionIds).toEqual(['c3', 'c1']);
    expect(withCollection(form, 'c3', false, order).collectionIds).toEqual(['c1']);
    // A collection gone from the page is left out.
    expect(
      withCollection({ ...form, collectionIds: ['gone'] }, 'c2', true, order).collectionIds,
    ).toEqual(['c2']);
    expect(readPostForm({ ...form, email: true }, settings, 'publish', now)).toMatchObject({
      ok: true,
      body: { collectionIds: ['c3', 'c1'], email: true },
    });
    // A post is in one series at most: a new one takes the place of the other (F-47).
    const series = ['s1', 's2'];
    const all = ['c1', 's1', 's2'];
    let parts = withCollection(fresh(), 's1', true, all, series);
    parts = withCollection(parts, 'c1', true, all, series);
    parts = withCollection(parts, 's2', true, all, series);
    expect(parts.collectionIds).toEqual(['c1', 's2']);
  });

  it('fills keywords, collections and the e-mail from the post; a sent e-mail stays', () => {
    const pending = { state: 'pending', sentAt: null, recipients: null } as const;
    const post = stored({ tags: ['Analog', 'Film'], collectionIds: ['c1'], email: pending });
    expect(postForm(post, noTemplates, settings)).toMatchObject({
      tags: 'Analog, Film',
      collectionIds: ['c1'],
      email: true,
    });
    expect(postForm(stored(), noTemplates, settings).email).toBe(false);
    expect(emailSwitchable(null)).toBe(true);
    expect(emailSwitchable(stored())).toBe(true);
    expect(emailSwitchable(post)).toBe(true);
    expect(emailSwitchable(stored({ email: { ...pending, state: 'sending' } }))).toBe(false);
    expect(
      emailSwitchable(
        stored({ email: { state: 'sent', sentAt: '2026-12-10T08:00:00.000Z', recipients: 12 } }),
      ),
    ).toBe(false);
  });

  it('names price templates briefly', () => {
    expect(readTemplateName('  Kurz \n Text ')).toEqual({ ok: true, name: 'Kurz Text' });
    expect(readTemplateName(' ')).toEqual({ ok: false, problem: 'empty' });
    expect(readTemplateName('x'.repeat(41))).toEqual({ ok: false, problem: 'too_long' });
  });
});

describe('the cards', () => {
  const chf = (amount: number) => ({ currency: 'CHF', amount });
  const eur = (amount: number) => ({ currency: 'EUR', amount });
  const tierNames = new Map([
    [gold, 'Gold'],
    [silver, 'Silber'],
  ]);
  const options = { main: 'CHF', tierNames };

  it('labels who may read (template: accessLabel)', () => {
    const base = { tierIds: [], single: false };
    expect(accessLabel({ ...base, audience: 'public' }, [], options)).toEqual({ kind: 'public' });
    expect(accessLabel({ ...base, audience: 'purchase' }, [eur(320), chf(300)], options)).toEqual({
      kind: 'purchase',
      price: chf(300),
    });
    expect(
      accessLabel({ ...base, audience: 'purchase' }, [eur(320), chf(300)], {
        ...options,
        currency: 'EUR',
      }),
    ).toEqual({ kind: 'purchase', price: eur(320) });
    expect(
      accessLabel({ ...base, audience: 'members', single: true }, [chf(300)], options),
    ).toEqual({ kind: 'members', single: chf(300) });
    expect(accessLabel({ ...base, audience: 'followers' }, [], options)).toEqual({
      kind: 'followers',
      single: null,
    });
    expect(
      accessLabel(
        { audience: 'tiers', tierIds: [gold, 'weg', silver], single: false },
        [],
        options,
      ),
    ).toEqual({ kind: 'tiers', names: ['Gold', 'Silber'], single: null });
  });

  it('names the cheapest way in over the glass', () => {
    const unlock = { tierPrices: [], followers: false, single: null, later: null, early: null };
    expect(
      unlockOffer({ ...unlock, followers: true, tierPrices: [chf(500)] }, 'CHF', 'CHF'),
    ).toEqual({
      via: 'followers',
    });
    // Template: the membership when it costs no more than the single purchase.
    const both = {
      ...unlock,
      tierPrices: [chf(500), eur(530)],
      single: { priceKind: 'fixed' as const, prices: [{ ...chf(400), suggestedAmount: null }] },
    };
    expect(unlockOffer(both, 'CHF', 'CHF')).toEqual({
      via: 'single',
      price: { ...chf(400), suggestedAmount: null },
      flexible: false,
    });
    expect(unlockOffer({ ...both, tierPrices: [chf(400)] }, 'CHF', 'CHF')).toEqual({
      via: 'tier',
      price: chf(400),
    });
    // Prices in different currencies are not compared: the membership is named.
    expect(unlockOffer(both, 'EUR', 'CHF')).toEqual({ via: 'tier', price: eur(530) });
    expect(
      unlockOffer(
        {
          ...unlock,
          single: { priceKind: 'flexible', prices: [{ ...chf(200), suggestedAmount: 500 }] },
        },
        'USD',
        'CHF',
      ),
    ).toEqual({ via: 'single', price: { ...chf(200), suggestedAmount: 500 }, flexible: true });
    expect(unlockOffer(unlock, 'CHF', 'CHF')).toEqual({ via: 'none' });
  });

  it('picks a price in the chosen currency, the main one, or any', () => {
    expect(priceIn([eur(1), chf(2)], 'EUR', 'CHF')).toEqual(eur(1));
    expect(priceIn([eur(1), chf(2)], 'USD', 'CHF')).toEqual(chf(2));
    expect(priceIn([eur(1)], 'USD', 'CHF')).toEqual(eur(1));
    expect(priceIn([], 'USD', 'CHF')).toBeNull();
  });

  it('draws between three and nine placeholder lines (template)', () => {
    expect(glassLines(0)).toBe(3);
    expect(glassLines(400)).toBe(5);
    expect(glassLines(5000)).toBe(9);
  });

  it('offers the widths the worker made of a picture', () => {
    const source = (variant: string) => `/m/${variant}`;
    expect(
      imageSources({ variants: ['original', 'w480', 'w960', 'w1600', 'blur-1'] }, source),
    ).toEqual({
      src: '/m/w960',
      srcSet: '/m/w480 480w, /m/w960 960w, /m/w1600 1600w',
    });
    expect(imageSources({ variants: ['original', 'w480'] }, source)).toEqual({
      src: '/m/w480',
      srcSet: '/m/w480 480w',
    });
    expect(imageSources({ variants: ['original'] }, source)).toEqual({ src: '/m/original' });
  });

  it('dates a post by when it goes live, else by its last change', () => {
    expect(postDate(stored())).toBe('2026-12-10T08:00:00.000Z');
    expect(postDate(stored({ publishAt: '2026-12-24T17:00:00.000Z' }))).toBe(
      '2026-12-24T17:00:00.000Z',
    );
    expect(postDate(stored({ status: 'draft', publishedAt: null }))).toBe(
      '2026-12-10T08:00:00.000Z',
    );
  });

  it('shares the votes in whole percent', () => {
    expect(
      pollShares([
        { id: 'a', votes: 2 },
        { id: 'b', votes: 1 },
        { id: 'c', votes: null },
      ]),
    ).toEqual(
      new Map([
        ['a', 67],
        ['b', 33],
        ['c', 0],
      ]),
    );
    expect(pollShares([{ id: 'a', votes: 0 }])).toEqual(new Map([['a', 0]]));
  });
});

describe('finding posts', () => {
  it('asks for the posts of a page by words, keyword and collection, page by page', () => {
    expect(postsPath('mira', { filter: NO_POST_FILTER })).toBe('/v1/pages/mira/posts');
    expect(pagePostPath('mira', 'p 1')).toBe('/v1/pages/mira/posts/p%201');
    expect(filtering(NO_POST_FILTER)).toBe(false);
    const filter = { q: '  Analog Film ', tag: 'Kamera Tipps', collection: 'c1' };
    expect(filtering(filter)).toBe(true);
    expect(filtering({ ...NO_POST_FILTER, q: '   ' })).toBe(false);
    const path = postsPath('mira', { filter, cursor: 'abc', as: 'guest' });
    const url = new URL(path, 'https://aera.test');
    expect(url.pathname).toBe('/v1/pages/mira/posts');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cursor: 'abc',
      as: 'guest',
      q: 'Analog Film',
      tag: 'Kamera Tipps',
      collection: 'c1',
    });
    expect(postsPath('mira', { filter: { ...NO_POST_FILTER, tag: '#a&b' }, cursor: null })).toBe(
      '/v1/pages/mira/posts?tag=%23a%26b',
    );
  });

  it('names the anchor a post e-mail links to (I-8)', () => {
    // The worker builds the same link: apps/worker/src/post-mail.ts, postUrl.
    expect(postAnchor('p1')).toBe('beitrag-p1');
  });
});

describe('the frosted glass', () => {
  const pageGlass: GlassSettings = {
    strength: 2,
    showTitle: true,
    showDate: true,
    showMediaCount: true,
    showDuration: true,
    showFileDetails: true,
    showCommentCount: true,
    text: '',
    teaser: 'none',
  };

  it('saves the words over the glass on one line, and not too many', () => {
    expect(readGlass({ ...pageGlass, strength: 3, text: '  Nur für\nden Pass  ' })).toEqual({
      ok: true,
      body: { ...pageGlass, strength: 3, text: 'Nur für den Pass' },
    });
    expect(readGlass({ ...pageGlass, text: 'x'.repeat(121) })).toEqual({
      ok: false,
      errors: { text: 'too_long' },
    });
    // Characters, not UTF-16 units: 120 emoji fit.
    expect(readGlass({ ...pageGlass, text: '🎧'.repeat(120) }).ok).toBe(true);
  });

  it('sends the post’s own glass with the post, and says when its words are too long', () => {
    const own = { ...pageGlass, strength: 1 as const, text: ' Bald\nmehr ' };
    const read = readPostForm(fresh({ visibility: 'title', glass: own }), settings, 'draft', now);
    expect(read.ok && read.body.visibility).toBe('title');
    expect(read.ok && read.body.glass).toEqual({ ...own, text: 'Bald mehr' });
    const plain = readPostForm(fresh(), settings, 'draft', now);
    expect(plain.ok && [plain.body.visibility, plain.body.glass]).toEqual(['glass', null]);

    const long = readPostForm(
      fresh({ glass: { ...pageGlass, text: 'x'.repeat(121) } }),
      settings,
      'draft',
      now,
    );
    expect(long.ok).toBe(false);
    if (long.ok) return;
    expect(long.errors.glassText).toBe('too_long');
    expect(firstPostProblem(long.errors, 'CHF')).toBe('glassText');
  });

  it('fills the form from the post: its visibility and its own glass', () => {
    const own = { ...pageGlass, strength: 3 as const };
    const form = postForm(stored({ visibility: 'hidden', glass: own }), noTemplates, settings);
    expect([form.visibility, form.glass]).toEqual(['hidden', own]);
    const created = postForm(null, noTemplates, settings);
    expect([created.visibility, created.glass]).toEqual(['glass', null]);
  });

  it('writes how long a video or audio runs', () => {
    expect(durationText(0)).toBe('0:00');
    expect(durationText(90_500)).toBe('1:30');
    expect(durationText(599_999)).toBe('9:59');
    expect(durationText(3_723_000)).toBe('1:02:03');
    expect(durationText(-5)).toBe('0:00');
  });

  it('shows three tiles at most, counts the rest, and lists files apart', () => {
    const picture = (id: string): LockedPreview => ({
      purpose: 'image',
      picture: { id, variant: 'blur-2', width: 40, height: 30 },
      durationMs: null,
      file: null,
    });
    const audio: LockedPreview = {
      purpose: 'audio',
      picture: null,
      durationMs: 184_000,
      file: null,
    };
    const file: LockedPreview = { purpose: 'file', picture: null, durationMs: null, file: null };
    expect(glassTiles([picture('a'), file, audio])).toEqual({
      tiles: [picture('a'), audio],
      more: 0,
      files: [file],
    });
    const five = glassTiles(['a', 'b', 'c', 'd', 'e'].map(picture));
    expect(five.tiles.map((tile) => tile.picture?.id)).toEqual(['a', 'b', 'c']);
    expect(five.more).toBe(2);
    expect(glassTiles([])).toEqual({ tiles: [], more: 0, files: [] });
  });

  const closed: PostFanView = {
    id: 'p1',
    kind: 'text',
    title: 'Neue Demo',
    publishedAt: '2026-12-10T08:00:00.000Z',
    audience: 'members',
    tierIds: [],
    single: false,
    open: false,
    free: false,
    glass: { visibility: 'glass', strength: 2, text: '' },
    body: { free: 'Frei lesbar.', locked: null },
    lockedLength: 120,
    media: [],
    lockedMedia: 0,
    lockedPreviews: [],
    poll: null,
    linkUrl: null,
    tags: [],
    pinned: false,
    comments: null,
    hearts: null,
    series: null,
    unlock: { tierPrices: [], followers: true, single: null, later: null, early: null },
  };

  it('shows the glass only over what a closed post keeps back', () => {
    expect(showsGlass(closed)).toBe(true);
    expect(showsGlass({ ...closed, open: true, unlock: null })).toBe(false);
    expect(showsGlass({ ...closed, unlock: null })).toBe(false);
    // Nothing locked: the free part is all there is.
    expect(showsGlass({ ...closed, lockedLength: 0 })).toBe(false);
    // Only the title shows: the glass stands for all of it.
    expect(
      showsGlass({
        ...closed,
        lockedLength: 0,
        glass: { visibility: 'title', strength: 2, text: '' },
      }),
    ).toBe(true);
    expect(showsGlass({ ...closed, lockedLength: 0, lockedMedia: 2 })).toBe(true);
    // The count is hidden: there may be uploads behind it.
    expect(showsGlass({ ...closed, lockedLength: 0, lockedMedia: null })).toBe(true);
    expect(
      showsGlass({
        ...closed,
        lockedLength: 0,
        lockedPreviews: [{ purpose: 'file', picture: null, durationMs: null, file: null }],
      }),
    ).toBe(true);
    expect(showsGlass({ ...closed, lockedLength: 0, kind: 'poll' })).toBe(true);
    expect(showsGlass({ ...closed, lockedLength: 0, kind: 'link' })).toBe(true);
  });

  it('tells search engines which posts are free and where the glass stands (M-11)', () => {
    const page = { name: 'Mira', url: 'https://mira.aera.example/' };
    const free: PostFanView = {
      ...closed,
      id: 'p2',
      audience: 'public',
      open: true,
      free: true,
      glass: null,
      lockedLength: 0,
      unlock: null,
    };
    const hidden: PostFanView = { ...closed, id: 'p3', title: null, publishedAt: null };
    const nothingLocked: PostFanView = { ...closed, id: 'p4', lockedLength: 0 };
    expect(structuredData(page, [free, closed, hidden, nothingLocked])).toEqual({
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      name: 'Mira',
      url: 'https://mira.aera.example/',
      isAccessibleForFree: false,
      hasPart: [
        {
          '@type': 'SocialMediaPosting',
          headline: 'Neue Demo',
          datePublished: '2026-12-10T08:00:00.000Z',
          isAccessibleForFree: true,
        },
        {
          '@type': 'SocialMediaPosting',
          headline: 'Neue Demo',
          datePublished: '2026-12-10T08:00:00.000Z',
          isAccessibleForFree: false,
          hasPart: {
            '@type': 'WebPageElement',
            isAccessibleForFree: false,
            cssSelector: '[data-post="p1"] .paywall',
          },
        },
        {
          '@type': 'SocialMediaPosting',
          isAccessibleForFree: false,
          hasPart: {
            '@type': 'WebPageElement',
            isAccessibleForFree: false,
            cssSelector: paywallSelector('p3'),
          },
        },
        {
          '@type': 'SocialMediaPosting',
          headline: 'Neue Demo',
          datePublished: '2026-12-10T08:00:00.000Z',
          isAccessibleForFree: false,
        },
      ],
    });
    expect(structuredData(page, [free])).toMatchObject({ isAccessibleForFree: true });
    expect(structuredData(page, [])).toMatchObject({ isAccessibleForFree: true, hasPart: [] });
  });

  it('describes the page with its texts and picture, where there are any', () => {
    const described = structuredData(
      {
        name: 'Mira',
        url: 'https://mira.aera.ch/',
        description: 'Neue Songs.',
        image: 'https://mira.aera.ch/v1/x/s400',
      },
      [],
    );
    expect(described).toMatchObject({
      description: 'Neue Songs.',
      primaryImageOfPage: { '@type': 'ImageObject', url: 'https://mira.aera.ch/v1/x/s400' },
    });
    const bare = structuredData(
      { name: 'Mira', url: 'https://mira.aera.ch/', description: '', image: null },
      [],
    );
    expect(bare).not.toHaveProperty('description');
    expect(bare).not.toHaveProperty('primaryImageOfPage');
  });

  it('keeps a script element closed until its end', () => {
    const json = scriptJson({ headline: '</script><script>alert(1)</script>' });
    expect(json).not.toContain('<');
    expect(JSON.parse(json)).toEqual({ headline: '</script><script>alert(1)</script>' });
  });
});

describe('the cards on «Start» (F-91)', () => {
  const picture = {
    id: 'm1',
    purpose: 'image' as const,
    fileName: 'licht.jpg',
    byteSize: 1000,
    contentType: 'image/jpeg',
    width: 1600,
    height: 900,
    variants: ['w480', 'w960'],
    description: null,
  };
  const sound = { ...picture, id: 'm0', purpose: 'audio' as const, contentType: 'audio/mpeg' };
  const unlock = { tierPrices: [], followers: false, single: null, later: null, early: null };
  const chf = (amount: number) => ({ currency: 'CHF', amount });

  it('shows the first picture of an open post, and none without one', () => {
    const open = { open: true, media: [sound, picture], lockedPreviews: [], unlock: null };
    expect(postTeaser(open, 'CHF', 'CHF')).toEqual({
      picture: { kind: 'open', media: picture },
      lock: null,
    });
    expect(postTeaser({ ...open, media: [sound] }, 'CHF', 'CHF').picture).toEqual({
      kind: 'none',
    });
  });

  it('shows a locked post only as the glass does: the blurred picture, never the picture', () => {
    const locked = {
      open: false,
      // The API hands out no media of a locked post, only the glass previews.
      media: [],
      lockedPreviews: [
        { purpose: 'audio' as const, picture: null, durationMs: 60_000, file: null },
        {
          purpose: 'image' as const,
          picture: { id: 'm1', variant: 'blur', width: 40, height: 22 },
          durationMs: null,
          file: null,
        },
      ],
      unlock: { ...unlock, tierPrices: [chf(500)] },
    };
    expect(postTeaser(locked, 'CHF', 'CHF')).toEqual({
      picture: { kind: 'blurred', id: 'm1', variant: 'blur' },
      lock: { kind: 'join' },
    });
    expect(postTeaser({ ...locked, lockedPreviews: [] }, 'CHF', 'CHF').picture).toEqual({
      kind: 'none',
    });
  });

  it('says how a locked post opens: alone for its price, as a member, or not at all', () => {
    const base = { open: false, media: [], lockedPreviews: [] };
    const single = {
      priceKind: 'fixed' as const,
      prices: [{ ...chf(900), suggestedAmount: null }],
    };
    expect(postTeaser({ ...base, unlock: { ...unlock, single } }, 'CHF', 'CHF').lock).toMatchObject(
      {
        kind: 'single',
        price: chf(900),
        flexible: false,
      },
    );
    // The membership is named where it costs no more than the post alone.
    expect(
      postTeaser({ ...base, unlock: { ...unlock, single, tierPrices: [chf(500)] } }, 'CHF', 'CHF')
        .lock,
    ).toEqual({ kind: 'join' });
    expect(
      postTeaser({ ...base, unlock: { ...unlock, followers: true } }, 'CHF', 'CHF').lock,
    ).toEqual({ kind: 'join' });
    expect(postTeaser({ ...base, unlock }, 'CHF', 'CHF').lock).toEqual({ kind: 'locked' });
    expect(postTeaser({ ...base, unlock: null }, 'CHF', 'CHF').lock).toEqual({ kind: 'locked' });
  });
});
