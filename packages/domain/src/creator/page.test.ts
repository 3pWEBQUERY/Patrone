import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { areasOn } from './areas';
import {
  aboutTooLong,
  areaOf,
  chooseArea,
  completeOrder,
  isPageSection,
  isSectionOpen,
  isVisibleForFans,
  moveSection,
  normalizeAbout,
  PAGE_SECTIONS,
  sectionsOn,
  seoDescriptionTooLong,
  seoTitleTooLong,
  singleLine,
  taglineTooLong,
  cityTooLong,
  withoutSection,
  withSection,
  type PageSection,
} from './page';

const empty = { about: '', tiers: 0, posts: 0, products: 0 };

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
    ]);
    expect(isPageSection('shop')).toBe(true);
    expect(isPageSection('faq')).toBe(false);
    expect(areaOf('about')).toBeNull();
    expect(areaOf('tips')).toBe('tips');
  });

  it('opens every section but courses and the forum (F-03)', () => {
    expect(PAGE_SECTIONS.filter(isSectionOpen)).toEqual([
      'about',
      'membership',
      'posts',
      'shop',
      'tips',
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
    ]);
    expect(completeOrder(['shop', 'shop', 'about'])).toEqual([
      'shop',
      'about',
      'membership',
      'posts',
      'tips',
      'courses',
      'forum',
    ]);
  });

  it('puts «Über mich» and the sections whose area is on on the page', () => {
    expect(sectionsOn([], ['posts', 'tips', 'inbox'])).toEqual(['about', 'posts', 'tips']);
    expect(sectionsOn(['tips', 'posts', 'about'], ['posts', 'tips'])).toEqual([
      'tips',
      'posts',
      'about',
    ]);
    expect(sectionsOn([], [])).toEqual(['about']);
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
  });
});
