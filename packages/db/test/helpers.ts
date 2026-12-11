import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/client.js';
import { databaseFromClient, type Database } from '../src/database.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

export interface DbContext {
  /** Raw client without creator binding; only tests use it directly. */
  client: PrismaClient;
  db: Database;
  url: string;
}

/** Gives the test file its own database for all its tests. */
export function useDatabase(): DbContext {
  const context = {} as DbContext;
  let testDb: TestDatabase;
  beforeAll(async () => {
    testDb = await createTestDatabase();
    context.url = testDb.url;
    context.client = createPrismaClient(testDb.url, { maxConnections: 4 });
    context.db = databaseFromClient(context.client);
  });
  afterAll(async () => {
    await context.client.$disconnect();
    await testDb.drop();
  });
  return context;
}

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function createUser(client: PrismaClient, email?: string) {
  return client.user.create({ data: { email: email ?? `fan-${unique()}@example.test` } });
}

/** A creator with its owner. */
export async function createCreator(client: PrismaClient, slug?: string) {
  const owner = await createUser(client, `owner-${unique()}@example.test`);
  const creator = await client.creator.create({
    data: {
      slug: slug ?? `c-${unique()}`,
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  return { creator, owner };
}

export const someUuid = () => randomUUID();

/** Runs one statement on its own connection, as a console session would. */
export async function runSql(url: string, text: string, values: unknown[] = []) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(text, values);
  } finally {
    await client.end();
  }
}
