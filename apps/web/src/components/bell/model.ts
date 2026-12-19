import { TAB_PATHS, postPath } from '@aera/domain';
import type { Locale } from '@aera/i18n/locale';
import { localizedHref } from '../../i18n/paths';
import { channelAnchor } from '../channels/model';
import { topicAnchor } from '../forum/model';
import { fanInboxHref, pageMessagesHref } from '../inbox/model';
import { pageUrl } from '../page/host';

/**
 * The bell in Aera's bars (F-96 point 2, F-97): what the API answers, and
 * where each row leads. The API asks the one access check before it lists a
 * row; the browser only words and links it.
 */

export const BELL_PATH = '/v1/me/bell';
export const BELL_READ_PATH = '/v1/me/bell/read';
/** How often an open page asks again, besides on focus. */
export const BELL_EVERY_MS = 60_000;
/** The count shows at most this; more reads «99+». */
export const BELL_COUNT_MAX = 99;

export type BellKind =
  | 'forum_reply'
  | 'forum_mention'
  | 'new_post'
  | 'broadcast'
  | 'inbox_answer'
  | 'channel_mention'
  | 'channel_reply';

export interface BellItem {
  readonly id: string;
  readonly kind: BellKind;
  readonly at: string;
  readonly read: boolean;
  readonly creatorId: string;
  readonly page: { readonly address: string; readonly name: string };
  readonly topic: { readonly id: string; readonly title: string | null } | null;
  readonly newReplies: number | null;
  readonly mention: {
    readonly authorName: string | null;
    readonly asCreator: boolean;
    readonly team: boolean;
    readonly replyId: string | null;
  } | null;
  readonly post: { readonly id: string; readonly title: string } | null;
  /** For channels (F-98): the channel, and the thread to open; null for the channel itself. */
  readonly channel: { readonly id: string; readonly name: string } | null;
  readonly threadId: string | null;
}

export interface BellView {
  readonly unread: number;
  readonly items: readonly BellItem[];
}

export interface Platform {
  readonly domain: string;
  readonly webOrigin: string;
}

/** The text on the badge; null where nothing is unread. */
export function badgeText(unread: number): string | null {
  if (!Number.isInteger(unread) || unread < 1) return null;
  return unread > BELL_COUNT_MAX ? `${BELL_COUNT_MAX}+` : String(unread);
}

/** Where a row leads: the topic, the post, the channel or its thread, or the inbox on Aera. */
export function bellHref(item: BellItem, platform: Platform, locale: Locale): string {
  const page = pageUrl(item.page.address, platform);
  switch (item.kind) {
    case 'forum_reply':
    case 'forum_mention':
      return item.topic === null
        ? new URL(TAB_PATHS.forum, page).href
        : new URL(`${TAB_PATHS.forum}#${topicAnchor(item.topic.id)}`, page).href;
    case 'new_post':
      return item.post === null
        ? new URL(TAB_PATHS.posts, page).href
        : new URL(postPath(item.post.id).slice(1), page).href;
    case 'broadcast':
      return new URL(localizedHref(pageMessagesHref(item.creatorId), locale), platform.webOrigin)
        .href;
    case 'inbox_answer':
      return new URL(localizedHref(fanInboxHref(item.creatorId), locale), platform.webOrigin).href;
    case 'channel_mention':
    case 'channel_reply':
      return item.channel === null
        ? new URL(TAB_PATHS.channels, page).href
        : new URL(`${TAB_PATHS.channels}#${channelAnchor(item.channel.id, item.threadId)}`, page)
            .href;
  }
}

/**
 * Who named someone: the page where they wrote for it, else their name;
 * null for a deleted account.
 */
export function mentionAuthor(item: BellItem): string | null {
  if (item.mention === null) return null;
  return item.mention.asCreator ? item.page.name : item.mention.authorName;
}

/** The rows after marking these read; the count goes down by those that were unread. */
export function markedRead(view: BellView, ids: readonly string[] | 'all'): BellView {
  const hit = (item: BellItem) => !item.read && (ids === 'all' || ids.includes(item.id));
  const changed = view.items.filter(hit).length;
  return {
    unread: Math.max(0, view.unread - changed),
    items: view.items.map((item) => (hit(item) ? { ...item, read: true } : item)),
  };
}
