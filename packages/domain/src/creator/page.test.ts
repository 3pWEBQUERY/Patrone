import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { areasOn, type Area } from './areas';
import {
  aboutTooLong,
  areaOf,
  chooseArea,
  completeOrder,
  FAQ_ANSWER_MAX_LENGTH,
  FAQ_QUESTION_MAX_LENGTH,
  faqEntryProblem,
  isOwnSection,
  popularTier,
  isPageSection,
  isSectionOpen,
  isVisibleForFans,
  moveSection,
  placeSection,
  normalizeAbout,
  normalizeFaqAnswer,
  normalizeFaqQuestion,
  PAGE_SECTIONS,
  sectionsOn,
  seoDescriptionTooLong,
  seoTitleTooLong,
  singleLine,
  taglineTooLong,
  cityTooLong,
  withoutSection,
  withSection,
  isTabSection,
  postPath,
  topicPath,
  TAB_PATHS,
  TAB_SECTION_LIST,
  TAB_SECTIONS,
  tabOfPath,
  type OwnSection,
  type PageSection,
} from './page';

const empty = { about: '', tiers: 0, posts: 0, products: 0, faq: 0, forums: 0, channels: 0 };

describe('sections of the page', () => {
  it('knows the sections of the template in their default order', () => {
    expect(PAGE_SECTIONS).toEqual([
      'about',
      'membership',
      'posts',
      'shop',
      'tips',
      'courses',
      'forum',
      'channels',
      'events',
      'faq',
    ]);
    expect(isPageSection('shop')).toBe(true);
    expect(isPageSection('faq')).toBe(true);
    expect(isPageSection('calls')).toBe(false);
    expect(areaOf('about')).toBeNull();
    expect(areaOf('tips')).toBe('tips');
    // F-05: the FAQ and «Termine» have no area of their own.
    expect(areaOf('faq')).toBeNull();
    expect(areaOf('events')).toBeNull();
    expect(isOwnSection('faq')).toBe(true);
    expect(isOwnSection('about')).toBe(false);
  });

  it('opens every section but courses (F-03) and «Termine» (F-05)', () => {
    expect(PAGE_SECTIONS.filter(isSectionOpen)).toEqual([
      'about',
      'membership',
      'posts',
      'shop',
      'tips',
      'forum',
      'channels',
      'faq',
    ]);
  });

  it('completes a stored order with the sections it lacks', () => {
    expect(completeOrder([])).toEqual(PAGE_SECTIONS);
    expect(completeOrder(['tips', 'about'])).toEqual([
      'tips',
      'about',
      'membership',
      'posts',
      'shop',
      'courses',
      'forum',
      'channels',
      'events',
      'faq',
    ]);
    expect(completeOrder(['shop', 'shop', 'about'])).toEqual([
      'shop',
      'about',
      'membership',
      'posts',
      'tips',
      'courses',
      'forum',
      'channels',
      'events',
      'faq',
    ]);
  });

  it('puts «Über mich» and the sections whose area is on on the page', () => {
    const on = (areas: Area[], own: OwnSection[] = []) => ({ areas, own });
    expect(sectionsOn([], on(['posts', 'tips', 'inbox']))).toEqual(['about', 'posts', 'tips']);
    expect(sectionsOn(['tips', 'posts', 'about'], on(['posts', 'tips']))).toEqual([
      'tips',
      'posts',
      'about',
    ]);
    expect(sectionsOn([], on([]))).toEqual(['about']);
    // Areas of a later stage never put their section there; the forum came (F-94).
    expect(sectionsOn([], on(['courses', 'forum']))).toEqual(['about', 'forum']);
  });

  it('puts the FAQ there by the page’s own switch, where the creator moved it (F-05)', () => {
    expect(sectionsOn([], { areas: ['posts'], own: ['faq'] })).toEqual(['about', 'posts', 'faq']);
    expect(sectionsOn(['faq', 'about'], { areas: ['posts'], own: ['faq'] })).toEqual([
      'faq',
      'about',
      'posts',
    ]);
    expect(sectionsOn(['faq', 'about'], { areas: ['posts'], own: [] })).toEqual(['about', 'posts']);
  });
});

describe('moving, hiding and adding', () => {
  const shown: PageSection[] = ['about', 'membership', 'posts', 'tips'];

  it('moves a section one place up or down', () => {
    expect(moveSection(shown, 'posts', -1)).toEqual(['about', 'posts', 'membership', 'tips']);
    expect(moveSection(shown, 'about', 1)).toEqual(['membership', 'about', 'posts', 'tips']);
  });

  it('leaves the order alone at either end and for unknown sections', () => {
    expect(moveSection(shown, 'about', -1)).toEqual(shown);
    expect(moveSection(shown, 'tips', 1)).toEqual(shown);
    expect(moveSection(shown, 'shop', 1)).toEqual(shown);
  });

  it('hides any section but «Über mich»', () => {
    expect(withoutSection(shown, 'membership')).toEqual(['about', 'posts', 'tips']);
    expect(withoutSection(shown, 'about')).toEqual(shown);
  });

  it('adds a section at its usual place while nothing was moved', () => {
    expect(withSection(shown, 'shop')).toEqual(['about', 'membership', 'posts', 'shop', 'tips']);
    expect(withSection(['about', 'tips'], 'membership')).toEqual(['about', 'membership', 'tips']);
  });

  it('adds a section at the end once the creator chose an order', () => {
    const moved = moveSection(shown, 'tips', -1);
    expect(withSection(moved, 'shop')).toEqual(['about', 'membership', 'tips', 'posts', 'shop']);
  });

  it('puts a section back where it was (undo)', () => {
    const hidden = withoutSection(shown, 'membership');
    expect(withSection(hidden, 'membership', 1)).toEqual(shown);
    expect(withSection(hidden, 'membership', 99)).toEqual(['about', 'posts', 'tips', 'membership']);
    expect(withSection(hidden, 'membership', -3)).toEqual(['membership', 'about', 'posts', 'tips']);
  });

  it('does not add a section twice', () => {
    expect(withSection(shown, 'posts')).toEqual(shown);
  });

  it('keeps every section exactly once, whatever happens', () => {
    const action = fc.oneof(
      fc.record({
        kind: fc.constant('move' as const),
        section: fc.constantFrom(...PAGE_SECTIONS),
        delta: fc.constantFrom(-1 as const, 1 as const),
      }),
      fc.record({ kind: fc.constant('hide' as const), section: fc.constantFrom(...PAGE_SECTIONS) }),
      fc.record({ kind: fc.constant('add' as const), section: fc.constantFrom(...PAGE_SECTIONS) }),
    );
    fc.assert(
      fc.property(fc.array(action, { maxLength: 30 }), (actions) => {
        let list: PageSection[] = ['about'];
        for (const step of actions) {
          if (step.kind === 'move') list = moveSection(list, step.section, step.delta);
          else if (step.kind === 'hide') list = withoutSection(list, step.section);
          else list = withSection(list, step.section);
        }
        expect(new Set(list).size).toBe(list.length);
        expect(list).toContain('about');
        expect(completeOrder(list)).toHaveLength(PAGE_SECTIONS.length);
      }),
    );
  });
});

describe('switching areas from the page', () => {
  it('keeps a choice only where it differs from the types', () => {
    // Music suggests posts, shop and tips.
    expect(chooseArea(['music'], {}, 'shop', false, { minor: false })).toEqual({ shop: false });
    expect(chooseArea(['music'], { shop: false }, 'shop', true, { minor: false })).toEqual({});
    expect(chooseArea(['music'], {}, 'membership', true, { minor: false })).toEqual({
      membership: true,
    });
    expect(
      chooseArea(['music'], { membership: true }, 'membership', false, { minor: false }),
    ).toEqual({});
  });

  it('turns a section on or off as the page shows it', () => {
    const choices = chooseArea(['text'], {}, 'tips', true, { minor: false });
    expect(areasOn(['text'], choices, { minor: false })).toEqual(['posts', 'membership', 'tips']);
  });
});

describe('texts of the page', () => {
  it('keeps the description on one line', () => {
    expect(singleLine('  Musik \n zwischen\tNachtbus  ')).toBe('Musik zwischen Nachtbus');
  });

  it('limits the description to 140 characters, counted as people see them', () => {
    expect(taglineTooLong('x'.repeat(140))).toBe(false);
    expect(taglineTooLong('x'.repeat(141))).toBe(true);
    expect(taglineTooLong(`${'🎵'.repeat(140)}  `)).toBe(false);
  });

  it('limits the place to 60 characters on one line', () => {
    expect(cityTooLong('x'.repeat(60))).toBe(false);
    expect(cityTooLong('x'.repeat(61))).toBe(true);
    expect(cityTooLong(` ${'ü'.repeat(60)}\n`)).toBe(false);
  });

  it('limits «Über mich» to 1200 characters and unifies line breaks', () => {
    expect(normalizeAbout('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
    expect(aboutTooLong('x'.repeat(1200))).toBe(false);
    expect(aboutTooLong('x'.repeat(1201))).toBe(true);
  });

  it('limits the title for search engines to 70 and its description to 160 characters', () => {
    expect(seoTitleTooLong('x'.repeat(70))).toBe(false);
    expect(seoTitleTooLong('x'.repeat(71))).toBe(true);
    expect(seoTitleTooLong(` ${'ä'.repeat(35)}\n${'ö'.repeat(34)} `)).toBe(false);
    expect(seoDescriptionTooLong('x'.repeat(160))).toBe(false);
    expect(seoDescriptionTooLong('x'.repeat(161))).toBe(true);
    expect(seoDescriptionTooLong('🎵'.repeat(160))).toBe(false);
  });
});

describe('what fans see', () => {
  it('shows «Über mich» only with a text', () => {
    expect(isVisibleForFans('about', empty)).toBe(false);
    expect(isVisibleForFans('about', { ...empty, about: ' \n ' })).toBe(false);
    expect(isVisibleForFans('about', { ...empty, about: 'Hallo' })).toBe(true);
  });

  it('hides empty sections and always shows tips', () => {
    expect(isVisibleForFans('membership', empty)).toBe(false);
    expect(isVisibleForFans('membership', { ...empty, tiers: 1 })).toBe(true);
    expect(isVisibleForFans('posts', { ...empty, posts: 2 })).toBe(true);
    expect(isVisibleForFans('posts', empty)).toBe(false);
    expect(isVisibleForFans('shop', { ...empty, products: 1 })).toBe(true);
    expect(isVisibleForFans('shop', empty)).toBe(false);
    expect(isVisibleForFans('tips', empty)).toBe(true);
    expect(isVisibleForFans('courses', { ...empty, tiers: 3 })).toBe(false);
    expect(isVisibleForFans('forum', empty)).toBe(false);
    expect(isVisibleForFans('forum', { ...empty, forums: 1 })).toBe(true);
    expect(isVisibleForFans('channels', empty)).toBe(false);
    expect(isVisibleForFans('channels', { ...empty, channels: 1 })).toBe(true);
  });

  it('shows the FAQ once it has a question, and «Termine» never (F-05)', () => {
    expect(isVisibleForFans('faq', empty)).toBe(false);
    expect(isVisibleForFans('faq', { ...empty, faq: 1 })).toBe(true);
    expect(isVisibleForFans('events', { ...empty, faq: 1, tiers: 1 })).toBe(false);
  });
});

describe('the FAQ (F-05)', () => {
  it('needs a question and an answer within their lengths', () => {
    expect(faqEntryProblem('Wie oft?', 'Jede Woche.')).toBeNull();
    expect(faqEntryProblem('  \n ', 'Jede Woche.')).toBe('question_missing');
    expect(faqEntryProblem('Wie oft?', ' \r\n ')).toBe('answer_missing');
    expect(faqEntryProblem('x'.repeat(FAQ_QUESTION_MAX_LENGTH), 'a')).toBeNull();
    expect(faqEntryProblem('x'.repeat(FAQ_QUESTION_MAX_LENGTH + 1), 'a')).toBe('question_too_long');
    expect(faqEntryProblem('🎵'.repeat(FAQ_QUESTION_MAX_LENGTH), 'a')).toBeNull();
    expect(faqEntryProblem('q', 'x'.repeat(FAQ_ANSWER_MAX_LENGTH))).toBeNull();
    expect(faqEntryProblem('q', 'x'.repeat(FAQ_ANSWER_MAX_LENGTH + 1))).toBe('answer_too_long');
  });

  it('keeps a question on one line and the lines of an answer', () => {
    expect(normalizeFaqQuestion('  Wie\n oft  kommt   etwas? ')).toBe('Wie oft kommt etwas?');
    expect(normalizeFaqAnswer('\r\nJede Woche.\r\n\r\nMeist am Montag. \n')).toBe(
      'Jede Woche.\n\nMeist am Montag.',
    );
  });
});

describe('placeSection (F-91)', () => {
  const shown = ['about', 'membership', 'posts', 'shop'] as const;

  it('puts a section at a place and keeps the others in order', () => {
    expect(placeSection(shown, 'shop', 1)).toEqual(['about', 'shop', 'membership', 'posts']);
    expect(placeSection(shown, 'about', 3)).toEqual(['membership', 'posts', 'shop', 'about']);
    expect(placeSection(shown, 'posts', 2)).toEqual([...shown]);
  });

  it('clamps places outside the list and leaves sections off the page alone', () => {
    expect(placeSection(shown, 'membership', -4)).toEqual(['membership', 'about', 'posts', 'shop']);
    expect(placeSection(shown, 'membership', 99)).toEqual(['about', 'posts', 'shop', 'membership']);
    expect(placeSection(shown, 'tips', 0)).toEqual([...shown]);
  });
});

describe('popularTier (F-91 point 2)', () => {
  const tiers = ['a', 'b', 'c'];

  it('marks the tier with the most new members', () => {
    expect(
      popularTier(
        tiers,
        new Map([
          ['a', 1],
          ['b', 4],
          ['c', 2],
        ]),
      ),
    ).toBe('b');
  });

  it('lets the tier first on the page win a tie', () => {
    expect(
      popularTier(
        tiers,
        new Map([
          ['c', 3],
          ['b', 3],
        ]),
      ),
    ).toBe('b');
  });

  it('marks none without a new member or with fewer than two tiers', () => {
    expect(popularTier(tiers, new Map())).toBeNull();
    expect(popularTier(tiers, new Map([['a', 0]]))).toBeNull();
    expect(popularTier(['a'], new Map([['a', 9]]))).toBeNull();
  });

  it('counts only the tiers fans see', () => {
    expect(
      popularTier(
        ['a', 'b'],
        new Map([
          ['gone', 9],
          ['a', 1],
        ]),
      ),
    ).toBe('a');
  });

  it('always names a shown tier with the highest count, or none', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 3 }), { maxLength: 6 }),
        fc.array(fc.nat(5), { maxLength: 6 }),
        (ids, counts) => {
          const map = new Map(ids.map((id, at) => [id, counts[at] ?? 0]));
          const found = popularTier(ids, map);
          const top = Math.max(0, ...ids.map((id) => map.get(id) ?? 0));
          if (ids.length < 2 || top === 0) return found === null;
          return found === ids.find((id) => (map.get(id) ?? 0) === top);
        },
      ),
    );
  });
});

describe('the views of the tabs (F-91 point 3)', () => {
  it('gives every tab a path of its own and finds the tab again by it', () => {
    const paths = TAB_SECTION_LIST.map((section) => TAB_PATHS[section]);
    expect(new Set(paths).size).toBe(paths.length);
    for (const section of TAB_SECTION_LIST) {
      expect(tabOfPath(TAB_PATHS[section])).toBe(section);
      expect(isTabSection(section)).toBe(true);
      expect(TAB_SECTIONS.has(section)).toBe(true);
    }
  });

  it('knows no tab at other paths, and the sections without a tab are none', () => {
    for (const path of ['', 'links', 'k', 'robots.txt', 'Beitraege', 'beitraege/']) {
      expect(tabOfPath(path)).toBeNull();
    }
    for (const section of ['about', 'tips', 'faq', 'events']) {
      expect(isTabSection(section)).toBe(false);
    }
  });

  it('puts a post in «Beiträge», at its anchor', () => {
    expect(postPath('p_1')).toBe('/beitraege#beitrag-p_1');
    expect(topicPath('t_1')).toBe('/forum#thema-t_1');
  });
});
