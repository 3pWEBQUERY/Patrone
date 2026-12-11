import { completeOrder, type Area, type PageSection } from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import type { TenantDb, TenantModels } from './tenant.js';

/**
 * The pages of the creators (PRD S-1, S-3). Everything about one page goes
 * through the creator's own client; only finding the creator behind an
 * address looks across creators, and it returns nothing but the id.
 */
export interface Pages {
  /** The creator whose page lives at this address; null if there is none. */
  creatorAt(address: string): Promise<string | null>;
}

export function createPages(client: PrismaClient): Pages {
  return {
    async creatorAt(address) {
      const row = await client.creator.findUnique({
        where: { slug: address },
        select: { id: true },
      });
      return row?.id ?? null;
    },
  };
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
