import { buildJournal, money } from '@aera/domain';
import { postJournal, type Database, type PrismaClient } from '@aera/db';

/**
 * Two creators. A holds data that must never reach an outsider; B is the
 * outsider who, from section 3 on, is signed in while probing A.
 */
export interface World {
  readonly a: {
    readonly creatorId: string;
    readonly slug: string;
    readonly ownerId: string;
    readonly ownerEmail: string;
    readonly fanId: string;
    readonly fanEmail: string;
    readonly entitlementId: string;
    readonly tierId: string;
    readonly transactionId: string;
    readonly idempotencyKey: string;
  };
  readonly b: { readonly creatorId: string; readonly ownerId: string };
  /** Every value of A that an outsider must never see. */
  readonly markers: readonly string[];
}

export async function seedWorld(client: PrismaClient, db: Database): Promise<World> {
  const ownerA = await client.user.create({ data: { email: 'inhaberin-a@example.test' } });
  const fanA = await client.user.create({ data: { email: 'fan-von-a@example.test' } });
  const creatorA = await client.creator.create({
    data: { slug: 'geheim-kanal-a', members: { create: { userId: ownerA.id, role: 'owner' } } },
  });
  const tierId = crypto.randomUUID();
  const entitlement = await client.entitlement.create({
    data: {
      userId: fanA.id,
      creatorId: creatorA.id,
      resourceType: 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  });
  const posted = await postJournal(
    db,
    buildJournal({
      kind: 'payment',
      creatorId: creatorA.id,
      idempotencyKey: 'matrix:evt_geheim_a',
      occurredAt: new Date('2026-12-02T00:00:00.000Z'),
      lines: [
        { account: 'processor_balance', amount: money(1000, 'CHF') },
        { account: 'creator_payable', amount: money(-1000, 'CHF') },
      ],
    }),
  );

  const ownerB = await client.user.create({ data: { email: 'inhaber-b@example.test' } });
  const creatorB = await client.creator.create({
    data: { slug: 'kanal-b', members: { create: { userId: ownerB.id, role: 'owner' } } },
  });

  const a = {
    creatorId: creatorA.id,
    slug: creatorA.slug,
    ownerId: ownerA.id,
    ownerEmail: ownerA.email,
    fanId: fanA.id,
    fanEmail: fanA.email,
    entitlementId: entitlement.id,
    tierId,
    transactionId: posted.journal.id,
    idempotencyKey: posted.journal.idempotencyKey,
  };
  return {
    a,
    b: { creatorId: creatorB.id, ownerId: ownerB.id },
    markers: Object.values(a),
  };
}

/** The markers of A found in a response (status line, headers and body). */
export function findLeaks(
  markers: readonly string[],
  response: { headers: Record<string, unknown>; body: string },
): string[] {
  const text = `${JSON.stringify(response.headers)}\n${response.body}`.toLowerCase();
  // UUIDs also count without dashes, as some encodings drop them.
  const compact = text.replaceAll('-', '');
  return markers.filter((marker) => {
    const needle = marker.toLowerCase();
    return text.includes(needle) || compact.includes(needle.replaceAll('-', ''));
  });
}
