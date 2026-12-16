import { payoutAccountState } from '@aera/domain';
import { writeAudit } from './audit.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { translateDbError } from './errors.js';
import { ACCOUNT_SELECT, payoutAccountFacts } from './payments.js';
import type { TenantDb } from './tenant.js';

/**
 * Two ways on after a payout account (F-53):
 *
 * - The person with parental responsibility gets a link by e-mail and sets
 *   up the account on their own device (point 1). The link names the
 *   consent it rests on; it stops working when it runs out, when a newer
 *   link replaces it, and when that consent no longer counts.
 * - The payment provider rejected an account: an admin may allow a new one
 *   after looking at the case, with the reason in the audit log (point 4).
 */

export interface PayoutSetupLinkRow {
  readonly id: string;
  readonly consentId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

const LINK = { id: true, consentId: true, createdAt: true, expiresAt: true } as const;

/** Sends a new link: the open one before it stops working. */
export async function openPayoutSetupLink(
  tenant: TenantDb,
  input: {
    readonly consentId: string;
    readonly tokenHash: Uint8Array;
    readonly at: Date;
    readonly expiresAt: Date;
  },
): Promise<PayoutSetupLinkRow> {
  try {
    return await tenant.transaction(async (tx) => {
      await tx.payoutSetupLink.updateMany({
        where: { replacedAt: null },
        data: { replacedAt: input.at },
      });
      return tx.payoutSetupLink.create({
        data: {
          creatorId: tenant.creatorId,
          consentId: input.consentId,
          tokenHash: new Uint8Array(input.tokenHash),
          createdAt: input.at,
          expiresAt: input.expiresAt,
        },
        select: LINK,
      });
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** The link sent last, unless a newer one replaced it or it was taken back. */
export async function openPayoutSetupLinkOf(tenant: TenantDb): Promise<PayoutSetupLinkRow | null> {
  return tenant.payoutSetupLink.findFirst({ where: { replacedAt: null }, select: LINK });
}

/** Takes the open link back: its e-mail did not go out. */
export async function dropPayoutSetupLink(tenant: TenantDb, id: string, at: Date): Promise<void> {
  await tenant.payoutSetupLink.updateMany({
    where: { id, replacedAt: null },
    data: { replacedAt: at },
  });
}

/** What the page behind a link needs to know. */
export interface PayoutSetupLinkView {
  readonly id: string;
  readonly creatorId: string;
  readonly consentId: string;
  readonly expiresAt: Date;
  /** A newer link replaced it. */
  readonly replaced: boolean;
  readonly consent: {
    readonly status: 'requested' | 'given' | 'revoked';
    /** The creator named another person since. */
    readonly replaced: boolean;
    readonly guardianName: string;
    /** The creator under 18 who asked for the consent. */
    readonly userId: string;
  };
  readonly pageName: string;
}

export type AllowNewAccountResult = 'allowed' | 'already' | 'not_rejected' | 'not_found';

export interface PayoutSetup {
  /** The link behind a token, if there is one; whether it counts, the caller decides. */
  linkByToken(tokenHash: Uint8Array): Promise<PayoutSetupLinkView | null>;
  /**
   * An admin allows a new account after the provider rejected the current
   * one or the one in the making (F-53, point 4). `already` when it was
   * allowed before; `not_rejected` when no account is rejected.
   */
  allowNewAccount(input: {
    readonly creatorId: string;
    readonly actorUserId: string;
    readonly reason: string;
    readonly at: Date;
    readonly requestId?: string;
  }): Promise<AllowNewAccountResult>;
}

export function createPayoutSetup(client: PrismaClient): PayoutSetup {
  return {
    async linkByToken(tokenHash) {
      const row = await client.payoutSetupLink.findUnique({
        where: { tokenHash: new Uint8Array(tokenHash) },
        select: {
          id: true,
          creatorId: true,
          consentId: true,
          expiresAt: true,
          replacedAt: true,
          consent: {
            select: { status: true, replacedAt: true, guardianName: true, userId: true },
          },
          creator: { select: { page: { select: { name: true } } } },
        },
      });
      if (row === null) return null;
      return {
        id: row.id,
        creatorId: row.creatorId,
        consentId: row.consentId,
        expiresAt: row.expiresAt,
        replaced: row.replacedAt !== null,
        consent: {
          status: row.consent.status,
          replaced: row.consent.replacedAt !== null,
          guardianName: row.consent.guardianName,
          userId: row.consent.userId,
        },
        pageName: row.creator.page?.name ?? '',
      };
    },

    allowNewAccount: ({ creatorId, actorUserId, reason, at, requestId }) =>
      client.$transaction(async (tx): Promise<AllowNewAccountResult> => {
        const creator = await tx.creator.findUnique({
          where: { id: creatorId },
          select: {
            payoutAccounts: { where: { creatorId, replacedAt: null }, select: ACCOUNT_SELECT },
          },
        });
        if (creator === null) return 'not_found';
        const rejected = creator.payoutAccounts.filter(
          (row) => payoutAccountState(payoutAccountFacts(row)) === 'rejected',
        );
        if (rejected.length === 0) return 'not_rejected';
        const open = rejected.filter((row) => row.newAccountAllowedAt === null);
        if (open.length === 0) return 'already';
        const { count } = await tx.payoutAccount.updateMany({
          where: { id: { in: open.map((row) => row.id) }, creatorId, newAccountAllowedAt: null },
          data: { newAccountAllowedAt: at, newAccountAllowedBy: actorUserId },
        });
        // A second admin at the same moment.
        if (count === 0) return 'already';
        await writeAudit(tx, {
          actor: { kind: 'user', userId: actorUserId },
          action: 'payout.new_account_allowed',
          target: { type: 'creator', id: creatorId },
          creatorId,
          reason,
          ...(requestId === undefined ? {} : { requestId }),
          metadata: { accounts: open.map((row) => row.id) },
        });
        return 'allowed';
      }),
  };
}
