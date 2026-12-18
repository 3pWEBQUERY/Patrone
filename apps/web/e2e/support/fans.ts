import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@aera/db';
import { signUnsubscribe } from '@aera/email/unsubscribe';

/**
 * Fans for the tests. Joining a page takes a follow of the free tier
 * (F-41, folgen.spec.ts) or a payment (sections 18 to 20); where a test only
 * needs a member, it grants the membership itself, as the API's tests do
 * (sourceType «manual»). Only for tests.
 */

const DAY = 86_400_000;

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

/**
 * Makes the user a member of the creator's page, from a minute ago on: of
 * the tier given, else of a tier the page does not show.
 */
export async function makeFan(
  userId: string,
  creatorId: string,
  tierId: string = randomUUID(),
): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    await db.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'manual',
        startsAt: new Date(Date.now() - 60_000),
      },
    });
  } finally {
    await db.$disconnect();
  }
}

export interface MemberSeed {
  /** Part of the address, so that a search finds this member. */
  readonly label: string;
  /** The membership ended a day ago: «Gekündigt». */
  readonly ended?: boolean;
  /** The name chosen for comments (F-46); the list shows it before the address. */
  readonly displayName?: string;
}

/**
 * New accounts that hold one of the page's real tiers, as payments will make
 * them (sections 19 to 21); granted by hand (sourceType «manual») until then.
 * The first seed joined last. Returns the accounts' addresses in that order.
 */
export async function addMembers(
  creatorId: string,
  tierId: string,
  seeds: readonly MemberSeed[],
): Promise<string[]> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const emails = seeds.map((seed, index) => `${seed.label}-${index}-${run}@example.test`);
  try {
    const users = await db.user.createManyAndReturn({
      data: emails.map((email, index) => ({
        email,
        displayName: seeds[index]?.displayName ?? null,
      })),
      select: { id: true, email: true },
    });
    const ids = new Map(users.map((user) => [user.email, user.id]));
    const now = Date.now();
    await db.entitlement.createMany({
      data: seeds.map((seed, index) => ({
        userId: ids.get(emails[index] ?? '') ?? '',
        creatorId,
        resourceType: 'tier' as const,
        resourceId: tierId,
        sourceType: 'manual' as const,
        // A minute apart, the first the newest: the list's order is fixed.
        // An ended membership ran from 40 days ago until yesterday.
        startsAt: new Date(now - (seed.ended === true ? 40 * DAY : 0) - (index + 2) * 60_000),
        endsAt: seed.ended === true ? new Date(now - DAY) : null,
      })),
    });
  } finally {
    await db.$disconnect();
  }
  return emails;
}

/** The link «Keine E-Mails mehr» of a post e-mail, as the worker signs it. */
export function unsubscribePath(userId: string, creatorId: string): string {
  const key = Buffer.from(env('EMAIL_LINK_SECRET'), 'hex');
  const token = signUnsubscribe(key, { userId, creatorId, kind: 'new_post' });
  return `/v1/notifications/unsubscribe?t=${encodeURIComponent(token)}`;
}
