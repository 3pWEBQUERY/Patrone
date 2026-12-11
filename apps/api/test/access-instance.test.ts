import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ANONYMOUS, type AccessRule } from '@aera/domain';
import type { ResourceResolvers } from '@aera/access';
import { createTestApp } from './helpers.js';

/**
 * The API asks the one access check of @aera/access (its own tests live in
 * that package); here only that the app carries it, with the rules of the
 * platform and those a test puts in their place.
 */

const creatorId = randomUUID();
const publicPost = randomUUID();
const memberPost = randomUUID();
const rules = new Map<string, AccessRule[]>([
  [publicPost, [{ kind: 'public' }]],
  [memberPost, [{ kind: 'tiers', tierIds: [randomUUID()] }]],
]);
const resolvers: ResourceResolvers = {
  post: async (tenant, id) => {
    const found = rules.get(id);
    return found && tenant.creatorId === creatorId ? { rules: found } : null;
  },
};

describe('the API instance', () => {
  it('offers the one check as app.access', async () => {
    const test = await createTestApp({}, { resolvers });
    try {
      expect(
        await test.app.access.canAccess(ANONYMOUS, { creatorId, type: 'post', id: publicPost }),
      ).toEqual({ allowed: true, via: 'public' });
      expect(
        await test.app.access.canAccess(
          { kind: 'user', userId: randomUUID() },
          { creatorId, type: 'post', id: memberPost },
        ),
      ).toEqual({ allowed: false, reason: 'no_entitlement' });
    } finally {
      await test.close();
    }
  });

  it('answers with the rules of the platform where no test puts its own', async () => {
    const test = await createTestApp();
    try {
      expect(
        await test.app.access.canAccess(ANONYMOUS, { creatorId, type: 'post', id: publicPost }),
      ).toEqual({ allowed: false, reason: 'not_found' });
    } finally {
      await test.close();
    }
  });
});
