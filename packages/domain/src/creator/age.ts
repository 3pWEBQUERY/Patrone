/**
 * Age rules of the onboarding: Aera is for people of 16 and over, and under
 * 18 a person with parental responsibility consents (PRD section 2, ON-9).
 */

export const MIN_AGE = 16;
export const ADULT_AGE = 18;
const EARLIEST_YEAR = 1900;

/** A day in the calendar, without time or time zone. */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export type BirthDateProblem = 'missing' | 'invalid';

export type BirthDateResult =
  | { readonly ok: true; readonly date: CalendarDate }
  | { readonly ok: false; readonly problem: BirthDateProblem };

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isCalendarDate(date: CalendarDate): boolean {
  const { year, month, day } = date;
  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysIn(year, month)
  );
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/**
 * Reads the three fields of the template (day, month, four-digit year). The
 * date has to exist, may not lie in the future and not before 1900.
 */
export function parseBirthDate(
  day: string,
  month: string,
  year: string,
  today: CalendarDate,
): BirthDateResult {
  const parts: [string, string, string] = [day.trim(), month.trim(), year.trim()];
  if (parts.some((part) => part === '')) return { ok: false, problem: 'missing' };
  if (!parts.every((part) => /^\d+$/.test(part)) || parts[2].length !== 4) {
    return { ok: false, problem: 'invalid' };
  }
  const date = { year: Number(parts[2]), month: Number(parts[1]), day: Number(parts[0]) };
  if (!isCalendarDate(date) || date.year < EARLIEST_YEAR || compareDates(date, today) > 0) {
    return { ok: false, problem: 'invalid' };
  }
  return { ok: true, date };
}

/**
 * Completed years on `today`. A birthday counts once its month and day are
 * reached, so someone born on 29 February has their birthday on 1 March in
 * other years, as in the template.
 */
export function ageOn(birth: CalendarDate, today: CalendarDate): number {
  let years = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) {
    years -= 1;
  }
  return years;
}

export function isOldEnough(birth: CalendarDate, today: CalendarDate): boolean {
  return ageOn(birth, today) >= MIN_AGE;
}

export function isMinor(birth: CalendarDate, today: CalendarDate): boolean {
  return ageOn(birth, today) < ADULT_AGE;
}

/** The calendar day it is at `now` in a time zone, e.g. Europe/Zurich. */
export function todayIn(timeZone: string, now: Date): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => {
    const part = parts.find((entry) => entry.type === type);
    if (part === undefined) throw new Error(`The formatted date has no ${type}`);
    return Number(part.value);
  };
  return { year: value('year'), month: value('month'), day: value('day') };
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

/** The instant a calendar day begins in a time zone, e.g. Europe/Zurich. */
export function startOfDayIn(timeZone: string, day: CalendarDate): Date {
  return hourOfDayIn(timeZone, day, 0);
}

/**
 * The instant the wall clock of a time zone shows a full hour on a
 * calendar day, e.g. 06:00 in Zurich. An hour skipped by a change of time
 * falls on the instant after the gap.
 */
export function hourOfDayIn(timeZone: string, day: CalendarDate, hour: number): Date {
  if (!isCalendarDate(day)) throw new RangeError('Not a calendar date');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError('Not an hour');
  const wall = Date.UTC(day.year, day.month - 1, day.day, hour);
  // The offset at that hour can differ from the one before; asking twice settles it.
  let instant = wall - offsetAt(timeZone, new Date(wall));
  instant = wall - offsetAt(timeZone, new Date(instant));
  return new Date(instant);
}

/** As stored in a date column: YYYY-MM-DD. */
export function formatCalendarDate(date: CalendarDate): string {
  const pad = (value: number, length: number) => String(value).padStart(length, '0');
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

export function parseCalendarDate(text: string): CalendarDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match
    ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
    : null;
  if (!date || !isCalendarDate(date)) throw new RangeError(`Not a calendar date: ${text}`);
  return date;
}
