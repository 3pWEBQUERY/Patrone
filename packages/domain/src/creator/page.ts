/**
 * The page builder (PRD S-3, MB-2, MB-7) with the sections of the template
 * «Mein Bereich». Whether a section is on the page follows the area of the
 * same name (ON-4): hiding a section switches its area off, adding one
 * switches it on, and nothing is deleted. The order is the creator's own.
 *
 * F-05 is open: FAQ and «Termine» from PRD S-3 are not in the template and
 * come with the answer.
 */

import { isAreaOn, isAreaOpen, type Area, type CreatorType } from './areas';

/** The sections in the template's default order. */
export const PAGE_SECTIONS = [
  'about',
  'membership',
  'posts',
  'shop',
  'tips',
  'courses',
  'forum',
] as const;
export type PageSection = (typeof PAGE_SECTIONS)[number];

/** «Über mich» is always on the page; it can move but not be hidden. */
export const FIXED_SECTION = 'about' satisfies PageSection;

/** Sections whose name is a link in the page navigation (template: tab). */
export const TAB_SECTIONS: ReadonlySet<PageSection> = new Set([
  'membership',
  'posts',
  'shop',
  'courses',
  'forum',
]);

/** The area that puts a section on the page; none for «Über mich». */
export function areaOf(section: PageSection): Area | null {
  return section === FIXED_SECTION ? null : section;
}

export function isPageSection(value: string): value is PageSection {
  return (PAGE_SECTIONS as readonly string[]).includes(value);
}

/**
 * Whether a creator can put the section on the page: «Über mich» always;
 * courses and the forum come later (F-03).
 */
export function isSectionOpen(section: PageSection): boolean {
  const area = areaOf(section);
  return area === null || isAreaOpen(area, { minor: false });
}

export const PAGE_TAGLINE_MAX_LENGTH = 140;
export const PAGE_ABOUT_MAX_LENGTH = 1200;
/** The place on the card of the discovery feed (F-29), as the database checks it. */
export const PAGE_CITY_MAX_LENGTH = 60;

/** One line, as the template keeps the name and the description: runs of space become one. */
export function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** The text «Über mich» as stored: line breaks of any system become \n. */
export function normalizeAbout(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

const length = (value: string) => [...value].length;

export function taglineTooLong(value: string): boolean {
  return length(singleLine(value)) > PAGE_TAGLINE_MAX_LENGTH;
}

export function cityTooLong(value: string): boolean {
  return length(singleLine(value)) > PAGE_CITY_MAX_LENGTH;
}

export function aboutTooLong(value: string): boolean {
  return length(normalizeAbout(value)) > PAGE_ABOUT_MAX_LENGTH;
}

/**
 * What search engines show of the page (S-6): a title and a description of
 * its own, one line each; empty means the page's name and description. The
 * lengths are those search results show in full.
 */
export const PAGE_SEO_TITLE_MAX_LENGTH = 70;
export const PAGE_SEO_DESCRIPTION_MAX_LENGTH = 160;

export function seoTitleTooLong(value: string): boolean {
  return length(singleLine(value)) > PAGE_SEO_TITLE_MAX_LENGTH;
}

export function seoDescriptionTooLong(value: string): boolean {
  return length(singleLine(value)) > PAGE_SEO_DESCRIPTION_MAX_LENGTH;
}

/**
 * The full order of all sections: the stored one, then the sections it
 * does not hold (nothing stored yet, or a section the platform added later)
 * in their default order. This is also the order to store.
 */
export function completeOrder(stored: readonly PageSection[]): PageSection[] {
  const order = [...new Set(stored)];
  return [...order, ...PAGE_SECTIONS.filter((section) => !order.includes(section))];
}

/** The sections on the page, in order: «Über mich» and those whose area is on. */
export function sectionsOn(order: readonly PageSection[], areas: readonly Area[]): PageSection[] {
  return completeOrder(order).filter((section) => {
    const area = areaOf(section);
    return area === null || areas.includes(area);
  });
}

/** Moves a section one place up (-1) or down (+1) among those on the page. */
export function moveSection(
  shown: readonly PageSection[],
  section: PageSection,
  delta: -1 | 1,
): PageSection[] {
  const from = shown.indexOf(section);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= shown.length) return [...shown];
  const next = [...shown];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * Adds a section (template: addSection). New sections go to their usual
 * place while the creator has not moved anything; otherwise to the end, so
 * an order the creator chose stays as it is. With `at`, the section goes to
 * that place: «Rückgängig» after hiding it.
 */
export function withSection(
  shown: readonly PageSection[],
  section: PageSection,
  at?: number,
): PageSection[] {
  if (shown.includes(section)) return [...shown];
  if (at !== undefined) {
    const next = [...shown];
    next.splice(Math.max(0, Math.min(at, next.length)), 0, section);
    return next;
  }
  const rank = (entry: PageSection) => PAGE_SECTIONS.indexOf(entry);
  const ranks = shown.map(rank);
  const untouched = ranks.every((value, index) => index === 0 || (ranks[index - 1] ?? -1) < value);
  const next = [...shown, section];
  return untouched ? next.sort((a, b) => rank(a) - rank(b)) : next;
}

export function withoutSection(shown: readonly PageSection[], section: PageSection): PageSection[] {
  return section === FIXED_SECTION ? [...shown] : shown.filter((entry) => entry !== section);
}

export type AreaChoices = Readonly<Partial<Record<Area, boolean>>>;

/** The choices as stored: the areas switched on and those switched off. */
export function areaChoices(
  on: readonly Area[],
  off: readonly Area[],
): Partial<Record<Area, boolean>> {
  return {
    ...Object.fromEntries(off.map((area) => [area, false])),
    ...Object.fromEntries(on.map((area) => [area, true])),
  };
}

/**
 * The choices after switching an area on or off. A choice is only kept
 * where it differs from what the types suggest, as in the onboarding.
 */
export function chooseArea(
  types: readonly CreatorType[],
  choices: AreaChoices,
  area: Area,
  on: boolean,
  options: { readonly minor: boolean },
): Partial<Record<Area, boolean>> {
  const next: Partial<Record<Area, boolean>> = Object.fromEntries(
    Object.entries(choices).filter(([key]) => key !== area),
  );
  if (isAreaOn(area, types, next, options) !== on) next[area] = on;
  return next;
}

/** What fans can see of a section; the rest of the section stays the creator's. */
export interface FanContent {
  readonly about: string;
  readonly tiers: number;
  readonly posts: number;
  readonly products: number;
}

/**
 * Whether fans see a section (template: sectionVisibleForFans): empty
 * sections and drafts are hidden; tips are always there to give.
 */
export function isVisibleForFans(section: PageSection, content: FanContent): boolean {
  switch (section) {
    case 'about':
      return content.about.trim() !== '';
    case 'membership':
      return content.tiers > 0;
    case 'posts':
      return content.posts > 0;
    case 'shop':
      return content.products > 0;
    case 'tips':
      return true;
    case 'courses':
    case 'forum':
      return false;
  }
}
