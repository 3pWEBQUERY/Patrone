import type { PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import { translateDbError } from './errors.js';
import type {
  ContentTargetType,
  LockInput,
  LockRef,
  LockResult,
  LockTargetType,
  TargetState,
} from './moderation.js';

/**
 * Appeals against locks (F-49, point 5). A lock opens one; the person
 * concerned gets its key by e-mail, because a locked account cannot sign
 * in. They file it once, while the lock holds and before it expires.
 * Another person of the moderation than the one who locked decides it:
 * granting lifts the lock (an unlock grants it in its transaction),
 * rejecting keeps it. Neither the key nor the text of an appeal changes
 * afterwards (migration widerspruch).
 */

export interface AppealView {
  readonly id: string;
  readonly target: LockRef;
  /** The page's name, the post's title, …; null for an account or once gone. */
  readonly targetName: string | null;
  readonly lockReason: string;
  readonly lockedAt: Date;
  readonly expiresAt: Date;
  /** The lock this appeal answers still holds. */
  readonly lockHolds: boolean;
  readonly text: string | null;
  readonly filedAt: Date | null;
  readonly outcome: 'granted' | 'rejected' | null;
  readonly decidedAt: Date | null;
  readonly decisionReason: string | null;
}

export interface AppealQueueItem extends AppealView {
  readonly creatorSlug: string | null;
  readonly pageName: string | null;
  readonly lockedBy: { readonly id: string; readonly email: string };
  readonly decidedBy: { readonly id: string; readonly email: string } | null;
}

export type FileAppealResult =
  | { readonly status: 'filed'; readonly appeal: AppealView }
  | { readonly status: 'not_found' }
  /** Filed already, expired, or the lock no longer holds. */
  | { readonly status: 'closed' };

export interface DecideAppealInput {
  readonly appealId: string;
  readonly outcome: 'granted' | 'rejected';
  /** Checked by the domain rules before; sent to the person concerned. */
  readonly reason: string;
  readonly actorUserId: string;
  readonly now: Date;
  readonly requestId?: string;
}

export type DecideAppealResult =
  | {
      readonly status: 'done';
      readonly target: LockRef;
      /** Whether the decision lifted the lock (a granted appeal whose lock still held). */
      readonly unlocked: boolean;
    }
  /** Unknown, or not filed yet. */
  | { readonly status: 'not_found' }
  | { readonly status: 'decided' }
  /** The person who locked cannot decide the appeal against it. */
  | { readonly status: 'same_person' };

export interface Appeals {
  byToken(tokenHash: Uint8Array): Promise<AppealView | null>;
  file(input: { tokenHash: Uint8Array; text: string; now: Date }): Promise<FileAppealResult>;
  /** Filed and open, oldest first; or decided, newest first. */
  queue(input: {
    status: 'open' | 'decided';
    limit: number;
    offset: number;
  }): Promise<{ items: AppealQueueItem[]; total: number }>;
  decide(input: DecideAppealInput): Promise<DecideAppealResult>;
}

/** What the moderation module lends the appeals. */
export interface AppealHelpers {
  readonly titlesOf: (
    items: readonly { creatorId: string; targetType: ContentTargetType; targetId: string }[],
  ) => Promise<{
    title: (item: {
      creatorId: string;
      targetType: ContentTargetType;
      targetId: string;
    }) => string | null;
    pages: Map<string, { slug: string; name: string | null }>;
  }>;
  readonly stateOf: (target: LockRef) => Promise<TargetState>;
  readonly unlock: (input: LockInput) => Promise<LockResult>;
}

const APPEAL_FIELDS = {
  id: true,
  expiresAt: true,
  text: true,
  filedAt: true,
  outcome: true,
  decidedAt: true,
  decisionReason: true,
  action: {
    select: {
      id: true,
      targetType: true,
      targetId: true,
      creatorId: true,
      reason: true,
      createdAt: true,
      actor: { select: { id: true, email: true } },
    },
  },
  decider: { select: { id: true, email: true } },
} as const;

interface AppealRow {
  id: string;
  expiresAt: Date;
  text: string | null;
  filedAt: Date | null;
  outcome: 'granted' | 'rejected' | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  action: {
    id: string;
    targetType: LockTargetType;
    targetId: string;
    creatorId: string | null;
    reason: string;
    createdAt: Date;
    actor: { id: string; email: string };
  };
  decider: { id: string; email: string } | null;
}

function targetOf(action: AppealRow['action']): LockRef {
  return action.targetType === 'user'
    ? { type: 'user', id: action.targetId }
    : { type: action.targetType, creatorId: action.creatorId as string, id: action.targetId };
}

export function createAppeals(client: PrismaClient, helpers: AppealHelpers): Appeals {
  /** Whether the lock of this action is the one that holds on its target now. */
  async function lockHolds(row: AppealRow): Promise<boolean> {
    const target = targetOf(row.action);
    const [state, last] = await Promise.all([
      helpers.stateOf(target),
      client.moderationAction.findFirst({
        where: {
          kind: { in: ['lock', 'unlock'] },
          targetType: row.action.targetType,
          targetId: row.action.targetId,
          ...(row.action.creatorId === null ? {} : { creatorId: row.action.creatorId }),
        },
        select: { id: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return state.exists && state.lockedAt !== null && last?.id === row.action.id;
  }

  async function toItems(rows: readonly AppealRow[]): Promise<AppealQueueItem[]> {
    const content = rows.flatMap((row) =>
      row.action.targetType === 'user'
        ? []
        : [
            {
              creatorId: row.action.creatorId as string,
              targetType: row.action.targetType,
              targetId: row.action.targetId,
            },
          ],
    );
    const [{ title, pages }, holds] = await Promise.all([
      helpers.titlesOf(content),
      Promise.all(rows.map(lockHolds)),
    ]);
    return rows.map((row, index) => {
      const target = targetOf(row.action);
      const page = target.type === 'user' ? undefined : pages.get(target.creatorId);
      return {
        id: row.id,
        target,
        targetName:
          target.type === 'user'
            ? null
            : title({ creatorId: target.creatorId, targetType: target.type, targetId: target.id }),
        lockReason: row.action.reason,
        lockedAt: row.action.createdAt,
        expiresAt: row.expiresAt,
        lockHolds: holds[index] as boolean,
        text: row.text,
        filedAt: row.filedAt,
        outcome: row.outcome,
        decidedAt: row.decidedAt,
        decisionReason: row.decisionReason,
        creatorSlug: page?.slug ?? null,
        pageName: page?.name ?? null,
        lockedBy: row.action.actor,
        decidedBy: row.decider,
      };
    });
  }

  /** What the person concerned sees: no names of the moderation. */
  function toView(item: AppealQueueItem): AppealView {
    return {
      id: item.id,
      target: item.target,
      targetName: item.targetName,
      lockReason: item.lockReason,
      lockedAt: item.lockedAt,
      expiresAt: item.expiresAt,
      lockHolds: item.lockHolds,
      text: item.text,
      filedAt: item.filedAt,
      outcome: item.outcome,
      decidedAt: item.decidedAt,
      decisionReason: item.decisionReason,
    };
  }

  async function byToken(tokenHash: Uint8Array): Promise<AppealView | null> {
    const row = await client.moderationAppeal.findUnique({
      where: { tokenHash: Uint8Array.from(tokenHash) },
      select: APPEAL_FIELDS,
    });
    if (row === null) return null;
    const [item] = await toItems([row]);
    return toView(item as AppealQueueItem);
  }

  return {
    byToken,

    async file({ tokenHash, text, now }) {
      const appeal = await byToken(tokenHash);
      if (appeal === null) return { status: 'not_found' };
      if (
        appeal.filedAt !== null ||
        !appeal.lockHolds ||
        now.getTime() >= appeal.expiresAt.getTime()
      ) {
        return { status: 'closed' };
      }
      try {
        // Filed once: a second filing at the same time finds it filed.
        const filed = await client.moderationAppeal.updateMany({
          where: { id: appeal.id, filedAt: null },
          data: { text, filedAt: now },
        });
        if (filed.count === 0) return { status: 'closed' };
      } catch (error) {
        throw translateDbError(error);
      }
      return { status: 'filed', appeal: { ...appeal, text, filedAt: now } };
    },

    async queue({ status, limit, offset }) {
      const where =
        status === 'open'
          ? { filedAt: { not: null }, decidedAt: null }
          : { decidedAt: { not: null } };
      const [rows, total] = await Promise.all([
        client.moderationAppeal.findMany({
          where,
          select: APPEAL_FIELDS,
          orderBy:
            status === 'open'
              ? [{ filedAt: 'asc' }, { id: 'asc' }]
              : [{ decidedAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: offset,
        }),
        client.moderationAppeal.count({ where }),
      ]);
      return { items: await toItems(rows), total };
    },

    async decide({ appealId, outcome, reason, actorUserId, now, requestId }) {
      const row = await client.moderationAppeal.findUnique({
        where: { id: appealId },
        select: APPEAL_FIELDS,
      });
      if (row === null || row.filedAt === null) return { status: 'not_found' };
      if (row.decidedAt !== null) return { status: 'decided' };
      if (row.action.actor.id === actorUserId) return { status: 'same_person' };
      const target = targetOf(row.action);
      const audit = {
        actor: { kind: 'user' as const, userId: actorUserId },
        target: { type: target.type, id: target.id },
        ...(target.type === 'user' ? {} : { creatorId: target.creatorId }),
        reason,
        ...(requestId === undefined ? {} : { requestId }),
      };
      try {
        if (outcome === 'granted' && (await lockHolds(row))) {
          // The unlock grants the appeal in its own transaction.
          const result = await helpers.unlock({
            target,
            reason,
            actorUserId,
            now,
            ...(requestId === undefined ? {} : { requestId }),
          });
          if (result.status === 'done' && result.grantedAppeals > 0) {
            return { status: 'done', target, unlocked: true };
          }
        }
        // Rejected, or granted while the lock no longer holds: the decision alone.
        return await client.$transaction(async (tx) => {
          const decided = await tx.moderationAppeal.updateMany({
            where: { id: appealId, decidedAt: null },
            data: { outcome, decidedAt: now, decidedBy: actorUserId, decisionReason: reason },
          });
          if (decided.count === 0) return { status: 'decided' } as const;
          await writeAudit(tx, {
            ...audit,
            action: `moderation.appeal_${outcome}`,
            metadata: { appealId, actionId: row.action.id },
          });
          return { status: 'done', target, unlocked: false } as const;
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },
  };
}
