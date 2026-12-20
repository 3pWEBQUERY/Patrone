import type { ChannelAccess, ChannelReaction, ForumAudience } from '@aera/domain';

// ── What the API answers ─────────────────────────────────────────────────

/** Why a viewer may not do something; null where they may. */
export type ChannelRefusal = 'sign_in_required' | 'no_entitlement' | null;

/** A channel as the viewer sees it (F-98 point 2): a locked one shows its name only. */
export interface FanChannel {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly locked: boolean;
  readonly read: ChannelRefusal;
  readonly write: ChannelRefusal;
  /** Something new since the viewer last read it. */
  readonly news: boolean;
}

export type ChannelRestraint =
  { readonly kind: 'blocked' } | { readonly kind: 'muted'; readonly until: string };

export interface ChannelMe {
  readonly signedIn: boolean;
  readonly team: boolean;
  readonly restraint: ChannelRestraint | null;
  readonly displayName: string | null;
}

export interface ChannelsView {
  readonly channels: readonly FanChannel[];
  readonly me: ChannelMe;
  readonly limits: ChannelLimits;
}

export interface ChannelLimits {
  readonly messageMaxLength: number;
  /** Pictures per message (F-98). */
  readonly imagesMax: number;
  /** The largest picture accepted, in bytes. */
  readonly pictureMaxBytes: number;
}

/** A picture of a message, ready to be shown. */
export interface MessagePicture {
  readonly id: string;
  readonly width: number | null;
  readonly height: number | null;
}

export interface ChatMessageView {
  readonly id: string;
  readonly channelId: string;
  /** The message whose thread it answers; null in the channel. */
  readonly parentId: string | null;
  readonly author: {
    readonly name: string | null;
    readonly creator: boolean;
    /** Who wrote it, for the team only, on a fan's message: «Stummschalten» acts on them. */
    readonly person: string | null;
  };
  /** Null once deleted. */
  readonly body: string | null;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly removed: boolean;
  /**
   * Held back by the word filter (F-98 point 4): only its author and the
   * team see it, until the team releases it.
   */
  readonly held: boolean;
  readonly replyCount: number;
  readonly lastReplyAt: string | null;
  readonly mine: boolean;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly canReply: boolean;
  /** «Melden»: signed in, not on the team, not one's own (F-98 point 4). */
  readonly canReport: boolean;
  /** «Entfernen»: the team, on anyone else's message (F-98 point 4). */
  readonly canRemove: boolean;
  /** The reactions given, in a fixed order, with their count; never who gave them. */
  readonly reactions: readonly ReactionView[];
  readonly canReact: boolean;
  /** The names its words mention with «@» (F-98); none once deleted. */
  readonly mentions: readonly string[];
  /** Its pictures in their order (F-98); none once deleted. */
  readonly pictures: readonly MessagePicture[];
}

export interface ReactionView {
  readonly reaction: ChannelReaction;
  readonly count: number;
  /** The viewer gave it. */
  readonly mine: boolean;
}

/** A channel's messages, oldest first; `more` where older ones are left. */
export interface MessagesView {
  readonly messages: readonly ChatMessageView[];
  readonly more: boolean;
}

/** A thread: the message it answers and its answers, oldest first. */
export interface ThreadView {
  readonly head: ChatMessageView;
  readonly replies: readonly ChatMessageView[];
  /** Newer answers are left; read on with `after`. */
  readonly more: boolean;
}

/** The card «Moderation» beside the channels in the studio (F-98 point 4). */
export interface ChannelModerationView {
  readonly openReports: number;
  /** Messages the word filter holds back for the team. */
  readonly held: number;
  /** Blocked on the page or muted now, in forum and channels alike. */
  readonly restrained: number;
  /** The word filter of forum and channels. */
  readonly filter: boolean;
  readonly words: readonly string[];
}

/** A report in the team's queue: the message it names, as the team sees it now. */
export interface ChannelQueuedReport {
  readonly id: string;
  readonly target: {
    readonly channelId: string;
    readonly channelName: string;
    readonly messageId: string;
    readonly parentId: string | null;
    /** Null once gone, or for pictures only. */
    readonly excerpt: string | null;
    readonly pictures: number;
    /** Null once gone. */
    readonly authorName: string | null;
    readonly removed: boolean;
  };
  readonly description: string;
  readonly createdAt: string;
}

export interface ChannelReportsView {
  readonly reports: readonly ChannelQueuedReport[];
  readonly total: number;
}

/** A message the word filter holds back, in the team's queue. */
export interface ChannelHeldItem {
  readonly id: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly parentId: string | null;
  readonly text: string;
  readonly pictures: readonly MessagePicture[];
  /** Null once the account is gone. */
  readonly authorName: string | null;
  /** The listed words it holds. */
  readonly words: readonly string[];
  readonly createdAt: string;
}

export interface ChannelHeldView {
  readonly items: readonly ChannelHeldItem[];
  readonly total: number;
}

/** A channel as the team sees it in the studio. */
export interface StudioChannel {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly access: ChannelAccess;
  readonly locked: boolean;
  /** Messages written in it, deleted ones too: while any, it stays. */
  readonly messages: number;
}

// ── Addresses ────────────────────────────────────────────────────────────

const page = (creatorId: string) => `/v1/creators/${encodeURIComponent(creatorId)}`;
const one = (creatorId: string, channelId: string) =>
  `${page(creatorId)}/channels/${encodeURIComponent(channelId)}`;

function withQuery(path: string, query: Record<string, string | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== null) params.set(key, value);
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
}

export const channelPaths = {
  channels: (creatorId: string) => `${page(creatorId)}/channels`,
  messages: (creatorId: string, channelId: string, before: string | null = null) =>
    withQuery(`${one(creatorId, channelId)}/messages`, { before }),
  message: (creatorId: string, channelId: string, messageId: string) =>
    `${one(creatorId, channelId)}/messages/${encodeURIComponent(messageId)}`,
  thread: (creatorId: string, channelId: string, messageId: string, after: string | null = null) =>
    withQuery(`${one(creatorId, channelId)}/messages/${encodeURIComponent(messageId)}/thread`, {
      after,
    }),
  reaction: (creatorId: string, channelId: string, messageId: string, reaction: ChannelReaction) =>
    `${one(creatorId, channelId)}/messages/${encodeURIComponent(messageId)}/reactions/${reaction}`,
  read: (creatorId: string, channelId: string) => `${one(creatorId, channelId)}/read`,
  /** Where pictures for a message are uploaded, and asked after by id. */
  media: (creatorId: string, channelId: string) => `${one(creatorId, channelId)}/media`,
  mediaOne: (creatorId: string, channelId: string, mediaId: string) =>
    `${one(creatorId, channelId)}/media/${encodeURIComponent(mediaId)}`,
  /** A scaled picture, through the one access check. */
  picture: (creatorId: string, mediaId: string, variant: 'w480' | 'w960' | 'w1600') =>
    `${page(creatorId)}/media/${encodeURIComponent(mediaId)}/files/${variant}`,
  live: (creatorId: string) => `${page(creatorId)}/channels/live`,
  /** «Melden» (F-98 point 4). */
  report: (creatorId: string, channelId: string, messageId: string) =>
    `${one(creatorId, channelId)}/messages/${encodeURIComponent(messageId)}/report`,
  /** «Entfernen» by the team, with a reason. */
  remove: (creatorId: string, channelId: string, messageId: string) =>
    `${one(creatorId, channelId)}/messages/${encodeURIComponent(messageId)}/remove`,
  moderation: (creatorId: string) => `${page(creatorId)}/studio/channels/moderation`,
  reports: (creatorId: string) => `${page(creatorId)}/studio/channels/reports`,
  removeReported: (creatorId: string, reportId: string) =>
    `${page(creatorId)}/studio/channels/reports/${encodeURIComponent(reportId)}/remove`,
  dismissReport: (creatorId: string, reportId: string) =>
    `${page(creatorId)}/studio/channels/reports/${encodeURIComponent(reportId)}/dismiss`,
  /** What the word filter holds back, with «Freigeben» and «Ablehnen». */
  held: (creatorId: string) => `${page(creatorId)}/studio/channels/held`,
  releaseHeld: (creatorId: string, messageId: string) =>
    `${page(creatorId)}/studio/channels/held/${encodeURIComponent(messageId)}/release`,
  declineHeld: (creatorId: string, messageId: string) =>
    `${page(creatorId)}/studio/channels/held/${encodeURIComponent(messageId)}/decline`,
  studio: (creatorId: string) => `${page(creatorId)}/studio/channels`,
  studioOrder: (creatorId: string) => `${page(creatorId)}/studio/channels/order`,
  studioChannel: (creatorId: string, channelId: string) =>
    `${page(creatorId)}/studio/channels/${encodeURIComponent(channelId)}`,
} as const;

// ── Addresses from the bell ──────────────────────────────────────────────

const CHANNEL_ANCHOR = 'kanal-';
const THREAD_ANCHOR = '-thread-';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ANCHOR = new RegExp(`^${CHANNEL_ANCHOR}(${UUID})(?:${THREAD_ANCHOR}(${UUID}))?$`);

/** The anchor that opens a channel in «Kanäle», or a thread in it: #kanal-<id>[-thread-<id>]. */
export function channelAnchor(channelId: string, threadId: string | null = null): string {
  return `${CHANNEL_ANCHOR}${channelId}${threadId === null ? '' : `${THREAD_ANCHOR}${threadId}`}`;
}

/** The channel, and the thread, a location hash names; null for any other hash. */
export function channelOfHash(
  hash: string,
): { readonly channelId: string; readonly threadId: string | null } | null {
  const found = ANCHOR.exec(hash.replace(/^#/, ''));
  if (found === null || found[1] === undefined) return null;
  return { channelId: found[1], threadId: found[2] ?? null };
}

// ── The socket ───────────────────────────────────────────────────────────

/** A message was written, edited or deleted; the page reads it afresh. */
export interface ChannelFrame {
  readonly type: 'message';
  readonly channelId: string;
  readonly messageId: string;
  readonly parentId: string | null;
}

export function channelSocketMessage(data: unknown): ChannelFrame | { type: 'ready' } | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const frame = parsed as Record<string, unknown>;
  if (frame.type === 'ready') return { type: 'ready' };
  if (
    frame.type === 'message' &&
    typeof frame.channelId === 'string' &&
    typeof frame.messageId === 'string' &&
    (frame.parentId === null || typeof frame.parentId === 'string')
  ) {
    return {
      type: 'message',
      channelId: frame.channelId,
      messageId: frame.messageId,
      parentId: frame.parentId,
    };
  }
  return null;
}

// ── Keeping lists ────────────────────────────────────────────────────────

/** Oldest first, by time and then by id, as the API orders them. */
function earlier(a: ChatMessageView, b: ChatMessageView): number {
  const time = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (time !== 0) return time;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The list with `message` in its place: replaced where it is, else put in order. */
export function withMessage(
  list: readonly ChatMessageView[],
  message: ChatMessageView,
): ChatMessageView[] {
  const kept = list.filter((entry) => entry.id !== message.id);
  return [...kept, message].sort(earlier);
}

/** The list without a message that may no longer be shown. */
export function withoutMessage(
  list: readonly ChatMessageView[],
  messageId: string,
): ChatMessageView[] {
  return list.filter((entry) => entry.id !== messageId);
}

/**
 * A message of the channel as read afresh: in its place, also once deleted
 * while its thread has answers (F-98); deleted without answers, it goes.
 */
export function withChannelMessage(
  list: readonly ChatMessageView[],
  message: ChatMessageView,
): ChatMessageView[] {
  return message.removed && message.replyCount === 0
    ? withoutMessage(list, message.id)
    : withMessage(list, message);
}

/** Older messages put before the ones shown; one already there is kept once. */
export function withOlder(view: MessagesView, older: MessagesView): MessagesView {
  const shown = new Set(view.messages.map((message) => message.id));
  return {
    messages: [...older.messages.filter((message) => !shown.has(message.id)), ...view.messages],
    more: older.more,
  };
}

/** Channel `channelId` marked as read, or as having news. */
export function withNews(
  channels: readonly FanChannel[],
  channelId: string,
  news: boolean,
): FanChannel[] {
  return channels.map((channel) =>
    channel.id === channelId && channel.news !== news ? { ...channel, news } : channel,
  );
}

/** The channels with one moved a place up or down; at an end, the same order. */
export function movedChannels<T extends { readonly id: string }>(
  list: readonly T[],
  channelId: string,
  delta: -1 | 1,
): T[] {
  const index = list.findIndex((entry) => entry.id === channelId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) next.splice(target, 0, moved);
  return next;
}

/** The channel shown first: the one asked for where the viewer sees it, else the first. */
export function shownChannel(
  channels: readonly FanChannel[],
  wanted: string | null,
): string | null {
  if (wanted !== null && channels.some((channel) => channel.id === wanted)) return wanted;
  return channels[0]?.id ?? null;
}

// ── Access in the studio ─────────────────────────────────────────────────

export interface ChannelAccessDraft {
  readonly read: { readonly audience: ForumAudience; readonly tierIds: readonly string[] };
  readonly write: { readonly audience: ForumAudience; readonly tierIds: readonly string[] };
}

/** What the API takes: tiers only for «Einzelne Stufen». */
export function channelAccessBody(draft: ChannelAccessDraft): ChannelAccess {
  const gate = (value: ChannelAccessDraft['read']) => ({
    audience: value.audience,
    tierIds: value.audience === 'tiers' ? [...value.tierIds] : [],
  });
  return { read: gate(draft.read), write: gate(draft.write) };
}

// ── Errors ───────────────────────────────────────────────────────────────

/** The codes of the channels the views explain in their own words. */
export const CHANNEL_ERRORS = [
  'channel_name_empty',
  'channel_name_too_long',
  'channel_description_too_long',
  'channel_tiers_missing',
  'channel_tier_unknown',
  'channel_tiers_unexpected',
  'channel_wider_than_read',
  'channel_no_paid_tier',
  'channels_full',
  'channel_not_empty',
  'channel_order_invalid',
  'channel_blocked',
  'channel_muted',
  'message_empty',
  'message_too_long',
  'message_parent_answer',
  'message_parent_deleted',
  'message_deleted',
  'message_held',
  'message_filtered',
  'message_images_too_many',
  'message_images_unknown',
  'upload_wrong_type',
  'upload_too_large',
  'upload_rejected',
  'reaction_unknown',
  'switched_off',
  'no_access',
] as const;

export type ChannelError = (typeof CHANNEL_ERRORS)[number];

export function isChannelError(code: string): code is ChannelError {
  return (CHANNEL_ERRORS as readonly string[]).includes(code);
}
