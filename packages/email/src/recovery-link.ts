import { createHmac, timingSafeEqual } from 'node:crypto';
import { compactUuid, expandUuid, UUID } from './ids.js';

/**
 * The link in the e-mails of a payment recovery (section 21, F-66 point 5):
 * it opens the page where the member gives a new payment method for this
 * one membership, without signing in. It names the recovery and its
 * creator, signed with EMAIL_LINK_SECRET, which the worker (signing) and the
 * API (checking) share. It needs no expiry of its own: the API honours it
 * only while the recovery is open, so it dies with the recovery.
 */

export interface RecoveryLinkTarget {
  readonly recoveryId: string;
  readonly creatorId: string;
}

function mac(key: Buffer, target: RecoveryLinkTarget): Buffer {
  return createHmac('sha256', key)
    .update(`aera:payment-recovery:v1:${target.recoveryId}:${target.creatorId}`)
    .digest();
}

export function signRecoveryLink(key: Buffer, target: RecoveryLinkTarget): string {
  const recoveryId = target.recoveryId.toLowerCase();
  const creatorId = target.creatorId.toLowerCase();
  if (!UUID.test(recoveryId) || !UUID.test(creatorId)) {
    throw new RangeError('A recovery link names a recovery and a creator by id');
  }
  const signature = mac(key, { recoveryId, creatorId }).toString('base64url');
  return [compactUuid(recoveryId), compactUuid(creatorId), signature].join('.');
}

/** The recovery and creator a link names; null for anything not signed with the key. */
export function verifyRecoveryLink(key: Buffer, token: string): RecoveryLinkTarget | null {
  if (token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [recovery = '', creator = '', signature = ''] = parts;
  const recoveryId = expandUuid(recovery);
  const creatorId = expandUuid(creator);
  if (recoveryId === null || creatorId === null) return null;
  const target = { recoveryId, creatorId };
  const expected = mac(key, target);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || given.toString('base64url') !== signature) return null;
  return timingSafeEqual(given, expected) ? target : null;
}

/**
 * Where the link leads: the page «/zahlung», with the token in the
 * fragment, so that it never reaches a server log or a Referer.
 */
export function recoveryLinkUrl(webOrigin: string, token: string): string {
  const url = new URL('/zahlung', webOrigin);
  url.hash = `token=${token}`;
  return url.href;
}
