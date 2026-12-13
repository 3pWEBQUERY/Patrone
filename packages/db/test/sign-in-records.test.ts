import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { purgeSignInRecords } from '../src/sign-in-records.js';
import { createUser, useDatabase } from './helpers.js';

const ctx = useDatabase();
const now = new Date('2026-12-31T00:00:00Z');
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
const token = () => new Uint8Array(randomBytes(32));

async function link(expiresAt: Date) {
  return ctx.client.signInLink.create({
    data: {
      email: `link-${randomBytes(4).toString('hex')}@example.test`,
      tokenHash: token(),
      browserHash: token(),
      locale: 'de-CH',
      createdAt: new Date(expiresAt.getTime() - 15 * 60_000),
      expiresAt,
    },
  });
}

async function session(userId: string, expiresAt: Date, revokedAt: Date | null = null) {
  return ctx.client.session.create({
    // Started on the test's clock, before every end below: the database's
    // default would be today's and could come after an expiry.
    data: {
      userId,
      tokenHash: token(),
      method: 'email_link',
      createdAt: daysAgo(40),
      expiresAt,
      revokedAt,
    },
  });
}

describe('purgeSignInRecords', () => {
  it('removes links and sessions that ended before the cutoff, in batches, with an audit entry', async () => {
    const user = await createUser(ctx.client);
    const oldLinks = await Promise.all([8, 9, 30].map((days) => link(daysAgo(days))));
    const recentLink = await link(daysAgo(6));
    const validLink = await link(new Date(now.getTime() + 10 * 60_000));
    const expired = await session(user.id, daysAgo(8));
    const revoked = await session(user.id, new Date(now.getTime() + 20 * DAY), daysAgo(10));
    const recentlyRevoked = await session(user.id, new Date(now.getTime() + 20 * DAY), daysAgo(2));
    const recentlyExpired = await session(user.id, daysAgo(1));
    const active = await session(user.id, new Date(now.getTime() + 20 * DAY));

    const results = await purgeSignInRecords(ctx.db, { now, retentionDays: 7, batchSize: 2 });

    expect(results).toEqual([
      { table: 'sign_in_links', deleted: 3 },
      { table: 'sessions', deleted: 2 },
    ]);
    const links = await ctx.client.signInLink.findMany({ select: { id: true } });
    expect(links.map(({ id }) => id).sort()).toEqual([recentLink.id, validLink.id].sort());
    expect(links.map(({ id }) => id)).not.toContain(oldLinks[0]?.id);
    const sessions = await ctx.client.session.findMany({ select: { id: true } });
    expect(sessions.map(({ id }) => id).sort()).toEqual(
      [recentlyRevoked.id, recentlyExpired.id, active.id].sort(),
    );
    expect(sessions.map(({ id }) => id)).not.toContain(expired.id);
    expect(sessions.map(({ id }) => id)).not.toContain(revoked.id);

    const audit = await ctx.client.auditLog.findMany({
      where: { action: 'auth.purge' },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    expect(audit.map((entry) => entry.targetId)).toEqual(['sign_in_links', 'sessions']);
    expect(audit[0]).toMatchObject({
      actorService: 'cron.sign-in-records',
      targetType: 'table',
      metadata: { cutoff: daysAgo(7).toISOString(), retentionDays: 7, unscoped: true },
    });

    // Nothing left to do: a second run deletes nothing.
    expect(await purgeSignInRecords(ctx.db, { now, retentionDays: 7 })).toEqual([
      { table: 'sign_in_links', deleted: 0 },
      { table: 'sessions', deleted: 0 },
    ]);
  });

  it('refuses a batch size or retention period that is not a positive integer', async () => {
    await expect(
      purgeSignInRecords(ctx.db, { now, retentionDays: 7, batchSize: 0 }),
    ).rejects.toThrow(RangeError);
    await expect(purgeSignInRecords(ctx.db, { now, retentionDays: 0 })).rejects.toThrow(RangeError);
  });
});
