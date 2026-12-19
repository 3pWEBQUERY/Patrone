import { createHmac, timingSafeEqual } from 'node:crypto';
import { compactUuid as compact, expandUuid as expand, UUID } from './ids.js';

/**
 * The link in every e-mail of a creator that ends those e-mails (I-8, RFC
 * 8058). It works without signing in and keeps working: it names the fan,
 * the creator and the kind of e-mail, signed with EMAIL_LINK_SECRET, which
 * the worker (signing) and the API (checking) share. It changes nothing but
 * this one choice, so it needs no expiry.
 */

/**
 * The kinds of e-mail one can end (F-6), as `notification_kind` in the
 * database: new posts (I-8), broadcasts (F-93), and in the inbox (F-73
 * point 9) the answers to a fan, and to the team new paid messages with
 * their reminder and new free messages; in the forum (F-96 point 2) new
 * answers in followed topics and mentions.
 */
export const NOTIFICATION_KINDS = [
  'new_post',
  'broadcast',
  'inbox_answer',
  'inbox_paid',
  'inbox_free',
  'forum_reply',
  'forum_mention',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** The kinds a person chooses for each page in their account (Konto › Benachrichtigungen). */
export const FAN_NOTIFICATION_KINDS = [
  'new_post',
  'broadcast',
  'inbox_answer',
  'forum_reply',
  'forum_mention',
] as const;

/** The kinds the team of a page chooses for its own inbox (Studio › Community). */
export const TEAM_NOTIFICATION_KINDS = ['inbox_paid', 'inbox_free'] as const;

export interface UnsubscribeTarget {
  readonly userId: string;
  readonly creatorId: string;
  readonly kind: NotificationKind;
}

function mac(key: Buffer, target: UnsubscribeTarget): Buffer {
  return createHmac('sha256', key)
    .update(`aera:unsubscribe:v1:${target.userId}:${target.creatorId}:${target.kind}`)
    .digest();
}

export function signUnsubscribe(key: Buffer, target: UnsubscribeTarget): string {
  const userId = target.userId.toLowerCase();
  const creatorId = target.creatorId.toLowerCase();
  if (!UUID.test(userId) || !UUID.test(creatorId)) {
    throw new RangeError('An unsubscribe link names a fan and a creator by id');
  }
  const canonical = { userId, creatorId, kind: target.kind };
  return [
    compact(userId),
    compact(creatorId),
    target.kind,
    mac(key, canonical).toString('base64url'),
  ].join('.');
}

/** The fan, creator and kind a link names; null for anything not signed with the key. */
export function verifyUnsubscribe(key: Buffer, token: string): UnsubscribeTarget | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [user = '', creator = '', kind = '', signature = ''] = parts;
  const userId = expand(user);
  const creatorId = expand(creator);
  if (userId === null || creatorId === null) return null;
  if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) return null;
  const target = { userId, creatorId, kind: kind as NotificationKind };
  const expected = mac(key, target);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || given.toString('base64url') !== signature) return null;
  return timingSafeEqual(given, expected) ? target : null;
}
