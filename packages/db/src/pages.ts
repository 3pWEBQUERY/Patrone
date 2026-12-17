import {
  completeOrder,
  FAQ_MAX_ENTRIES,
  OWN_SECTIONS,
  type Area,
  type OwnSection,
  type PageSection,
  type SectionSwitches,
} from '@aera/domain';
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
  /**
   * Sets the plan of a creator (F-12): in stage 1 only an admin does, with a
   * reason, in one transaction with its audit entry. Null when there is no
   * such creator; `changed` is false when it already had the plan.
   */
  setPlan(
    creatorId: string,
    plan: CreatorPlan,
    by: { readonly actorUserId: string; readonly reason: string; readonly requestId?: string },
  ): Promise<{ readonly changed: boolean } | null>;
}

/** The plans of a creator (F-12). */
export const CREATOR_PLANS = ['standard', 'pro'] as const;
export type CreatorPlan = (typeof CREATOR_PLANS)[number];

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
    setPlan: (creatorId, plan, by) =>
      client.$transaction(async (tx) => {
        // Only a change counts: with two plans, the one before is the other.
        const { count } = await tx.creator.updateMany({
          where: { id: creatorId, plan: { not: plan } },
          data: { plan },
        });
        if (count === 0) {
          const exists = await tx.creator.findUnique({
            where: { id: creatorId },
            select: { id: true },
          });
          return exists === null ? null : { changed: false };
        }
        const before: CreatorPlan = plan === 'pro' ? 'standard' : 'pro';
        await writeAudit(tx, {
          actor: { kind: 'user', userId: by.actorUserId },
          action: 'plan.changed',
          target: { type: 'creator', id: creatorId },
          creatorId,
          reason: by.reason,
          ...(by.requestId === undefined ? {} : { requestId: by.requestId }),
          metadata: { from: before, to: plan },
        });
        return { changed: true };
      }),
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

/**
 * The sections the team hid from fans (F-91 point 4). Only those on the
 * page count; the caller intersects with the sections on it.
 */
export async function readHiddenSections(tenant: TenantModels): Promise<PageSection[]> {
  const rows = await tenant.pageSection.findMany({
    where: { hidden: true },
    orderBy: { position: 'asc' },
    select: { kind: true },
  });
  return rows.map((row) => row.kind);
}

/** The areas of the creator and the page's own switches (F-05), as stored. */
export async function readSectionSwitches(
  tenant: TenantModels,
  creatorId: string,
  areas: readonly Area[],
): Promise<SectionSwitches> {
  const page = await tenant.page.findUnique({
    where: { creatorId },
    select: { faqShown: true },
  });
  return { areas, own: ownSectionsOf(page ?? { faqShown: false }) };
}

/** The page's own sections that are on it, from the page's row. */
export function ownSectionsOf(page: { readonly faqShown: boolean }): OwnSection[] {
  return OWN_SECTIONS.filter((section) => section === 'faq' && page.faqShown);
}

export interface SectionLayout {
  /**
   * The sections on the page in their order; the others follow in the
   * default order. The page's own sections (the FAQ) are on it exactly if
   * they are in this list.
   */
  readonly shown: readonly PageSection[];
  /** The creator's area choices that put exactly these sections on the page. */
  readonly areasOn: readonly Area[];
  readonly areasOff: readonly Area[];
  /**
   * Sections of `shown` hidden from fans (F-91 point 4). Left out, the ones
   * hidden so far stay hidden.
   */
  readonly hidden?: readonly PageSection[];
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
  await tx.page.update({
    where: { creatorId },
    data: { faqShown: layout.shown.includes('faq') },
  });
  const hidden = new Set(layout.hidden ?? (await readHiddenSections(tx)));
  await tx.pageSection.deleteMany({});
  await tx.pageSection.createMany({
    data: order.map((kind, position) => ({
      creatorId,
      kind,
      position,
      hidden: hidden.has(kind) && layout.shown.includes(kind),
    })),
  });
}

// ── The FAQ (S-3, F-05) ──────────────────────────────────────────────────

export interface FaqEntryRow {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

/** The questions of the page in the creator's order. */
export function readFaq(tenant: TenantModels): Promise<FaqEntryRow[]> {
  return tenant.faqEntry.findMany({
    orderBy: { position: 'asc' },
    select: { id: true, question: true, answer: true },
  });
}

export type FaqWrite =
  | { readonly kind: 'saved'; readonly id: string }
  | { readonly kind: 'full' }
  | { readonly kind: 'not_found' };

/**
 * Adds a question at the end, or changes one. The page's row is held while
 * counting, so two questions added at once never pass the limit. The
 * question and answer are checked and normalized by the caller.
 */
export async function saveFaqEntry(
  tenant: TenantDb,
  entry: { readonly id: string | null; readonly question: string; readonly answer: string },
): Promise<FaqWrite> {
  const { creatorId } = tenant;
  return tenant.transaction(async (tx): Promise<FaqWrite> => {
    await tx.page.update({ where: { creatorId }, data: { updatedAt: new Date() } });
    if (entry.id !== null) {
      const { count } = await tx.faqEntry.updateMany({
        where: { id: entry.id },
        data: { question: entry.question, answer: entry.answer },
      });
      return count === 0 ? { kind: 'not_found' } : { kind: 'saved', id: entry.id };
    }
    const entries = await tx.faqEntry.findMany({ select: { position: true } });
    if (entries.length >= FAQ_MAX_ENTRIES) return { kind: 'full' };
    const position = entries.reduce((last, row) => Math.max(last, row.position + 1), 0);
    const created = await tx.faqEntry.create({
      data: { creatorId, position, question: entry.question, answer: entry.answer },
      select: { id: true },
    });
    return { kind: 'saved', id: created.id };
  });
}

/** Removes a question; false if the page has none with this id. */
export async function deleteFaqEntry(tenant: TenantDb, id: string): Promise<boolean> {
  const { count } = await tenant.faqEntry.deleteMany({ where: { id } });
  return count > 0;
}

/**
 * Moves a question one place up (-1) or down (+1). Writes the whole order
 * anew under the page's lock; false if the page has no such question.
 */
export async function moveFaqEntry(tenant: TenantDb, id: string, delta: -1 | 1): Promise<boolean> {
  const { creatorId } = tenant;
  return tenant.transaction(async (tx) => {
    await tx.page.update({ where: { creatorId }, data: { updatedAt: new Date() } });
    const rows = await tx.faqEntry.findMany({
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    const from = rows.findIndex((row) => row.id === id);
    if (from < 0) return false;
    const to = from + delta;
    if (to < 0 || to >= rows.length) return true;
    const order = rows.map((row) => row.id);
    order.splice(to, 0, ...order.splice(from, 1));
    // Out of the way first: the positions are unique per page.
    const offset = rows.length;
    for (const [index, entryId] of order.entries()) {
      await tx.faqEntry.update({ where: { id: entryId }, data: { position: offset + index } });
    }
    for (const [index, entryId] of order.entries()) {
      await tx.faqEntry.update({ where: { id: entryId }, data: { position: index } });
    }
    return true;
  });
}
