import type { Area } from './areas';
import { startOfDayIn, todayIn } from './age';
import { PLATFORM_TIME_ZONE } from './consent';
import { startOfWeek } from '../payments/figures';

/**
 * The studio (PRD SN-1 to SN-3, ST-2, ST-4, ST-6; the studio of the template
 * «Mein Bereich»): the areas of its navigation, which of them show, the
 * phone's dock, the members' segments and notes, and the CSV of the exports.
 */

/** The areas of the studio in the order of its navigation (PRD «Aufbau des Studios»). */
export const STUDIO_AREAS = [
  'start',
  'content',
  'offers',
  'community',
  'live',
  'members',
  'income',
  'insights',
  'settings',
] as const;
export type StudioArea = (typeof STUDIO_AREAS)[number];

/**
 * An area of the studio shows while one of these is switched on (SN-2); the
 * others always show. As in the template, but «Community» also shows with
 * the membership: the broadcasts to members and followers are written and
 * listed there (F-93 point 4).
 */
const SHOWN_WITH: Partial<Record<StudioArea, readonly Area[]>> = {
  content: ['posts', 'courses'],
  offers: ['membership', 'shop', 'tips'],
  community: ['membership', 'inbox', 'forum', 'channels'],
  live: ['stream'],
  members: ['membership'],
};

/** The functions «Einstellungen» switches, in the order of the template. */
export const STUDIO_FEATURES: readonly Area[] = [
  'membership',
  'posts',
  'shop',
  'tips',
  'courses',
  'forum',
  'channels',
  'inbox',
  'stream',
];

export function isStudioArea(value: string): value is StudioArea {
  return (STUDIO_AREAS as readonly string[]).includes(value);
}

/** The areas the navigation shows with these functions switched on (SN-2). */
export function studioNav(areasOn: readonly Area[]): StudioArea[] {
  return STUDIO_AREAS.filter((area) => {
    const needs = SHOWN_WITH[area];
    return needs === undefined || needs.some((needed) => areasOn.includes(needed));
  });
}

/** How many areas the phone's dock holds before «Mehr» (SN-1). */
export const STUDIO_DOCK_SIZE = 4;
/** The most used areas, which the dock holds first (template: dockItems). */
const DOCK_FIRST: readonly StudioArea[] = ['start', 'content', 'members', 'income'];

/**
 * The areas of the phone's dock, in the order of the navigation: the most
 * used ones that show, then the next ones until four, never the settings.
 * «Mehr» holds the rest.
 */
export function studioDock(nav: readonly StudioArea[]): StudioArea[] {
  const chosen = DOCK_FIRST.filter((area) => nav.includes(area));
  for (const area of nav) {
    if (chosen.length >= STUDIO_DOCK_SIZE) break;
    if (!chosen.includes(area) && area !== 'settings') chosen.push(area);
  }
  return nav.filter((area) => chosen.includes(area));
}

// ── Members (ST-4) ─────────────────────────────────────────────────────

/** A note on a member, as in the template's dialog. */
export const MEMBER_NOTE_MAX_LENGTH = 600;
/** Members per page of the list; the list goes on with a cursor. */
export const MEMBER_PAGE_SIZE = 50;

/**
 * Which members the list shows (images of 16.12.2026, «Mitglieder»): all,
 * those who joined this week, those whose payment failed, those who
 * cancelled and still have access, those whose membership is over, or those
 * of one tier. Search narrows each further.
 */
export type MemberSegment =
  | { readonly kind: 'all' }
  /** «Neu diese Woche»: the first tier began this week, Monday in Zurich. */
  | { readonly kind: 'new' }
  /** «Zahlung fehlgeschlagen»: a renewal failed and payment recovery runs (section 21). */
  | { readonly kind: 'past_due' }
  /** «Kündigung vorgemerkt»: cancelled, and runs to the end of the period paid for. */
  | { readonly kind: 'canceling' }
  /** «Gekündigt»: no tier in force and no membership running. */
  | { readonly kind: 'ended' }
  | { readonly kind: 'tier'; readonly tierId: string };

/** The segments without a tier, in the order of the images. */
export const MEMBER_SEGMENTS = ['all', 'new', 'past_due', 'canceling', 'ended'] as const;
export type FixedMemberSegment = (typeof MEMBER_SEGMENTS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `all`, `new`, `past_due`, `canceling`, `ended` or `tier:<id>`; null for anything else. */
export function parseMemberSegment(text: string): MemberSegment | null {
  if ((MEMBER_SEGMENTS as readonly string[]).includes(text)) {
    return { kind: text as FixedMemberSegment };
  }
  const tierId = text.startsWith('tier:') ? text.slice(5).toLowerCase() : '';
  return UUID.test(tierId) ? { kind: 'tier', tierId } : null;
}

export function memberSegmentKey(segment: MemberSegment): string {
  return segment.kind === 'tier' ? `tier:${segment.tierId}` : segment.kind;
}

/**
 * Since when a member counts as new at `now`: the start of this week, Monday
 * at midnight in Zurich (images of 16.12.2026: «Neu diese Woche»), as the
 * new members on «Start».
 */
export function newMembersSince(now: Date): Date {
  return startOfDayIn(PLATFORM_TIME_ZONE, startOfWeek(todayIn(PLATFORM_TIME_ZONE, now)));
}

/** A note as stored: lines as typed, without blank space around them. */
export function normalizeMemberNote(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

/** Counted as people see it: in characters, not code units. */
export function memberNoteTooLong(note: string): boolean {
  return [...note].length > MEMBER_NOTE_MAX_LENGTH;
}

// ── Exports (ST-6) ─────────────────────────────────────────────────────

/**
 * A cell a spreadsheet would run as a formula, starting with = + - @, a tab
 * or a carriage return, gets an apostrophe in front (template; OWASP «CSV
 * Injection»); a plain negative number is left as it is. Cells with a
 * separator, a quote or a line break are quoted.
 */
export function csvCell(value: string): string {
  // A plain negative number, e.g. a refund of -12.30, is no formula and stays a number.
  const formula = /^[=+\-@\t\r]/.test(value) && !/^-\d+(\.\d+)?$/.test(value);
  const safe = formula ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * Rows as CSV for spreadsheets with Swiss settings: semicolons, lines ending
 * in CR LF, and a byte-order mark, so that Excel reads UTF-8 (template).
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
}

// ── Figures (ST-2) ─────────────────────────────────────────────────────

/** The instant the current month began in a time zone, e.g. Europe/Zurich. */
export function startOfMonthIn(timeZone: string, now: Date): Date {
  const today = todayIn(timeZone, now);
  return startOfDayIn(timeZone, { year: today.year, month: today.month, day: 1 });
}
