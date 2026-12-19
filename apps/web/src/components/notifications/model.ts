/**
 * Which e-mails a fan gets from a creator (PRD I-8), as the API describes
 * them (apps/api/src/routes/notifications.ts).
 */

/**
 * The kinds of e-mail one can turn off: new posts (section 10), a page's
 * broadcasts (F-93), in the inbox (section 24) answers to a fan and new
 * messages to the team, and in the forum (F-96 point 2) new answers in
 * followed topics and mentions.
 */
export type NotificationKind =
  | 'new_post'
  | 'broadcast'
  | 'inbox_answer'
  | 'inbox_paid'
  | 'inbox_free'
  | 'forum_reply'
  | 'forum_mention';

/** GET /v1/notifications/link: the creator and the choice an e-mail's link is about. */
export interface NotificationLinkView {
  readonly pageName: string;
  readonly pageHost: string;
  readonly kind: NotificationKind;
  readonly email: boolean;
  /** The link ended the person's follow of the page (F-41). */
  readonly leftFollow: boolean;
  /** The person follows the page: ending the e-mails of new posts ends that too. */
  readonly following: boolean;
}

/** One creator in GET /v1/me/notifications. */
export interface CreatorChoice {
  readonly creatorId: string;
  readonly pageName: string;
  readonly pageHost: string;
  /** Null where the fan is no fan of the creator. */
  readonly newPost: { readonly email: boolean } | null;
  /** The page's broadcasts (F-93); null where the fan is no fan of the creator. */
  readonly broadcast: { readonly email: boolean } | null;
  /** Null where the fan never wrote to the creator (the inbox, section 24). */
  readonly inboxAnswer: { readonly email: boolean } | null;
  /**
   * New answers in followed topics of the forum (F-96 point 2); null where
   * the fan never followed a topic there nor was named in it.
   */
  readonly forumReply: { readonly email: boolean } | null;
  /** Mentions with «@» in the forum; null as for `forumReply`. */
  readonly forumMention: { readonly email: boolean } | null;
}

export interface NotificationChoicesView {
  readonly creators: readonly CreatorChoice[];
}

/** Where a signed-in fan chooses the e-mails of every creator. */
export const NOTIFICATIONS_PATH = '/konto/benachrichtigungen';

/** The page the link «Keine E-Mails mehr» of a post e-mail leads to. */
export const UNSUBSCRIBE_PATH = '/abmelden';

export function linkPath(token: string): string {
  return `/v1/notifications/link?${new URLSearchParams({ t: token }).toString()}`;
}

export function choicePath(creatorId: string): string {
  return `/v1/me/notifications/${encodeURIComponent(creatorId)}`;
}
