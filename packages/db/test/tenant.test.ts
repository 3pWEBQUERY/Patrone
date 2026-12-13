import { describe, expect, it } from 'vitest';
import { TenantScopeError } from '../src/errors.js';
import { scopeArgs, TENANT_DELEGATES } from '../src/tenant.js';
import { createCreator, createUser, someUuid, useDatabase } from './helpers.js';

const ctx = useDatabase();

async function twoCreatorsWithFans() {
  const a = await createCreator(ctx.client);
  const b = await createCreator(ctx.client);
  const fan = await createUser(ctx.client);
  const grant = (creatorId: string) =>
    ctx.client.entitlement.create({
      data: {
        userId: fan.id,
        creatorId,
        resourceType: 'tier',
        resourceId: someUuid(),
        sourceType: 'manual',
        startsAt: new Date('2026-12-01T00:00:00Z'),
      },
    });
  const entA = await grant(a.creator.id);
  const entB = await grant(b.creator.id);
  return { a, b, fan, entA, entB };
}

describe('forCreator', () => {
  it('needs a real creator id', () => {
    expect(() => ctx.db.forCreator('')).toThrow(TenantScopeError);
    expect(() => ctx.db.forCreator('not-a-uuid')).toThrow(TenantScopeError);
  });

  it('only sees its own creator’s rows, whatever the query', async () => {
    const { a, b, fan, entA, entB } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);

    expect((await tenant.entitlement.findMany()).map((row) => row.id)).toEqual([entA.id]);
    expect(await tenant.entitlement.count()).toBe(1);
    expect(await tenant.entitlement.findUnique({ where: { id: entB.id } })).toBeNull();
    expect(
      await tenant.entitlement.findFirst({ where: { userId: fan.id, id: entB.id } }),
    ).toBeNull();
    await expect(
      tenant.entitlement.findUniqueOrThrow({ where: { id: entB.id } }),
    ).rejects.toThrow();
    expect(
      await tenant.entitlement.aggregate({ _count: { _all: true }, where: { userId: fan.id } }),
    ).toMatchObject({ _count: { _all: 1 } });
    expect(await tenant.entitlement.groupBy({ by: ['creatorId'], _count: { _all: true } })).toEqual(
      [{ creatorId: a.creator.id, _count: { _all: 1 } }],
    );
    expect((await tenant.creatorMember.findMany()).map((row) => row.userId)).toEqual([a.owner.id]);
    expect((await tenant.creator.findMany()).map((row) => row.id)).toEqual([a.creator.id]);
    expect(await tenant.creator.findUnique({ where: { slug: b.creator.slug } })).toBeNull();
  });

  it('refuses filters that name another creator', async () => {
    const { a, b, fan } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    await expect(
      tenant.entitlement.findMany({ where: { creatorId: b.creator.id } }),
    ).rejects.toThrow(TenantScopeError);
    await expect(
      tenant.entitlement.findMany({ where: { creatorId: { in: [a.creator.id, b.creator.id] } } }),
    ).rejects.toThrow(TenantScopeError);
    await expect(
      tenant.creatorMember.findUnique({
        where: { creatorId_userId: { creatorId: b.creator.id, userId: b.owner.id } },
      }),
    ).rejects.toThrow(TenantScopeError);
    await expect(tenant.creator.findUnique({ where: { id: b.creator.id } })).rejects.toThrow(
      TenantScopeError,
    );
    // Naming the own creator is fine.
    expect(
      await tenant.creatorMember.findUnique({
        where: { creatorId_userId: { creatorId: a.creator.id, userId: a.owner.id } },
      }),
    ).not.toBeNull();
    expect(
      await tenant.entitlement.count({ where: { creatorId: a.creator.id, userId: fan.id } }),
    ).toBe(1);
  });

  it('cannot change or delete another creator’s rows', async () => {
    const { a, b, entB } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    const end = new Date('2027-01-01T00:00:00Z');
    await expect(
      tenant.entitlement.update({ where: { id: entB.id }, data: { endsAt: end } }),
    ).rejects.toThrow();
    expect(
      (await tenant.entitlement.updateMany({ where: { id: entB.id }, data: { endsAt: end } }))
        .count,
    ).toBe(0);
    expect(
      await tenant.entitlement.updateManyAndReturn({
        where: { id: entB.id },
        data: { endsAt: end },
      }),
    ).toEqual([]);
    expect((await tenant.creatorMember.deleteMany({ where: { userId: b.owner.id } })).count).toBe(
      0,
    );
    await expect(
      tenant.creatorMember.delete({
        where: { creatorId_userId: { creatorId: a.creator.id, userId: b.owner.id } },
      }),
    ).rejects.toThrow();
    const unchanged = await ctx.client.entitlement.findUniqueOrThrow({ where: { id: entB.id } });
    expect(unchanged.endsAt).toBeNull();
  });

  it('cannot move a row to another creator', async () => {
    const { a, b, entA } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    await expect(
      tenant.entitlement.update({ where: { id: entA.id }, data: { creatorId: b.creator.id } }),
    ).rejects.toThrow(TenantScopeError);
    await expect(
      tenant.entitlement.update({
        where: { id: entA.id },
        data: { creator: { connect: { id: b.creator.id } } },
      }),
    ).rejects.toThrow(TenantScopeError);
    await expect(
      tenant.entitlement.update({ where: { id: entA.id }, data: 'x' as never }),
    ).rejects.toThrow(TenantScopeError);
  });

  it('writes new rows into its own creator only', async () => {
    const { a, b, fan } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    const base = {
      creatorId: a.creator.id,
      userId: fan.id,
      resourceType: 'post' as const,
      resourceId: someUuid(),
      sourceType: 'manual' as const,
      startsAt: new Date(),
    };
    const created = await tenant.entitlement.create({ data: base });
    expect(created.creatorId).toBe(a.creator.id);
    // Left out, the creator is filled in from the binding.
    const withoutCreator: Partial<typeof base> = { ...base, resourceId: someUuid() };
    delete withoutCreator.creatorId;
    const filled = await tenant.entitlement.create({ data: withoutCreator as typeof base });
    expect(filled.creatorId).toBe(a.creator.id);
    await expect(
      tenant.entitlement.create({ data: { ...base, creatorId: b.creator.id } }),
    ).rejects.toThrow(TenantScopeError);
    const many = await tenant.entitlement.createManyAndReturn({
      data: [
        { ...base, resourceId: someUuid() },
        { ...base, resourceId: someUuid() },
      ],
    });
    expect(many.every((row) => row.creatorId === a.creator.id)).toBe(true);
    expect(
      (await tenant.entitlement.createMany({ data: { ...base, resourceId: someUuid() } })).count,
    ).toBe(1);
    await expect(
      tenant.entitlement.createMany({ data: [{ ...base, creatorId: b.creator.id }] }),
    ).rejects.toThrow(TenantScopeError);

    const newcomer = await createUser(ctx.client);
    // upsert: creates in the own creator; refuses to name another.
    const member = await tenant.creatorMember
      .upsert({
        where: { creatorId_userId: { creatorId: a.creator.id, userId: newcomer.id } },
        create: { creatorId: a.creator.id, userId: newcomer.id, role: 'owner' },
        update: {},
      })
      .catch((error: unknown) => error);
    // The creator already has its one owner, so the database refuses a second.
    expect(member).toBeInstanceOf(Error);
    await expect(
      tenant.creatorMember.upsert({
        where: { creatorId_userId: { creatorId: b.creator.id, userId: newcomer.id } },
        create: { creatorId: a.creator.id, userId: newcomer.id, role: 'owner' },
        update: {},
      }),
    ).rejects.toThrow(TenantScopeError);
  });

  it('cannot create creators or reach tables without creator data', async () => {
    const { a } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    await expect(tenant.creator.create({ data: { slug: 'neu-hier' } })).rejects.toThrow(
      TenantScopeError,
    );
    await expect(tenant.creator.createMany({ data: [{ slug: 'neu-hier' }] })).rejects.toThrow(
      TenantScopeError,
    );
    await expect(
      tenant.creator.upsert({
        where: { slug: 'neu-hier' },
        create: { slug: 'neu-hier' },
        update: {},
      }),
    ).rejects.toThrow(TenantScopeError);
    expect('user' in tenant).toBe(false);
    expect('auditLog' in tenant).toBe(false);
    expect('$queryRaw' in tenant).toBe(false);
    expect('$executeRawUnsafe' in tenant).toBe(false);
    // The delegates carry no way back to the unbound client.
    expect(Object.keys(tenant.entitlement)).not.toContain('$parent');
    expect('$parent' in tenant.entitlement).toBe(false);
    expect(Object.isFrozen(tenant)).toBe(true);
    // Delegates are restricted on first use and then kept, unchangeable.
    expect(tenant.entitlement).toBe(tenant.entitlement);
    expect(Object.isFrozen(tenant.entitlement)).toBe(true);
    expect(Object.keys(tenant).sort()).toEqual(
      [...TENANT_DELEGATES, 'creatorId', 'transaction'].sort(),
    );
  });

  it('keeps the binding inside a transaction', async () => {
    const { a, entB } = await twoCreatorsWithFans();
    const tenant = ctx.db.forCreator(a.creator.id);
    const seen = await tenant.transaction(async (tx) => {
      const own = await tx.entitlement.findMany();
      const foreign = await tx.entitlement.findUnique({ where: { id: entB.id } });
      return { own: own.length, foreign };
    });
    expect(seen).toEqual({ own: 1, foreign: null });
    await expect(
      tenant.transaction(async (tx) => {
        await tx.entitlement.updateMany({ data: { endsAt: new Date('2030-01-01T00:00:00Z') } });
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect((await tenant.entitlement.findMany())[0]?.endsAt).toBeNull();
  });
});

describe('scopeArgs', () => {
  it('refuses operations it does not know', () => {
    expect(() => scopeArgs('Entitlement', 'aggregateRaw', {}, someUuid())).toThrow(
      TenantScopeError,
    );
  });
});
