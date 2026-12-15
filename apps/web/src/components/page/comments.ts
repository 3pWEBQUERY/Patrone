/**
 * The comments under a post as the browser holds them (F-46): what the API
 * answered, and how a new, a deleted or a further page of comments changes
 * that list without asking the API again.
 */

export interface CommentAuthor {
  /** The display name, or the page's name for the team; null once the account is deleted. */
  readonly name: string | null;
  /** Written by the team under the page's name. */
  readonly creator: boolean;
}

export interface CommentAnswer {
  readonly id: string;
  readonly author: CommentAuthor;
  /** Null for a deleted comment that keeps its place for its answers. */
  readonly body: string | null;
  readonly createdAt: string;
  readonly mine: boolean;
  readonly canDelete: boolean;
}

export interface CommentItem extends CommentAnswer {
  readonly pinned: boolean;
  readonly answers: readonly CommentAnswer[];
}

export interface CommentsView {
  readonly comments: readonly CommentItem[];
  /** The cursor of the next comments; null at the end. */
  readonly next: string | null;
  /** All comments shown, answers included. */
  readonly total: number;
  readonly me: {
    readonly signedIn: boolean;
    /** Writes under the page's name. */
    readonly team: boolean;
    /** Chosen at the first comment; null until then. */
    readonly displayName: string | null;
  };
}

export const COMMENT_ERRORS = [
  'comment_empty',
  'comment_too_long',
  'comment_parent_unknown',
  'not_found',
  'no_access',
] as const;
export type CommentError = (typeof COMMENT_ERRORS)[number];

export function isCommentError(code: string): code is CommentError {
  return (COMMENT_ERRORS as readonly string[]).includes(code);
}

export function commentsPath(creatorId: string, postId: string): string {
  return `/v1/creators/${creatorId}/posts/${postId}/comments`;
}

/** A further page joins the list; what is shown already stays once. */
export function withPage(view: CommentsView, page: CommentsView): CommentsView {
  const known = new Set(view.comments.map((comment) => comment.id));
  return {
    ...page,
    comments: [...view.comments, ...page.comments.filter((comment) => !known.has(comment.id))],
  };
}

/** A comment just written: at the end, or under the comment it answers. */
export function withComment(
  view: CommentsView,
  comment: CommentItem,
  parentId: string | null,
): CommentsView {
  const total = view.total + 1;
  if (parentId === null) {
    return { ...view, total, comments: [...view.comments, { ...comment, answers: [] }] };
  }
  const answer: CommentAnswer = {
    id: comment.id,
    author: comment.author,
    body: comment.body,
    createdAt: comment.createdAt,
    mine: comment.mine,
    canDelete: comment.canDelete,
  };
  return {
    ...view,
    total,
    comments: view.comments.map((item) =>
      item.id === parentId ? { ...item, answers: [...item.answers, answer] } : item,
    ),
  };
}

/**
 * A comment deleted: an answer goes; a comment goes, or keeps its place
 * without text while answers are under it, and is no longer pinned.
 */
export function withoutComment(view: CommentsView, commentId: string): CommentsView {
  const comments: CommentItem[] = [];
  let removed = 0;
  for (const item of view.comments) {
    if (item.id === commentId) {
      if (item.body !== null) removed = 1;
      if (item.answers.length > 0) {
        comments.push({ ...item, body: null, pinned: false, canDelete: false, mine: false });
      }
      continue;
    }
    const answers = item.answers.filter((answer) => answer.id !== commentId);
    removed += item.answers.length - answers.length;
    // A comment without text was kept for its answers only.
    if (item.body === null && answers.length === 0) continue;
    comments.push(answers.length === item.answers.length ? item : { ...item, answers });
  }
  return { ...view, comments, total: Math.max(0, view.total - removed) };
}
