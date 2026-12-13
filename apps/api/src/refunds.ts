import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import type { RefundRow } from '@aera/db';
import type { ApiConfig } from '@aera/config';
import { ApiError } from './errors.js';
import { creditNoteText, renderCreditNote, type CreditNoteContent } from './receipt.js';

/**
 * Refunds as the fan who paid sees them (section 22, F-57): under a purchase
 * in the library and under a paid invoice of a membership, each with its
 * credit note once numbered. Only refunds that went through are shown.
 */

export const fanRefundView = z.object({
  id: z.string(),
  /** Minor units, positive. */
  amount: z.number().int(),
  currency: z.string(),
  refundedAt: z.date(),
  /** Whether it gave back all that was left of the payment. */
  full: z.boolean(),
  /** For …/refunds/:refundId/credit-note once numbered; numbering follows the refund shortly. */
  creditNoteNumber: z.string().nullable(),
});

export type FanRefund = z.infer<typeof fanRefundView>;

/** The refunds of one payment that went through, oldest first. */
export function fanRefundsOf(rows: readonly RefundRow[] | undefined): FanRefund[] {
  return (rows ?? []).flatMap((row) =>
    row.status !== 'succeeded' || row.succeededAt === null
      ? []
      : [
          {
            id: row.id,
            amount: Number(row.amount),
            currency: row.currency,
            refundedAt: row.succeededAt,
            full: row.full === true,
            creditNoteNumber: row.creditNoteNumber,
          },
        ],
  );
}

/** Whether the refunds gave the whole payment back: the last one took the rest. */
export function refundedInFull(refunds: readonly FanRefund[]): boolean {
  return refunds.some((refund) => refund.full);
}

/** The refund that has a credit note to show: one that went through and is numbered. */
export function creditedRefund(
  rows: readonly RefundRow[] | undefined,
  refundId: string,
): (RefundRow & { readonly creditNoteNumber: string; readonly succeededAt: Date }) | null {
  const row = rows?.find((candidate) => candidate.id === refundId);
  if (row?.status !== 'succeeded' || row.succeededAt === null || row.creditNoteNumber === null) {
    return null;
  }
  return { ...row, creditNoteNumber: row.creditNoteNumber, succeededAt: row.succeededAt };
}

/** The issuer of receipts and credit notes; 503 while none is configured. */
export function documentIssuer(config: ApiConfig): CreditNoteContent['issuer'] {
  const issuer = config.checkout.receiptIssuer;
  if (issuer.name === null) {
    throw new ApiError(503, 'receipts_unavailable', 'No issuer of receipts is configured');
  }
  return { ...issuer, name: issuer.name };
}

/** Sends the credit note as a PDF download. */
export async function sendCreditNote(
  reply: FastifyReply,
  content: CreditNoteContent,
): Promise<FastifyReply> {
  const pdf = await renderCreditNote(content);
  return reply
    .header('content-type', 'application/pdf')
    .header('content-disposition', `attachment; filename="${creditNoteText(content).fileName}"`)
    .send(pdf);
}
