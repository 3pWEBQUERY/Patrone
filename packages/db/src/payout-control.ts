import {
  decisionProblem,
  money,
  normalizeModerationText,
  parseCalendarDate,
  transferWaitsOf,
  type LedgerAccount,
  type LedgerKind,
  type MetricsLineSum,
  type MetricsWindow,
  type Money,
  type TransferWaitReason,
} from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import type { Database, PlatformAccess } from './database.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import type { TenantDb } from './tenant.js';

/**
 * Control of the platform over payouts (section 27; PRD A-1, A-4, A-6, A-8;
 * F-75): the review of a page before its first transfer, an admin's hold,
 * the early fraud warnings of Stripe Radar, the overview of disputes,
 * refunds and suspected fraud across pages, and the platform's figures.
 *
 * Nothing here books or changes money: the creator's share stays owed to
 * them at Aera while their transfers wait. Every decision is written to the
 * audit log in the transaction that makes it; every look across pages goes
 * through `withPlatformAccess`, which logs it.
 */

// ── Rows ──────────────────────────────────────────────────────────────────

export interface PayoutHoldRow {
  readonly id: string;
  readonly creatorId: string;
  readonly reason: string;
  readonly actorUserId: string;
  readonly createdAt: Date;
  readonly releasedAt: Date | null;
  readonly releaseReason: string | null;
  readonly releasedByUserId: string | null;
}

const HOLD = {
  id: true,
  creatorId: true,
  reason: true,
  actorUserId: true,
  createdAt: true,
  releasedAt: true,
  releaseReason: true,
  releasedByUserId: true,
} as const satisfies Prisma.PayoutHoldSelect;

/** Why a page's transfers wait now, with what the studio and support show. */
export interface PayoutControlView {
  /** When staff released the page; null while its review is open. */
  readonly reviewedAt: Date | null;
  /** The open hold, if any. */
  readonly hold: PayoutHoldRow | null;
  readonly pageLocked: boolean;
  readonly ownerLocked: boolean;
  /** Every reason the transfers wait (domain `transferWaitsOf`); empty if they may go. */
  readonly waits: readonly TransferWaitReason[];
}

/** A page in the queue «Vor der ersten Auszahlung» (F-75, point 1). */
export interface PayoutReviewItem {
  readonly creatorId: string;
  readonly slug: string;
  /** The page's name; null before the onboarding gave it one. */
  readonly name: string | null;
  readonly firstPaymentAt: Date;
  readonly payments: number;
  /** When the first of its waiting transfers falls due; null while none waits. */
  readonly deadline: Date | null;
}

export interface PayoutDecision {
  readonly creatorId: string;
  readonly actorUserId: string;
  readonly requestId?: string;
}

export interface PayoutReasonedDecision extends PayoutDecision {
  /** 1 to 2000 characters once normalized, like the reason of a lock. */
  readonly reason: string;
}

/** Who learns that payouts are held or released (A-4; F-75, point 2). */
export interface PayoutNotice {
  /** The page's name; null before the onboarding gave it one. */
  readonly name: string | null;
  /** The page's owner; null for a deleted account (F-15), which receives nothing. */
  readonly owner: { readonly email: string; readonly locale: 'de-CH' | 'en' } | null;
  /** The guardian's address when the current payout account is in their name (F-09). */
  readonly guardianEmail: string | null;
}

export type HoldResult =
  | { readonly status: 'held'; readonly hold: PayoutHoldRow; readonly completedReview: boolean }
  | { readonly status: 'already_held' }
  | { readonly status: 'not_found' };

export type ReleaseHoldResult =
  { readonly status: 'released'; readonly hold: PayoutHoldRow } | { readonly status: 'not_held' };

export interface PayoutControl {
  /** Why the transfers of a page wait now; null if there is no such page. */
  stateOf(creatorId: string): Promise<PayoutControlView | null>;
  /**
   * Pages with a booked payment that staff have not looked at yet, the
   * earliest deadline first; pages with no transfer waiting come last.
   */
  reviewQueue(input: {
    readonly limit: number;
    readonly offset: number;
  }): Promise<{ readonly items: readonly PayoutReviewItem[]; readonly total: number }>;
  /** Staff release a page for payouts (A-1); `already` if it was released before. */
  release(input: PayoutDecision): Promise<'released' | 'already' | 'not_found'>;
  /**
   * An admin holds a page's payouts (A-4). An open review counts as done
   * with it (`completedReview`): the page was looked at, and its payouts
   * are held.
   */
  hold(input: PayoutReasonedDecision): Promise<HoldResult>;
  /** An admin releases the open hold. */
  releaseHold(input: PayoutReasonedDecision): Promise<ReleaseHoldResult>;
  /** The holds of a page, newest first. */
  holdsOf(creatorId: string, limit: number): Promise<PayoutHoldRow[]>;
  /**
   * What Aera holds for the page: the creator's share owed to them and not
   * yet transferred, per currency (the balance of `creator_payable`).
   */
  heldAmounts(creatorId: string): Promise<Money[]>;
  /** Whom to tell of a hold or its release; null if there is no such page. */
  noticeOf(creatorId: string): Promise<PayoutNotice | null>;
}

// ── Helpers ───────────────────────────────────────────────────────────────

/** The reason as stored; the API checks it first with the same rule. */
function checkedReason(reason: string): string {
  const problem = decisionProblem(reason);
  if (problem !== null) throw new RangeError(`The reason is invalid: ${problem}`);
  return normalizeModerationText(reason);
}

const OPEN_HOLD_INDEX = 'payout_holds_one_open';

async function creatorExists(client: Prisma.TransactionClient, id: string): Promise<boolean> {
  const creator = await client.creator.findUnique({ where: { id }, select: { id: true } });
  return creator !== null;
}

/**
 * Records the review once; false if it was recorded before, also by a
 * decision at the same time.
 */
async function recordReview(
  tx: Prisma.TransactionClient,
  creatorId: string,
  actorUserId: string,
): Promise<boolean> {
  const created = await tx.payoutReview.createMany({
    data: [{ creatorId, actorUserId }],
    skipDuplicates: true,
  });
  return created.count === 1;
}

/** The creator's share owed per currency, from the ledger of one page. */
export async function heldAmountsOf(client: PrismaClient, creatorId: string): Promise<Money[]> {
  const sums = await client.ledgerEntry.groupBy({
    by: ['currency'],
    where: { creatorId, account: 'creator_payable' },
    _sum: { amount: true },
    orderBy: { currency: 'asc' },
  });
  return sums
    .map((row) => money(-(row._sum.amount ?? 0n), row.currency))
    .filter((amount) => amount.amount !== 0n);
}

/**
 * Whether staff decide on the payouts of a page now: its review before the
 * first payout is open, or an admin holds its payouts (F-75, points 1 and
 * 2). The page, its posts and its products are then content the
 * moderation may open (`moderation.underReview`).
 */
export async function payoutDecisionOpen(
  client: PrismaClient,
  creatorId: string,
): Promise<boolean> {
  const [hold, review, payment] = await Promise.all([
    client.payoutHold.findFirst({ where: { creatorId, releasedAt: null }, select: { id: true } }),
    client.payoutReview.findUnique({ where: { creatorId }, select: { creatorId: true } }),
    client.ledgerTransaction.findFirst({
      where: { creatorId, kind: 'payment' },
      select: { id: true },
    }),
  ]);
  return hold !== null || (review === null && payment !== null);
}

export function createPayoutControl(client: PrismaClient): PayoutControl {
  return {
    async stateOf(creatorId) {
      const creator = await client.creator.findUnique({
        where: { id: creatorId },
        select: {
          lockedAt: true,
          payoutReview: { select: { createdAt: true } },
          payoutHolds: { where: { releasedAt: null }, select: HOLD, take: 1 },
          members: { where: { role: 'owner' }, select: { user: { select: { lockedAt: true } } } },
          payoutAccounts: {
            where: { replacedAt: null, candidate: false },
            select: { guardianConsent: { select: { replacedAt: true } } },
            take: 1,
          },
        },
      });
      if (creator === null) return null;
      const hold = creator.payoutHolds[0] ?? null;
      const consent = creator.payoutAccounts[0]?.guardianConsent ?? null;
      const state = {
        reviewed: creator.payoutReview !== null,
        held: hold !== null,
        pageLocked: creator.lockedAt !== null,
        ownerLocked: creator.members.some((member) => member.user.lockedAt !== null),
        holderReplaced: consent !== null && consent.replacedAt !== null,
      };
      return {
        reviewedAt: creator.payoutReview?.createdAt ?? null,
        hold,
        pageLocked: state.pageLocked,
        ownerLocked: state.ownerLocked,
        waits: transferWaitsOf(state),
      };
    },

    async reviewQueue({ limit, offset }) {
      const [rows, counted] = await Promise.all([
        client.$queryRaw<
          {
            creatorId: string;
            slug: string;
            name: string | null;
            firstPaymentAt: Date;
            payments: number;
            deadline: Date | null;
          }[]
        >`
          SELECT c."id" AS "creatorId", c."slug", p."name",
                 min(b."created_at") AS "firstPaymentAt", count(*)::int AS "payments",
                 (SELECT min(t."due_at") FROM "transfers" t
                   WHERE t."creator_id" = c."id" AND t."status" = 'scheduled') AS "deadline"
            FROM "creators" c
            JOIN "ledger_transactions" b ON b."creator_id" = c."id" AND b."kind" = 'payment'
            LEFT JOIN "pages" p ON p."creator_id" = c."id"
           WHERE NOT EXISTS (SELECT 1 FROM "payout_reviews" r WHERE r."creator_id" = c."id")
           GROUP BY c."id", c."slug", p."name"
           ORDER BY "deadline" ASC NULLS LAST, "firstPaymentAt" ASC, c."id" ASC
           LIMIT ${limit} OFFSET ${offset}`,
        client.$queryRaw<[{ total: number }]>`
          SELECT count(*)::int AS "total"
            FROM "creators" c
           WHERE NOT EXISTS (SELECT 1 FROM "payout_reviews" r WHERE r."creator_id" = c."id")
             AND EXISTS (SELECT 1 FROM "ledger_transactions" b
                          WHERE b."creator_id" = c."id" AND b."kind" = 'payment')`,
      ]);
      return { items: rows, total: counted[0].total };
    },

    async release({ creatorId, actorUserId, requestId }) {
      try {
        return await client.$transaction(async (tx) => {
          if (!(await creatorExists(tx, creatorId))) return 'not_found' as const;
          if (!(await recordReview(tx, creatorId, actorUserId))) return 'already' as const;
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: 'payout.review_released',
            target: { type: 'page', id: creatorId },
            creatorId,
            reason: 'Seite vor der ersten Auszahlung angeschaut und freigegeben (A-1)',
            ...(requestId === undefined ? {} : { requestId }),
          });
          return 'released' as const;
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    async hold({ creatorId, actorUserId, reason, requestId }) {
      const text = checkedReason(reason);
      try {
        return await client.$transaction(async (tx): Promise<HoldResult> => {
          if (!(await creatorExists(tx, creatorId))) return { status: 'not_found' };
          const hold = await tx.payoutHold.create({
            data: { creatorId, actorUserId, reason: text },
            select: HOLD,
          });
          const completedReview = await recordReview(tx, creatorId, actorUserId);
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: 'payout.held',
            target: { type: 'page', id: creatorId },
            creatorId,
            reason: text,
            ...(requestId === undefined ? {} : { requestId }),
            metadata: { holdId: hold.id, completedReview },
          });
          return { status: 'held', hold, completedReview };
        });
      } catch (error) {
        if (isUniqueViolation(error, OPEN_HOLD_INDEX)) return { status: 'already_held' };
        throw translateDbError(error);
      }
    },

    async releaseHold({ creatorId, actorUserId, reason, requestId }) {
      const text = checkedReason(reason);
      try {
        return await client.$transaction(async (tx): Promise<ReleaseHoldResult> => {
          const open = await tx.payoutHold.findFirst({
            where: { creatorId, releasedAt: null },
            select: { id: true },
          });
          if (open === null) return { status: 'not_held' };
          // Only the first of two releases at the same time finds it open;
          // the database sets the time of the release.
          const changed = await tx.payoutHold.updateMany({
            where: { id: open.id, releasedAt: null },
            data: { releasedAt: new Date(), releaseReason: text, releasedByUserId: actorUserId },
          });
          if (changed.count === 0) return { status: 'not_held' };
          const released = await tx.payoutHold.findUniqueOrThrow({
            where: { id: open.id },
            select: HOLD,
          });
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: 'payout.released',
            target: { type: 'page', id: creatorId },
            creatorId,
            reason: text,
            ...(requestId === undefined ? {} : { requestId }),
            metadata: { holdId: released.id },
          });
          return { status: 'released', hold: released };
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    holdsOf: (creatorId, limit) =>
      client.payoutHold.findMany({
        where: { creatorId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: HOLD,
      }),

    heldAmounts: (creatorId) => heldAmountsOf(client, creatorId),

    async noticeOf(creatorId) {
      // The owner is read to tell them; who acts for the creator is decided
      // by the access check alone.
      const creator = await client.creator.findUnique({
        where: { id: creatorId },
        select: {
          page: { select: { name: true } },
          members: {
            where: { role: 'owner' },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { user: { select: { email: true, locale: true, anonymizedAt: true } } },
          },
          payoutAccounts: {
            where: { replacedAt: null, candidate: false },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { holder: true, guardianConsent: { select: { guardianEmail: true } } },
          },
        },
      });
      if (creator === null) return null;
      const user = creator.members[0]?.user;
      const account = creator.payoutAccounts[0];
      return {
        name: creator.page?.name ?? null,
        owner:
          user === undefined || user.anonymizedAt !== null
            ? null
            : { email: user.email, locale: user.locale === 'en' ? 'en' : 'de-CH' },
        guardianEmail:
          account?.holder === 'guardian' ? (account.guardianConsent?.guardianEmail ?? null) : null,
      };
    },
  };
}

// ── Early fraud warnings (F-75, point 4) ──────────────────────────────────

export interface FraudWarningReport {
  readonly paymentId: string;
  readonly providerWarningId: string;
  readonly fraudType: string;
  readonly actionable: boolean;
  readonly warnedAt: Date;
}

export interface FraudWarningRow extends FraudWarningReport {
  readonly id: string;
  readonly creatorId: string;
}

const WARNING = {
  id: true,
  creatorId: true,
  paymentId: true,
  providerWarningId: true,
  fraudType: true,
  actionable: true,
  warnedAt: true,
} as const satisfies Prisma.FraudWarningSelect;

const WARNING_INDEX = 'fraud_warnings_provider_warning_id_key';

/** The provider's warning names another payment than the one it was recorded for: a person looks. */
export class FraudWarningMismatch extends Error {
  constructor() {
    super('The early fraud warning was recorded for another payment');
    this.name = 'FraudWarningMismatch';
  }
}

/** Stripe's kind of fraud, kept as a lower-case word (check constraint). */
function fraudTypeOf(value: string): string {
  const word = value
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 100);
  return /^[a-z]/.test(word) ? word : 'misc';
}

/**
 * Records an early fraud warning of the provider once, or says anew whether
 * a refund can still prevent a dispute. A warning about another payment
 * than the one first recorded is refused (`FraudWarningMismatch`).
 */
export async function recordFraudWarning(
  tenant: TenantDb,
  input: FraudWarningReport,
): Promise<{ readonly created: boolean; readonly warning: FraudWarningRow }> {
  const update = async (): Promise<FraudWarningRow | null> => {
    const known = await tenant.fraudWarning.findFirst({
      where: { providerWarningId: input.providerWarningId },
      select: WARNING,
    });
    if (known === null) return null;
    if (known.paymentId !== input.paymentId) throw new FraudWarningMismatch();
    if (known.actionable === input.actionable) return known;
    return tenant.fraudWarning.update({
      where: { id: known.id },
      data: { actionable: input.actionable },
      select: WARNING,
    });
  };
  const known = await update();
  if (known !== null) return { created: false, warning: known };
  try {
    const warning = await tenant.fraudWarning.create({
      data: {
        creatorId: tenant.creatorId,
        paymentId: input.paymentId,
        providerWarningId: input.providerWarningId,
        fraudType: fraudTypeOf(input.fraudType),
        actionable: input.actionable,
        warnedAt: input.warnedAt,
      },
      select: WARNING,
    });
    return { created: true, warning };
  } catch (error) {
    if (isUniqueViolation(error, WARNING_INDEX)) {
      const winner = await update();
      if (winner !== null) return { created: false, warning: winner };
    }
    throw translateDbError(error);
  }
}

// ── The overview across pages (A-6; F-75, point 4) ────────────────────────

/** The page and the payment a row of the overview leads to. */
interface PaymentRef {
  readonly creatorId: string;
  readonly slug: string;
  readonly name: string | null;
  readonly paymentId: string;
  /** The receipt of the payment, to open it under «Zahlung finden»; null without one. */
  readonly receiptNumber: string | null;
}

export interface OverviewDispute extends PaymentRef {
  readonly id: string;
  readonly amount: Money;
  readonly reason: string;
  readonly providerStatus: string;
  readonly evidenceDueBy: Date | null;
  readonly outcome: 'won' | 'lost' | 'closed' | null;
  readonly openedAt: Date;
  readonly closedAt: Date | null;
}

export interface OverviewRefund extends PaymentRef {
  readonly id: string;
  readonly amount: Money;
  readonly origin: 'admin' | 'automatic' | 'provider';
  readonly status: 'pending' | 'succeeded' | 'failed' | 'canceled';
  readonly requestedAt: Date;
  readonly succeededAt: Date | null;
}

export interface OverviewFraudWarning extends PaymentRef {
  readonly id: string;
  readonly fraudType: string;
  readonly actionable: boolean;
  readonly warnedAt: Date;
  /** What the fan paid. */
  readonly amount: Money;
  /** What was refunded of it so far. */
  readonly refunded: Money;
}

export interface OverviewHeld {
  readonly creatorId: string;
  readonly slug: string;
  readonly name: string | null;
  /** The open hold; null for a page whose review is open. */
  readonly hold: { readonly reason: string; readonly createdAt: Date } | null;
  readonly reviewOpen: boolean;
  readonly held: readonly Money[];
}

/** One page of a list and how many rows the list has in all. */
export interface OverviewPage<T> {
  readonly items: readonly T[];
  readonly total: number;
}

export interface OverviewWindow {
  readonly limit: number;
  readonly offset: number;
}

const RECEIPT_OF = (payment: Prisma.Sql, creator: Prisma.Sql) => Prisma.sql`
  COALESCE(
    (SELECT o."receipt_number" FROM "orders" o
      WHERE o."creator_id" = ${creator} AND o."payment_id" = ${payment}),
    (SELECT sp."receipt_number" FROM "subscription_payments" sp
      WHERE sp."creator_id" = ${creator} AND sp."payment_id" = ${payment}))`;

function checkWindow({ limit, offset }: OverviewWindow): void {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw new RangeError('limit is 1 to 200');
  }
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('offset is not negative');
}

/**
 * Disputes of every page (F-75, point 4): open ones first by the deadline
 * for evidence, then the closed ones, newest first. `fraudulent` keeps only
 * those the provider names as fraud.
 */
export async function overviewDisputes(
  db: Database,
  access: PlatformAccess,
  window: OverviewWindow & { readonly fraudulent?: boolean },
): Promise<OverviewPage<OverviewDispute>> {
  checkWindow(window);
  const onlyFraud =
    window.fraudulent === true ? Prisma.sql`d."reason" = 'fraudulent'` : Prisma.sql`TRUE`;
  return db.withPlatformAccess(access, async (client) => {
    const [rows, counted] = await Promise.all([
      client.$queryRaw<
        {
          id: string;
          creatorId: string;
          slug: string;
          name: string | null;
          paymentId: string;
          receiptNumber: string | null;
          amount: bigint;
          currency: string;
          reason: string;
          providerStatus: string;
          evidenceDueBy: Date | null;
          outcome: 'won' | 'lost' | 'closed' | null;
          openedAt: Date;
          closedAt: Date | null;
        }[]
      >`
        SELECT d."id", d."creator_id" AS "creatorId", c."slug", p."name",
               d."payment_id" AS "paymentId",
               ${RECEIPT_OF(Prisma.sql`d."payment_id"`, Prisma.sql`d."creator_id"`)} AS "receiptNumber",
               d."amount", d."currency", d."reason", d."provider_status" AS "providerStatus",
               d."evidence_due_by" AS "evidenceDueBy", d."outcome"::text AS "outcome",
               d."created_at" AS "openedAt", d."closed_at" AS "closedAt"
          FROM "disputes" d
          JOIN "creators" c ON c."id" = d."creator_id"
          LEFT JOIN "pages" p ON p."creator_id" = d."creator_id"
         WHERE ${onlyFraud}
         ORDER BY (d."outcome" IS NOT NULL) ASC,
                  CASE WHEN d."outcome" IS NULL THEN d."evidence_due_by" END ASC NULLS LAST,
                  d."created_at" DESC, d."id" DESC
         LIMIT ${window.limit} OFFSET ${window.offset}`,
      client.$queryRaw<[{ total: number }]>`
        SELECT count(*)::int AS "total" FROM "disputes" d WHERE ${onlyFraud}`,
    ]);
    return {
      items: rows.map(({ amount, currency, ...row }) => ({
        ...row,
        amount: money(amount, currency),
      })),
      total: counted[0].total,
    };
  });
}

/** Refunds of every page, the latest first (F-75, point 4). */
export async function overviewRefunds(
  db: Database,
  access: PlatformAccess,
  window: OverviewWindow,
): Promise<OverviewPage<OverviewRefund>> {
  checkWindow(window);
  return db.withPlatformAccess(access, async (client) => {
    const [rows, total] = await Promise.all([
      client.$queryRaw<
        {
          id: string;
          creatorId: string;
          slug: string;
          name: string | null;
          paymentId: string;
          receiptNumber: string | null;
          amount: bigint;
          currency: string;
          origin: OverviewRefund['origin'];
          status: OverviewRefund['status'];
          requestedAt: Date;
          succeededAt: Date | null;
        }[]
      >`
        SELECT r."id", r."creator_id" AS "creatorId", c."slug", p."name",
               r."payment_id" AS "paymentId",
               ${RECEIPT_OF(Prisma.sql`r."payment_id"`, Prisma.sql`r."creator_id"`)} AS "receiptNumber",
               r."amount", r."currency", r."origin"::text AS "origin", r."status"::text AS "status",
               r."created_at" AS "requestedAt", r."succeeded_at" AS "succeededAt"
          FROM "refunds" r
          JOIN "creators" c ON c."id" = r."creator_id"
          LEFT JOIN "pages" p ON p."creator_id" = r."creator_id"
         ORDER BY r."created_at" DESC, r."id" DESC
         LIMIT ${window.limit} OFFSET ${window.offset}`,
      client.refund.count(),
    ]);
    return {
      items: rows.map(({ amount, currency, ...row }) => ({
        ...row,
        amount: money(amount, currency),
      })),
      total,
    };
  });
}

/** Early fraud warnings of every page, the latest first (F-75, point 4). */
export async function overviewFraudWarnings(
  db: Database,
  access: PlatformAccess,
  window: OverviewWindow,
): Promise<OverviewPage<OverviewFraudWarning>> {
  checkWindow(window);
  return db.withPlatformAccess(access, async (client) => {
    const [rows, total] = await Promise.all([
      client.$queryRaw<
        {
          id: string;
          creatorId: string;
          slug: string;
          name: string | null;
          paymentId: string;
          receiptNumber: string | null;
          fraudType: string;
          actionable: boolean;
          warnedAt: Date;
          amount: bigint;
          currency: string;
          refunded: bigint;
        }[]
      >`
        SELECT w."id", w."creator_id" AS "creatorId", c."slug", p."name",
               w."payment_id" AS "paymentId",
               ${RECEIPT_OF(Prisma.sql`w."payment_id"`, Prisma.sql`w."creator_id"`)} AS "receiptNumber",
               w."fraud_type" AS "fraudType", w."actionable", w."warned_at" AS "warnedAt",
               e."amount", e."currency",
               COALESCE((SELECT sum(r."amount") FROM "refunds" r
                          WHERE r."creator_id" = w."creator_id" AND r."payment_id" = w."payment_id"
                            AND r."status" = 'succeeded'), 0)::bigint AS "refunded"
          FROM "fraud_warnings" w
          JOIN "creators" c ON c."id" = w."creator_id"
          LEFT JOIN "pages" p ON p."creator_id" = w."creator_id"
          JOIN "ledger_entries" e
            ON e."creator_id" = w."creator_id" AND e."transaction_id" = w."payment_id"
           AND e."account" = 'processor_balance'
         ORDER BY w."warned_at" DESC, w."id" DESC
         LIMIT ${window.limit} OFFSET ${window.offset}`,
      client.fraudWarning.count(),
    ]);
    return {
      items: rows.map(({ amount, currency, refunded, ...row }) => ({
        ...row,
        amount: money(amount, currency),
        refunded: money(refunded, currency),
      })),
      total,
    };
  });
}

/**
 * Pages whose payouts are held or whose review is open, with what Aera
 * holds for each (F-75, point 4); held pages first, then by name.
 */
export async function overviewHeld(
  db: Database,
  access: PlatformAccess,
  window: OverviewWindow,
): Promise<OverviewPage<OverviewHeld>> {
  checkWindow(window);
  return db.withPlatformAccess(access, async (client) => {
    const waiting = Prisma.sql`
      (EXISTS (SELECT 1 FROM "payout_holds" h
                WHERE h."creator_id" = c."id" AND h."released_at" IS NULL)
       OR (NOT EXISTS (SELECT 1 FROM "payout_reviews" r WHERE r."creator_id" = c."id")
           AND EXISTS (SELECT 1 FROM "ledger_transactions" b
                        WHERE b."creator_id" = c."id" AND b."kind" = 'payment')))`;
    const [rows, counted] = await Promise.all([
      client.$queryRaw<
        { creatorId: string; slug: string; name: string | null; reviewOpen: boolean }[]
      >`
        SELECT c."id" AS "creatorId", c."slug", p."name",
               NOT EXISTS (SELECT 1 FROM "payout_reviews" r WHERE r."creator_id" = c."id")
                 AS "reviewOpen"
          FROM "creators" c
          LEFT JOIN "pages" p ON p."creator_id" = c."id"
          LEFT JOIN "payout_holds" h ON h."creator_id" = c."id" AND h."released_at" IS NULL
         WHERE ${waiting}
         ORDER BY (h."id" IS NULL) ASC, h."created_at" ASC, c."slug" ASC
         LIMIT ${window.limit} OFFSET ${window.offset}`,
      client.$queryRaw<[{ total: number }]>`
        SELECT count(*)::int AS "total" FROM "creators" c WHERE ${waiting}`,
    ]);
    const ids = rows.map((row) => row.creatorId);
    const [holds, sums] = await Promise.all([
      client.payoutHold.findMany({
        where: { creatorId: { in: ids }, releasedAt: null },
        select: { creatorId: true, reason: true, createdAt: true },
      }),
      client.ledgerEntry.groupBy({
        by: ['creatorId', 'currency'],
        where: { creatorId: { in: ids }, account: 'creator_payable' },
        _sum: { amount: true },
        orderBy: [{ creatorId: 'asc' }, { currency: 'asc' }],
      }),
    ]);
    return {
      items: rows.map((row) => {
        const hold = holds.find((open) => open.creatorId === row.creatorId);
        return {
          ...row,
          hold: hold === undefined ? null : { reason: hold.reason, createdAt: hold.createdAt },
          held: sums
            .filter((sum) => sum.creatorId === row.creatorId)
            .map((sum) => money(-(sum._sum.amount ?? 0n), sum.currency))
            .filter((amount) => amount.amount !== 0n),
        };
      }),
      total: counted[0].total,
    };
  });
}

// ── The platform's figures (A-8; F-75, point 5) ───────────────────────────

export interface PlatformLedgerFigures {
  /** The ledger's lines of the period, summed per kind, account, day and currency. */
  readonly sums: readonly MetricsLineSum[];
  /** Pages with at least one payment booked in the period. */
  readonly activeCreators: number;
}

async function ledgerFiguresWith(
  client: PrismaClient,
  window: MetricsWindow,
  timeZone: string,
): Promise<PlatformLedgerFigures> {
  const { fromAt, toAt } = window;
  if (!(fromAt.getTime() < toAt.getTime())) {
    throw new RangeError('A period ends after it begins');
  }
  const [rows, active] = await Promise.all([
    client.$queryRaw<
      {
        kind: LedgerKind;
        reversedKind: LedgerKind | null;
        account: LedgerAccount;
        currency: string;
        day: string;
        amount: bigint;
      }[]
    >`
      SELECT b."kind"::text AS "kind", rv."kind"::text AS "reversedKind",
             e."account"::text AS "account", e."currency",
             to_char(b."created_at" AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS "day",
             sum(e."amount")::bigint AS "amount"
        FROM "ledger_transactions" b
        JOIN "ledger_entries" e
          ON e."creator_id" = b."creator_id" AND e."transaction_id" = b."id"
        LEFT JOIN "ledger_transactions" rv
          ON rv."creator_id" = b."creator_id" AND rv."id" = b."reverses_id"
       WHERE b."created_at" >= ${fromAt} AND b."created_at" < ${toAt}
         AND e."account" IN ('processor_balance', 'platform_fee')
       GROUP BY 1, 2, 3, 4, 5
       ORDER BY 5, 4, 1, 2, 3`,
    client.$queryRaw<[{ count: number }]>`
      SELECT count(DISTINCT b."creator_id")::int AS "count"
        FROM "ledger_transactions" b
       WHERE b."kind" = 'payment'
         AND b."created_at" >= ${fromAt} AND b."created_at" < ${toAt}`,
  ]);
  return {
    sums: rows.map((row) => ({
      kind: row.kind,
      reversedKind: row.reversedKind,
      account: row.account,
      day: parseCalendarDate(row.day),
      amount: money(row.amount, row.currency),
    })),
    activeCreators: active[0].count,
  };
}

/**
 * The ledger's figures of a period and the one before (F-75, point 5),
 * straight from `ledger_entries`, and the published pages that are not
 * locked. One look, one entry in the audit log.
 */
export async function platformLedgerFigures(
  db: Database,
  access: PlatformAccess,
  input: {
    readonly current: MetricsWindow;
    readonly previous: MetricsWindow;
    readonly timeZone: string;
  },
): Promise<{
  readonly current: PlatformLedgerFigures;
  readonly previous: PlatformLedgerFigures;
  readonly publishedPages: number;
}> {
  return db.withPlatformAccess(access, async (client) => {
    const [current, previous, published] = await Promise.all([
      ledgerFiguresWith(client, input.current, input.timeZone),
      ledgerFiguresWith(client, input.previous, input.timeZone),
      client.page.count({ where: { publishedAt: { not: null }, creator: { lockedAt: null } } }),
    ]);
    return { current, previous, publishedPages: published };
  });
}
