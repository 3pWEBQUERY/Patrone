import { singleLine } from '../creator/page';
import {
  filterHits,
  gateProblem,
  gateWithin,
  type ForumAccessProblem,
  type ForumAudience,
  type ForumGate,
} from '../forum/forum';
import { normalizeComment } from '../posts/comments';

/**
 * The channels of a page (BAUPLAN §31 part 7a, PRD C-1 and C-2; F-98
 * answered 19.12.2026): chat rooms, where messages show at once, the newest
 * at the bottom, and an answer to a message opens a thread beside it.
 *
 * Each channel says on its own who may read it and who may write in it, as
 * an area of the forum does (F-98 point 1): everyone, the followers, the
 * members or some paid tiers. Writing is never open to more people than
 * reading. The one access check decides; these rules only turn a channel's
 * setting into the rules it asks.
 *
 * Who may not read a channel sees its name with a lock and nothing of its
 * messages (F-98 point 2): the server leaves them out.
 */

const lengthOf = (text: string) => [...text].length;

// ── Channels (C-1) ────────────────────────────────────────────────────

export const CHANNEL_NAME_MAX_LENGTH = 60;
export const CHANNEL_DESCRIPTION_MAX_LENGTH = 300;
/** A page has at most so many channels. */
export const CHANNELS_MAX = 50;

export type ChannelNameProblem = 'empty' | 'too_long';

export function normalizeChannelName(name: string): string {
  return singleLine(name);
}

export function channelNameProblem(name: string): ChannelNameProblem | null {
  const normalized = normalizeChannelName(name);
  if (normalized === '') return 'empty';
  return lengthOf(normalized) > CHANNEL_NAME_MAX_LENGTH ? 'too_long' : null;
}

export function normalizeChannelDescription(text: string): string {
  return singleLine(text);
}

export function channelDescriptionProblem(text: string): 'too_long' | null {
  return lengthOf(normalizeChannelDescription(text)) > CHANNEL_DESCRIPTION_MAX_LENGTH
    ? 'too_long'
    : null;
}

// ── Who may read and write (C-1, F-98 point 1) ─────────────────────────

/** The two things a channel opens, each to its own people. */
export const CHANNEL_ACTIONS = ['read', 'write'] as const;
export type ChannelAction = (typeof CHANNEL_ACTIONS)[number];

export type ChannelAccess = Readonly<Record<ChannelAction, ForumGate>>;

/** What a new channel starts with: everyone reads, the followers write. */
export const OPEN_CHANNEL: ChannelAccess = {
  read: { audience: 'public', tierIds: [] },
  write: { audience: 'followers', tierIds: [] },
};

/** As in the forum: the same audiences, the same problems. */
export type ChannelAccessProblem = ForumAccessProblem;
export type ChannelAudience = ForumAudience;

export function channelAccessProblem(
  access: ChannelAccess,
  paidTierIds: readonly string[],
): ChannelAccessProblem | null {
  const paid = new Set(paidTierIds);
  for (const action of CHANNEL_ACTIONS) {
    const problem = gateProblem(access[action], paid);
    if (problem !== null) return problem;
  }
  return gateWithin(access.write, access.read) ? null : 'wider_than_read';
}

/** The rules the one access check asks for one action of a channel. */
export { forumGateRules as channelGateRules } from '../forum/forum';

/** Shown with a lock in the list of channels: not everyone may read it. */
export function isChannelLocked(access: ChannelAccess): boolean {
  return access.read.audience !== 'public';
}

// ── Messages (C-2) ────────────────────────────────────────────────────

/** As an answer in the forum and a comment under a post (F-98). */
export const MESSAGE_MAX_LENGTH = 2000;

export type MessageProblem = 'empty' | 'too_long';

/** The text as stored: line breaks of any system become \n, trimmed, no more than two in a row. */
export function normalizeMessage(text: string): string {
  return normalizeComment(text);
}

/**
 * A message needs a text unless it shows pictures (F-98: «Text bis 2000
 * Zeichen, bis 4 Bilder je Nachricht»); `pictures` counts those it keeps.
 */
export function messageProblem(text: string, pictures = 0): MessageProblem | null {
  const normalized = normalizeMessage(text);
  if (normalized === '') return pictures > 0 ? null : 'empty';
  return lengthOf(normalized) > MESSAGE_MAX_LENGTH ? 'too_long' : null;
}

/** Up to so many pictures per message, checked as in the forum (F-98). */
export const MESSAGE_IMAGES_MAX = 4;

export function messageImagesProblem(count: number): 'too_many' | null {
  return count > MESSAGE_IMAGES_MAX ? 'too_many' : null;
}

/** A channel shows so many messages at once; older ones load on scrolling up. */
export const MESSAGES_PAGE_SIZE = 50;
/** A thread shows so many answers at once; later ones load on scrolling down. */
export const THREAD_PAGE_SIZE = 50;

/**
 * Whether a deleted message still shows as «Gelöscht»: only where its
 * thread has answers, so that they keep their place. Otherwise it is gone.
 */
export function showsDeleted(message: { readonly replyCount: number }): boolean {
  return message.replyCount > 0;
}

/**
 * Whether a channel has something new for this person: a message from
 * someone else after the last time they read it. One never read has news
 * as soon as it has a message.
 */
export function hasNews(lastMessageAt: Date | null, readAt: Date | null): boolean {
  if (lastMessageAt === null) return false;
  return readAt === null || lastMessageAt.getTime() > readAt.getTime();
}

// ── Reactions (C-2, F-98 point 3) ─────────────────────────────────────

/**
 * The six reactions a message can get, in the order they show (F-98 point
 * 3). Stored by name; the emoji is only how they look. Each person gives
 * each of them at most once to a message, and a message shows how many it
 * got and which are one's own, never who gave them.
 */
export const CHANNEL_REACTIONS = ['thumbs_up', 'heart', 'laugh', 'wow', 'sad', 'fire'] as const;

export type ChannelReaction = (typeof CHANNEL_REACTIONS)[number];

export const REACTION_EMOJI: Readonly<Record<ChannelReaction, string>> = {
  thumbs_up: '👍',
  heart: '❤️',
  laugh: '😂',
  wow: '😮',
  sad: '😢',
  fire: '🔥',
};

export function isChannelReaction(value: string): value is ChannelReaction {
  return (CHANNEL_REACTIONS as readonly string[]).includes(value);
}

export interface ReactionCount {
  readonly reaction: ChannelReaction;
  readonly count: number;
  readonly mine: boolean;
}

/**
 * The reactions of a message as it shows them: those it got, in the fixed
 * order, each with its count and whether one gave it. A deleted message
 * shows none.
 */
export function reactionCounts(
  counts: ReadonlyMap<ChannelReaction, number>,
  mine: ReadonlySet<ChannelReaction>,
): ReactionCount[] {
  return CHANNEL_REACTIONS.flatMap((reaction) => {
    const count = counts.get(reaction) ?? 0;
    return count > 0 ? [{ reaction, count, mine: mine.has(reaction) }] : [];
  });
}

// ── The word filter (part 7c-2, F-98 point 4) ─────────────────────────

/** The page's word filter, shared by its forum and its channels. */
export interface ChannelFilter {
  /** «Automatischer Filter» is on. */
  readonly on: boolean;
  readonly words: readonly string[];
}

/**
 * Whether a message waits for the team's release before others see it: a
 * word of the filter in it, with the filter on, as in the forum. What the
 * team writes never waits. Channels have no review of first posts (F-98).
 */
export function messageHeld(team: boolean, filter: ChannelFilter, text: string): boolean {
  return !team && filter.on && filterHits([text], filter.words).length > 0;
}

/**
 * The words of the filter an edit brings into a message that is shown:
 * those the new text holds and the old one did not. An edit with any is
 * refused; what is shown never goes back to waiting.
 */
export function filterWordsAdded(
  team: boolean,
  filter: ChannelFilter,
  before: string,
  after: string,
): string[] {
  if (team || !filter.on) return [];
  const had = new Set(filterHits([before], filter.words));
  return filterHits([after], filter.words).filter((word) => !had.has(word));
}
