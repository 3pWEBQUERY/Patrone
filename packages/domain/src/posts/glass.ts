import type { AccessRule } from '../access/decide';
import { singleLine } from '../creator/page';
import { isLive, type PostStatus } from './posts';
import type { TeaserLength } from './teaser';

/**
 * The frosted glass over what a fan may not read yet (PRD I-3, M-1 to M-9).
 * The server decides what a refused reader receives from these settings;
 * what the glass hides never leaves it (CLAUDE.md, rule 4).
 */

const lengthOf = (text: string) => [...text].length;

// ── Settings per page and per post (M-7) ──────────────────────────────

/** Three strengths, matching the blurred picture variants of packages/media. */
export const GLASS_STRENGTHS = [1, 2, 3] as const;
export type GlassStrength = (typeof GLASS_STRENGTHS)[number];

export function isGlassStrength(value: number): value is GlassStrength {
  return (GLASS_STRENGTHS as readonly number[]).includes(value);
}

/** The creator's own words over the glass (M-9), one line. */
export const GLASS_TEXT_MAX_LENGTH = 120;

export interface GlassSettings {
  readonly strength: GlassStrength;
  /** M-7: which details a refused reader sees. */
  readonly showTitle: boolean;
  readonly showDate: boolean;
  /** How many files are locked, with their blurred previews (M-3, M-5). */
  readonly showMediaCount: boolean;
  /** How long a locked video or audio runs (M-4). */
  readonly showDuration: boolean;
  /** Name, type and size of a locked file (M-6). */
  readonly showFileDetails: boolean;
  /** How many comments the post has (F-46). */
  readonly showCommentCount: boolean;
  /** Shown over the price; empty for none. */
  readonly text: string;
  /** How much of a post without the mark a refused reader reads (F-44). */
  readonly teaser: TeaserLength;
}

/** A page starts with everything visible and the strength of the template. */
export const DEFAULT_GLASS: GlassSettings = Object.freeze({
  strength: 2,
  showTitle: true,
  showDate: true,
  showMediaCount: true,
  showDuration: true,
  showFileDetails: true,
  showCommentCount: true,
  text: '',
  teaser: 'none',
});

export type GlassTextProblem = 'too_long';

export function glassTextProblem(text: string): GlassTextProblem | null {
  return lengthOf(singleLine(text)) > GLASS_TEXT_MAX_LENGTH ? 'too_long' : null;
}

/** The settings a post shows with: its own, else those of its page. */
export function effectiveGlass(page: GlassSettings, post: GlassSettings | null): GlassSettings {
  return post ?? page;
}

// ── Visibility per post (M-8) ─────────────────────────────────────────

/**
 * What a reader without access finds: the post behind the glass, only its
 * title with the way in, or nothing at all.
 */
export const POST_VISIBILITIES = ['glass', 'title', 'hidden'] as const;
export type PostVisibility = (typeof POST_VISIBILITIES)[number];

export function isPostVisibility(value: string): value is PostVisibility {
  return (POST_VISIBILITIES as readonly string[]).includes(value);
}

// ── What a refused reader receives ────────────────────────────────────

/** What the glass lets through for one post and one reader without access. */
export interface GlassView {
  /** Not listed at all (M-8, «hidden»). */
  readonly listed: boolean;
  readonly title: boolean;
  readonly date: boolean;
  /** The free part above the mark and the placeholder lines (M-2). */
  readonly teaser: boolean;
  /** Open uploads, as the creator left them open (V-4). */
  readonly openMedia: boolean;
  /** The number of locked uploads and their blurred previews (M-3, M-5). */
  readonly lockedMedia: boolean;
  readonly duration: boolean;
  readonly fileDetails: boolean;
  /** The number of comments (F-46). */
  readonly commentCount: boolean;
  /** The blurred variant a locked picture is shown in. */
  readonly blur: `blur-${GlassStrength}`;
}

export function glassView(visibility: PostVisibility, settings: GlassSettings): GlassView {
  const glass = visibility === 'glass';
  return {
    listed: visibility !== 'hidden',
    // «Only the title» shows the title whatever the details say.
    title: visibility === 'title' || (glass && settings.showTitle),
    date: settings.showDate && visibility !== 'hidden',
    teaser: glass,
    openMedia: glass,
    lockedMedia: glass && settings.showMediaCount,
    duration: glass && settings.showMediaCount && settings.showDuration,
    fileDetails: glass && settings.showMediaCount && settings.showFileDetails,
    commentCount: settings.showCommentCount && visibility !== 'hidden',
    blur: `blur-${settings.strength}`,
  };
}

/**
 * Who may see a post's card with what it shows openly: its open uploads and
 * the blurred previews of the locked ones. Readers of the post see it anyway;
 * everyone else only while the post is live behind the glass on a page that
 * is public (BAUPLAN section 11; until then every page is a draft).
 */
export function cardRules(
  post: {
    readonly status: PostStatus;
    readonly publishAt: Date | null;
    readonly visibility: PostVisibility;
  },
  pagePublic: boolean,
  now: Date,
): AccessRule[] {
  return pagePublic && post.visibility === 'glass' && isLive(post, now) ? [{ kind: 'public' }] : [];
}

/** The variants of a picture that only show it blurred beyond recognition. */
export function isBlurVariant(variant: string): boolean {
  return /^blur-[123]$/.test(variant);
}
