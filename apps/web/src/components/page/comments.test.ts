import { describe, expect, it } from 'vitest';
import {
  commentsPath,
  isCommentError,
  withComment,
  withoutComment,
  withPage,
  type CommentItem,
  type CommentsView,
} from './comments';

function item(id: string, answers: string[] = [], body: string | null = `Text ${id}`): CommentItem {
  return {
    id,
    author: { name: 'Ruth', creator: false },
    body,
    createdAt: '2026-12-15T10:00:00.000Z',
    mine: true,
    canDelete: body !== null,
    pinned: false,
    answers: answers.map((answer) => ({
      id: answer,
      author: { name: 'Seite', creator: true },
      body: `Text ${answer}`,
      createdAt: '2026-12-15T11:00:00.000Z',
      mine: false,
      canDelete: true,
    })),
  };
}

function view(comments: CommentItem[], total: number, next: string | null = null): CommentsView {
  return { comments, next, total, me: { signedIn: true, team: false, displayName: 'Ruth' } };
}

describe('comments in the browser (F-46)', () => {
  it('names the path of a post and the errors it shows itself', () => {
    expect(commentsPath('c1', 'p1')).toBe('/v1/creators/c1/posts/p1/comments');
    expect(isCommentError('comment_too_long')).toBe(true);
    expect(isCommentError('rate_limited')).toBe(false);
  });

  it('adds a further page once, and takes its cursor', () => {
    const first = view([item('a'), item('b')], 4, 'cursor-1');
    // «b» was written here and comes again with the next page.
    const joined = withPage(first, view([item('b'), item('c')], 4, null));
    expect(joined.comments.map((comment) => comment.id)).toEqual(['a', 'b', 'c']);
    expect(joined.next).toBeNull();
  });

  it('puts a new comment at the end and an answer under its comment', () => {
    const start = view([item('a'), item('b')], 2);
    const comment = withComment(start, item('c', ['x']), null);
    expect(comment.comments.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(comment.comments[2]?.answers).toEqual([]);
    expect(comment.total).toBe(3);
    const answer = withComment(start, { ...item('d'), pinned: true }, 'a');
    expect(answer.comments[0]?.answers.map((entry) => entry.id)).toEqual(['d']);
    expect(answer.comments[0]?.answers[0]).not.toHaveProperty('pinned');
    expect(answer.total).toBe(3);
  });

  it('takes a deleted comment away, or keeps its place for its answers', () => {
    const start = view([{ ...item('a', ['x', 'y']), pinned: true }, item('b')], 4);
    const kept = withoutComment(start, 'a');
    expect(kept.comments[0]).toMatchObject({
      id: 'a',
      body: null,
      pinned: false,
      canDelete: false,
    });
    expect(kept.comments[0]?.answers).toHaveLength(2);
    expect(kept.total).toBe(3);
    const gone = withoutComment(start, 'b');
    expect(gone.comments.map((entry) => entry.id)).toEqual(['a']);
    expect(gone.total).toBe(3);
    const answer = withoutComment(start, 'x');
    expect(answer.comments[0]?.answers.map((entry) => entry.id)).toEqual(['y']);
    expect(answer.total).toBe(3);
    // The last answer under a deleted comment takes the empty place with it.
    const empty = withoutComment(withoutComment(withoutComment(start, 'a'), 'x'), 'y');
    expect(empty.comments.map((entry) => entry.id)).toEqual(['b']);
    expect(empty.total).toBe(1);
  });
});
