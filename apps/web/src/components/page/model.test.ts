import { describe, expect, it } from 'vitest';
import {
  absentSections,
  callsOf,
  clip,
  coverSources,
  editorCalls,
  visibleSections,
  headFigures,
  fanCalls,
  fanSectionsOf,
  isMemberOf,
  lengthOf,
  madeWithShown,
  oneLine,
  pageHost,
  paragraphsOf,
  tabsOf,
  sectionsInView,
  startColumns,
  viewOfAnchor,
  viewOfPath,
  viewPath,
  viewShowing,
  viewsOf,
  type PageEditorView,
  type PublicPageView,
} from './model';

const editor: PageEditorView = {
  creatorId: 'c1',
  showMemberCount: true,
  figures: { memberCount: null, postCount: 0, popularTierId: null },
  address: 'mira',
  status: 'draft',
  publishedAt: null,
  seo: { title: '', description: '' },
  launch: {
    status: 'draft',
    publishedAt: null,
    items: [{ id: 'setup', required: false, done: true, later: false }],
    missing: [],
    progress: { done: 1, total: 1 },
    guardian: null,
    closure: null,
    figures: null,
    offer: { livePosts: 0, draftPosts: 0, tiers: 0, products: 0, tips: true },
  },
  name: 'Mira',
  tagline: '',
  about: '',
  accentColor: '#ffb38c',
  avatar: null,
  cover: null,
  logo: null,
  font: 'clear',
  mode: 'light',
  types: ['music'],
  sections: ['about', 'posts', 'shop', 'tips'],
  hiddenSections: [],
  currency: 'CHF',
  tiers: [],
  closingTiers: [],
  products: [],
  posts: { posts: [], next: null },
  collections: [],
  glass: {
    strength: 2,
    showTitle: true,
    showDate: true,
    showMediaCount: true,
    showDuration: true,
    showFileDetails: true,
    showCommentCount: true,
    text: '',
    teaser: 'none',
  },
  postDefaults: { audience: 'public', tierIds: [], single: false, priceTemplateId: null },
  priceTemplates: [],
  tips: { amounts: [300, 500, 1000], currency: 'CHF', tipSet: '3-5-10' },
  faq: [],
  rates: null,
  plan: 'standard',
  madeWith: true,
  discovery: { listed: true, city: '' },
  settings: {
    domain: 'aera.localhost',
    pictureMaxBytes: 1,
    fileMaxBytes: 1,
    currencies: ['CHF', 'EUR', 'USD'],
  },
};

const fan: PublicPageView = {
  creatorId: 'c1',
  memberCount: null,
  postCount: null,
  address: 'mira',
  status: 'draft',
  publishedAt: null,
  seo: { title: '', description: '' },
  name: 'Mira',
  tagline: '',
  accentColor: '#ffb38c',
  avatar: null,
  cover: null,
  logo: null,
  font: 'clear',
  mode: 'light',
  types: ['music'],
  currency: 'CHF',
  closing: false,
  madeWith: true,
  sections: [],
};

describe('sections', () => {
  it('offers the sections that are not on the page, without «Über mich»', () => {
    expect(absentSections(['about', 'posts', 'tips'])).toEqual([
      'membership',
      'shop',
      // F-05: the FAQ can be added; F-94: the forum too, F-98 the channels. Courses and
      // «Termine» come later.
      'forum',
      'channels',
      'faq',
      'courses',
      'events',
    ]);
    expect(absentSections(['tips'])).not.toContain('about');
  });

  it('makes tabs of the sections with a name in the navigation, in page order', () => {
    expect(tabsOf(['about', 'shop', 'tips', 'membership', 'posts'])).toEqual([
      'shop',
      'membership',
      'posts',
    ]);
  });
});

describe('calls below the name', () => {
  it('puts «Mitglied werden» first and in colour', () => {
    expect(callsOf({ membership: true, tips: true })).toEqual([
      { section: 'membership', main: true },
      { section: 'tips', main: false },
    ]);
    expect(callsOf({ membership: false, tips: true })).toEqual([{ section: 'tips', main: true }]);
    expect(callsOf({ membership: false, tips: false })).toEqual([]);
  });

  it('asks for a tier in the editor and for a tier with a price on the page', () => {
    expect(editorCalls(editor)).toEqual([{ section: 'tips', main: true }]);
    const withTier = {
      ...editor,
      sections: [...editor.sections, 'membership' as const],
      tiers: [
        {
          id: 't',
          kind: 'paid' as const,
          name: 'Mitglied',
          benefits: [],
          seatLimit: null,
          prices: [],
          members: 0,
        },
      ],
    };
    expect(editorCalls(withTier)[0]).toEqual({ section: 'membership', main: true });
    expect(editorCalls({ ...withTier, sections: ['about'] })).toEqual([]);
    // A section hidden from fans (F-91) asks for nothing.
    expect(editorCalls({ ...withTier, hiddenSections: ['membership'] })).toEqual([
      { section: 'tips', main: true },
    ]);
    expect(fanCalls(fan)).toEqual([]);
    expect(
      fanCalls({
        ...fan,
        sections: [
          {
            kind: 'membership',
            tiers: [
              {
                id: 't',
                kind: 'paid',
                name: 'M',
                benefits: [],
                prices: [{ amount: 500, currency: 'CHF', interval: 'month' }],
                seatsLeft: null,
              },
            ],
            membership: null,
            twintMandate: false,
            following: false,
            popularTierId: null,
          },
          {
            kind: 'tips',
            amounts: [300],
            currency: 'CHF',
            currencies: ['CHF'],
            messageMaxLength: 200,
          },
        ],
      }),
    ).toEqual([
      { section: 'membership', main: true },
      { section: 'tips', main: false },
    ]);
  });
});

describe('a page that runs out (section 20a; F-13, F-69)', () => {
  const membership = (mine: boolean): PublicPageView['sections'][number] => ({
    kind: 'membership',
    tiers: [
      {
        id: 't',
        kind: 'paid',
        name: 'M',
        benefits: [],
        prices: [{ amount: 500, currency: 'CHF', interval: 'month' }],
        seatsLeft: null,
      },
    ],
    membership: mine
      ? { id: 's', tierId: 't', interval: 'month', status: 'active', cancelAt: null }
      : null,
    twintMandate: false,
    following: false,
    popularTierId: null,
  });
  const full: PublicPageView = {
    ...fan,
    status: 'live',
    sections: [
      { kind: 'about', text: 'Hallo' },
      membership(true),
      { kind: 'shop', products: [] },
      { kind: 'posts', collections: [], next: null, posts: [] },
      {
        kind: 'tips',
        amounts: [300],
        currency: 'CHF',
        currencies: ['CHF'],
        messageMaxLength: 200,
      },
    ],
  };

  it('keeps every section while the page is live', () => {
    expect(fanSectionsOf(full)).toBe(full.sections);
    expect(fanCalls(full).map((call) => call.section)).toEqual(['membership', 'tips']);
  });

  it('drops the shop, the tips and the calls to join or tip', () => {
    const closing = { ...full, closing: true };
    expect(fanSectionsOf(closing).map((section) => section.kind)).toEqual([
      'about',
      'membership',
      'posts',
    ]);
    expect(fanCalls(closing)).toEqual([]);
  });

  it('knows whether the visitor is a member', () => {
    expect(isMemberOf(full)).toBe(true);
    expect(isMemberOf({ ...full, sections: [membership(false)] })).toBe(false);
    expect(isMemberOf(fan)).toBe(false);
  });
});

describe('texts', () => {
  it('splits text into paragraphs at blank lines and keeps line breaks', () => {
    expect(paragraphsOf('Eins\nzwei\n\n\nDrei  \n \n')).toEqual([['Eins', 'zwei'], ['Drei']]);
    expect(paragraphsOf('  \n ')).toEqual([]);
  });

  it('counts and clips by characters as people see them', () => {
    expect(lengthOf('Zoë 🎧')).toBe(5);
    expect(clip('Zoë 🎧🎧', 5)).toBe('Zoë 🎧');
    expect(clip('kurz', 10)).toBe('kurz');
  });

  it('makes one line of typed text', () => {
    expect(oneLine('  Mira \n  Vale\t ')).toBe('Mira Vale');
  });
});

describe('addresses and pictures', () => {
  it('names the page host and both cover widths', () => {
    expect(pageHost('mira', 'aera.localhost')).toBe('mira.aera.localhost');
    expect(coverSources('c1', 'm1')).toEqual({
      src: '/v1/creators/c1/media/m1/files/w900',
      srcSet:
        '/v1/creators/c1/media/m1/files/w900 900w, /v1/creators/c1/media/m1/files/w1800 1800w',
    });
  });
});

describe('«Betrieben mit Aera» (S-7, F-12)', () => {
  it('shows on every page; only a Pro creator hides it', () => {
    expect(madeWithShown('standard', true)).toBe(true);
    expect(madeWithShown('standard', false)).toBe(true);
    expect(madeWithShown('pro', true)).toBe(true);
    expect(madeWithShown('pro', false)).toBe(false);
  });
});

describe('sections hidden from fans (F-91)', () => {
  it('keeps the order and leaves the hidden ones out', () => {
    expect(visibleSections({ ...editor, hiddenSections: ['shop'] })).toEqual([
      'about',
      'posts',
      'tips',
    ]);
    expect(visibleSections(editor)).toEqual(['about', 'posts', 'shop', 'tips']);
  });
});

describe('members and posts in the head of the editor (F-91)', () => {
  const counted = {
    ...editor,
    sections: [...editor.sections, 'membership' as const],
    figures: { memberCount: 1284, postCount: 48, popularTierId: null },
  };

  it('shows both numbers with their sections', () => {
    expect(headFigures(counted)).toEqual({ members: 1284, posts: 48 });
  });

  it('leaves out a number the creator hid, a nought and a hidden section', () => {
    expect(headFigures({ ...counted, figures: { ...counted.figures, memberCount: null } })).toEqual(
      { members: null, posts: 48 },
    );
    expect(headFigures({ ...counted, figures: { ...counted.figures, postCount: 0 } })).toEqual({
      members: 1284,
      posts: null,
    });
    expect(headFigures({ ...counted, hiddenSections: ['membership', 'posts'] })).toEqual({
      members: null,
      posts: null,
    });
  });
});

describe('views of the page (F-91 point 3)', () => {
  const shown = ['about', 'membership', 'posts', 'shop', 'tips', 'faq'] as const;

  it("has «Start» and a view for each tab shown, in the page's order", () => {
    expect(viewsOf(shown)).toEqual(['start', 'membership', 'posts', 'shop']);
    expect(viewsOf(['about', 'tips'])).toEqual(['start']);
    expect(viewsOf(['posts', 'membership'])).toEqual(['start', 'posts', 'membership']);
  });

  it('gives each view an address and finds the view again by it', () => {
    for (const view of viewsOf(shown)) expect(viewOfPath(viewPath(view))).toBe(view);
    expect(viewPath('start')).toBe('/');
    expect(viewPath('posts')).toBe('/beitraege');
    expect(viewOfPath('')).toBe('start');
    expect(viewOfPath('/shop/')).toBe('shop');
    expect(viewOfPath('/links')).toBeNull();
    expect(viewOfPath('/beitraege/x')).toBeNull();
  });

  it('shows all sections on «Start» and one in each tab', () => {
    const sections = shown.map((kind) => ({ kind }));
    expect(sectionsInView('start', sections)).toEqual(sections);
    expect(sectionsInView('posts', sections)).toEqual([{ kind: 'posts' }]);
    expect(startColumns(sections)).toEqual({
      main: [{ kind: 'membership' }, { kind: 'posts' }, { kind: 'shop' }, { kind: 'faq' }],
      aside: [{ kind: 'about' }, { kind: 'tips' }],
    });
  });

  it('shows a section where it stands, else in its tab, else on «Start»', () => {
    const views = viewsOf(shown);
    expect(viewShowing('membership', 'start', views)).toBe('start');
    expect(viewShowing('membership', 'membership', views)).toBe('membership');
    expect(viewShowing('membership', 'posts', views)).toBe('membership');
    expect(viewShowing('tips', 'shop', views)).toBe('start');
    expect(viewShowing('membership', 'posts', ['start', 'posts'])).toBe('start');
  });

  it('leads old links on the root to the view that shows them now', () => {
    const views = viewsOf(shown);
    expect(viewOfAnchor('#beitrag-p_1', views)).toBe('posts');
    expect(viewOfAnchor('#sec-posts', views)).toBe('posts');
    expect(viewOfAnchor('#sec-shop', views)).toBe('shop');
    expect(viewOfAnchor('#sec-membership', views)).toBeNull();
    expect(viewOfAnchor('#beitrag-a<b', views)).toBeNull();
    expect(viewOfAnchor('#sec-shop', ['start', 'posts'])).toBeNull();
  });
});
