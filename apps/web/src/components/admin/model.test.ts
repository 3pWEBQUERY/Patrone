import { describe, expect, it } from 'vitest';
import {
  ADMIN_AREAS,
  appealsPath,
  mayDecideAppeal,
  type AppealItem,
  adminAreaOfSlugs,
  adminPath,
  areasFor,
  auditFilterProblem,
  auditPath,
  contentPath,
  documentNumberOf,
  fromLocalInput,
  isAdminError,
  isLocked,
  messageState,
  metricsPath,
  missingCurrencies,
  newestFirst,
  NO_AUDIT_FILTER,
  notifiedOf,
  OVERVIEW_PAGE_SIZE,
  overviewPath,
  PAYMENT_TABS,
  paymentBadgesOf,
  paymentsPath,
  paymentTabOfSlugs,
  payoutControlPath,
  payoutDecisionPath,
  payoutDecisionsFor,
  payoutReviewApiPath,
  payoutReviewPath,
  queuePath,
  reportIdOf,
  reportPath,
  refundAmountOf,
  refundBlockOf,
  refundConsequenceOf,
  refundInput,
  refundPath,
  reviewMediaPath,
  reviewVariant,
  withMoreOf,
  type DisputeView,
  type RefundView,
  type SystemMessageView,
} from './model';

const CREATOR = '7b0c2a52-3b8e-4d7f-9f44-0a6c2e8d1b11';
const USER = 'c2d4e6f8-1a3b-4c5d-8e9f-0a1b2c3d4e5f';

describe('admin addresses', () => {
  it('gives every area its own path below /admin, the queue at /admin', () => {
    expect(adminPath('queue')).toBe('/admin');
    expect(adminPath('switches')).toBe('/admin/schalter');
    expect(adminPath('payments')).toBe('/admin/zahlungen');
    expect(new Set(ADMIN_AREAS.map(adminPath)).size).toBe(ADMIN_AREAS.length);
    for (const area of ADMIN_AREAS) {
      const slugs = adminPath(area).split('/').slice(2);
      expect(adminAreaOfSlugs(slugs)).toBe(area);
    }
  });

  it('knows no other paths', () => {
    expect(adminAreaOfSlugs(['geheim'])).toBeNull();
    expect(adminAreaOfSlugs([''])).toBeNull();
    expect(adminAreaOfSlugs(['support', 'mehr'])).toBeNull();
    expect(adminAreaOfSlugs(['zahlungen', 'geheim'])).toBeNull();
    expect(adminAreaOfSlugs(['zahlungen', 'angehalten', 'mehr'])).toBeNull();
    expect(adminAreaOfSlugs(['kennzahlen', 'angehalten'])).toBeNull();
  });

  it('shows a moderator the queue only, and the admin everything', () => {
    expect(areasFor('moderator')).toEqual(['queue']);
    expect(areasFor('admin')).toEqual(ADMIN_AREAS);
    expect(areasFor('admin')).toContain('metrics');
  });

  it('gives every view of «Zahlungen» its own path, «Zahlung finden» the area itself', () => {
    expect(paymentsPath('find')).toBe('/admin/zahlungen');
    expect(paymentsPath('disputes')).toBe('/admin/zahlungen/rueckbuchungen');
    expect(paymentsPath('held')).toBe('/admin/zahlungen/angehalten');
    expect(new Set(PAYMENT_TABS.map((tab) => paymentsPath(tab))).size).toBe(PAYMENT_TABS.length);
    for (const tab of PAYMENT_TABS) {
      const slugs = paymentsPath(tab).split('/').slice(2);
      expect(adminAreaOfSlugs(slugs)).toBe('payments');
      expect(paymentTabOfSlugs(slugs)).toBe(tab);
    }
    expect(paymentTabOfSlugs([])).toBeNull();
    expect(paymentTabOfSlugs(['support'])).toBeNull();
    expect(paymentTabOfSlugs(['zahlungen', ''])).toBeNull();
  });

  it('leads to a payment by its number, and reads the number back from the address', () => {
    expect(paymentsPath('find', 'R-2026-000042')).toBe('/admin/zahlungen?nummer=R-2026-000042');
    expect(paymentsPath('find', 'A B')).toBe('/admin/zahlungen?nummer=A+B');
    // Only «Zahlung finden» takes a number.
    expect(paymentsPath('refunds', 'R-2026-000042')).toBe('/admin/zahlungen/erstattungen');
    expect(documentNumberOf(' R-2026-000042 ')).toBe('R-2026-000042');
    expect(documentNumberOf(undefined)).toBe('');
    expect(documentNumberOf(['R-1', 'R-2'])).toBe('');
    expect(documentNumberOf('   ')).toBe('');
    expect(documentNumberOf('R'.repeat(33))).toBe('');
  });

  it('opens the review of a page before its first payout in the queue', () => {
    expect(payoutReviewPath(CREATOR)).toBe(`/admin?auszahlung=${CREATOR}`);
    expect(payoutReviewApiPath(CREATOR)).toBe(`/v1/admin/payout-reviews/${CREATOR}`);
  });
});

describe('admin requests', () => {
  it('asks for a page of the queue', () => {
    expect(queuePath('open', 0)).toBe('/v1/admin/queue?status=open&offset=0&limit=50');
    expect(queuePath('closed', 50)).toBe('/v1/admin/queue?status=closed&offset=50&limit=50');
  });

  it('asks for a page of the appeals (F-49, point 5)', () => {
    expect(appealsPath('open', 0)).toBe('/v1/admin/appeals?status=open&offset=0&limit=50');
    expect(appealsPath('decided', 50)).toBe('/v1/admin/appeals?status=decided&offset=50&limit=50');
  });

  it('leaves an appeal to anyone of the moderation but the person who locked', () => {
    const appeal = {
      lockedBy: { id: 'mod-1', email: 'mod@example.test' },
      outcome: null,
    } as unknown as AppealItem;
    expect(mayDecideAppeal(appeal, 'mod-2')).toBe(true);
    expect(mayDecideAppeal(appeal, 'mod-1')).toBe(false);
    expect(mayDecideAppeal({ ...appeal, outcome: 'rejected' }, 'mod-2')).toBe(false);
  });

  it('sends only the audit filters that are filled in, with the cursor', () => {
    expect(auditPath(NO_AUDIT_FILTER, null)).toBe('/v1/admin/audit?limit=50');
    expect(
      auditPath(
        { action: ' Moderation.Lock ', creatorId: CREATOR, actorUserId: '' },
        { beforeAt: '2026-12-11T10:00:00.000Z', beforeId: USER },
      ),
    ).toBe(
      `/v1/admin/audit?limit=50&action=moderation.lock&creatorId=${CREATOR}` +
        `&beforeAt=2026-12-11T10%3A00%3A00.000Z&beforeId=${USER}`,
    );
  });

  it('names the audit filter the API would refuse', () => {
    expect(auditFilterProblem(NO_AUDIT_FILTER)).toBeNull();
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, action: 'moderation.lock' })).toBeNull();
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, action: 'lock all' })).toBe('action');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, creatorId: 'kanal-a' })).toBe('creatorId');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, actorUserId: '42' })).toBe('actorUserId');
    expect(auditFilterProblem({ ...NO_AUDIT_FILTER, actorUserId: ` ${USER} ` })).toBeNull();
  });

  it('builds the paths of the review', () => {
    expect(contentPath({ type: 'post', creatorId: CREATOR, id: USER })).toBe(
      `/v1/admin/content/post/${CREATOR}/${USER}`,
    );
    expect(reviewMediaPath(CREATOR, USER, 'original')).toBe(
      `/v1/admin/media/${CREATOR}/${USER}/original`,
    );
    expect(reviewVariant({ variants: ['w480', 'original'] })).toBe('original');
    expect(reviewVariant({ variants: ['w480'] })).toBe('w480');
    expect(reviewVariant({ variants: [] })).toBeNull();
  });
});

describe('states', () => {
  it('counts content as locked with its page or its owner', () => {
    const open = {
      exists: true,
      deleted: false,
      lockedAt: null,
      pageLockedAt: null,
      ownerLockedAt: null,
    };
    expect(isLocked(open)).toBe(false);
    expect(isLocked({ ...open, lockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
    expect(isLocked({ ...open, pageLockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
    expect(isLocked({ ...open, ownerLockedAt: '2026-12-11T10:00:00.000Z' })).toBe(true);
  });

  it('shows a system message from its start until its end', () => {
    const message: SystemMessageView = {
      id: USER,
      textDe: 'Wartung',
      textEn: 'Maintenance',
      startsAt: '2026-12-11T10:00:00.000Z',
      endsAt: '2026-12-11T12:00:00.000Z',
      createdAt: '2026-12-11T09:00:00.000Z',
    };
    expect(messageState(message, new Date('2026-12-11T09:59:59.000Z'))).toBe('planned');
    expect(messageState(message, new Date('2026-12-11T10:00:00.000Z'))).toBe('shown');
    expect(messageState(message, new Date('2026-12-11T12:00:00.000Z'))).toBe('ended');
    expect(messageState({ ...message, endsAt: null }, new Date('2030-01-01T00:00:00.000Z'))).toBe(
      'shown',
    );
  });

  it('reads a local date and time as an instant', () => {
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('kein Datum')).toBeNull();
    const local = fromLocalInput('2026-12-11T22:00');
    expect(local).toBe(new Date('2026-12-11T22:00').toISOString());
  });
});

describe('a report in the queue', () => {
  it('opens at the queue with its id, and only a single id opens one', () => {
    expect(reportPath(USER)).toBe(`/admin?meldung=${USER}`);
    expect(reportIdOf(USER.toUpperCase())).toBe(USER);
    expect(reportIdOf(undefined)).toBeNull();
    expect(reportIdOf([USER, CREATOR])).toBeNull();
    expect(reportIdOf('1; DROP TABLE')).toBeNull();
  });
});

describe('API errors of the admin', () => {
  it('explains the payout decisions in its own words', () => {
    for (const code of [
      'already_reviewed',
      'already_held',
      'not_held',
      'not_rejected',
      'already_allowed',
    ]) {
      expect(isAdminError(code)).toBe(true);
    }
  });

  it('knows its own codes and leaves the rest to the general text', () => {
    expect(isAdminError('already_locked')).toBe(true);
    expect(isAdminError('ends_in_past')).toBe(true);
    expect(isAdminError('rate_limited')).toBe(false);
    expect(isAdminError('unknown')).toBe(false);
  });
});

describe('payments', () => {
  it('reads a refund exactly as typed, never rounded', () => {
    expect(refundAmountOf('12', 'CHF', 2000)).toEqual({ ok: true, amount: 1200 });
    expect(refundAmountOf(' 12.5 ', 'CHF', 2000)).toEqual({ ok: true, amount: 1250 });
    expect(refundAmountOf('12,05', 'CHF', 2000)).toEqual({ ok: true, amount: 1205 });
    expect(refundAmountOf('12.', 'EUR', 2000)).toEqual({ ok: true, amount: 1200 });
    expect(refundAmountOf("1'234.50", 'CHF', 200_000)).toEqual({ ok: true, amount: 123_450 });
    expect(refundAmountOf('1’234.50', 'CHF', 200_000)).toEqual({ ok: true, amount: 123_450 });
    expect(refundAmountOf('0.01', 'USD', 2000)).toEqual({ ok: true, amount: 1 });
    // More decimals than the currency has would round someone's money.
    expect(refundAmountOf('12.505', 'CHF', 2000)).toEqual({ ok: false, problem: 'amount_invalid' });
    for (const typed of ['', ' ', '0', '0.00', '-5', '5-', 'abc', '1e3', '.5', '1.2.3']) {
      expect(refundAmountOf(typed, 'CHF', 2000)).toEqual({ ok: false, problem: 'amount_invalid' });
    }
    expect(refundAmountOf('9'.repeat(20), 'CHF', Number.MAX_SAFE_INTEGER)).toEqual({
      ok: false,
      problem: 'amount_invalid',
    });
    expect(refundAmountOf('5', 'XYZ', 2000)).toEqual({ ok: false, problem: 'amount_invalid' });
  });

  it('refuses more than can still be refunded, and takes all of it', () => {
    expect(refundAmountOf('20.00', 'CHF', 2000)).toEqual({ ok: true, amount: 2000 });
    expect(refundAmountOf('20.05', 'CHF', 2000)).toEqual({ ok: false, problem: 'too_much' });
    expect(refundAmountOf('1', 'CHF', 0)).toEqual({ ok: false, problem: 'too_much' });
  });

  it('starts the field at what can still be refunded, in the currency’s decimals', () => {
    expect(refundInput(2000, 'CHF')).toBe('20.00');
    expect(refundInput(1205, 'EUR')).toBe('12.05');
    expect(refundInput(5, 'USD')).toBe('0.05');
    expect(refundAmountOf(refundInput(123_456, 'CHF'), 'CHF', 123_456)).toEqual({
      ok: true,
      amount: 123_456,
    });
  });

  it('says why a payment cannot be refunded now', () => {
    expect(refundBlockOf({ refundable: 500, disputeHeld: false })).toBeNull();
    expect(refundBlockOf({ refundable: 500, disputeHeld: true })).toBe('disputed');
    expect(refundBlockOf({ refundable: 0, disputeHeld: false })).toBe('nothing_left');
    expect(refundBlockOf({ refundable: 0, disputeHeld: true })).toBe('disputed');
  });

  const refundRow = (
    id: string,
    amount: number,
    status: RefundView['status'],
    createdAt = '2026-12-12T10:00:00.000Z',
  ): RefundView => ({
    id,
    amount,
    status,
    origin: 'admin',
    reason: 'Doppelt bezahlt',
    requestedBy: null,
    providerRefundId: null,
    failureReason: null,
    full: null,
    endsAccess: null,
    parts: null,
    creditNoteNumber: null,
    createdAt,
    succeededAt: null,
  });

  const disputeRow = (
    id: string,
    outcome: DisputeView['outcome'],
    createdAt: string,
  ): DisputeView => ({
    id,
    providerDisputeId: `dp_${id}`,
    amount: 2000,
    reason: 'fraudulent',
    providerStatus: outcome === null ? 'needs_response' : outcome,
    evidenceDueBy: null,
    withdrawn: true,
    parts: null,
    fee: null,
    outcome,
    closedAt: null,
    createdAt,
  });

  it('heads a payment with its refunds and its newest dispute', () => {
    const none = { gross: 2000, refunds: [], disputes: [] };
    expect(paymentBadgesOf(none)).toEqual([]);
    expect(paymentBadgesOf({ ...none, refunds: [refundRow('r1', 500, 'pending')] })).toEqual([
      'refund_pending',
    ]);
    expect(
      paymentBadgesOf({
        ...none,
        refunds: [refundRow('r1', 500, 'succeeded'), refundRow('r2', 500, 'pending')],
      }),
    ).toEqual(['partly_refunded']);
    expect(
      paymentBadgesOf({
        ...none,
        refunds: [
          refundRow('r1', 500, 'succeeded'),
          refundRow('r2', 1500, 'succeeded'),
          refundRow('r3', 2000, 'failed'),
        ],
      }),
    ).toEqual(['refunded']);
    // A failed or canceled refund gave nothing back.
    expect(
      paymentBadgesOf({
        ...none,
        refunds: [refundRow('r1', 500, 'failed'), refundRow('r2', 500, 'canceled')],
      }),
    ).toEqual([]);
    expect(
      paymentBadgesOf({
        ...none,
        disputes: [
          disputeRow('d1', 'lost', '2026-12-01T10:00:00.000Z'),
          disputeRow('d2', null, '2026-12-10T10:00:00.000Z'),
        ],
      }),
    ).toEqual(['dispute_open']);
    expect(
      paymentBadgesOf({ ...none, disputes: [disputeRow('d1', 'won', '2026-12-01T10:00:00.000Z')] }),
    ).toEqual(['dispute_won']);
    expect(
      paymentBadgesOf({
        ...none,
        refunds: [refundRow('r1', 500, 'succeeded')],
        disputes: [disputeRow('d1', 'lost', '2026-12-01T10:00:00.000Z')],
      }),
    ).toEqual(['partly_refunded', 'dispute_lost']);
    // A dispute closed without a decision says nothing in the head.
    expect(
      paymentBadgesOf({
        ...none,
        disputes: [disputeRow('d1', 'closed', '2026-12-01T10:00:00.000Z')],
      }),
    ).toEqual([]);
  });

  it('lists newest first, the same moment by id', () => {
    const rows = [
      refundRow('a', 1, 'pending', '2026-12-10T10:00:00.000Z'),
      refundRow('b', 1, 'pending', '2026-12-12T10:00:00.000Z'),
      refundRow('c', 1, 'pending', '2026-12-12T10:00:00.000Z'),
    ];
    expect(newestFirst(rows).map((row) => row.id)).toEqual(['c', 'b', 'a']);
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('says what a refund does to access (F-67)', () => {
    expect(refundConsequenceOf('post', true)).toBe('purchase_ends');
    expect(refundConsequenceOf('product', true)).toBe('purchase_ends');
    expect(refundConsequenceOf('post', false)).toBe('access_stays');
    expect(refundConsequenceOf('product', false)).toBe('access_stays');
    expect(refundConsequenceOf('tip', true)).toBe('money_only');
    expect(refundConsequenceOf('tip', false)).toBe('money_only');
    expect(refundConsequenceOf('membership', true)).toBe('membership_may_end');
    expect(refundConsequenceOf('membership', false)).toBe('membership_stays');
  });

  it('refunds at the payment of its creator', () => {
    expect(refundPath({ creatorId: CREATOR, paymentId: USER })).toBe(
      `/v1/admin/creators/${CREATOR}/payments/${USER}/refunds`,
    );
    expect(refundPath({ creatorId: 'a/b', paymentId: 'c d' })).toBe(
      '/v1/admin/creators/a%2Fb/payments/c%20d/refunds',
    );
  });

  it('explains the refund problems in its own words', () => {
    for (const code of [
      'number_missing',
      'refund_reason_too_long',
      'amount_invalid',
      'too_much',
      'disputed',
      'request_key_used',
    ]) {
      expect(isAdminError(code)).toBe(true);
    }
  });
});

describe('payouts: review, holds, overview (F-75)', () => {
  it('asks for a page of each list, the fraud disputes with their filter', () => {
    expect(overviewPath('reviews', 0)).toBe(
      `/v1/admin/payout-reviews?offset=0&limit=${OVERVIEW_PAGE_SIZE}`,
    );
    expect(overviewPath('disputes', 50)).toBe('/v1/admin/payments/disputes?offset=50&limit=50');
    expect(overviewPath('fraudDisputes', 0)).toBe(
      '/v1/admin/payments/disputes?offset=0&limit=50&fraudulent=true',
    );
    expect(overviewPath('refunds', 0)).toBe('/v1/admin/payments/refunds?offset=0&limit=50');
    expect(overviewPath('fraudWarnings', 0)).toBe(
      '/v1/admin/payments/fraud-warnings?offset=0&limit=50',
    );
    expect(overviewPath('held', 100)).toBe('/v1/admin/payments/held?offset=100&limit=50');
  });

  it('adds the next page, a row that moved while paging once', () => {
    const rows = [{ creatorId: 'a' }, { creatorId: 'b' }];
    const more = [{ creatorId: 'b' }, { creatorId: 'c' }];
    expect(withMoreOf(rows, more, (row) => row.creatorId)).toEqual([
      { creatorId: 'a' },
      { creatorId: 'b' },
      { creatorId: 'c' },
    ]);
  });

  it('lets the moderation release a page after its review, and only the admin hold', () => {
    const hold = {
      id: 'h',
      reason: 'Prüfung',
      createdAt: '2026-12-01T10:00:00.000Z',
      heldBy: null,
      releasedAt: null,
      releaseReason: null,
      releasedBy: null,
    };
    expect(payoutDecisionsFor('moderator', { reviewedAt: null, hold: null })).toEqual([
      'release_review',
    ]);
    expect(payoutDecisionsFor('moderator', { reviewedAt: '2026-12-01', hold: null })).toEqual([]);
    expect(payoutDecisionsFor('moderator', { reviewedAt: '2026-12-01', hold })).toEqual([]);
    expect(payoutDecisionsFor('admin', { reviewedAt: null, hold: null })).toEqual([
      'release_review',
      'hold',
    ]);
    expect(payoutDecisionsFor('admin', { reviewedAt: '2026-12-01', hold: null })).toEqual(['hold']);
    expect(payoutDecisionsFor('admin', { reviewedAt: '2026-12-01', hold })).toEqual([
      'release_hold',
    ]);
  });

  it('sends each decision to its route', () => {
    expect(payoutDecisionPath('release_review', CREATOR)).toBe(
      `/v1/admin/payout-reviews/${CREATOR}/release`,
    );
    expect(payoutDecisionPath('hold', CREATOR)).toBe(`/v1/admin/payouts/${CREATOR}/hold`);
    expect(payoutControlPath(CREATOR)).toBe(`/v1/admin/payouts/${CREATOR}`);
    expect(payoutDecisionPath('release_hold', CREATOR)).toBe(
      `/v1/admin/payouts/${CREATOR}/release`,
    );
  });

  it('says who got the e-mail', () => {
    expect(notifiedOf({ owner: true, guardian: true })).toBe('both');
    expect(notifiedOf({ owner: true, guardian: false })).toBe('owner');
    expect(notifiedOf({ owner: false, guardian: true })).toBe('guardian');
    expect(notifiedOf({ owner: false, guardian: false })).toBe('none');
  });

  it('asks for the figures of a period and lists the currencies a total left out once', () => {
    expect(metricsPath('30d')).toBe('/v1/admin/metrics?period=30d');
    expect(metricsPath('12m')).toBe('/v1/admin/metrics?period=12m');
    expect(
      missingCurrencies([{ missing: ['USD'] }, { missing: [] }, { missing: ['EUR', 'USD'] }]),
    ).toEqual(['EUR', 'USD']);
    expect(missingCurrencies([])).toEqual([]);
  });
});
