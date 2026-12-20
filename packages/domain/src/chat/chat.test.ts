import { describe, expect, it } from 'vitest';
import {
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_REACTIONS,
  CHANNEL_NAME_MAX_LENGTH,
  channelAccessProblem,
  channelDescriptionProblem,
  channelGateRules,
  channelNameProblem,
  filterWordsAdded,
  hasNews,
  messageHeld,
  isChannelLocked,
  isChannelReaction,
  MESSAGE_MAX_LENGTH,
  MESSAGE_IMAGES_MAX,
  messageImagesProblem,
  messageProblem,
  normalizeChannelName,
  normalizeMessage,
  OPEN_CHANNEL,
  REACTION_EMOJI,
  reactionCounts,
  showsDeleted,
  type ChannelAccess,
} from './chat';

const TIER_A = '0192c8a0-0000-7000-8000-00000000000a';
const TIER_B = '0192c8a0-0000-7000-8000-00000000000b';

describe('channels (C-1, F-98)', () => {
  it('takes a name on one line, up to its length', () => {
    expect(normalizeChannelName('  Hinter \n den   Kulissen ')).toBe('Hinter den Kulissen');
    expect(channelNameProblem('   ')).toBe('empty');
    expect(channelNameProblem('x'.repeat(CHANNEL_NAME_MAX_LENGTH))).toBeNull();
    expect(channelNameProblem('x'.repeat(CHANNEL_NAME_MAX_LENGTH + 1))).toBe('too_long');
    // Counted in characters, not code units.
    expect(channelNameProblem('🎬'.repeat(CHANNEL_NAME_MAX_LENGTH))).toBeNull();
  });

  it('takes a description up to its length', () => {
    expect(channelDescriptionProblem('')).toBeNull();
    expect(channelDescriptionProblem('x'.repeat(CHANNEL_DESCRIPTION_MAX_LENGTH))).toBeNull();
    expect(channelDescriptionProblem('x'.repeat(CHANNEL_DESCRIPTION_MAX_LENGTH + 1))).toBe(
      'too_long',
    );
  });

  it('opens writing to no more people than reading', () => {
    const paid = [TIER_A, TIER_B];
    expect(channelAccessProblem(OPEN_CHANNEL, paid)).toBeNull();
    const membersOnly: ChannelAccess = {
      read: { audience: 'members', tierIds: [] },
      write: { audience: 'tiers', tierIds: [TIER_A] },
    };
    expect(channelAccessProblem(membersOnly, paid)).toBeNull();
    expect(
      channelAccessProblem(
        { read: { audience: 'tiers', tierIds: [TIER_A] }, write: OPEN_CHANNEL.write },
        paid,
      ),
    ).toBe('wider_than_read');
    expect(
      channelAccessProblem(
        {
          read: { audience: 'tiers', tierIds: [TIER_A] },
          write: { audience: 'tiers', tierIds: [TIER_B] },
        },
        paid,
      ),
    ).toBe('wider_than_read');
  });

  it('knows the problems of a gate as the forum does', () => {
    const tiers = (tierIds: string[]): ChannelAccess => ({
      read: { audience: 'tiers', tierIds },
      write: { audience: 'tiers', tierIds },
    });
    expect(channelAccessProblem(tiers([]), [TIER_A])).toBe('tiers_missing');
    expect(channelAccessProblem(tiers([TIER_A, TIER_A]), [TIER_A])).toBe('tiers_missing');
    expect(channelAccessProblem(tiers([TIER_B]), [TIER_A])).toBe('tier_unknown');
    expect(channelAccessProblem(tiers([TIER_A]), [])).toBe('no_paid_tier');
    expect(
      channelAccessProblem(
        { read: { audience: 'public', tierIds: [TIER_A] }, write: OPEN_CHANNEL.write },
        [TIER_A],
      ),
    ).toBe('tiers_unexpected');
    expect(
      channelAccessProblem(
        { read: { audience: 'members', tierIds: [] }, write: { audience: 'members', tierIds: [] } },
        [],
      ),
    ).toBe('no_paid_tier');
  });

  it('turns a gate into the rules of the one access check', () => {
    expect(channelGateRules({ audience: 'public', tierIds: [] }, [TIER_A])).toEqual([
      { kind: 'public' },
    ]);
    expect(channelGateRules({ audience: 'members', tierIds: [] }, [TIER_A, TIER_B])).toEqual([
      { kind: 'tiers', tierIds: [TIER_A, TIER_B] },
    ]);
  });

  it('shows a lock where not everyone may read', () => {
    expect(isChannelLocked(OPEN_CHANNEL)).toBe(false);
    expect(
      isChannelLocked({
        read: { audience: 'followers', tierIds: [] },
        write: { audience: 'followers', tierIds: [] },
      }),
    ).toBe(true);
  });
});

describe('messages (C-2, F-98)', () => {
  it('keeps line breaks, trims and counts characters', () => {
    expect(normalizeMessage('  Hallo\r\n\r\n\r\nzusammen  ')).toBe('Hallo\n\nzusammen');
    expect(messageProblem(' \n ')).toBe('empty');
    expect(messageProblem('x'.repeat(MESSAGE_MAX_LENGTH))).toBeNull();
    expect(messageProblem('x'.repeat(MESSAGE_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('takes a message of pictures alone, up to four of them (F-98)', () => {
    expect(messageProblem('', 1)).toBeNull();
    expect(messageProblem(' \n ', MESSAGE_IMAGES_MAX)).toBeNull();
    expect(messageProblem('', 0)).toBe('empty');
    expect(messageProblem('x'.repeat(MESSAGE_MAX_LENGTH + 1), 2)).toBe('too_long');
    expect(MESSAGE_IMAGES_MAX).toBe(4);
    expect(messageImagesProblem(0)).toBeNull();
    expect(messageImagesProblem(MESSAGE_IMAGES_MAX)).toBeNull();
    expect(messageImagesProblem(MESSAGE_IMAGES_MAX + 1)).toBe('too_many');
  });

  it('shows a deleted message only where its thread has answers', () => {
    expect(showsDeleted({ replyCount: 0 })).toBe(false);
    expect(showsDeleted({ replyCount: 2 })).toBe(true);
  });

  it('marks a channel with news after the last reading', () => {
    const at = new Date('2026-12-19T10:00:00Z');
    const later = new Date('2026-12-19T10:00:01Z');
    expect(hasNews(null, null)).toBe(false);
    expect(hasNews(at, null)).toBe(true);
    expect(hasNews(at, at)).toBe(false);
    expect(hasNews(later, at)).toBe(true);
    expect(hasNews(at, later)).toBe(false);
  });
});

describe('reactions (C-2, F-98 point 3)', () => {
  it('knows the six reactions, each with its emoji', () => {
    expect(CHANNEL_REACTIONS).toEqual(['thumbs_up', 'heart', 'laugh', 'wow', 'sad', 'fire']);
    expect(CHANNEL_REACTIONS.map((reaction) => REACTION_EMOJI[reaction]).join('')).toBe(
      '👍❤️😂😮😢🔥',
    );
    expect(isChannelReaction('fire')).toBe(true);
    expect(isChannelReaction('🔥')).toBe(false);
    expect(isChannelReaction('thumbs_down')).toBe(false);
  });

  it('shows the reactions a message got, in the fixed order, with one’s own', () => {
    const counts = new Map([
      ['fire', 2],
      ['thumbs_up', 3],
      ['sad', 0],
    ] as const);
    expect(reactionCounts(counts, new Set(['fire'] as const))).toEqual([
      { reaction: 'thumbs_up', count: 3, mine: false },
      { reaction: 'fire', count: 2, mine: true },
    ]);
    expect(reactionCounts(new Map(), new Set())).toEqual([]);
  });
});

describe('the word filter in channels (F-98 point 4)', () => {
  const filter = { on: true, words: ['Werbung', 'gratis Geld'] };

  it('holds a fan’s message with a listed word while the filter is on', () => {
    expect(messageHeld(false, filter, 'Hier gibt es WERBUNG!')).toBe(true);
    expect(messageHeld(false, filter, 'Gibt es gratis Geld?')).toBe(true);
    expect(messageHeld(false, filter, 'Werbungen und Geld gratis')).toBe(false);
    expect(messageHeld(false, { ...filter, on: false }, 'Werbung')).toBe(false);
    expect(messageHeld(false, { on: true, words: [] }, 'Werbung')).toBe(false);
    // What the team writes never waits.
    expect(messageHeld(true, filter, 'Werbung')).toBe(false);
  });

  it('names the listed words an edit brings in, never those already there', () => {
    expect(filterWordsAdded(false, filter, 'Hallo', 'Hallo Werbung')).toEqual(['Werbung']);
    expect(filterWordsAdded(false, filter, 'Werbung', 'Mehr Werbung')).toEqual([]);
    expect(filterWordsAdded(false, filter, 'Werbung', 'Werbung und gratis Geld')).toEqual([
      'gratis Geld',
    ]);
    expect(filterWordsAdded(false, { ...filter, on: false }, 'Hallo', 'Werbung')).toEqual([]);
    expect(filterWordsAdded(true, filter, 'Hallo', 'Werbung')).toEqual([]);
  });
});
