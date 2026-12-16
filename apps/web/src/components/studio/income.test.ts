import { describe, expect, it } from 'vitest';
import {
  balanceTotals,
  bookingCount,
  bookingKindKey,
  changePercent,
  chartScale,
  churnPercent,
  purchaseRatePercent,
  convertedNote,
  deduction,
  incomeFilters,
  incomePath,
  incomeRows,
  INCOME_ROWS,
  monthDate,
  moneyOf,
  partsOf,
  perMember,
  rowBadge,
  share,
  shortLinkUrl,
  showsTax,
  statementPath,
  zurichDay,
  type BalanceView,
  type ConvertedView,
  type IncomeBookingView,
  type IncomeRow,
  type IncomeView,
  type UnpaidInvoiceView,
  unitOf,
} from './income';

function converted(over: Partial<ConvertedView> = {}): ConvertedView {
  return { amount: 0, currency: 'CHF', converted: false, missing: [], ...over };
}

function booking(over: Partial<IncomeBookingView> = {}): IncomeBookingView {
  return {
    id: 'b-1',
    kind: 'payment',
    reverses: null,
    disputeFee: false,
    bookedAt: '2026-12-13T10:00:00.000Z',
    occurredAt: '2026-12-13T10:00:00.000Z',
    currency: 'CHF',
    gross: 1000,
    tax: 0,
    paymentFee: 59,
    platformFee: 50,
    net: 891,
    paymentId: 'p-1',
    revenueKind: 'post',
    subject: 'Studio-Tagebuch',
    fan: { email: 'fan@example.org', deleted: false },
    documentNumber: 'B-2026-0001',
    paymentMethod: 'card',
    tipMessage: null,
    recovered: false,
    refunded: null,
    dispute: null,
    ...over,
  };
}

function invoice(over: Partial<UnpaidInvoiceView> = {}): UnpaidInvoiceView {
  return {
    id: 'r-1',
    subscriptionId: 's-1',
    amount: 500,
    currency: 'CHF',
    failedAt: '2026-12-12T08:00:00.000Z',
    status: 'open',
    subject: 'Unterstützer',
    fan: { email: 'member@example.org', deleted: false },
    ...over,
  };
}

function income(over: Partial<IncomeView> = {}): IncomeView {
  return {
    currency: 'CHF',
    netMonth: converted(),
    monthStart: '2026-11-30T23:00:00.000Z',
    held: [],
    bookings: [],
    counts: {
      all: 0,
      byKind: { membership: 0, post: 0, product: 0, tip: 0, message: 0, attachment: 0 },
    },
    unpaid: { invoices: [], count: 0 },
    statements: [],
    ...over,
  };
}

describe('money of the API', () => {
  it('turns integers of minor units into money', () => {
    expect(moneyOf(1250, 'CHF')).toEqual({ amount: 1250n, currency: 'CHF' });
  });
});

describe('the footnote on converted sums (F-70, point 1)', () => {
  it('says nothing when every part was in the main currency', () => {
    expect(convertedNote([converted(), converted()])).toBeNull();
  });

  it('says that parts were converted', () => {
    expect(convertedNote([converted(), converted({ converted: true })])).toEqual({
      kind: 'converted',
    });
  });

  it('names the currencies left out, each once and sorted, before anything else', () => {
    expect(
      convertedNote([
        converted({ converted: true, missing: ['USD'] }),
        converted({ missing: ['GBP', 'USD'] }),
      ]),
    ).toEqual({ kind: 'missing', currencies: ['GBP', 'USD'] });
  });
});

describe('the balance (F-70, point 5)', () => {
  const held = [
    { currency: 'CHF', amount: 1000 },
    { currency: 'USD', amount: 200 },
  ];

  it('adds the share Aera holds to what Stripe holds, by currency', () => {
    const balance: BalanceView = {
      held,
      stripe: {
        available: [
          { currency: 'EUR', amount: 300 },
          { currency: 'CHF', amount: 500 },
        ],
        pending: [{ currency: 'CHF', amount: 25 }],
      },
      state: 'ok',
    };
    expect(balanceTotals(balance, 'CHF')).toEqual([
      { currency: 'CHF', amount: 1525 },
      { currency: 'EUR', amount: 300 },
      { currency: 'USD', amount: 200 },
    ]);
  });

  it('shows the share alone when Stripe did not answer, the main currency first', () => {
    expect(balanceTotals({ held, stripe: null, state: 'unreachable' }, 'USD')).toEqual([
      { currency: 'USD', amount: 200 },
      { currency: 'CHF', amount: 1000 },
    ]);
  });

  it('is empty without any money', () => {
    expect(balanceTotals({ held: [], stripe: null, state: 'no_account' }, 'CHF')).toEqual([]);
  });
});

describe('the list «Zahlungen»', () => {
  const older = booking({ id: 'b-old', bookedAt: '2026-12-01T10:00:00.000Z' });
  const newer = booking({ id: 'b-new', bookedAt: '2026-12-13T10:00:00.000Z' });
  const failed = invoice({ id: 'r-mid', failedAt: '2026-12-05T10:00:00.000Z' });
  const view = income({ bookings: [newer, older], unpaid: { invoices: [failed], count: 1 } });

  it('mixes bookings and failed invoices, newest first', () => {
    expect(incomeRows(view, 'all').map((row) => row.type)).toEqual([
      'booking',
      'failed',
      'booking',
    ]);
  });

  it('shows failed invoices with memberships only', () => {
    expect(incomeRows(view, 'membership')).toHaveLength(3);
    expect(incomeRows(view, 'post').map((row) => row.type)).toEqual(['booking', 'booking']);
  });

  it('orders rows of the same instant by id and shows at most 40', () => {
    const same = Array.from({ length: INCOME_ROWS + 5 }, (_, index) =>
      booking({ id: `b-${String(index).padStart(2, '0')}` }),
    );
    const rows = incomeRows(income({ bookings: [...same].reverse() }), 'all');
    expect(rows).toHaveLength(INCOME_ROWS);
    expect(rows[0]?.type === 'booking' && rows[0].booking.id).toBe('b-00');
    expect(rows[1]?.type === 'booking' && rows[1].booking.id).toBe('b-01');
  });

  it('counts all bookings of the filter, beyond those shown', () => {
    const counted = income({
      counts: {
        all: 52,
        byKind: { membership: 30, post: 22, product: 0, tip: 0, message: 0, attachment: 0 },
      },
    });
    expect(bookingCount(counted, 'all')).toBe(52);
    expect(bookingCount(counted, 'post')).toBe(22);
    expect(incomeFilters(counted)).toEqual(['all', 'membership', 'post']);
    expect(incomeFilters(income())).toEqual(['all']);
  });

  it('shows the column «Steuer» only when a booking has tax', () => {
    const plain: IncomeRow = { type: 'booking', booking: booking() };
    const taxed: IncomeRow = { type: 'booking', booking: booking({ tax: 75 }) };
    const lost: IncomeRow = { type: 'failed', invoice: invoice() };
    expect(showsTax([plain, lost])).toBe(false);
    expect(showsTax([plain, taxed])).toBe(true);
  });

  it('shows deductions with a minus, and a refund returned as a plus', () => {
    expect(deduction(59)).toBe(-59);
    expect(deduction(-59)).toBe(59);
    expect(deduction(0)).toBe(0);
  });
});

describe('the kind of a booking, in the statement’s words', () => {
  it('names payments, refunds, disputes and their reversals', () => {
    expect(bookingKindKey(booking())).toBe('payment');
    expect(bookingKindKey(booking({ kind: 'refund' }))).toBe('refund');
    expect(bookingKindKey(booking({ kind: 'dispute' }))).toBe('dispute');
    expect(bookingKindKey(booking({ kind: 'dispute', disputeFee: true }))).toBe('disputeFee');
    expect(bookingKindKey(booking({ kind: 'reversal', reverses: 'refund' }))).toBe(
      'refundReversed',
    );
    expect(bookingKindKey(booking({ kind: 'reversal', reverses: 'dispute' }))).toBe(
      'disputeReversed',
    );
    expect(
      bookingKindKey(booking({ kind: 'reversal', reverses: 'dispute', disputeFee: true })),
    ).toBe('disputeFeeReversed');
  });
});

describe('the badge of a row', () => {
  const row = (over: Partial<IncomeBookingView>): IncomeRow => ({
    type: 'booking',
    booking: booking(over),
  });

  it('marks failed invoices, open or lost', () => {
    expect(rowBadge({ type: 'failed', invoice: invoice() })).toBe('failed');
    expect(rowBadge({ type: 'failed', invoice: invoice({ status: 'lost' }) })).toBe('lost');
  });

  it('marks what happened to a payment, a dispute before a refund before a rescue', () => {
    expect(rowBadge(row({}))).toBeNull();
    expect(rowBadge(row({ recovered: true }))).toBe('recovered');
    expect(rowBadge(row({ recovered: true, refunded: 'partial' }))).toBe('partlyRefunded');
    expect(rowBadge(row({ refunded: 'full' }))).toBe('refunded');
    expect(rowBadge(row({ refunded: 'full', dispute: 'open' }))).toBe('dispute');
    expect(rowBadge(row({ dispute: 'lost' }))).toBe('dispute');
    expect(rowBadge(row({ dispute: 'won' }))).toBeNull();
  });

  it('marks nothing on the booking of a refund itself', () => {
    expect(rowBadge(row({ kind: 'refund', refunded: 'full' }))).toBeNull();
  });
});

describe('days in Zurich', () => {
  it('tells the day of an instant on the platform’s clock', () => {
    expect(zurichDay('2026-12-13T22:30:00.000Z')).toBe('2026-12-13');
    expect(zurichDay('2026-12-13T23:30:00.000Z')).toBe('2026-12-14');
    expect(zurichDay('2026-07-31T22:30:00.000Z')).toBe('2026-08-01');
  });
});

describe('insights', () => {
  it('shows the churn in percent with one decimal, or nothing', () => {
    expect(churnPercent(37)).toBe(3.7);
    expect(churnPercent(0)).toBe(0);
    expect(churnPercent(null)).toBeNull();
  });

  it('shows the purchase rate of a post in percent with one decimal, or nothing (F-72)', () => {
    expect(purchaseRatePercent(250)).toBe(25);
    expect(purchaseRatePercent(1000)).toBe(100);
    expect(purchaseRatePercent(null)).toBeNull();
  });

  it('reads a month key as a date within that month everywhere', () => {
    expect(monthDate('2026-07').toISOString()).toBe('2026-07-01T12:00:00.000Z');
  });

  it('rounds the top of the chart up to 1, 2 or 5 times a power of ten (template)', () => {
    expect(chartScale([], 'CHF')).toEqual({ max: 100, ticks: [0, 50, 100] });
    expect(chartScale([0, 0], 'CHF').max).toBe(100);
    expect(chartScale([100], 'CHF').max).toBe(100);
    expect(chartScale([12_345], 'CHF')).toEqual({ max: 20_000, ticks: [0, 10_000, 20_000] });
    expect(chartScale([50_000, 1], 'CHF').max).toBe(50_000);
    expect(chartScale([60_000], 'CHF').max).toBe(100_000);
    expect(chartScale([5], 'CHF').max).toBe(5);
  });

  it('counts whole units in the currency’s own minor units', () => {
    expect(unitOf('CHF')).toBe(100);
    expect(unitOf('JPY')).toBe(1);
    expect(chartScale([1_800], 'JPY').max).toBe(2_000);
  });

  it('measures marks against the largest, within 0 and 100', () => {
    expect(share(25, 100)).toBe(25);
    expect(share(5, 0)).toBe(0);
    expect(share(-5, 100)).toBe(0);
    expect(share(150, 100)).toBe(100);
  });

  it('gives each row its part of the total in whole percent', () => {
    expect(partsOf([3000, 1000])).toEqual([75, 25]);
    expect(partsOf([1, 2])).toEqual([33, 67]);
    expect(partsOf([0, 0])).toEqual([0, 0]);
    expect(partsOf([-100, 100])).toEqual([0, 100]);
  });
});

describe('the figures of the start and the insights (F-87)', () => {
  it('compares today with yesterday in whole percent, or not at all', () => {
    expect(changePercent(converted({ amount: 1180 }), converted({ amount: 1000 }))).toBe(18);
    expect(changePercent(converted({ amount: 0 }), converted({ amount: 1000 }))).toBe(-100);
    expect(changePercent(converted({ amount: 1000 }), converted({ amount: 1000 }))).toBe(0);
    expect(changePercent(converted({ amount: 1 }), converted({ amount: 3 }))).toBe(-67);
    // Nothing yesterday: no comparison.
    expect(changePercent(converted({ amount: 500 }), converted({ amount: 0 }))).toBeNull();
    // A sum without its rate is not compared.
    expect(
      changePercent(converted({ amount: 500, missing: ['EUR'] }), converted({ amount: 100 })),
    ).toBeNull();
    expect(
      changePercent(converted({ amount: 500 }), converted({ amount: 100, missing: ['EUR'] })),
    ).toBeNull();
  });

  it('divides the recurring revenue by the paying members, to the smallest unit', () => {
    expect(perMember(converted({ amount: 894000 }), 1284)).toEqual(converted({ amount: 696 }));
    expect(perMember(converted({ amount: 1000 }), 3)).toEqual(converted({ amount: 333 }));
    expect(perMember(converted({ amount: 1000 }), 0)).toBeNull();
    expect(perMember(converted({ amount: 1000, converted: true }), 2)).toEqual(
      converted({ amount: 500, converted: true }),
    );
  });
});

describe('paths', () => {
  it('asks for the income of a kind', () => {
    expect(incomePath('c 1', 'all')).toBe('/v1/creators/c%201/income');
    expect(incomePath('c-1', 'tip')).toBe('/v1/creators/c-1/income?kind=tip');
  });

  it('downloads a month’s statement in the language of the page', () => {
    expect(statementPath('c-1', '2026-11', 'de-CH')).toBe(
      '/v1/creators/c-1/statements/2026-11?locale=de-CH',
    );
  });
});

describe('short links (F-48)', () => {
  it('puts the code below /k/ of the page', () => {
    expect(shortLinkUrl('https://mira.aera.ch/', 'abc2345')).toBe('https://mira.aera.ch/k/abc2345');
    expect(shortLinkUrl('http://mira.aera.test:3000/', 'abc2345')).toBe(
      'http://mira.aera.test:3000/k/abc2345',
    );
  });
});
