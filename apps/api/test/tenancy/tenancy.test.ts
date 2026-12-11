import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { MissingTenancyError, registeredRoutes, requireTenancy } from '../../src/tenancy.js';
import { createTestApp, type TestApp } from '../helpers.js';
import { MATRIX } from './matrix.js';
import { findLeaks, seedWorld, type World } from './world.js';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let world: World;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  world = await seedWorld(client, db);
  test = await createTestApp(
    {},
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

const keyOf = (route: { method: string; url: string }) => `${route.method} ${route.url}`;

describe('tenant matrix (criterion 15)', () => {
  it('has exactly one entry per route, with the tenancy the route declares', () => {
    const routes = registeredRoutes(test.app);
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.map(keyOf).sort()).toEqual(Object.keys(MATRIX).sort());
    for (const route of routes) {
      expect(MATRIX[keyOf(route)]?.tenancy, keyOf(route)).toBe(route.tenancy.kind);
    }
  });

  it('seeded creator A with the data the probes must not reveal', async () => {
    expect(world.markers).toHaveLength(10);
    expect(await client.ledgerEntry.count({ where: { creatorId: world.a.creatorId } })).toBe(2);
    expect(await client.entitlement.count({ where: { creatorId: world.a.creatorId } })).toBe(1);
  });

  for (const [key, entry] of Object.entries(MATRIX)) {
    it(`${key} reveals nothing of creator A to an outsider`, async () => {
      const probes = entry.probes(world);
      expect(probes.length, 'every route needs at least one probe').toBeGreaterThan(0);
      for (const probe of probes) {
        const response = await test.app.inject(probe);
        expect(response.statusCode, `${key} answered ${response.statusCode}`).toBeLessThan(500);
        expect(findLeaks(world.markers, response)).toEqual([]);
      }
    });
  }
});

describe('the leak detector', () => {
  it('finds markers in the body, in headers and without dashes', () => {
    const markers = ['geheim-kanal-a', '0193f1c2-aaaa-7bbb-8ccc-123456789abc'];
    expect(findLeaks(markers, { headers: {}, body: '{"slug":"Geheim-Kanal-A"}' })).toEqual([
      'geheim-kanal-a',
    ]);
    expect(
      findLeaks(markers, { headers: { 'x-ref': '0193F1C2AAAA7BBB8CCC123456789ABC' }, body: '' }),
    ).toEqual(['0193f1c2-aaaa-7bbb-8ccc-123456789abc']);
    expect(findLeaks(markers, { headers: {}, body: 'nothing here' })).toEqual([]);
  });

  it('catches a route that hands out another creator’s data', async () => {
    const leaky = await createTestApp(
      {},
      { db, pool: new pg.Pool({ connectionString: testDb.url, max: 1 }) },
    );
    try {
      leaky.app.get(
        '/v1/test-leak',
        { config: { tenancy: { kind: 'none', reason: 'Route of this test only' } } },
        async () =>
          db.withPlatformAccess(
            {
              actor: { kind: 'service', name: 'test.matrix' },
              action: 'test.leak',
              reason: 'Prove the detector works',
              target: { type: 'creator', id: world.a.creatorId },
            },
            (platform) => platform.creator.findUnique({ where: { id: world.a.creatorId } }),
          ),
      );
      const response = await leaky.app.inject({ method: 'GET', url: '/v1/test-leak' });
      expect(findLeaks(world.markers, response)).toEqual(
        expect.arrayContaining([world.a.creatorId, world.a.slug]),
      );
    } finally {
      await leaky.close();
    }
  });
});

describe('routes without a tenancy declaration', () => {
  it('stop the API from starting', async () => {
    const app = Fastify();
    requireTenancy(app);
    expect(() => app.get('/v1/forgotten', async () => 'x')).toThrow(MissingTenancyError);
    // Inside a plugin the error surfaces when the app starts.
    void app.register(async (child) => {
      child.get('/v1/nested', async () => 'x');
    });
    await expect(app.ready()).rejects.toThrow(MissingTenancyError);
  });

  it('need a reason when they serve no data', () => {
    const app = Fastify();
    requireTenancy(app);
    expect(() =>
      app.get(
        '/v1/vague',
        { config: { tenancy: { kind: 'none', reason: '  ' } } },
        async () => 'x',
      ),
    ).toThrow(/declares no tenancy/);
  });

  it('are listed with their declaration', async () => {
    const app = Fastify({ exposeHeadRoutes: false });
    requireTenancy(app);
    app.route({
      method: ['GET', 'POST'],
      url: '/v1/both',
      config: { tenancy: { kind: 'creator' } },
      handler: async () => 'x',
    });
    await app.ready();
    expect(registeredRoutes(app)).toEqual([
      { method: 'GET', url: '/v1/both', tenancy: { kind: 'creator' } },
      { method: 'POST', url: '/v1/both', tenancy: { kind: 'creator' } },
    ]);
    expect(registeredRoutes(Fastify())).toEqual([]);
    await app.close();
  });
});
