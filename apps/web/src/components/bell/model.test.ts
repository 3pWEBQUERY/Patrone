import { describe, expect, it } from 'vitest';
import { badgeText, bellHref, markedRead, mentionAuthor, type BellItem } from './model';

const platform = { domain: 'aera.localhost', webOrigin: 'http://aera.localhost:3000' };
const TOPIC = '01900000-0000-7000-8000-000000000001';
const POST = '01900000-0000-7000-8000-000000000002';
const CREATOR = '01900000-0000-7000-8000-000000000003';
const CHANNEL = '01900000-0000-7000-8000-000000000004';
const THREAD = '01900000-0000-7000-8000-000000000005';

function item(overrides: Partial<BellItem> = {}): BellItem {
  return {
    id: '01900000-0000-7000-8000-00000000000a',
    kind: 'forum_reply',
    at: '2026-12-19T10:00:00.000Z',
    read: false,
    creatorId: CREATOR,
    page: { address: 'mira', name: 'Mira Vale' },
    topic: { id: TOPIC, title: 'Welches Licht?' },
    newReplies: 2,
    mention: null,
    post: null,
    channel: null,
    threadId: null,
    ...overrides,
  };
}

describe('the bell (F-96 point 2)', () => {
  it('counts up to 99, and shows nothing without news', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(-1)).toBeNull();
    expect(badgeText(1.5)).toBeNull();
    expect(badgeText(7)).toBe('7');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
  });

  it('leads to the topic, the post or the inbox', () => {
    expect(bellHref(item(), platform, 'de-CH')).toBe(
      `http://mira.aera.localhost:3000/forum#thema-${TOPIC}`,
    );
    expect(bellHref(item({ kind: 'forum_mention', topic: null }), platform, 'en')).toBe(
      'http://mira.aera.localhost:3000/forum',
    );
    expect(
      bellHref(
        item({ kind: 'new_post', topic: null, post: { id: POST, title: 'Neu' } }),
        platform,
        'de-CH',
      ),
    ).toBe(`http://mira.aera.localhost:3000/beitraege#beitrag-${POST}`);
    expect(bellHref(item({ kind: 'new_post', post: null }), platform, 'de-CH')).toBe(
      'http://mira.aera.localhost:3000/beitraege',
    );
    expect(bellHref(item({ kind: 'broadcast' }), platform, 'en')).toBe(
      `http://aera.localhost:3000/konto/postfach?von=${CREATOR}`,
    );
    expect(bellHref(item({ kind: 'inbox_answer' }), platform, 'de-CH')).toBe(
      `http://aera.localhost:3000/konto/postfach?seite=${CREATOR}`,
    );
    expect(bellHref(item(), { domain: 'aera.ch', webOrigin: 'https://aera.ch' }, 'de-CH')).toBe(
      `https://mira.aera.ch/forum#thema-${TOPIC}`,
    );
  });

  it('leads to the channel, or to the thread in it (F-98)', () => {
    const channel = { id: CHANNEL, name: 'allgemein' };
    expect(
      bellHref(item({ kind: 'channel_mention', topic: null, channel }), platform, 'de-CH'),
    ).toBe(`http://mira.aera.localhost:3000/kanaele#kanal-${CHANNEL}`);
    expect(
      bellHref(
        item({ kind: 'channel_mention', topic: null, channel, threadId: THREAD }),
        platform,
        'en',
      ),
    ).toBe(`http://mira.aera.localhost:3000/kanaele#kanal-${CHANNEL}-thread-${THREAD}`);
    expect(
      bellHref(
        item({ kind: 'channel_reply', topic: null, channel, threadId: THREAD }),
        platform,
        'de-CH',
      ),
    ).toBe(`http://mira.aera.localhost:3000/kanaele#kanal-${CHANNEL}-thread-${THREAD}`);
    expect(bellHref(item({ kind: 'channel_reply', topic: null }), platform, 'de-CH')).toBe(
      'http://mira.aera.localhost:3000/kanaele',
    );
  });

  it('names who mentioned: the page where they wrote for it, nobody for a deleted account', () => {
    const mention = { authorName: 'Ben Keller', asCreator: false, team: false, replyId: null };
    expect(mentionAuthor(item())).toBeNull();
    expect(mentionAuthor(item({ kind: 'forum_mention', mention }))).toBe('Ben Keller');
    expect(
      mentionAuthor(
        item({ kind: 'forum_mention', mention: { ...mention, authorName: null, asCreator: true } }),
      ),
    ).toBe('Mira Vale');
    expect(
      mentionAuthor(item({ kind: 'forum_mention', mention: { ...mention, authorName: null } })),
    ).toBeNull();
  });

  it('marks rows read and counts down only those that were unread', () => {
    const a = item({ id: 'a' });
    const b = item({ id: 'b', read: true });
    const c = item({ id: 'c' });
    const view = { unread: 2, items: [a, b, c] };
    expect(markedRead(view, ['a', 'b'])).toEqual({
      unread: 1,
      items: [{ ...a, read: true }, b, c],
    });
    expect(markedRead(view, 'all')).toEqual({
      unread: 0,
      items: [{ ...a, read: true }, b, { ...c, read: true }],
    });
    expect(markedRead(view, ['x'])).toEqual(view);
  });
});
