import { receiptNumber } from '@aera/domain';
import type { Prisma } from './generated/prisma/client.js';

/**
 * Receipt numbers (F-57): `2026-000123`, counted per year without gaps
 * across the platform, for orders (section 19) and paid membership invoices
 * (section 20) alike.
 */

/**
 * Takes the next number of the year. The counter row stays locked until the
 * transaction ends: numbers go out one by one, and a rolled back
 * transaction gives its number back.
 */
export async function takeReceiptNumber(
  tx: Pick<Prisma.TransactionClient, 'receiptCounter'>,
  year: number,
): Promise<string> {
  const counter = await tx.receiptCounter.upsert({
    where: { year },
    create: { year, last: 1 },
    update: { last: { increment: 1 } },
    select: { last: true },
  });
  return receiptNumber(year, counter.last);
}

/** Another call numbered the same row meanwhile; the transaction is undone and tried again. */
export class ReceiptRace extends Error {
  constructor() {
    super('The row was numbered by another call');
    this.name = 'ReceiptRace';
  }
}

/**
 * Runs `assignOnce` and, if another call numbered the row first, once more:
 * the second try finds the number the other call gave.
 */
export async function withReceiptRetry<T>(assignOnce: () => Promise<T>): Promise<T> {
  try {
    return await assignOnce();
  } catch (error) {
    if (error instanceof ReceiptRace) return assignOnce();
    throw error;
  }
}
