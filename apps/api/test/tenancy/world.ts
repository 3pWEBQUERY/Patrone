import { buildJournal, money } from '@aera/domain';
import { postJournal, type Database, type PrismaClient } from '@aera/db';
import { hashToken, newToken } from '../../src/auth/tokens.js';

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
    readonly ownerSessionId: string;
    readonly ownerPasskeyId: string;
    /** The passkey's credential id as browsers send it (base64url). */
    readonly ownerCredentialId: string;
    /** A protected file of A, checked and ready. */
    readonly mediaId: string;
    readonly mediaFileName: string;
    /** A sign-in link A's owner asked for and has not used; a secret, not a marker. */
    readonly pendingLinkToken: string;
    /** A's profile picture: public by design, so not a marker. */
    readonly avatarId: string;
  };
  readonly b: { readonly creatorId: string; readonly ownerId: string; readonly ownerEmail: string };
  /** Signs in during the probes; has no entitlement at A. */
  readonly outsiderFanEmail: string;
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

  // A's owner is signed in on one device and has a link waiting in another.
  const now = new Date();
  const inTenMinutes = new Date(now.getTime() + 10 * 60 * 1000);
  const firstLink = newToken();
  const browser = newToken();
  await db.accounts.createSignInLink({
    email: ownerA.email,
    locale: 'de-CH',
    tokenHash: hashToken(firstLink),
    browserHash: hashToken(browser),
    createdAt: now,
    expiresAt: inTenMinutes,
  });
  const signedIn = await db.accounts.signInWithLink({
    tokenHash: hashToken(firstLink),
    browserHash: hashToken(browser),
    now,
    session: {
      tokenHash: hashToken(newToken()),
      expiresAt: inTenMinutes,
      userAgent: 'Gerät von A',
    },
  });
  if (signedIn.status !== 'signed_in') throw new Error(`seeding A's session: ${signedIn.status}`);
  const credentialId = new Uint8Array(32).map(() => Math.floor(Math.random() * 256));
  const passkey = await db.accounts.addPasskey(ownerA.id, {
    credentialId,
    publicKey: new Uint8Array(77).fill(4),
    counter: 3n,
    transports: ['internal'],
    deviceType: 'multiDevice',
    backedUp: true,
  });
  const pendingLinkToken = newToken();
  await db.accounts.createSignInLink({
    email: ownerA.email,
    locale: 'de-CH',
    tokenHash: hashToken(pendingLinkToken),
    browserHash: hashToken(newToken()),
    createdAt: now,
    expiresAt: inTenMinutes,
  });

  // A protected file and the profile picture, as the worker leaves them.
  const ready = async (purpose: 'image' | 'avatar', fileName: string, names: string[]) => {
    const media = await client.media.create({
      data: {
        creatorId: creatorA.id,
        uploadedBy: ownerA.id,
        purpose,
        fileName,
        declaredType: 'image/jpeg',
        byteSize: 4096n,
        uploadExpiresAt: inTenMinutes,
      },
    });
    await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType: 'image/jpeg',
        width: 800,
        height: 600,
        processedAt: now,
        variants: names.map((name) => ({ name, contentType: 'image/webp', byteSize: 512 })),
      },
    });
    return media;
  };
  const media = await ready('image', 'Geheimes-Rezept-von-A.jpg', ['original', 'w480', 'blur-3']);
  const avatar = await ready('avatar', 'Profilbild.jpg', ['original', 's400']);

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
    ownerSessionId: signedIn.sessionId,
    ownerPasskeyId: passkey.id,
    ownerCredentialId: Buffer.from(credentialId).toString('base64url'),
    mediaId: media.id,
    mediaFileName: media.fileName,
  };
  return {
    a: { ...a, pendingLinkToken, avatarId: avatar.id },
    b: { creatorId: creatorB.id, ownerId: ownerB.id, ownerEmail: ownerB.email },
    outsiderFanEmail: 'fan-ohne-zugriff@example.test',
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
