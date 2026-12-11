import { TIER_NAME_MAX_LENGTH } from '../creator/offer';
import { singleLine } from '../creator/page';

/**
 * Tiers and products as the creator sets them up (PRD E-1, E-2, E-4, E-6).
 * Limits that the template sets on its fields are taken from it; the others
 * keep stored values in bounds and are named in the report of section 7.
 */

const lengthOf = (text: string) => [...text].length;

// ── Tiers ─────────────────────────────────────────────────────────────

/** A paid tier has a monthly price; the free tier is the follower tier (E-2). */
export const TIER_KINDS = ['paid', 'free'] as const;
export type TierKind = (typeof TIER_KINDS)[number];

export function isTierKind(value: string): value is TierKind {
  return (TIER_KINDS as readonly string[]).includes(value);
}

/** Template: «Ein Vorteil pro Zeile», at most 8 lines, the field holds 600 characters. */
export const TIER_BENEFITS_MAX = 8;
export const TIER_BENEFITS_MAX_LENGTH = 600;
/** Bound for the member limit, so it stays a sensible whole number. */
export const TIER_SEAT_LIMIT_MAX = 1_000_000;

export type NameProblem = 'empty' | 'too_long';

export function tierNameProblem(name: string): NameProblem | null {
  const trimmed = singleLine(name);
  if (trimmed === '') return 'empty';
  return lengthOf(trimmed) > TIER_NAME_MAX_LENGTH ? 'too_long' : null;
}

/**
 * The benefits as the template reads its field: one per line, trimmed,
 * empty lines left out, at most eight.
 */
export function benefitsFromText(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, TIER_BENEFITS_MAX);
}

/** The benefits as one text, the way the field shows them. */
export function benefitsToText(benefits: readonly string[]): string {
  return benefits.join('\n');
}

export type BenefitsProblem = 'too_many' | 'too_long' | 'invalid';

/** Benefits as the API stores them: trimmed single lines, eight at most, 600 characters together. */
export function benefitsProblem(benefits: readonly string[]): BenefitsProblem | null {
  if (benefits.length > TIER_BENEFITS_MAX) return 'too_many';
  if (benefits.some((line) => line !== line.trim() || line === '' || /[\r\n]/.test(line))) {
    return 'invalid';
  }
  return lengthOf(benefitsToText(benefits)) > TIER_BENEFITS_MAX_LENGTH ? 'too_long' : null;
}

export type SeatLimitResult =
  | { readonly ok: true; readonly limit: number | null }
  | { readonly ok: false; readonly problem: 'invalid' | 'too_low' | 'too_high' };

function seatLimit(value: number): SeatLimitResult {
  if (!Number.isSafeInteger(value)) return { ok: false, problem: 'invalid' };
  if (value < 1) return { ok: false, problem: 'too_low' };
  if (value > TIER_SEAT_LIMIT_MAX) return { ok: false, problem: 'too_high' };
  return { ok: true, limit: value };
}

/** The member limit as typed: empty means no limit. */
export function parseSeatLimit(text: string): SeatLimitResult {
  const trimmed = text.trim().replace(/['’\s]/g, '');
  if (trimmed === '') return { ok: true, limit: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, problem: 'invalid' };
  return seatLimit(Number(trimmed));
}

/** The member limit as the API takes it: null means no limit. */
export function checkSeatLimit(value: number | null): SeatLimitResult {
  return value === null ? { ok: true, limit: null } : seatLimit(value);
}

// ── Products ──────────────────────────────────────────────────────────

/** Template: name 80 characters, description 400, suggested price 12. */
export const PRODUCT_NAME_MAX_LENGTH = 80;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 400;
export const PRODUCT_PRICE_SUGGESTED_MAJOR = 12;
/** Files of one product; several make a file bundle. */
export const PRODUCT_FILES_MAX = 20;
export const LICENSE_KEY_MAX_LENGTH = 200;
export const LICENSE_KEYS_MAX = 1000;

/** A fixed price, or pay what you want from a minimum with a suggestion (E-4, V-2). */
export const PRICE_KINDS = ['fixed', 'flexible'] as const;
export type PriceKind = (typeof PRICE_KINDS)[number];

/** What a product delivers (E-6): one file, a file bundle or a licence key. */
export type ProductKind = 'file' | 'bundle' | 'license_key';

export function productKind(content: { files: number; licenseKeys: number }): ProductKind {
  if (content.licenseKeys > 0) return 'license_key';
  return content.files > 1 ? 'bundle' : 'file';
}

export function productNameProblem(name: string): NameProblem | null {
  const trimmed = singleLine(name);
  if (trimmed === '') return 'empty';
  return lengthOf(trimmed) > PRODUCT_NAME_MAX_LENGTH ? 'too_long' : null;
}

/** The description as stored: line breaks kept, trimmed at both ends. */
export function normalizeDescription(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

export function descriptionTooLong(text: string): boolean {
  return lengthOf(normalizeDescription(text)) > PRODUCT_DESCRIPTION_MAX_LENGTH;
}

/** Licence keys as typed: one per line, trimmed, empty lines and repeats left out. */
export function licenseKeysFromText(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r\n|\r|\n/)) {
    const key = line.trim();
    if (key !== '') seen.add(key);
  }
  return [...seen];
}

export type LicenseKeysProblem = 'too_many' | 'too_long' | 'invalid' | 'repeated';

export function licenseKeysProblem(keys: readonly string[]): LicenseKeysProblem | null {
  if (keys.length > LICENSE_KEYS_MAX) return 'too_many';
  if (keys.some((key) => key === '' || key !== key.trim() || /[\r\n]/.test(key))) return 'invalid';
  if (keys.some((key) => lengthOf(key) > LICENSE_KEY_MAX_LENGTH)) return 'too_long';
  return new Set(keys).size === keys.length ? null : 'repeated';
}
