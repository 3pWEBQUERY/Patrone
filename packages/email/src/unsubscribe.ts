import { createHmac, timingSafeEqual } from 'node:crypto';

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const compact = (uuid: string) =>
  Buffer.from(uuid.replaceAll('-', ''), 'hex').toString('base64url');

function expand(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(value)) return null;
  const hex = Buffer.from(value, 'base64url').toString('hex');
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  // Only the one spelling counts: the signature covers the canonical form.
  return UUID.test(uuid) && compact(uuid) === value ? uuid : null;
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
