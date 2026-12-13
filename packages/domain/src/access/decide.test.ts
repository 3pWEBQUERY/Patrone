import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ANONYMOUS,
  decideAccess,
  holdsPaidTier,
  isClaimHash,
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
// A guest's browser (F-55), with the hash of its purchase key.
const keyHash = 'a'.repeat(64);
const guest = { kind: 'guest', claimHash: keyHash } as const;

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

/** The post bought in the guest's browser. */
const bought = (overrides: Partial<EntitlementFact> = {}): EntitlementFact =>
  grant({ resourceType: 'post', resourceId: 'post-1', claimHash: keyHash, ...overrides });

const facts = (overrides: Partial<AccessFacts>): AccessFacts => ({
  viewer: fan,
  resource: post([{ kind: 'tiers', tierIds: [tierGold] }]),
  entitlements: [],
  creatorRole: null,
  now,
  ...overrides,
});

describe('isClaimHash', () => {
  it.each<[string, boolean]>([
    [keyHash, true],
    ['0123456789abcdef'.repeat(4), true],
    ['A'.repeat(64), false],
    ['a'.repeat(63), false],
    ['a'.repeat(65), false],
    ['g'.repeat(64), false],
    ['', false],
  ])('%s', (value, expected) => {
    expect(isClaimHash(value)).toBe(expected);
  });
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
    [
      'guest, bought with this key',
      { viewer: guest, resource: post([{ kind: 'purchase' }]), entitlements: [bought()] },
      { allowed: true, via: 'entitlement', entitlementId: 'ent-1' },
    ],
    [
      'guest, public resource',
      { viewer: guest, resource: post([{ kind: 'public' }]) },
      { allowed: true, via: 'public' },
    ],
    [
      'guest, bought with another key',
      {
        viewer: guest,
        resource: post([{ kind: 'purchase' }]),
        entitlements: [bought({ claimHash: 'b'.repeat(64) })],
      },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, the account’s own entitlements are not the guest’s',
      {
        viewer: guest,
        resource: post([...memberRule, { kind: 'purchase' }]),
        entitlements: [grant(), grant({ id: 'ent-2', resourceType: 'post', resourceId: 'post-1' })],
      },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, bought, but revoked',
      {
        viewer: guest,
        resource: post([{ kind: 'purchase' }]),
        entitlements: [bought({ revokedAt: earlier(1) })],
      },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, bought another creator’s post',
      {
        viewer: guest,
        resource: post([{ kind: 'purchase' }]),
        entitlements: [bought({ creatorId: creatorB })],
      },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, a malformed key matches nothing',
      {
        viewer: { kind: 'guest', claimHash: 'A'.repeat(64) },
        resource: post([{ kind: 'purchase' }]),
        entitlements: [bought({ claimHash: 'A'.repeat(64) })],
      },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, never the team',
      { viewer: guest, resource: post([{ kind: 'purchase' }]), creatorRole: 'owner' },
      { allowed: false, reason: 'sign_in_required' },
    ],
    [
      'guest, bought, on a locked page',
      {
        viewer: guest,
        resource: { ...post([{ kind: 'purchase' }]), teamOnly: true },
        entitlements: [bought()],
        creatorRole: 'owner',
      },
      { allowed: false, reason: 'locked' },
    ],
    [
      'signed in, a guest key does not make it theirs',
      {
        resource: post([{ kind: 'purchase' }]),
        entitlements: [bought({ userId: 'fan-2' })],
      },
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

  it('opens a resource for one person to that signed-in person only (section 24)', () => {
    const attachment = (rules: AccessRule[]): ProtectedResource => ({
      type: 'attachment',
      id: 'attachment-1',
      creatorId: creatorA,
      rules,
    });
    const forFan = attachment([{ kind: 'person', userId: fan.userId }]);
    expect(decideAccess(facts({ resource: forFan }))).toEqual({ allowed: true, via: 'person' });
    expect(
      decideAccess(facts({ viewer: { kind: 'user', userId: 'fan-2' }, resource: forFan })),
    ).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(decideAccess(facts({ viewer: ANONYMOUS, resource: forFan }))).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    // A guest's key is no person, whatever it bought.
    expect(
      decideAccess(facts({ viewer: guest, resource: forFan, entitlements: [bought()] })),
    ).toEqual({ allowed: false, reason: 'sign_in_required' });
    // No entitlement opens it: not a tier, not one for the same id.
    expect(
      decideAccess(
        facts({
          viewer: { kind: 'user', userId: 'fan-2' },
          resource: forFan,
          entitlements: [
            grant({ userId: 'fan-2' }),
            grant({ userId: 'fan-2', resourceType: 'attachment', resourceId: 'attachment-1' }),
          ],
        }),
      ),
    ).toEqual({ allowed: false, reason: 'no_entitlement' });
    // The team sees it as its own; a lock closes it for the person too.
    expect(
      decideAccess(
        facts({
          viewer: { kind: 'user', userId: 'owner-1' },
          resource: forFan,
          creatorRole: 'owner',
        }),
      ),
    ).toEqual({ allowed: true, via: 'creator_team', role: 'owner' });
    expect(decideAccess(facts({ resource: { ...forFan, locked: true } }))).toEqual({
      allowed: false,
      reason: 'locked',
    });
    expect(decideAccess(facts({ resource: { ...forFan, teamOnly: true } }))).toEqual({
      allowed: false,
      reason: 'locked',
    });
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
      fc.constantFrom('fan-1', 'fan-2').map<AccessRule>((userId) => ({ kind: 'person', userId })),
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
        // The one person a resource is for needs no entitlement.
        if (decision.via === 'person') {
          return rules.some((rule) => rule.kind === 'person' && rule.userId === fan.userId);
        }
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

  it('opens to a guest only what was bought with the guest’s key, never through the team', () => {
    const keyed = fc.record({
      fact: entitlementArb,
      claimHash: fc.option(fc.constantFrom(keyHash, 'b'.repeat(64)), { nil: undefined }),
    });
    fc.assert(
      fc.property(
        fc.array(keyed, { maxLength: 6 }),
        rulesArb,
        fc.constantFrom('owner' as const, null),
        (rows, rules, creatorRole) => {
          const entitlements = rows.map(({ fact, claimHash }): EntitlementFact =>
            claimHash === undefined ? fact : { ...fact, claimHash },
          );
          const decision = decideAccess(
            facts({ viewer: guest, resource: post(rules), entitlements, creatorRole }),
          );
          if (!decision.allowed) return decision.reason === 'sign_in_required';
          if (decision.via !== 'entitlement') return false;
          const used = entitlements.find(
            (entitlement) => entitlement.id === decision.entitlementId,
          );
          return (
            used?.claimHash === keyHash &&
            used.creatorId === creatorA &&
            isEntitlementActive(used, now)
          );
        },
      ),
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

  it('shows a page that runs out to its team and holders of a paid tier only (F-13)', () => {
    const closing = (rules: AccessRule[]): ProtectedResource => ({
      ...post(rules),
      membersOnly: [tierGold],
    });
    const member = grant({ sourceType: 'subscription' });
    // Public parts are locked for everyone else, signed in or not.
    for (const viewer of [ANONYMOUS, fan, guest]) {
      expect(decideAccess(facts({ viewer, resource: closing([{ kind: 'public' }]) }))).toEqual({
        allowed: false,
        reason: 'locked',
      });
    }
    // A member sees what their tier and the public rules open, nothing more.
    expect(
      decideAccess(facts({ resource: closing([{ kind: 'public' }]), entitlements: [member] })),
    ).toEqual({ allowed: true, via: 'public' });
    expect(
      decideAccess(
        facts({
          resource: closing([{ kind: 'tiers', tierIds: [tierGold] }]),
          entitlements: [member],
        }),
      ),
    ).toEqual({ allowed: true, via: 'entitlement', entitlementId: 'ent-1' });
    expect(
      decideAccess(facts({ resource: closing([{ kind: 'purchase' }]), entitlements: [member] })),
    ).toEqual({ allowed: false, reason: 'no_entitlement' });
    // Bought or given a tier counts too; given for free, or a past membership, not.
    for (const sourceType of ['order', 'gift'] as const) {
      expect(
        decideAccess(
          facts({ resource: closing([{ kind: 'public' }]), entitlements: [grant({ sourceType })] }),
        ).allowed,
      ).toBe(true);
    }
    for (const entitlement of [
      grant({ sourceType: 'manual' }),
      grant({ sourceType: 'loyalty' }),
      grant(),
      grant({ sourceType: 'subscription', endsAt: earlier(1) }),
      grant({ sourceType: 'subscription', revokedAt: earlier(1) }),
      grant({ sourceType: 'subscription', resourceId: tierFollow }),
      grant({ sourceType: 'subscription', creatorId: creatorB }),
      grant({ sourceType: 'order', resourceType: 'post', resourceId: 'post-1' }),
    ]) {
      expect(
        decideAccess(
          facts({ resource: closing([{ kind: 'public' }]), entitlements: [entitlement] }),
        ),
      ).toEqual({ allowed: false, reason: 'locked' });
    }
    // A guest's browser counts with the membership begun with its key (F-64).
    expect(
      decideAccess(
        facts({
          viewer: guest,
          resource: closing([{ kind: 'public' }]),
          entitlements: [grant({ sourceType: 'subscription', claimHash: keyHash })],
        }),
      ).allowed,
    ).toBe(true);
    // The team sees it all; a lock of the moderation still goes first.
    expect(
      decideAccess(facts({ resource: closing([{ kind: 'purchase' }]), creatorRole: 'owner' })),
    ).toEqual({ allowed: true, via: 'creator_team', role: 'owner' });
    expect(
      decideAccess(
        facts({
          resource: { ...closing([{ kind: 'public' }]), teamOnly: true },
          entitlements: [member],
        }),
      ),
    ).toEqual({ allowed: false, reason: 'locked' });
  });

  it('holdsPaidTier counts paid tiers in force of this creator only', () => {
    const member = grant({ sourceType: 'subscription' });
    expect(holdsPaidTier(fan, [member], creatorA, [tierGold], now)).toBe(true);
    expect(holdsPaidTier(fan, [member], creatorA, [], now)).toBe(false);
    expect(holdsPaidTier(fan, [member], creatorB, [tierGold], now)).toBe(false);
    expect(holdsPaidTier(ANONYMOUS, [member], creatorA, [tierGold], now)).toBe(false);
    expect(
      holdsPaidTier({ kind: 'user', userId: 'fan-2' }, [member], creatorA, [tierGold], now),
    ).toBe(false);
    expect(
      holdsPaidTier(
        fan,
        [grant({ sourceType: 'subscription', startsAt: later(1) })],
        creatorA,
        [tierGold],
        now,
      ),
    ).toBe(false);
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
