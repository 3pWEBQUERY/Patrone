import type { Area } from './areas';
import { todayIn } from './age';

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
 * others always show. As in the template.
 */
const SHOWN_WITH: Partial<Record<StudioArea, readonly Area[]>> = {
  content: ['posts', 'courses'],
  offers: ['membership', 'shop', 'tips'],
  community: ['inbox', 'forum'],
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

/** A member is new this many days after joining (template: «Neu, 30 Tage»). */
export const NEW_MEMBER_DAYS = 30;
/** A note on a member, as in the template's dialog. */
export const MEMBER_NOTE_MAX_LENGTH = 600;
/** Members per page of the list; the list goes on with a cursor. */
export const MEMBER_PAGE_SIZE = 50;

/**
 * Which members the list shows: all, those of the last 30 days, those who
 * left, or those of one tier. Search narrows each further.
 */
export type MemberSegment =
  | { readonly kind: 'all' }
  | { readonly kind: 'new' }
  /** «Zahlung offen»: a renewal failed and payment recovery runs (section 21). */
  | { readonly kind: 'past_due' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'tier'; readonly tierId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `all`, `new`, `past_due`, `ended` or `tier:<id>`; null for anything else. */
export function parseMemberSegment(text: string): MemberSegment | null {
  if (text === 'all' || text === 'new' || text === 'past_due' || text === 'ended') {
    return { kind: text };
  }
  const tierId = text.startsWith('tier:') ? text.slice(5).toLowerCase() : '';
  return UUID.test(tierId) ? { kind: 'tier', tierId } : null;
}

export function memberSegmentKey(segment: MemberSegment): string {
  return segment.kind === 'tier' ? `tier:${segment.tierId}` : segment.kind;
}

/** Since when a member counts as new at `now`. */
export function newMembersSince(now: Date): Date {
  return new Date(now.getTime() - NEW_MEMBER_DAYS * 24 * 60 * 60 * 1000);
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
 * Injection»). Cells with a separator, a quote or a line break are quoted.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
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
  const wall = Date.UTC(today.year, today.month - 1, 1);
  // The offset at midnight can differ from the one now; asking twice settles it.
  let instant = wall - offsetAt(timeZone, new Date(wall));
  instant = wall - offsetAt(timeZone, new Date(instant));
  return new Date(instant);
}

/** How far the wall clock of a time zone is ahead of UTC at an instant, in ms. */
function offsetAt(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? Number.NaN);
  const wall = Date.UTC(
    value('year'),
    value('month') - 1,
    value('day'),
    value('hour'),
    value('minute'),
    value('second'),
  );
  return wall - (at.getTime() - at.getUTCMilliseconds());
}
