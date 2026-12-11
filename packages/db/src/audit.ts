import type { Prisma, PrismaClient } from './generated/prisma/client.js';

/**
 * The audit log (PRD A-10): who did what to which target, why, and when.
 * Rows can only be added; the database sets the time.
 */

export type AuditActor =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'service'; readonly name: string };

export interface AuditEntryInput {
  readonly actor: AuditActor;
  /** Dotted code, e.g. `platform.unscoped_access` or `feature_flag.set`. */
  readonly action: string;
  readonly target: { readonly type: string; readonly id?: string };
  /** The creator whose data is concerned, if any. */
  readonly creatorId?: string;
  readonly reason: string;
  readonly requestId?: string;
  readonly metadata?: Prisma.InputJsonValue;
}

export interface AuditEntry {
  readonly id: string;
  readonly occurredAt: Date;
}

export class AuditInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditInputError';
  }
}

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const TARGET_TYPE = /^[a-z][a-z0-9_]*$/;
const SERVICE = /^[a-z][a-z0-9_.-]*$/;

/** Checks an entry before it reaches the database (which checks again). */
export function validateAuditEntry(entry: AuditEntryInput): void {
  if (!ACTION.test(entry.action)) throw new AuditInputError(`Invalid action: ${entry.action}`);
  if (!TARGET_TYPE.test(entry.target.type)) {
    throw new AuditInputError(`Invalid target type: ${entry.target.type}`);
  }
  if (entry.reason.trim() === '') throw new AuditInputError('An audit entry needs a reason');
  if (entry.actor.kind === 'service' && !SERVICE.test(entry.actor.name)) {
    throw new AuditInputError(`Invalid service name: ${entry.actor.name}`);
  }
}

type AuditWriter = Pick<PrismaClient, 'auditLog'> | Prisma.TransactionClient;

export async function writeAudit(client: AuditWriter, entry: AuditEntryInput): Promise<AuditEntry> {
  validateAuditEntry(entry);
  const row = await client.auditLog.create({
    data: {
      actorUserId: entry.actor.kind === 'user' ? entry.actor.userId : null,
      actorService: entry.actor.kind === 'service' ? entry.actor.name : null,
      action: entry.action,
      targetType: entry.target.type,
      targetId: entry.target.id ?? null,
      creatorId: entry.creatorId ?? null,
      reason: entry.reason,
      requestId: entry.requestId ?? null,
      ...(entry.metadata === undefined ? {} : { metadata: entry.metadata }),
    },
    select: { id: true, occurredAt: true },
  });
  return row;
}
