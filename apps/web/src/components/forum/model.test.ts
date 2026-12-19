import { describe, expect, it } from 'vitest';
import {
  accessBody,
  afterOwnMark,
  afterVote,
  forumPaths,
  isForumError,
  mentionHandles,
  mentionTypingAt,
  movedForums,
  withMention,
  pollShare,
  replyTree,
  topicAnchor,
  topicOfHash,
  voteFor,
  withBranch,
  withoutReply,
  withRepliesPage,
  withReply,
  withTopicsPage,
  type RepliesView,
  type ReplyView,
  summaryPart,
  type TopicSummary,
  type TopicView,
  wordsFromText,
  restraintBody,
  RESTRAINT_CHOICES,
} from './model';

const ID = '0b6c4a52-1d5e-4c1f-9a3b-2f7e8d9c0a11';

function reply(id: string, parentId: string | null, extra: Partial<ReplyView> = {}): ReplyView {
  return {
    id,
    parentId,
    depth: 0,
    author: { person: null, name: 'Ruth', creator: false, tier: null },
    body: `Text ${id}`,
    createdAt: '2026-12-18T10:00:00.000Z',
    score: 0,
    replyCount: 0,
    myVote: null,
    mine: false,
    canDelete: false,
    canReport: false,
    reported: false,
    held: false,
    more: false,
    mentions: [],
    ...extra,
  };
}

function topic(id: string): TopicSummary {
  return {
    id,
    forumId: 'f',
    kind: 'text',
    title: id,
    author: { person: null, name: 'Ruth', creator: false, tier: null },
    createdAt: '2026-12-18T10:00:00.000Z',
    replyCount: 0,
    lastReplyAt: null,
    score: 0,
    locked: false,
    excerpt: '',
    picture: null,
    linkHost: null,
    myVote: null,
    mine: false,
    label: null,
    announcement: false,
    pinned: false,
    closed: false,
    answered: false,
    reported: false,
    held: false,
    newReplies: 0,
  };
}

const ids = (view: RepliesView) => view.replies.map((entry) => entry.id);

describe('the paths of the forum', () => {
  it('reports a topic or one of its answers, and decides in the studio', () => {
    expect(forumPaths.report('c', 't', null)).toBe('/v1/creators/c/forum/topics/t/report');
    expect(forumPaths.report('c', 't', 'r')).toBe('/v1/creators/c/forum/topics/t/replies/r/report');
    expect(forumPaths.removeReported('c', 'm')).toBe(
      '/v1/creators/c/studio/forum/reports/m/remove',
    );
    expect(forumPaths.dismissReport('c', 'm')).toBe(
      '/v1/creators/c/studio/forum/reports/m/dismiss',
    );
  });

  it('keeps the filter and decides what waits in the studio', () => {
    expect(forumPaths.moderation('c')).toBe('/v1/creators/c/studio/forum/moderation');
    expect(forumPaths.held('c')).toBe('/v1/creators/c/studio/forum/held');
    expect(forumPaths.releaseHeld('c', 'topic', 't')).toBe(
      '/v1/creators/c/studio/forum/held/topic/t/release',
    );
    expect(forumPaths.declineHeld('c', 'reply', 'r')).toBe(
      '/v1/creators/c/studio/forum/held/reply/r/decline',
    );
  });

  it('reads the word list one entry per line, without the empty ones', () => {
    expect(wordsFromText('  Werbung \n\n gratis Kurs\r\n\n')).toEqual(['Werbung', 'gratis Kurs']);
    expect(wordsFromText('')).toEqual([]);
  });

  it('asks for the period only with «Beste», and for a cursor only when there is one', () => {
    expect(
      forumPaths.topics('c', { forum: null, order: 'popular', period: 'week', cursor: null }),
    ).toBe('/v1/creators/c/forum/topics?order=popular');
    expect(
      forumPaths.topics('c', { forum: 'f', order: 'best', period: 'week', cursor: '20' }),
    ).toBe('/v1/creators/c/forum/topics?forum=f&order=best&period=week&cursor=20');
    expect(forumPaths.replies('c', 't', { order: 'new', parent: 'r' })).toBe(
      '/v1/creators/c/forum/topics/t/replies?order=new&parent=r',
    );
    expect(forumPaths.picture('c', 'm', 'w480')).toBe('/v1/creators/c/media/m/files/w480');
  });

  it('asks for the own lists without area, label or order, and follows, saves and reads', () => {
    expect(
      forumPaths.topics('c', {
        forum: 'f',
        label: 'l',
        order: 'best',
        period: 'week',
        list: 'followed',
        cursor: null,
      }),
    ).toBe('/v1/creators/c/forum/topics?list=followed');
    expect(
      forumPaths.topics('c', {
        forum: null,
        order: 'popular',
        period: 'all',
        list: 'saved',
        cursor: '20',
      }),
    ).toBe('/v1/creators/c/forum/topics?list=saved&cursor=20');
    expect(
      forumPaths.topics('c', {
        forum: 'f',
        order: 'new',
        period: 'all',
        q: '  Licht & Fenster ',
        cursor: null,
      }),
    ).toBe('/v1/creators/c/forum/topics?forum=f&order=new&q=Licht+%26+Fenster');
    expect(
      forumPaths.topics('c', { forum: null, order: 'new', period: 'all', q: '   ', cursor: null }),
    ).toBe('/v1/creators/c/forum/topics?order=new');
    expect(
      forumPaths.topics('c', {
        forum: null,
        order: 'new',
        period: 'all',
        list: 'saved',
        q: 'licht',
        cursor: null,
      }),
    ).toBe('/v1/creators/c/forum/topics?list=saved&q=licht');
    expect(forumPaths.follow('c', 't')).toBe('/v1/creators/c/forum/topics/t/follow');
    expect(forumPaths.save('c', 't')).toBe('/v1/creators/c/forum/topics/t/save');
    expect(forumPaths.seen('c', 't')).toBe('/v1/creators/c/forum/topics/t/seen');
  });

  it('opens a topic from its anchor and from no other', () => {
    expect(topicOfHash(`#${topicAnchor(ID)}`)).toBe(ID);
    expect(topicOfHash('#thema-nichts')).toBeNull();
    expect(topicOfHash('#beitrag-1')).toBeNull();
  });
});

describe('votes', () => {
  it('counts a new vote, a change and a vote taken back', () => {
    expect(afterVote({ score: 3, myVote: null }, 1)).toEqual({ score: 4, myVote: 1 });
    expect(afterVote({ score: 4, myVote: 1 }, -1)).toEqual({ score: 2, myVote: -1 });
    expect(afterVote({ score: 2, myVote: -1 }, 0)).toEqual({ score: 3, myVote: null });
  });

  it('takes the vote back when the same arrow is clicked again', () => {
    expect(voteFor(null, 1)).toBe(1);
    expect(voteFor(1, 1)).toBe(0);
    expect(voteFor(1, -1)).toBe(-1);
  });
});

describe('the answers as a tree', () => {
  const flat = [reply('a', null), reply('a1', 'a'), reply('a1x', 'a1'), reply('b', null)];

  it('nests each answer below the one it answers', () => {
    const tree = replyTree(flat);
    expect(tree.map((node) => node.reply.id)).toEqual(['a', 'b']);
    expect(tree[0]?.children[0]?.children[0]?.reply.id).toBe('a1x');
  });

  it('puts an answer whose parent is not shown at the top', () => {
    expect(replyTree([reply('x', 'gone')]).map((node) => node.reply.id)).toEqual(['x']);
  });

  it('adds a further page once', () => {
    const view = { replies: flat, next: '50' };
    const page = withRepliesPage(view, {
      replies: [reply('b', null), reply('c', null)],
      next: null,
    });
    expect(ids(page)).toEqual(['a', 'a1', 'a1x', 'b', 'c']);
    expect(page.next).toBeNull();
  });

  it('puts a branch in place of what was shown below an answer', () => {
    const view = { replies: flat, next: null };
    const opened = withBranch(
      { ...view, replies: view.replies.map((r) => (r.id === 'a1' ? { ...r, more: true } : r)) },
      'a1',
      [reply('a1x', 'a1'), reply('a1y', 'a1')],
    );
    expect(ids(opened)).toEqual(['a', 'a1', 'a1x', 'a1y', 'b']);
    expect(opened.replies.find((r) => r.id === 'a1')?.more).toBe(false);
  });

  it('puts a new answer first, or after what is shown below its parent', () => {
    const view = { replies: flat, next: null };
    expect(ids(withReply(view, reply('n', null)))).toEqual(['n', 'a', 'a1', 'a1x', 'b']);
    const below = withReply(view, reply('n', 'a'));
    expect(ids(below)).toEqual(['a', 'a1', 'a1x', 'n', 'b']);
    expect(below.replies[0]?.replyCount).toBe(1);
    expect(ids(withReply(view, reply('n', 'unknown')))[0]).toBe('n');
  });

  it('keeps a deleted answer without words while answers are below it', () => {
    const view = {
      replies: flat.map((r) => (r.id === 'a' ? { ...r, replyCount: 1 } : r)),
      next: null,
    };
    const gone = withoutReply(view, 'a');
    expect(ids(gone)).toEqual(['a', 'a1', 'a1x', 'b']);
    expect(gone.replies[0]?.body).toBeNull();
    expect(gone.replies[0]?.canDelete).toBe(false);
  });

  it('takes a deleted leaf away, and a parent without words left with nothing', () => {
    const view = {
      replies: [
        reply('a', null, { body: null, replyCount: 1 }),
        reply('a1', 'a'),
        reply('b', null),
      ],
      next: null,
    };
    expect(ids(withoutReply(view, 'a1'))).toEqual(['b']);
    expect(withoutReply(view, 'unknown')).toBe(view);
    const counted = withoutReply({ replies: flat, next: null }, 'a1x');
    expect(counted.replies.find((r) => r.id === 'a1')?.replyCount).toBe(0);
  });
});

describe('lists', () => {
  it('adds a page of topics once', () => {
    const view = withTopicsPage(
      { topics: [topic('a'), topic('b')], next: '20' },
      { topics: [topic('b'), topic('c')], next: null },
    );
    expect(view.topics.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(view.next).toBeNull();
  });

  it('moves an area up or down, and not past the ends', () => {
    const forums = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(movedForums(forums, 'b', -1).map((f) => f.id)).toEqual(['b', 'a', 'c']);
    expect(movedForums(forums, 'b', 1).map((f) => f.id)).toEqual(['a', 'c', 'b']);
    expect(movedForums(forums, 'a', -1).map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect(movedForums(forums, 'x', 1).map((f) => f.id)).toEqual(['a', 'b', 'c']);
  });

  it('sends tiers only for «Einzelne Stufen»', () => {
    expect(
      accessBody({
        read: { audience: 'members', tierIds: ['t'] },
        start: { audience: 'tiers', tierIds: ['t'] },
        reply: { audience: 'followers', tierIds: [] },
      }),
    ).toEqual({
      read: { audience: 'members', tierIds: [] },
      start: { audience: 'tiers', tierIds: ['t'] },
      reply: { audience: 'followers', tierIds: [] },
    });
  });

  it('knows its own errors and rounds the poll', () => {
    expect(isForumError('topic_title_empty')).toBe(true);
    expect(isForumError('no_access')).toBe(false);
    expect(pollShare(1, 3)).toBe(33);
    expect(pollShare(0, 0)).toBe(0);
  });
});

describe('the own lists (F-96 point 1)', () => {
  const fresh = { ...topic('a'), newReplies: 3 };
  const view = { topics: [fresh, topic('b')], next: null };

  it('reads the new answers of an opened topic, wherever it is listed', () => {
    for (const list of [null, 'followed', 'saved'] as const) {
      const after = afterOwnMark(view, list, 'a', { seen: true });
      expect(after.topics.map((t) => [t.id, t.newReplies])).toEqual([
        ['a', 0],
        ['b', 0],
      ]);
    }
  });

  it('lets a topic leave «Gefolgt» once unfollowed and «Gespeichert» once unsaved', () => {
    expect(ids2(afterOwnMark(view, 'followed', 'a', { following: false }))).toEqual(['b']);
    expect(ids2(afterOwnMark(view, 'saved', 'a', { saved: false }))).toEqual(['b']);
  });

  it('keeps it in any other list, and keeps what was not opened', () => {
    expect(ids2(afterOwnMark(view, 'saved', 'a', { following: false }))).toEqual(['a', 'b']);
    expect(ids2(afterOwnMark(view, null, 'a', { saved: false }))).toEqual(['a', 'b']);
    expect(afterOwnMark(view, 'followed', 'a', { following: true }).topics[0]?.newReplies).toBe(3);
  });
});

const ids2 = (view: { topics: readonly TopicSummary[] }) => view.topics.map((t) => t.id);

describe('summaryPart', () => {
  it('takes the marks, the answer and the numbers of a changed topic into its list entry', () => {
    const detail: TopicView = {
      ...topic('t'),
      label: { id: 'l', name: 'Frage' },
      announcement: true,
      pinned: true,
      closed: true,
      answered: true,
      score: 4,
      replyCount: 2,
      body: 'Text',
      linkUrl: null,
      pictures: [],
      poll: null,
      votesUp: 4,
      votesDown: 0,
      canReply: false,
      canVote: false,
      canReport: false,
      canDelete: false,
      canModerate: true,
      canChooseAnswer: true,
      answerReplyId: 'r',
      forum: { id: 'f', name: 'Fragen' },
      canFollow: true,
      following: true,
      saved: false,
      mentions: [],
    };
    const entry = { ...topic('t'), ...summaryPart(detail) };
    expect(entry).toMatchObject({
      label: { id: 'l', name: 'Frage' },
      announcement: true,
      pinned: true,
      closed: true,
      answered: true,
      score: 4,
      replyCount: 2,
    });
    expect(entry).not.toHaveProperty('body');
  });
});

describe('«Stummschalten» (F-95 point 4)', () => {
  it("sends a mute of 1, 7 or 30 days, or the page's block", () => {
    expect(RESTRAINT_CHOICES.map(restraintBody)).toEqual([
      { kind: 'muted', days: 1 },
      { kind: 'muted', days: 7 },
      { kind: 'muted', days: 30 },
      { kind: 'blocked' },
    ]);
  });
});

describe('mentions with «@» (F-96 point 4)', () => {
  it('asks whom to mention where one answers or starts a topic', () => {
    expect(forumPaths.mentions(ID, { topic: 't1' }, 'Anna M')).toBe(
      `/v1/creators/${ID}/forum/mentions?topic=t1&q=Anna+M`,
    );
    expect(forumPaths.mentions(ID, { forum: 'f1' }, '')).toBe(
      `/v1/creators/${ID}/forum/mentions?forum=f1&q=`,
    );
    expect(isForumError('mention_unknown')).toBe(true);
    expect(isForumError('mentions_too_many')).toBe(true);
  });

  it('finds the mention being typed before the caret', () => {
    expect(mentionTypingAt('Hallo @An', 9, 60)).toEqual({ start: 6, typed: 'An' });
    expect(mentionTypingAt('@', 1, 60)).toEqual({ start: 0, typed: '' });
    expect(mentionTypingAt('(@Anna Mu', 9, 60)).toEqual({ start: 1, typed: 'Anna Mu' });
    // Not in an address, not past a line or two spaces, not too long.
    expect(mentionTypingAt('mail@An', 7, 60)).toBeNull();
    expect(mentionTypingAt('@An\nna', 7, 60)).toBeNull();
    expect(mentionTypingAt('@Anna  Mu', 9, 60)).toBeNull();
    expect(mentionTypingAt('@ Anna', 6, 60)).toBeNull();
    expect(mentionTypingAt('@Annalena', 9, 4)).toBeNull();
    expect(mentionTypingAt('Ohne', 4, 60)).toBeNull();
    // The caret decides: before the «@» there is nothing to mention.
    expect(mentionTypingAt('Hallo @An', 3, 60)).toBeNull();
  });

  it('sends the handles of those chosen who are still in the text', () => {
    const anna = { handle: 'h-anna', name: 'Anna Muster', team: false };
    const team = { handle: 'team', name: 'Atelier', team: true };
    const ben = { handle: 'h-ben', name: 'Ben', team: false };
    expect(mentionHandles('@Anna Muster und @Atelier', [anna, team, ben, anna])).toEqual([
      'h-anna',
      'team',
    ]);
    expect(mentionHandles('Niemand', [anna])).toEqual([]);
  });

  it('puts the chosen name in place of what was typed', () => {
    const typing = { start: 6, typed: 'An' };
    expect(withMention('Hallo @An', typing, 9, 'Anna Muster')).toEqual({
      text: 'Hallo @Anna Muster ',
      caret: 19,
    });
    expect(withMention('Hallo @An und mehr', typing, 9, 'Anna')).toEqual({
      text: 'Hallo @Anna und mehr',
      caret: 12,
    });
  });
});
