import {
  FIXED_SECTION,
  PAGE_SECTIONS,
  TAB_SECTIONS,
  type CreatorType,
  type PageSection,
  type TipSetId,
} from '@aera/domain';
import type { MediaRef } from '../onboarding/model';

/**
 * The page as the API describes it (apps/api/src/routes/page.ts): the
 * editor's view in «Mein Bereich», and what fans get from GET /v1/pages/:address.
 */

export interface Price {
  readonly amount: number;
  readonly currency: string;
}

export interface TierView {
  readonly id: string;
  readonly name: string;
  /** The monthly price in force; null if there is none. */
  readonly price: Price | null;
}

export interface TipsView {
  readonly amounts: readonly number[];
  readonly currency: string;
  readonly tipSet: TipSetId | null;
}

export interface PageEditorView {
  readonly creatorId: string;
  readonly address: string;
  readonly status: 'draft';
  readonly name: string;
  readonly tagline: string;
  readonly about: string;
  readonly accentColor: string;
  readonly avatar: MediaRef | null;
  readonly cover: MediaRef | null;
  readonly types: readonly CreatorType[];
  /** The sections on the page, in their order. */
  readonly sections: readonly PageSection[];
  readonly tiers: readonly TierView[];
  readonly tips: TipsView;
  readonly settings: { readonly domain: string; readonly pictureMaxBytes: number };
}

export type FanSection =
  | { readonly kind: 'about'; readonly text: string }
  | {
      readonly kind: 'membership';
      readonly tiers: readonly (TierView & { readonly price: Price })[];
    }
  | { readonly kind: 'tips'; readonly amounts: readonly number[]; readonly currency: string };

export interface PublicPageView {
  readonly creatorId: string;
  readonly address: string;
  readonly status: 'draft';
  readonly name: string;
  readonly tagline: string;
  readonly accentColor: string;
  /** Only pictures that passed the check. */
  readonly avatar: { readonly id: string } | null;
  readonly cover: { readonly id: string } | null;
  readonly types: readonly CreatorType[];
  readonly sections: readonly FanSection[];
}

/** Where the creator works on the page. */
export const MY_AREA_PATH = '/mein-bereich';

/** The address of a page as people type it: <address>.<domain>. */
export function pageHost(address: string, domain: string): string {
  return `${address}.${domain}`;
}

/** The id of a section on the page; the tabs and the calls jump there. */
export function sectionAnchor(section: PageSection): string {
  return `sec-${section}`;
}

/** Sections that can still be added, in their default order. */
export function absentSections(shown: readonly PageSection[]): PageSection[] {
  return PAGE_SECTIONS.filter((section) => section !== FIXED_SECTION && !shown.includes(section));
}

/** Sections that also appear as a tab of the page. */
export function tabsOf(shown: readonly PageSection[]): PageSection[] {
  return shown.filter((section) => TAB_SECTIONS.has(section));
}

export interface Call {
  readonly section: 'membership' | 'tips';
  /** Only the first call is set in the page's colour. */
  readonly main: boolean;
}

/**
 * The buttons below the name (template: renderHead): «Mitglied werden» once
 * there is a tier, «Trinkgeld geben» with tips; the first one is the main one.
 */
export function callsOf(options: { membership: boolean; tips: boolean }): Call[] {
  const calls: Call[] = [];
  if (options.membership) calls.push({ section: 'membership', main: true });
  if (options.tips) calls.push({ section: 'tips', main: calls.length === 0 });
  return calls;
}

export function editorCalls(page: PageEditorView): Call[] {
  return callsOf({
    membership: page.sections.includes('membership') && page.tiers.length > 0,
    tips: page.sections.includes('tips'),
  });
}

export function fanCalls(page: PublicPageView): Call[] {
  return callsOf({
    membership: page.sections.some(
      (section) => section.kind === 'membership' && section.tiers.length > 0,
    ),
    tips: page.sections.some((section) => section.kind === 'tips'),
  });
}

/** Text in paragraphs: a blank line starts a new one, a line break stays one. */
export function paragraphsOf(text: string): string[][] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => part.split('\n'));
}

/** At most this many characters, counted as people see them (code points). */
export function clip(text: string, max: number): string {
  const characters = [...text];
  return characters.length <= max ? text : characters.slice(0, max).join('');
}

/** A one-line text as typed into the head: runs of white space become one space. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function lengthOf(text: string): number {
  return [...text].length;
}

/** The cover picture in both widths the worker makes (packages/media). */
export function coverSources(creatorId: string, mediaId: string): { src: string; srcSet: string } {
  const base = `/v1/creators/${creatorId}/media/${mediaId}/files`;
  return { src: `${base}/w900`, srcSet: `${base}/w900 900w, ${base}/w1800 1800w` };
}

export function avatarSource(creatorId: string, mediaId: string): string {
  return `/v1/creators/${creatorId}/media/${mediaId}/files/s400`;
}
