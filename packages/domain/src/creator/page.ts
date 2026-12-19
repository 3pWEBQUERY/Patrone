/**
 * The page builder (PRD S-3, MB-2, MB-7) with the sections of the template
 * «Mein Bereich». Whether a section is on the page follows the area of the
 * same name (ON-4): hiding a section switches its area off, adding one
 * switches it on, and nothing is deleted. The order is the creator's own.
 *
 * F-05: the FAQ of PRD S-3 is a section of its own, switched on by the page
 * and not by an area; «Termine» shows as «Kommt später» until live and
 * calls are there.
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
  'channels',
  'events',
  'faq',
] as const;
export type PageSection = (typeof PAGE_SECTIONS)[number];

/** «Über mich» is always on the page; it can move but not be hidden. */
export const FIXED_SECTION = 'about' satisfies PageSection;

/** Sections whose name is a link in the page navigation (template: tab). */
export const TAB_SECTION_LIST = [
  'membership',
  'posts',
  'shop',
  'courses',
  'forum',
  'channels',
] as const;
export type TabSection = (typeof TAB_SECTION_LIST)[number];
export const TAB_SECTIONS: ReadonlySet<PageSection> = new Set(TAB_SECTION_LIST);

/**
 * Each tab is a view of its own below the page's address (F-91 point 3):
 * «Start» at the root, the others at these paths.
 */
export const TAB_PATHS = {
  membership: 'mitgliedschaft',
  posts: 'beitraege',
  shop: 'shop',
  courses: 'kurse',
  forum: 'forum',
  channels: 'kanaele',
} as const satisfies Record<TabSection, string>;

export function isTabSection(section: string): section is TabSection {
  return (TAB_SECTION_LIST as readonly string[]).includes(section);
}

/** The tab whose path is `path` (without slashes); null for any other path. */
export function tabOfPath(path: string): TabSection | null {
  return TAB_SECTION_LIST.find((section) => TAB_PATHS[section] === path) ?? null;
}

/** The address of a post on its page: in «Beiträge», at the post's anchor. */
export function postPath(postId: string): string {
  return `/${TAB_PATHS.posts}#beitrag-${postId}`;
}

/** The anchor that opens a topic in «Forum»: #thema-<id>. */
export const TOPIC_ANCHOR_PREFIX = 'thema-';

/** The address of a forum topic on its page: in «Forum», opened at the topic. */
export function topicPath(topicId: string): string {
  return `/${TAB_PATHS.forum}#${TOPIC_ANCHOR_PREFIX}${topicId}`;
}

/**
 * Sections that are on the page by the page's own switch, not by an area
 * (F-05): the FAQ.
 */
export const OWN_SECTIONS = ['faq'] as const satisfies readonly PageSection[];
export type OwnSection = (typeof OWN_SECTIONS)[number];

/** Sections that come in a later stage without an area of their own (F-05: «Termine»). */
export const LATER_SECTIONS: ReadonlySet<PageSection> = new Set(['events']);

export function isOwnSection(section: PageSection): section is OwnSection {
  return (OWN_SECTIONS as readonly PageSection[]).includes(section);
}

/** The area that puts a section on the page; none for «Über mich», the FAQ and «Termine». */
export function areaOf(section: PageSection): Area | null {
  if (section === FIXED_SECTION || section === 'events' || isOwnSection(section)) return null;
  return section;
}

export function isPageSection(value: string): value is PageSection {
  return (PAGE_SECTIONS as readonly string[]).includes(value);
}

/**
 * Whether a creator can put the section on the page: «Über mich» and the FAQ
 * always; courses (F-03) and «Termine» (F-05) come later.
 */
export function isSectionOpen(section: PageSection): boolean {
  if (LATER_SECTIONS.has(section)) return false;
  const area = areaOf(section);
  return area === null || isAreaOpen(area, { minor: false });
}

/** The questions of the FAQ (F-05): how many, and how long each part. */
export const FAQ_MAX_ENTRIES = 30;
export const FAQ_QUESTION_MAX_LENGTH = 200;
export const FAQ_ANSWER_MAX_LENGTH = 2000;

/** A question as stored: one line, runs of space become one. */
export function normalizeFaqQuestion(value: string): string {
  return singleLine(value);
}

/** An answer as stored: line breaks of any system become \n, trimmed at both ends. */
export function normalizeFaqAnswer(value: string): string {
  return normalizeAbout(value).trim();
}

export type FaqProblem =
  'question_missing' | 'question_too_long' | 'answer_missing' | 'answer_too_long';

/** What is wrong with a question and its answer as typed; null if nothing. */
export function faqEntryProblem(question: string, answer: string): FaqProblem | null {
  const q = normalizeFaqQuestion(question);
  const a = normalizeFaqAnswer(answer);
  if (q === '') return 'question_missing';
  if (length(q) > FAQ_QUESTION_MAX_LENGTH) return 'question_too_long';
  if (a === '') return 'answer_missing';
  if (length(a) > FAQ_ANSWER_MAX_LENGTH) return 'answer_too_long';
  return null;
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

/** What puts sections on the page: the creator's areas, and the page's own switches. */
export interface SectionSwitches {
  readonly areas: readonly Area[];
  /** The sections of {@link OWN_SECTIONS} the creator put on the page. */
  readonly own: readonly OwnSection[];
}

/**
 * The sections on the page, in order: «Über mich», those whose area is on
 * and those of the page's own the creator put there.
 */
export function sectionsOn(
  order: readonly PageSection[],
  switches: SectionSwitches,
): PageSection[] {
  return completeOrder(order).filter((section) => {
    if (section === FIXED_SECTION) return true;
    if (isOwnSection(section)) return switches.own.includes(section);
    const area = areaOf(section);
    return area !== null && isSectionOpen(section) && switches.areas.includes(area);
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
 * Puts a section at a place among those on the page (F-91: dragging or the
 * arrow keys on its grip); the others keep their order. A place past the
 * end means the end.
 */
export function placeSection(
  shown: readonly PageSection[],
  section: PageSection,
  index: number,
): PageSection[] {
  if (!shown.includes(section)) return [...shown];
  const rest = shown.filter((entry) => entry !== section);
  const at = Math.max(0, Math.min(Math.trunc(index), rest.length));
  return [...rest.slice(0, at), section, ...rest.slice(at)];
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
  /** Questions of the FAQ. */
  readonly faq: number;
  /** Areas of the forum (F-94); a locked one counts, its titles are shown. */
  readonly forums: number;
  /** Channels (F-98 point 2); a locked one counts, its name is shown. */
  readonly channels: number;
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
    case 'faq':
      return content.faq > 0;
    case 'forum':
      return content.forums > 0;
    case 'channels':
      return content.channels > 0;
    case 'courses':
    case 'events':
      return false;
  }
}

/**
 * The tier marked «Beliebt» on the page (F-91 point 2): the one with the
 * most new members in the period the configuration sets. It takes at least
 * one new member and two tiers to choose from; on a tie the tier first on
 * the page wins. `tierIds` are the tiers fans see, in their order.
 */
export function popularTier(
  tierIds: readonly string[],
  newMembers: ReadonlyMap<string, number>,
): string | null {
  if (tierIds.length < 2) return null;
  let best: string | null = null;
  let most = 0;
  for (const id of tierIds) {
    const count = newMembers.get(id) ?? 0;
    if (count > most) {
      best = id;
      most = count;
    }
  }
  return best;
}
