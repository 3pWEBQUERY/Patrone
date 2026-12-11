import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ANONYMOUS,
  decideAccess,
  isEntitlementActive,
  type AccessFacts,
  type AccessRule,
  type EntitlementFact,
  type ProtectedResource,
} from './decide';

const now = new Date('2026-12-11T12:00:00Z');
const hour = 3_600_000;
const earlier = (hours: number) => new Date(now.getTime() - hours * hour);
const later = (hours: number) => new Date(now.getTime() + hours * hour);

const creatorA = 'creator-a';
const creatorB = 'creator-b';
const fan = { kind: 'user', userId: 'fan-1' } as const;
const tierGold = 'tier-gold';
const tierFollow = 'tier-follow';

const post = (rules: AccessRule[], creatorId = creatorA): ProtectedResource => ({
  type: 'post',
  id: 'post-1',
  creatorId,
  rules,
});

const grant = (overrides: Partial<EntitlementFact> = {}): EntitlementFact => ({
  id: 'ent-1',
  userId: fan.userId,
  creatorId: creatorA,
  resourceType: 'tier',
  resourceId: tierGold,
  startsAt: earlier(24),
  endsAt: null,
  revokedAt: null,
  ...overrides,
});

const facts = (overrides: Partial<AccessFacts>): AccessFacts => ({
  viewer: fan,
  resource: post([{ kind: 'tiers', tierIds: [tierGold] }]),
  entitlements: [],
  creatorRole: null,
  now,
  ...overrides,
});

describe('isEntitlementActive', () => {
  it.each<[string, Partial<EntitlementFact>, boolean]>([
    ['running without end', {}, true],
    ['starts exactly now', { startsAt: now }, true],
    ['starts in the future', { startsAt: later(1) }, false],
    ['ends in the future', { endsAt: later(1) }, true],
    ['ends exactly now (expired)', { endsAt: now }, false],
    ['ended in the past', { endsAt: earlier(1) }, false],
    ['revoked', { revokedAt: earlier(1) }, false],
    ['revoked, even with a future date', { revokedAt: later(1) }, false],
  ])('%s', (_label, overrides, expected) => {
    expect(isEntitlementActive(grant(overrides), now)).toBe(expected);
  });
});

describe('decideAccess: decision table', () => {
  const memberRule: AccessRule[] = [{ kind: 'tiers', tierIds: [tierGold] }];

  it.each<[string, Partial<AccessFacts>, ReturnType<typeof decideAccess>]>([
    [
      'public resource, anonymous',
      { viewer: ANONYMOUS, resource: post([{ kind: 'public' }]) },
      { allowed: true, via: 'public' },
    ],
    [
      'members only, anonymous',
      { viewer: ANONYMOUS },
      { allowed: false, reason: 'sign_in_required' },
    ],
    ['members only, no entitlement', {}, { allowed: false, reason: 'no_entitlement' }],
    [
      'matching tier',
      { entitlements: [grant()] },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'expired',
      { entitlements: [grant({ endsAt: earlier(1) })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'revoked',
      { entitlements: [grant({ revokedAt: earlier(1) })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'starts in the future',
      { entitlements: [grant({ startsAt: later(1) })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'wrong creator',
      { entitlements: [grant({ creatorId: creatorB })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'other user',
      { entitlements: [grant({ userId: 'fan-2' })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'other tier',
      { entitlements: [grant({ resourceId: tierFollow })] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'owner of the creator',
      { creatorRole: 'owner' },
      { allowed: true, via: 'creator_team', role: 'owner' },
    ],
    [
      'owner, but anonymous session',
      { viewer: ANONYMOUS, creatorRole: 'owner' },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'no rules at all',
      { resource: post([]), entitlements: [grant()] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'tier rule without tiers',
      { resource: post([{ kind: 'tiers', tierIds: [] }]), entitlements: [grant()] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'followers rule, follower tier',
      {
        resource: post([{ kind: 'followers' }]),
        entitlements: [grant({ resourceId: tierFollow })],
      },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'followers rule, paid tier counts too',
      { resource: post([{ kind: 'followers' }]), entitlements: [grant()] },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'followers rule, a bought post is not a follow',
      {
        resource: post([{ kind: 'followers' }]),
        entitlements: [grant({ resourceType: 'post', resourceId: 'post-1' })],
      },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'purchase rule, bought',
      {
        resource: post([{ kind: 'purchase' }]),
        entitlements: [grant({ resourceType: 'post', resourceId: 'post-1' })],
      },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'purchase rule, bought another post',
      {
        resource: post([{ kind: 'purchase' }]),
        entitlements: [grant({ resourceType: 'post', resourceId: 'post-2' })],
      },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'purchase rule, bought a product with the same id',
      {
        resource: post([{ kind: 'purchase' }]),
        entitlements: [grant({ resourceType: 'product', resourceId: 'post-1' })],
      },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'purchase rule, tier is not a purchase',
      { resource: post([{ kind: 'purchase' }]), entitlements: [grant()] },
      { allowed: false, reason: 'no_entitlement' },
    ],
    [
      'in tier or for sale: via tier',
      { resource: post([...memberRule, { kind: 'purchase' }]), entitlements: [grant()] },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'in tier or for sale: via purchase',
      {
        resource: post([...memberRule, { kind: 'purchase' }]),
        entitlements: [grant({ resourceType: 'post', resourceId: 'post-1' })],
      },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'resource of another creator, entitlement here',
      { resource: post(memberRule, creatorB), entitlements: [grant()] },
      { allowed: false, reason: 'no_entitlement' },
    ],
  ])('%s', (_label, overrides, expected) => {
    expect(decideAccess(facts(overrides))).toEqual(expected);
  });

  it('never lets an entitlement open an uploaded file directly', () => {
    const file: ProtectedResource = { type: 'media', id: 'post-1', creatorId: creatorA, rules: [] };
    // Not even one that points to a resource with the same id.
    expect(
      decideAccess(
        facts({
          resource: { ...file, rules: [{ kind: 'purchase' }, { kind: 'followers' }] },
          entitlements: [grant({ resourceType: 'post', resourceId: 'post-1' })],
        }),
      ),
    ).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(decideAccess(facts({ resource: file, creatorRole: 'owner' }))).toEqual({
      allowed: true,
      via: 'creator_team',
      role: 'owner',
    });
    expect(
      decideAccess(
        facts({ viewer: ANONYMOUS, resource: { ...file, rules: [{ kind: 'public' }] } }),
      ),
    ).toEqual({ allowed: true, via: 'public' });
  });

  it('picks the earliest matching entitlement when several apply', () => {
    const decision = decideAccess(
      facts({
        entitlements: [
          grant({ id: 'ent-b', startsAt: earlier(2) }),
          grant({ id: 'ent-a', startsAt: earlier(2) }),
          grant({ id: 'ent-old', startsAt: earlier(48), endsAt: earlier(30) }),
          grant({ id: 'ent-c', startsAt: earlier(1) }),
        ],
      }),
    );
    expect(decision).toEqual({ allowed: true, via: 'entitlement', entitlementId: 'ent-a' });
  });
});

describe('decideAccess: properties', () => {
  const entitlementArb = fc.record({
    id: fc.uuid(),
    userId: fc.constantFrom('fan-1', 'fan-2'),
    creatorId: fc.constantFrom(creatorA, creatorB),
    resourceType: fc.constantFrom('tier' as const, 'post' as const, 'product' as const),
    resourceId: fc.constantFrom(tierGold, tierFollow, 'post-1', 'post-2'),
    startsAt: fc.integer({ min: -48, max: 48 }).map((h) => later(h)),
    endsAt: fc.option(fc.integer({ min: -48, max: 48 }).map((h) => later(h))),
    revokedAt: fc.option(fc.integer({ min: -48, max: 48 }).map((h) => later(h))),
  });
  const rulesArb = fc.array(
    fc.oneof(
      fc.constant<AccessRule>({ kind: 'followers' }),
      fc.constant<AccessRule>({ kind: 'purchase' }),
      fc
        .subarray([tierGold, tierFollow])
        .map<AccessRule>((tierIds) => ({ kind: 'tiers', tierIds })),
    ),
    { maxLength: 3 },
  );

  it('never grants access through an inactive, foreign or other creator’s entitlement', () => {
    fc.assert(
      fc.property(fc.array(entitlementArb, { maxLength: 6 }), rulesArb, (entitlements, rules) => {
        const decision = decideAccess(facts({ resource: post(rules), entitlements }));
        if (!decision.allowed) return true;
        if (decision.via !== 'entitlement') return false;
        const used = entitlements.find((entitlement) => entitlement.id === decision.entitlementId);
        return (
          used !== undefined &&
          used.userId === fan.userId &&
          used.creatorId === creatorA &&
          isEntitlementActive(used, now)
        );
      }),
    );
  });

  it('denies an anonymous viewer everything that is not public', () => {
    fc.assert(
      fc.property(fc.array(entitlementArb, { maxLength: 6 }), rulesArb, (entitlements, rules) => {
        const decision = decideAccess(
          facts({ viewer: ANONYMOUS, resource: post(rules), entitlements, creatorRole: 'owner' }),
        );
        return !decision.allowed && decision.reason === 'sign_in_required';
      }),
    );
  });

  it('lets nobody see a locked resource, not the team, not a buyer, not on a public page (A-4)', () => {
    const viewerArb = fc.constantFrom(ANONYMOUS, fan);
    const allRules = fc.oneof(rulesArb, fc.constant<AccessRule[]>([{ kind: 'public' }]));
    fc.assert(
      fc.property(
        viewerArb,
        fc.array(entitlementArb, { maxLength: 6 }),
        allRules,
        fc.constantFrom('owner' as const, null),
        (viewer, entitlements, rules, creatorRole) => {
          const decision = decideAccess(
            facts({
              viewer,
              resource: { ...post(rules), locked: true },
              entitlements,
              creatorRole,
            }),
          );
          return !decision.allowed && decision.reason === 'locked';
        },
      ),
    );
    // Unlocked again, the same facts decide as before.
    expect(
      decideAccess(facts({ resource: { ...post([{ kind: 'public' }]), locked: false } })),
    ).toEqual({ allowed: true, via: 'public' });
  });

  it('keeps everything on a locked page for its team; for anyone else it is locked (A-4)', () => {
    const viewerArb = fc.constantFrom(ANONYMOUS, fan);
    const allRules = fc.oneof(rulesArb, fc.constant<AccessRule[]>([{ kind: 'public' }]));
    fc.assert(
      fc.property(
        viewerArb,
        fc.array(entitlementArb, { maxLength: 6 }),
        allRules,
        (viewer, entitlements, rules) => {
          const decision = decideAccess(
            facts({ viewer, resource: { ...post(rules), teamOnly: true }, entitlements }),
          );
          return !decision.allowed && decision.reason === 'locked';
        },
      ),
    );
    expect(
      decideAccess(
        facts({
          resource: { ...post([{ kind: 'followers' }]), teamOnly: true },
          creatorRole: 'owner',
        }),
      ),
    ).toEqual({ allowed: true, via: 'creator_team', role: 'owner' });
    // A locked resource stays locked for the team too.
    expect(
      decideAccess(
        facts({
          resource: { ...post([{ kind: 'public' }]), teamOnly: true, locked: true },
          creatorRole: 'owner',
        }),
      ),
    ).toEqual({ allowed: false, reason: 'locked' });
  });

  it('removing all entitlements never widens access', () => {
    fc.assert(
      fc.property(fc.array(entitlementArb, { maxLength: 6 }), rulesArb, (entitlements, rules) => {
        const withNone = decideAccess(facts({ resource: post(rules), entitlements: [] }));
        const withSome = decideAccess(facts({ resource: post(rules), entitlements }));
        return !withNone.allowed || withSome.allowed;
      }),
    );
  });
});
