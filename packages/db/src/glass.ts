import { isGlassStrength, singleLine, type GlassSettings, type TeaserLength } from '@aera/domain';

/**
 * The frosted glass as stored (migration milchglas): on the page always, on
 * a post all columns or none, so a post either has its own glass or shows
 * the page's (PRD M-7).
 */

/** The columns of the glass, on pages and posts alike. */
export interface GlassColumns {
  readonly glassStrength: number;
  readonly glassShowTitle: boolean;
  readonly glassShowDate: boolean;
  readonly glassShowMediaCount: boolean;
  readonly glassShowDuration: boolean;
  readonly glassShowFileDetails: boolean;
  readonly glassText: string;
  readonly glassTeaser: TeaserLength;
  readonly glassShowCommentCount: boolean;
}

export type StoredPostGlass = { readonly [K in keyof GlassColumns]: GlassColumns[K] | null };

/** The columns to select for the glass. */
export const GLASS_SELECT = {
  glassStrength: true,
  glassShowTitle: true,
  glassShowDate: true,
  glassShowMediaCount: true,
  glassShowDuration: true,
  glassShowFileDetails: true,
  glassText: true,
  glassTeaser: true,
  glassShowCommentCount: true,
} as const;

export function glassOfPage(row: GlassColumns): GlassSettings {
  // The database keeps the strength between 1 and 3 (pages_glass_strength_valid).
  const strength = isGlassStrength(row.glassStrength) ? row.glassStrength : 2;
  return {
    strength,
    showTitle: row.glassShowTitle,
    showDate: row.glassShowDate,
    showMediaCount: row.glassShowMediaCount,
    showDuration: row.glassShowDuration,
    showFileDetails: row.glassShowFileDetails,
    text: row.glassText,
    teaser: row.glassTeaser,
    showCommentCount: row.glassShowCommentCount,
  };
}

/** A post's own glass; null when it shows the page's (posts_glass_whole). */
export function glassOfPost(row: StoredPostGlass): GlassSettings | null {
  if (
    row.glassStrength === null ||
    row.glassShowTitle === null ||
    row.glassShowDate === null ||
    row.glassShowMediaCount === null ||
    row.glassShowDuration === null ||
    row.glassShowFileDetails === null ||
    row.glassText === null ||
    row.glassTeaser === null ||
    row.glassShowCommentCount === null
  ) {
    return null;
  }
  return glassOfPage({
    glassStrength: row.glassStrength,
    glassShowTitle: row.glassShowTitle,
    glassShowDate: row.glassShowDate,
    glassShowMediaCount: row.glassShowMediaCount,
    glassShowDuration: row.glassShowDuration,
    glassShowFileDetails: row.glassShowFileDetails,
    glassText: row.glassText,
    glassTeaser: row.glassTeaser,
    glassShowCommentCount: row.glassShowCommentCount,
  });
}

/** The columns to write; for a post, null writes «as on the page». */
export function glassColumns(settings: GlassSettings): GlassColumns;
export function glassColumns(settings: GlassSettings | null): StoredPostGlass;
export function glassColumns(settings: GlassSettings | null): StoredPostGlass {
  if (settings === null) {
    return {
      glassStrength: null,
      glassShowTitle: null,
      glassShowDate: null,
      glassShowMediaCount: null,
      glassShowDuration: null,
      glassShowFileDetails: null,
      glassText: null,
      glassTeaser: null,
      glassShowCommentCount: null,
    };
  }
  return {
    glassStrength: settings.strength,
    glassShowTitle: settings.showTitle,
    glassShowDate: settings.showDate,
    glassShowMediaCount: settings.showMediaCount,
    glassShowDuration: settings.showDuration,
    glassShowFileDetails: settings.showFileDetails,
    glassText: singleLine(settings.text),
    glassTeaser: settings.teaser,
    glassShowCommentCount: settings.showCommentCount,
  };
}
