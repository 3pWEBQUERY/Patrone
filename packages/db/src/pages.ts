import { completeOrder, type Area, type PageSection } from '@aera/domain';
import { writeAudit, type AuditActor } from './audit.js';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import type { TenantDb, TenantModels } from './tenant.js';

/**
 * The pages of the creators (PRD S-1, S-3). Everything about one page goes
 * through the creator's own client; only finding the creator behind an
 * address looks across creators, and it returns nothing but the id and
 * whether the page is live.
 */
export interface Pages {
  /** The creator whose page lives at this address; null if there is none. */
  creatorAt(address: string): Promise<string | null>;
  /** The same, and since when the page is live (null: a draft). */
  publicationAt(address: string): Promise<PagePublication | null>;
  /**
   * See {@link publishPage}; in one transaction with its audit entry. With
   * `needsConsent` (a creator under 18), the page goes live only while the
   * consent is given, checked under the lock a withdrawal waits for.
   */
  publish(
    creatorId: string,
    change: PublicationChange & { readonly needsConsent: boolean },
  ): Promise<PublishOutcome>;
  /** See {@link unpublishPage}; in one transaction with its audit entry. */
  unpublish(creatorId: string, change: PublicationChange): Promise<boolean>;
}

export interface PagePublication {
  readonly creatorId: string;
  readonly publishedAt: Date | null;
}

export type PublishOutcome =
  | { readonly kind: 'published'; readonly at: Date }
  | { readonly kind: 'live_already' }
  | { readonly kind: 'consent_missing' };

export function createPages(client: PrismaClient): Pages {
  return {
    async creatorAt(address) {
      const row = await client.creator.findUnique({
        where: { slug: address },
        select: { id: true },
      });
      return row?.id ?? null;
    },
    async publicationAt(address) {
      const row = await client.creator.findUnique({
        where: { slug: address },
        select: { id: true, page: { select: { publishedAt: true } } },
      });
      return row === null
        ? null
        : { creatorId: row.id, publishedAt: row.page?.publishedAt ?? null };
    },
    publish: (creatorId, { needsConsent, ...change }) =>
      client.$transaction(async (tx): Promise<PublishOutcome> => {
        await lockPage(tx, creatorId);
        if (needsConsent) {
          const consent = await tx.guardianConsent.findFirst({
            where: { creatorId, replacedAt: null },
            orderBy: { requestedAt: 'desc' },
            select: { status: true },
          });
          if (consent?.status !== 'given') return { kind: 'consent_missing' };
        }
        const at = await publishPage(tx, creatorId, change);
        return at === null ? { kind: 'live_already' } : { kind: 'published', at };
      }),
    unpublish: (creatorId, change) =>
      client.$transaction((tx) => unpublishPage(tx, creatorId, change)),
  };
}

/** A change of the page's state, for the audit log. */
export interface PublicationChange {
  readonly at: Date;
  readonly actor: AuditActor;
  readonly reason: string;
  readonly requestId?: string;
}

type PublicationClient = Pick<Prisma.TransactionClient, 'page' | 'auditLog'>;

/**
 * Holds the page's row until the transaction ends. Publishing and a
 * withdrawal of consent both take it first, so they take turns: a page never
 * goes live on a consent withdrawn at the same moment.
 */
export async function lockPage(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  creatorId: string,
): Promise<void> {
  await client.$queryRaw`SELECT 1 FROM pages WHERE creator_id = ${creatorId}::uuid FOR UPDATE`;
}

/**
 * Publishes a draft (MB-8) and writes it to the audit log; null when the
 * page was live already. The caller has checked the checklist first.
 */
export async function publishPage(
  client: PublicationClient,
  creatorId: string,
  change: PublicationChange,
): Promise<Date | null> {
  const { count } = await client.page.updateMany({
    where: { creatorId, publishedAt: null },
    data: { publishedAt: change.at },
  });
  if (count === 0) return null;
  await writeAudit(client, {
    actor: change.actor,
    action: 'page.published',
    target: { type: 'page', id: creatorId },
    creatorId,
    reason: change.reason,
    ...(change.requestId === undefined ? {} : { requestId: change.requestId }),
  });
  return change.at;
}

/**
 * Takes a live page offline: it is a draft for its team again. Writes it to
 * the audit log; false when the page was a draft already.
 */
export async function unpublishPage(
  client: PublicationClient,
  creatorId: string,
  change: PublicationChange,
): Promise<boolean> {
  const { count } = await client.page.updateMany({
    where: { creatorId, publishedAt: { not: null } },
    data: { publishedAt: null },
  });
  if (count === 0) return false;
  await writeAudit(client, {
    actor: change.actor,
    action: 'page.unpublished',
    target: { type: 'page', id: creatorId },
    creatorId,
    reason: change.reason,
    ...(change.requestId === undefined ? {} : { requestId: change.requestId }),
  });
  return true;
}

/** The order of all sections of the page: the stored one, completed with the default. */
export async function readSectionOrder(tenant: TenantModels): Promise<PageSection[]> {
  const rows = await tenant.pageSection.findMany({
    orderBy: { position: 'asc' },
    select: { kind: true },
  });
  return completeOrder(rows.map((row) => row.kind));
}

export interface SectionLayout {
  /** The sections on the page in their order; the others follow in the default order. */
  readonly shown: readonly PageSection[];
  /** The creator's area choices that put exactly these sections on the page. */
  readonly areasOn: readonly Area[];
  readonly areasOff: readonly Area[];
}

/**
 * Stores which sections are on the page and in which order, in one
 * transaction: the areas of the creator and the order of all sections.
 */
export async function saveSectionLayout(tenant: TenantDb, layout: SectionLayout): Promise<void> {
  await tenant.transaction((tx) => writeSectionLayout(tx, tenant.creatorId, layout));
}

/** The same within a transaction the caller holds, bound to `creatorId`. */
export async function writeSectionLayout(
  tx: TenantModels,
  creatorId: string,
  layout: SectionLayout,
): Promise<void> {
  const order = completeOrder(layout.shown);
  await tx.creator.update({
    where: { id: creatorId },
    data: { areasOn: [...layout.areasOn], areasOff: [...layout.areasOff] },
  });
  await tx.pageSection.deleteMany({});
  await tx.pageSection.createMany({
    data: order.map((kind, position) => ({ creatorId, kind, position })),
  });
}
