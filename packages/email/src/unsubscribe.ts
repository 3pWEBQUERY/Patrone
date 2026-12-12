import { createHmac, timingSafeEqual } from 'node:crypto';
import { compactUuid as compact, expandUuid as expand, UUID } from './ids.js';

/**
 * The link in every e-mail of a creator that ends those e-mails (I-8, RFC
 * 8058). It works without signing in and keeps working: it names the fan,
 * the creator and the kind of e-mail, signed with EMAIL_LINK_SECRET, which
 * the worker (signing) and the API (checking) share. It changes nothing but
 * this one choice, so it needs no expiry.
 */

export const NOTIFICATION_KINDS = ['new_post'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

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
