/**
 * Builds the database for the load test of PRD section 12 («10'000
 * Mitglieder je Creator», «95 % der Lesezugriffe unter 300 ms»): one live
 * page with a tier, posts for everyone and for members, and 10'000 members,
 * each with a paid first invoice booked the way the webhook books it (ledger,
 * entitlement, invoice). Then it signs in the owner (with the second factor)
 * and one member the way a sign-in link does, and writes their session
 * cookies and the page's address for k6 to a file outside the repository.
 *
 *   DATABASE_URL=postgresql://…/aera_dev pnpm exec tsx test/load/seed.ts <out.json> [members]
 *
 * It works only on a database of its own, `aera_load`, next to the one in
 * DATABASE_URL: it drops and rebuilds that database from the migrations, and
 * refuses any other name. Nothing here runs in the product.
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  saveSectionLayout,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { payTestMembership, prepareTestTemplate } from '@aera/db/testing';
import { hashToken, newToken } from '../../src/auth/tokens.js';

const LOAD_DATABASE = 'aera_load';
const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 30;

function urlFor(database: string): string {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is not set');
  const url = new URL(base);
  url.pathname = `/${database}`;
  return url.toString();
}

/** Drops and rebuilds `aera_load` from the migrations' template. */
async function rebuildDatabase(): Promise<string> {
  const template = await prepareTestTemplate();
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${LOAD_DATABASE}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${LOAD_DATABASE}" TEMPLATE "${template}"`);
  } finally {
    await admin.end();
  }
  return urlFor(LOAD_DATABASE);
}

/** Runs `work` for every item, at most `limit` at a time. */
async function inParallel<T>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await work(items[index] as T, index);
    }
  });
  await Promise.all(lanes);
}

/** Signs a person in as a sign-in link does and returns the session cookie's value. */
async function signIn(db: Database, email: string, secondFactor: boolean): Promise<string> {
  const now = new Date();
  const link = newToken();
  const browser = newToken();
  await db.accounts.createSignInLink({
    email,
    locale: 'de-CH',
    tokenHash: hashToken(link),
    browserHash: hashToken(browser),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 15 * 60 * 1000),
  });
  const session = newToken();
  const result = await db.accounts.signInWithLink({
    tokenHash: hashToken(link),
    browserHash: hashToken(browser),
    now,
    session: {
      tokenHash: hashToken(session),
      expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY_MS),
      userAgent: 'aera-load-test',
    },
  });
  if (result.status !== 'signed_in') throw new Error(`sign-in of ${email}: ${result.status}`);
  if (secondFactor) await db.accounts.confirmSecondFactor(result.sessionId, now);
  return session;
}

async function seed(client: PrismaClient, db: Database, members: number) {
  const started = Date.now();
  const ownerEmail = 'owner@load.example.test';
  const owner = await client.user.create({ data: { email: ownerEmail } });
  const address = 'last-test';
  const creator = await client.creator.create({
    data: {
      slug: address,
      types: ['music'],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  const now = new Date();
  await tenant.page.create({
    data: {
      creatorId,
      name: 'Mara Lindqvist',
      tagline: 'Cello und Stimme',
      about: 'Neue Stücke jede Woche.',
      publishedAt: now,
    },
  });
  await saveSectionLayout(tenant, {
    shown: ['about', 'membership', 'posts'],
    areasOn: [],
    areasOff: [],
  });
  const tier = await tenant.tier.create({
    data: { creatorId, kind: 'paid', name: 'Mitglied', position: 0 },
  });
  const price = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 500, currency: 'CHF', interval: 'month' },
  });

  // 200 posts over the last 200 days: every other one for members only.
  const posts: string[] = [];
  for (let index = 0; index < 200; index += 1) {
    const publishedAt = new Date(now.getTime() - (200 - index) * DAY_MS);
    const forMembers = index % 2 === 1;
    const post = await tenant.post.create({
      data: {
        creatorId,
        title: `Beitrag ${index + 1}`,
        freeBody: 'Der Anfang des Beitrags, für alle lesbar.',
        lockedBody: forMembers ? 'Der Rest, nur für Mitglieder.' : '',
        status: 'published',
        publishedAt,
        createdAt: publishedAt,
      },
    });
    const rule = await tenant.postAccessRule.create({
      data: { creatorId, postId: post.id, kind: forMembers ? 'tiers' : 'public' },
    });
    if (forMembers) {
      await tenant.postAccessRuleTier.create({
        data: { creatorId, ruleId: rule.id, tierId: tier.id },
      });
    }
    posts.push(post.id);
  }

  // The members: accounts in bulk, then each membership paid as the webhook does,
  // spread over the last twelve months.
  const emails = Array.from(
    { length: members },
    (_, index) => `mitglied-${index}@load.example.test`,
  );
  for (let start = 0; start < emails.length; start += 1000) {
    await client.user.createMany({
      data: emails.slice(start, start + 1000).map((email) => ({ email })),
    });
  }
  const users = await client.user.findMany({
    where: { email: { in: emails } },
    select: { id: true, email: true },
    orderBy: { email: 'asc' },
  });
  let done = 0;
  await inParallel(users, 8, async (user, index) => {
    const paidAt = new Date(now.getTime() - (index % 360) * DAY_MS - 60_000);
    await payTestMembership(
      tenant,
      { tierId: tier.id, priceId: price.id, userId: user.id },
      paidAt,
    );
    done += 1;
    if (done % 1000 === 0) {
      process.stdout.write(
        `${done} Mitglieder (${((Date.now() - started) / 1000).toFixed(0)} s)\n`,
      );
    }
  });

  const member = users[0];
  if (member === undefined) throw new Error('no member');
  const ownerSession = await signIn(db, ownerEmail, true);
  const memberSession = await signIn(db, member.email, false);
  const memberPost = posts[posts.length - 1];
  return {
    creatorId,
    address,
    postIds: posts,
    memberPostId: memberPost,
    ownerSession,
    memberSession,
    members,
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

async function main(): Promise<void> {
  const [out, count] = process.argv.slice(2);
  if (out === undefined) throw new Error('usage: seed.ts <out.json> [members]');
  const members = count === undefined ? 10_000 : Number(count);
  if (!Number.isInteger(members) || members < 1) throw new Error('members: a whole number');
  const url = await rebuildDatabase();
  if (new URL(url).pathname !== `/${LOAD_DATABASE}`) throw new Error('refusing another database');
  const client = createPrismaClient(url, { maxConnections: 10 });
  try {
    const result = await seed(client, databaseFromClient(client), members);
    writeFileSync(
      out,
      `${JSON.stringify({ databaseUrlName: LOAD_DATABASE, ...result }, null, 2)}\n`,
      {
        mode: 0o600,
      },
    );
    process.stdout.write(`fertig: ${members} Mitglieder in ${result.seconds} s, ${out}\n`);
  } finally {
    await client.$disconnect();
  }
}

await main();
