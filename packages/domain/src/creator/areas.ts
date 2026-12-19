/**
 * Creator types and the areas of a page (PRD ON-3, ON-4 and the table
 * «Vorbelegung der Schalter in Schritt 3»). The template adds an eighth
 * type, «Etwas anderes», which switches on posts.
 */

export const CREATOR_TYPES = [
  'streamer',
  'video',
  'music',
  'art',
  'text',
  'knowledge',
  'community',
  'other',
] as const;
export type CreatorType = (typeof CREATOR_TYPES)[number];

export const AREAS = [
  'posts',
  'membership',
  'tips',
  'shop',
  'inbox',
  'stream',
  'courses',
  'forum',
  'channels',
] as const;
export type Area = (typeof AREAS)[number];

/**
 * The areas step 3 of the onboarding shows, as in the template. Chat channels
 * (F-98) came later and are switched on under «Einstellungen › Funktionen».
 */
export const ONBOARDING_AREAS = [
  'posts',
  'membership',
  'tips',
  'shop',
  'inbox',
  'stream',
  'courses',
  'forum',
] as const satisfies readonly Area[];
export type OnboardingArea = (typeof ONBOARDING_AREAS)[number];

/** Areas each type switches on, as in the PRD table and the template. */
export const AREA_PRESETS: Readonly<Record<CreatorType, readonly Area[]>> = {
  streamer: ['posts', 'membership', 'tips', 'stream'],
  video: ['posts', 'membership'],
  music: ['posts', 'shop', 'tips'],
  art: ['posts', 'shop', 'membership'],
  text: ['posts', 'membership'],
  knowledge: ['posts', 'membership', 'inbox'],
  community: ['membership', 'forum'],
  other: ['posts'],
};

/**
 * Areas that come in a later stage (F-03: courses). They are shown, never
 * on. The forum came with section 31, part 6 (F-94): the PRD switches it on
 * «sobald es verfügbar ist».
 */
export const LATER_AREAS: ReadonlySet<Area> = new Set(['courses']);

/** Areas open from 18 only: the inbox (PRD section 2, creators under 18). */
export const ADULT_AREAS: ReadonlySet<Area> = new Set(['inbox']);

export function isCreatorType(value: string): value is CreatorType {
  return (CREATOR_TYPES as readonly string[]).includes(value);
}

export function isArea(value: string): value is Area {
  return (AREAS as readonly string[]).includes(value);
}

/** Whether a creator can switch this area on at all. */
export function isAreaOpen(area: Area, options: { readonly minor: boolean }): boolean {
  return !LATER_AREAS.has(area) && !(options.minor && ADULT_AREAS.has(area));
}

/** The chosen types that switch this area on, in the order of CREATOR_TYPES. */
export function presetSources(area: Area, types: readonly CreatorType[]): CreatorType[] {
  return CREATOR_TYPES.filter((type) => types.includes(type) && AREA_PRESETS[type].includes(area));
}

/**
 * Whether an area is on: never if it is not open; otherwise what the creator
 * chose, and without a choice what the types suggest.
 */
export function isAreaOn(
  area: Area,
  types: readonly CreatorType[],
  choices: Readonly<Partial<Record<Area, boolean>>>,
  options: { readonly minor: boolean },
): boolean {
  if (!isAreaOpen(area, options)) return false;
  const chosen = choices[area];
  if (chosen !== undefined) return chosen;
  return presetSources(area, types).length > 0;
}

export function areasOn(
  types: readonly CreatorType[],
  choices: Readonly<Partial<Record<Area, boolean>>>,
  options: { readonly minor: boolean },
): Area[] {
  return AREAS.filter((area) => isAreaOn(area, types, choices, options));
}
