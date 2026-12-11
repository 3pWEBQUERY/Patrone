import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  allocate,
  buildJournal,
  buildReversal,
  JournalError,
  money,
  type Journal,
} from '@aera/domain';
import { DbRuleViolation, isUniqueViolation, translateDbError } from '../src/errors.js';
import {
  accountBalances,
  LedgerError,
  loadJournal,
  postJournal,
  reverseJournal,
} from '../src/ledger.js';
import { createCreator, someUuid, useDatabase } from './helpers.js';

const ctx = useDatabase();
const at = new Date('2026-12-11T09:30:00.000Z');

function payment(creatorId: string, key: string, gross = 1000): Journal {
  const fee = Math.round(gross * 0.05);
  return buildJournal({
    kind: 'payment',
    creatorId,
    idempotencyKey: key,
    occurredAt: at,
    lines: [
      { account: 'processor_balance', amount: money(gross, 'CHF') },
      { account: 'platform_fee', amount: money(-fee, 'CHF') },
      { account: 'creator_payable', amount: money(fee - gross, 'CHF') },
    ],
  });
}

describe('postJournal', () => {
  it('books a journal with all its lines in order', async () => {
    const { creator } = await createCreator(ctx.client);
    const result = await postJournal(ctx.db, payment(creator.id, 'stripe:evt_100'));
    expect(result.status).toBe('posted');
    expect(result.journal.lines.map((line) => [line.account, line.amount.amount])).toEqual([
      ['processor_balance', 1000n],
      ['platform_fee', -50n],
      ['creator_payable', -950n],
    ]);
    const loaded = await loadJournal(ctx.db.forCreator(creator.id), result.journal.id);
    expect(loaded).toEqual(result.journal);
  });

  it('books nothing the second time a webhook delivers the same event (criterion 10)', async () => {
    const { creator } = await createCreator(ctx.client);
    const first = await postJournal(ctx.db, payment(creator.id, 'stripe:evt_200'));
    const second = await postJournal(ctx.db, payment(creator.id, 'stripe:evt_200'));
    expect(second).toEqual({ status: 'duplicate', journal: first.journal });
    expect(await ctx.client.ledgerTransaction.count({ where: { creatorId: creator.id } })).toBe(1);
  });

  it('books once when the same event arrives in parallel', async () => {
    const { creator } = await createCreator(ctx.client);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => postJournal(ctx.db, payment(creator.id, 'stripe:evt_300'))),
    );
    expect(results.filter((result) => result.status === 'posted')).toHaveLength(1);
    expect(new Set(results.map((result) => result.journal.id)).size).toBe(1);
    expect(await ctx.client.ledgerEntry.count({ where: { creatorId: creator.id } })).toBe(3);
  });

  it('refuses a different booking under a key that is already used', async () => {
    const { creator } = await createCreator(ctx.client);
    await postJournal(ctx.db, payment(creator.id, 'stripe:evt_400'));
    await expect(
      postJournal(ctx.db, payment(creator.id, 'stripe:evt_400', 2000)),
    ).rejects.toMatchObject({
      code: 'idempotency_conflict',
    });
    const { creator: other } = await createCreator(ctx.client);
    await expect(postJournal(ctx.db, payment(other.id, 'stripe:evt_400'))).rejects.toBeInstanceOf(
      LedgerError,
    );
  });

  it('refuses unbalanced journals before they reach the database', async () => {
    const { creator } = await createCreator(ctx.client);
    const broken = {
      ...payment(creator.id, 'test:broken'),
      lines: [
        { account: 'processor_balance' as const, amount: money(1000, 'CHF') },
        { account: 'creator_payable' as const, amount: money(-999, 'CHF') },
      ],
    };
    await expect(postJournal(ctx.db, broken)).rejects.toBeInstanceOf(JournalError);
  });

  it('keeps one creator’s bookings out of another creator’s reach', async () => {
    const { creator } = await createCreator(ctx.client);
    const { creator: other } = await createCreator(ctx.client);
    const posted = await postJournal(ctx.db, payment(creator.id, 'test:tenant'));
    expect(await loadJournal(ctx.db.forCreator(other.id), posted.journal.id)).toBeNull();
    await expect(
      reverseJournal(ctx.db, {
        creatorId: other.id,
        journalId: posted.journal.id,
        idempotencyKey: 'test:tenant:reversal',
        occurredAt: at,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('reverseJournal', () => {
  it('books the mirror image once and links it to the original', async () => {
    const { creator } = await createCreator(ctx.client);
    const posted = await postJournal(ctx.db, payment(creator.id, 'test:rev:1'));
    const input = {
      creatorId: creator.id,
      journalId: posted.journal.id,
      idempotencyKey: 'test:rev:1:reversal',
      occurredAt: at,
    };
    const reversal = await reverseJournal(ctx.db, input);
    expect(reversal.status).toBe('posted');
    expect(reversal.journal.reversesId).toBe(posted.journal.id);
    expect(reversal.journal.lines.map((line) => line.amount.amount)).toEqual([-1000n, 50n, 950n]);

    // The same reversal again is a duplicate; a second, different one is refused.
    expect((await reverseJournal(ctx.db, input)).status).toBe('duplicate');
    await expect(
      reverseJournal(ctx.db, { ...input, idempotencyKey: 'test:rev:1:again' }),
    ).rejects.toMatchObject({ code: 'already_reversed' });

    const balances = await accountBalances(ctx.db.forCreator(creator.id));
    expect(balances.every((entry) => entry.balance === 0n)).toBe(true);
  });
});

describe('database errors', () => {
  it('turns refusals by the database rules into DbRuleViolation', async () => {
    const { creator } = await createCreator(ctx.client);
    const posted = await postJournal(ctx.db, payment(creator.id, 'test:rule'));
    const error = await ctx.client.ledgerEntry
      .updateMany({ where: { transactionId: posted.journal.id }, data: { amount: 1n } })
      .catch((caught: unknown) => translateDbError(caught));
    expect(error).toBeInstanceOf(DbRuleViolation);
    expect(error).toMatchObject({ rule: 'appendOnly', sqlState: 'AE001' });
    expect(translateDbError(new Error('other'))).toBeInstanceOf(Error);
    expect(isUniqueViolation(new Error('other'), 'any_index')).toBe(false);
  });

  it('passes on other database errors unchanged', async () => {
    const { creator } = await createCreator(ctx.client);
    const posted = await postJournal(ctx.db, payment(creator.id, 'test:fk'));
    const orphan = {
      ...buildReversal(
        { ...posted.journal },
        { idempotencyKey: 'test:fk:reversal', occurredAt: at },
      ),
      reversesId: someUuid(),
    };
    await expect(postJournal(ctx.db, orphan)).rejects.toMatchObject({ code: 'P2003' });
  });
});

describe('ledger invariants (property)', () => {
  it('every creator’s ledger adds up to zero per currency after any sequence of bookings and reversals', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    let run = 0;

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            gross: fc.integer({ min: 1, max: 1_000_000 }),
            weights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 3 }),
            currency: fc.constantFrom('CHF', 'EUR', 'USD'),
            reverse: fc.boolean(),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        async (bookings) => {
          run += 1;
          for (const [index, booking] of bookings.entries()) {
            const [fee, ...shares] = allocate(
              money(booking.gross, booking.currency),
              booking.weights,
            );
            const journal = buildJournal({
              kind: 'payment',
              creatorId: creator.id,
              idempotencyKey: `prop:${run}:${index}:${someUuid()}`,
              occurredAt: at,
              lines: [
                { account: 'processor_balance', amount: money(booking.gross, booking.currency) },
                ...[fee, ...shares]
                  .filter((part) => part !== undefined && part.amount !== 0n)
                  .map((part, position) => ({
                    account:
                      position === 0 ? ('platform_fee' as const) : ('creator_payable' as const),
                    amount: money(-(part?.amount ?? 0n), booking.currency),
                  })),
              ],
            });
            const posted = await postJournal(ctx.db, journal);
            if (booking.reverse) {
              await reverseJournal(ctx.db, {
                creatorId: creator.id,
                journalId: posted.journal.id,
                idempotencyKey: `${journal.idempotencyKey}:reversal`,
                occurredAt: at,
              });
            }
          }
          const totals = new Map<string, bigint>();
          for (const entry of await accountBalances(tenant)) {
            totals.set(entry.currency, (totals.get(entry.currency) ?? 0n) + entry.balance);
          }
          return [...totals.values()].every((total) => total === 0n);
        },
      ),
      { numRuns: 15 },
    );
  });
});
