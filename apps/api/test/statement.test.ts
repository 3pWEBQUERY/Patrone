import { describe, expect, it } from 'vitest';
import type { BookingQuery, IncomeBooking, PeriodTotal } from '@aera/db';
import { money, monthBounds, type RevenueKind } from '@aera/domain';
import {
  STATEMENT_PAGE,
  renderStatement,
  statementData,
  statementText,
  type StatementContent,
} from '../src/statement.js';

const TZ = 'Europe/Zurich';
const NOVEMBER = { year: 2026, month: 11, day: 1 };
let sequence = 0;

/** An income booking of November 2026 with a fan, as the ledger gives it. */
function booking(
  overrides: Partial<IncomeBooking> & {
    readonly amounts?: readonly [gross: number, tax: number, fee: number, platform: number];
  } = {},
): IncomeBooking {
  const { amounts = [1500, 0, 30, 20], ...rest } = overrides;
  const [gross, tax, fee, platform] = amounts;
  const id = `00000000-0000-4000-8000-${(sequence++).toString().padStart(12, '0')}`;
  return {
    id,
    kind: 'payment',
    reverses: null,
    disputeFee: false,
    bookedAt: new Date('2026-11-03T09:00:00Z'),
    occurredAt: new Date('2026-11-03T09:00:00Z'),
    figures: {
      gross: money(gross, 'CHF'),
      tax: money(tax, 'CHF'),
      paymentFee: money(fee, 'CHF'),
      platformFee: money(platform, 'CHF'),
      net: money(gross - tax - fee - platform, 'CHF'),
    },
    paymentId: id,
    revenueKind: 'post',
    subject: 'Studio-Session',
    postId: null,
    fan: { email: 'fan@example.test', deleted: false },
    documentNumber: '2026-000123',
    paymentMethod: 'card',
    providerReference: 'pi_test_1',
    tipMessage: 'Danke für alles',
    recovered: false,
    refunded: null,
    dispute: null,
    ...rest,
  };
}

const gross = (values: Partial<Record<RevenueKind, bigint>>) => ({
  membership: 0n,
  post: 0n,
  product: 0n,
  tip: 0n,
  message: 0n,
  attachment: 0n,
  ...values,
});

const chf: PeriodTotal = {
  currency: 'CHF',
  payments: 3,
  gross: gross({ membership: 1000n, post: 1500n, tip: 500n }),
  refunded: -500n,
  disputed: -1500n,
  tax: 77n,
  paymentFees: 1590n,
  platformFees: 60n,
  // 3000 − 500 − 1500 − 77 − 1590 − 60
  net: -727n,
  transferred: 1200n,
};

const content: StatementContent = {
  locale: 'de-CH',
  issuer: {
    name: 'Aera (lokal)',
    address: ['Musterweg 1', '8000 Zürich'],
    vatId: 'CHE-123.456.789 MWST',
  },
  pageName: 'Mara Lindqvist',
  month: NOVEMBER,
  timeZone: TZ,
  readyAt: new Date('2026-12-01T05:00:00Z'),
  totals: [chf],
  bookings: [
    booking({ amounts: [1500, 0, 30, 20] }),
    booking({
      kind: 'refund',
      documentNumber: '2026-000140',
      amounts: [-500, 0, 0, 0],
      // Booked at 23:30 on 30 November in Zurich: still November there.
      bookedAt: new Date('2026-11-30T22:30:00Z'),
    }),
    booking({ kind: 'dispute', documentNumber: null, amounts: [-1500, 0, 0, 0] }),
    booking({ kind: 'dispute', disputeFee: true, documentNumber: null, amounts: [0, 0, 1500, 0] }),
    booking({ kind: 'reversal', reverses: 'refund', documentNumber: null, amounts: [0, 0, 0, 0] }),
    booking({ kind: 'reversal', reverses: 'dispute', documentNumber: null, amounts: [0, 0, 0, 0] }),
    booking({
      kind: 'reversal',
      reverses: 'dispute',
      disputeFee: true,
      documentNumber: null,
      amounts: [0, 0, 0, 0],
    }),
    booking({ revenueKind: 'membership', subject: 'Studio-Pass', amounts: [1000, 77, 30, 20] }),
    booking({ revenueKind: 'tip', subject: null, amounts: [500, 0, 0, 0] }),
  ],
};

describe('the words of a monthly statement (F-71)', () => {
  it('sums each currency up to the share and lists every booking without a fan', () => {
    const text = statementText(content);
    expect(text).toMatchObject({
      title: 'Abrechnung',
      subtitle: 'November 2026',
      issuer: ['Aera (lokal)', 'Musterweg 1', '8000 Zürich', 'MWST-Nr. CHE-123.456.789 MWST'],
      facts: [
        ['Seite', 'Mara Lindqvist'],
        ['Zeitraum', '1.–30. November 2026'],
        ['Bereit seit', '1. Dezember 2026'],
      ],
      bookingsHeading: 'Alle Buchungen des Monats',
      columns: ['Datum', 'Beleg', 'Art', 'Brutto', 'Steuer und Gebühren', 'Anteil'],
      none: null,
      notes: [
        'Jede Buchung zählt an dem Tag, an dem Aera sie gebucht hat, in Zürcher Zeit.',
        'Die Auszahlungen von deinem Stripe-Konto auf die Bank findest du im Studio unter «Einnahmen».',
        'Diese Abrechnung ist keine Rechnung im Sinne der Mehrwertsteuer.',
      ],
      fileName: 'Abrechnung-2026-11.pdf',
    });
    expect(text.summaries).toEqual([
      {
        heading: 'In CHF',
        lines: [
          { label: '3 Zahlungen', amount: 'CHF 30.00', level: 'item' },
          { label: 'Mitgliedschaften', amount: 'CHF 10.00', level: 'part' },
          { label: 'Beiträge', amount: 'CHF 15.00', level: 'part' },
          { label: 'Trinkgeld', amount: 'CHF 5.00', level: 'part' },
          { label: 'Erstattungen', amount: 'CHF-5.00', level: 'item' },
          { label: 'Rückbuchungen', amount: 'CHF-15.00', level: 'item' },
          { label: 'Steuer', amount: 'CHF-0.77', level: 'item' },
          { label: 'Zahlungsgebühren', amount: 'CHF-15.90', level: 'item' },
          { label: 'Plattformgebühr', amount: 'CHF-0.60', level: 'item' },
          { label: 'Dein Anteil', amount: 'CHF-7.27', level: 'total' },
          { label: 'Überwiesen auf dein Stripe-Konto', amount: 'CHF 12.00', level: 'after' },
        ],
      },
    ]);
    expect(text.rows).toEqual([
      ['03.11.2026', '2026-000123', 'Zahlung · Beitrag', 'CHF 15.00', 'CHF-0.50', 'CHF 14.50'],
      ['30.11.2026', '2026-000140', 'Erstattung · Beitrag', 'CHF-5.00', 'CHF 0.00', 'CHF-5.00'],
      ['03.11.2026', '–', 'Rückbuchung · Beitrag', 'CHF-15.00', 'CHF 0.00', 'CHF-15.00'],
      ['03.11.2026', '–', 'Gebühr für Rückbuchung · Beitrag', 'CHF 0.00', 'CHF-15.00', 'CHF-15.00'],
      [
        '03.11.2026',
        '–',
        'Erstattung zurückgenommen · Beitrag',
        'CHF 0.00',
        'CHF 0.00',
        'CHF 0.00',
      ],
      [
        '03.11.2026',
        '–',
        'Rückbuchung zurückgenommen · Beitrag',
        'CHF 0.00',
        'CHF 0.00',
        'CHF 0.00',
      ],
      [
        '03.11.2026',
        '–',
        'Gebühr für Rückbuchung zurückgenommen · Beitrag',
        'CHF 0.00',
        'CHF 0.00',
        'CHF 0.00',
      ],
      [
        '03.11.2026',
        '2026-000123',
        'Zahlung · Mitgliedschaft',
        'CHF 10.00',
        'CHF-1.27',
        'CHF 8.73',
      ],
      ['03.11.2026', '2026-000123', 'Zahlung · Trinkgeld', 'CHF 5.00', 'CHF 0.00', 'CHF 5.00'],
    ]);
    // Neither the fan's address nor a tip's message is on it.
    const everything = JSON.stringify(text);
    expect(everything).not.toContain('fan@example.test');
    expect(everything).not.toContain('Danke');
  });

  it('speaks English, sums every currency apart, and says when there is nothing', () => {
    const eur: PeriodTotal = {
      ...chf,
      currency: 'EUR',
      payments: 1,
      gross: gross({ product: 2900n }),
      refunded: 0n,
      disputed: 0n,
      tax: 0n,
      paymentFees: 30n,
      platformFees: 20n,
      net: 2850n,
      transferred: 0n,
    };
    const text = statementText({
      ...content,
      locale: 'en',
      issuer: { name: 'Aera', address: [], vatId: null },
      totals: [chf, eur],
      bookings: [],
    });
    expect(text.subtitle).toBe('November 2026');
    expect(text.issuer).toEqual(['Aera']);
    expect(text.facts).toEqual([
      ['Page', 'Mara Lindqvist'],
      ['Period', 'November 1 – 30, 2026'],
      ['Ready since', 'December 1, 2026'],
    ]);
    expect(text.summaries.map((summary) => summary.heading)).toEqual(['In CHF', 'In EUR']);
    expect(text.summaries[1]?.lines).toEqual([
      { label: '1 payment', amount: '€29.00', level: 'item' },
      { label: 'Products', amount: '€29.00', level: 'part' },
      { label: 'Refunds', amount: '€0.00', level: 'item' },
      { label: 'Disputes', amount: '€0.00', level: 'item' },
      { label: 'Tax', amount: '€0.00', level: 'item' },
      { label: 'Payment fees', amount: '-€0.30', level: 'item' },
      { label: 'Platform fee', amount: '-€0.20', level: 'item' },
      { label: 'Your share', amount: '€28.50', level: 'total' },
      { label: 'Transferred to your Stripe account', amount: '€0.00', level: 'after' },
    ]);
    expect(text.rows).toEqual([]);
    expect(text.none).toBe('There were no payments, refunds or disputes this month.');
    expect(text.notes.at(-1)).toBe('This statement is not an invoice for VAT purposes.');
    expect(text.fileName).toBe('Statement-2026-11.pdf');
  });

  it('has no sums for a month without bookings', () => {
    const text = statementText({ ...content, totals: [], bookings: [] });
    expect(text.summaries).toEqual([]);
    expect(text.none).toBe(
      'In diesem Monat gab es keine Zahlungen, Erstattungen oder Rückbuchungen.',
    );
  });
});

describe('the statement as a PDF', () => {
  it('is A4 with the Instrument fonts, numbered, and the same for the same month', async () => {
    const pdf = await renderStatement(content);
    const raw = pdf.toString('latin1');
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(raw).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSans-Regular/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSans-SemiBold/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSerif-Italic/);
    expect(raw).toContain('(Abrechnung November 2026)');
    expect((await renderStatement(content)).equals(pdf)).toBe(true);
  });

  it('runs over as many pages as the bookings need', async () => {
    const many = Array.from({ length: 160 }, () => booking());
    const pdf = await renderStatement({ ...content, bookings: many });
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThanOrEqual(3);
    // A page of bookings holds about fifty rows: no page is left almost empty.
    expect(pages).toBeLessThanOrEqual(5);
  });

  it('prints a month without bookings, in English too', async () => {
    const pdf = await renderStatement({ ...content, locale: 'en', totals: [], bookings: [] });
    const raw = pdf.toString('latin1');
    expect(raw.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(raw).toContain('(Statement November 2026)');
  });
});

describe('the figures of a statement, from the ledger', () => {
  it('reads the month’s sums and pages through all of its bookings, oldest first', async () => {
    const all = Array.from({ length: STATEMENT_PAGE * 2 + 3 }, (_, index) =>
      booking({ bookedAt: new Date(Date.UTC(2026, 10, 1, 0, 0, index)) }),
    );
    const queries: BookingQuery[] = [];
    const asked: unknown[][] = [];
    const income = {
      totals: (...args: [string, Date, Date]) => {
        asked.push(args);
        return Promise.resolve([chf]);
      },
      bookings: (query: BookingQuery) => {
        queries.push(query);
        const start =
          query.after === null ? 0 : all.findIndex((row) => row.id === query.after?.id) + 1;
        return Promise.resolve(all.slice(start, start + query.limit));
      },
    };
    const data = await statementData(income, 'creator-1', NOVEMBER, TZ);
    const { from, to } = monthBounds(TZ, NOVEMBER);
    expect(asked).toEqual([['creator-1', from, to]]);
    expect(data.totals).toEqual([chf]);
    expect(data.bookings.map((row) => row.id)).toEqual(all.map((row) => row.id));
    expect(queries).toHaveLength(3);
    expect(queries[0]).toEqual({
      creatorId: 'creator-1',
      from,
      to,
      revenueKind: null,
      order: 'oldest',
      after: null,
      limit: STATEMENT_PAGE,
    });
    const last = all[STATEMENT_PAGE - 1];
    expect(queries[1]?.after).toEqual({ bookedAt: last?.bookedAt, id: last?.id });
  });

  it('stops after a full last page that the next read finds empty', async () => {
    const all = Array.from({ length: STATEMENT_PAGE }, () => booking());
    let reads = 0;
    const data = await statementData(
      {
        totals: () => Promise.resolve([]),
        bookings: (query) => {
          reads += 1;
          return Promise.resolve(query.after === null ? all : []);
        },
      },
      'creator-1',
      NOVEMBER,
      TZ,
    );
    expect(data.bookings).toHaveLength(STATEMENT_PAGE);
    expect(reads).toBe(2);
  });
});
