import { singleLine } from '../creator/page';

/**
 * Comments, hearts and pins (PRD I-7, F-46).
 *
 * - A fan comments under a display name they choose at their first comment;
 *   it holds with every creator and is changed in the account. The team
 *   comments under the name of the page, marked «Creator».
 * - Who may read a post wholly may read and write its comments (rule 4):
 *   the one access check decides, the comments add no rule of their own.
 * - Answers go one level deep. A comment of one's own can be deleted; the
 *   team deletes any under its posts.
 * - One heart per person and post, with the number beside it.
 * - The team pins up to three posts at the top of «Beiträge», and one
 *   comment per post.
 */

const lengthOf = (text: string) => [...text].length;

// ── Display name ──────────────────────────────────────────────────────

export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 40;

export type DisplayNameProblem = 'too_short' | 'too_long';

/** The name as stored: one line, spaces collapsed, trimmed. */
export function normalizeDisplayName(name: string): string {
  return singleLine(name);
}

export function displayNameProblem(name: string): DisplayNameProblem | null {
  const length = lengthOf(normalizeDisplayName(name));
  if (length < DISPLAY_NAME_MIN_LENGTH) return 'too_short';
  if (length > DISPLAY_NAME_MAX_LENGTH) return 'too_long';
  return null;
}

// ── Comments ──────────────────────────────────────────────────────────

export const COMMENT_MAX_LENGTH = 2000;

export type CommentProblem = 'empty' | 'too_long';

/** The text as stored: line breaks of any system become \n, trimmed, no more than two in a row. */
export function normalizeComment(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function commentProblem(text: string): CommentProblem | null {
  const normalized = normalizeComment(text);
  if (normalized === '') return 'empty';
  if (lengthOf(normalized) > COMMENT_MAX_LENGTH) return 'too_long';
  return null;
}

/** Comments are shown in pages of this many, oldest first. */
export const COMMENTS_PAGE_SIZE = 30;

// ── Pins ──────────────────────────────────────────────────────────────

/** Posts pinned at the top of «Beiträge». */
export const PINNED_POSTS_MAX = 3;
