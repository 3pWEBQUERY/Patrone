import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@aera/db';
import { signUnsubscribe } from '@aera/email/unsubscribe';

/**
 * Fans for the tests. Joining a page needs the follower tier (F-41) or a
 * payment (sections 18 to 20), neither of which exists yet; until then a
 * test grants the membership itself, as the API's tests do (sourceType
 * «manual»). Only for tests.
 */

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

/** Makes the user a member of the creator's page, from a minute ago on. */
export async function makeFan(userId: string, creatorId: string): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    await db.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: randomUUID(),
        sourceType: 'manual',
        startsAt: new Date(Date.now() - 60_000),
      },
    });
  } finally {
    await db.$disconnect();
  }
}

/** The link «Keine E-Mails mehr» of a post e-mail, as the worker signs it. */
export function unsubscribePath(userId: string, creatorId: string): string {
  const key = Buffer.from(env('EMAIL_LINK_SECRET'), 'hex');
  const token = signUnsubscribe(key, { userId, creatorId, kind: 'new_post' });
  return `/v1/notifications/unsubscribe?t=${encodeURIComponent(token)}`;
}
