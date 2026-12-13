import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  fieldsUnder,
  id,
  invalid,
  json,
  missing,
  readBody,
  seconds,
  stripeError,
  type Call,
  type Outbox,
  type Reply,
} from './e2e-stripe-kit.js';

/**
 * Refunds and disputes of the Stripe stand-in (section 22), for the browser
 * tests of apps/web, in the shapes Stripe uses:
 *
 * - A refund goes to a payment intent the stand-in made (a checkout's or an
 *   invoice's). It succeeds at once, as with Stripe's test cards, unless a
 *   test holds the refunds of that payment: then it stays pending until the
 *   test settles it, also as failed (the fan's bank sent it back).
 * - A dispute is opened by a test: Stripe withdraws the money with its fee
 *   (CHF 15 in Switzerland, booked in the payment's currency here). Won,
 *   the money comes back and the fee stays with Stripe; lost, nothing moves.
 * - A refund made in Stripe's dashboard carries no metadata of Aera.
 *
 * Each change queues the thin events Stripe sends for it. Transfers are not
 * made by the stand-in (see e2e-stripe.ts), so there is nothing to reverse.
 */

/** A payment the stand-in took: its intent with the charge that paid it. */
export interface PaidCharge {
  readonly intent: string;
  readonly charge: string;
  readonly amount: number;
  readonly currency: string;
}

export type FindCharge = (
  of: { readonly intent: string } | { readonly charge: string },
) => PaidCharge | null;

type RefundStatus = 'pending' | 'requires_action' | 'succeeded' | 'failed' | 'canceled';

interface Refund {
  readonly id: string;
  readonly intent: string;
  readonly charge: string;
  readonly amount: number;
  readonly currency: string;
  status: RefundStatus;
  readonly metadata: Record<string, string>;
  failureReason: string | null;
  readonly created: number;
}

interface BalanceTransaction {
  readonly id: string;
  readonly amount: number;
  readonly fee: number;
  readonly currency: string;
  readonly created: number;
}

type DisputeStatus = 'needs_response' | 'under_review' | 'won' | 'lost';

interface Dispute {
  readonly id: string;
  readonly intent: string;
  readonly charge: string;
  readonly amount: number;
  readonly currency: string;
  readonly reason: string;
  status: DisputeStatus;
  readonly created: number;
  readonly evidenceDueBy: number;
  readonly transactions: BalanceTransaction[];
}

/** Stripe's fee for a dispute in Switzerland: CHF 15. */
const DISPUTE_FEE = 1500;
/** How long the fan's bank gives for evidence. */
const EVIDENCE_DAYS = 21;

export function createReversals(outbox: Outbox, find: FindCharge) {
  const refunds = new Map<string, Refund>();
  const disputes = new Map<string, Dispute>();
  /** Payment intents whose refunds stay pending until a test settles them. */
  const held = new Set<string>();

  const refundEvent = (refund: Refund, what: string) =>
    outbox.queue(`v1.refund.${what}`, { id: refund.id, type: 'refund' });
  const disputeEvent = (dispute: Dispute, what: string) =>
    outbox.queue(`v1.charge.dispute.${what}`, { id: dispute.id, type: 'dispute' });
  /** Stripe tells of a charge whose refunded amount changed. */
  const chargeRefunded = (refund: Refund) =>
    outbox.queue('v1.charge.refunded', { id: refund.charge, type: 'charge' });

  /** What a refund still can take: refunds that failed or were canceled gave nothing back. */
  function unrefunded(paid: PaidCharge): number {
    let taken = 0;
    for (const refund of refunds.values()) {
      if (refund.intent !== paid.intent) continue;
      if (refund.status === 'failed' || refund.status === 'canceled') continue;
      taken += refund.amount;
    }
    return paid.amount - taken;
  }

  function refundJson(refund: Refund): Record<string, unknown> {
    return {
      id: refund.id,
      object: 'refund',
      amount: refund.amount,
      currency: refund.currency,
      charge: refund.charge,
      payment_intent: refund.intent,
      status: refund.status,
      metadata: refund.metadata,
      failure_reason: refund.failureReason,
      reason: null,
      created: refund.created,
    };
  }

  function disputeJson(dispute: Dispute): Record<string, unknown> {
    return {
      id: dispute.id,
      object: 'dispute',
      amount: dispute.amount,
      currency: dispute.currency,
      charge: dispute.charge,
      payment_intent: dispute.intent,
      reason: dispute.reason,
      status: dispute.status,
      created: dispute.created,
      livemode: false,
      evidence_details: {
        due_by: dispute.evidenceDueBy,
        has_evidence: false,
        past_due: false,
        submission_count: 0,
      },
      balance_transactions: dispute.transactions.map((transaction) => ({
        id: transaction.id,
        object: 'balance_transaction',
        amount: transaction.amount,
        fee: transaction.fee,
        net: transaction.amount - transaction.fee,
        currency: transaction.currency,
        exchange_rate: null,
        created: transaction.created,
        type: 'adjustment',
      })),
    };
  }

  function list(url: string, data: unknown[]): Reply {
    return { status: 200, body: { object: 'list', data, has_more: false, url } };
  }

  /** Newest first, as Stripe lists. */
  const newest = <T extends { readonly created: number; readonly id: string }>(rows: T[]) =>
    rows.sort((a, b) => b.created - a.created || b.id.localeCompare(a.id));

  function makeRefund(
    paid: PaidCharge,
    amount: number,
    metadata: Record<string, string>,
  ): { readonly refund: Refund } | { readonly refused: Reply } {
    if (disputesOf(paid).some((dispute) => dispute.status !== 'won')) {
      return {
        refused: stripeError(
          400,
          'invalid_request_error',
          `Charge ${paid.charge} has been charged back; cannot issue a refund.`,
          'charge_disputed',
        ),
      };
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return { refused: invalid('Invalid positive integer') };
    }
    const left = unrefunded(paid);
    if (amount > left) {
      return {
        refused: stripeError(
          400,
          'invalid_request_error',
          `Refund amount (${String(amount)}) is greater than unrefunded amount on charge (${String(left)})`,
          'amount_too_large',
        ),
      };
    }
    const refund: Refund = {
      id: id('re'),
      intent: paid.intent,
      charge: paid.charge,
      amount,
      currency: paid.currency,
      status: held.has(paid.intent) ? 'pending' : 'succeeded',
      metadata,
      failureReason: null,
      created: seconds(new Date()),
    };
    refunds.set(refund.id, refund);
    refundEvent(refund, 'created');
    if (refund.status === 'succeeded') chargeRefunded(refund);
    return { refund };
  }

  function disputesOf(paid: PaidCharge): Dispute[] {
    return [...disputes.values()].filter((dispute) => dispute.intent === paid.intent);
  }

  function createRefund(call: Call): Reply {
    const intent = call.form.get('payment_intent') ?? '';
    const paid = find({ intent });
    if (paid === null) return missing('payment_intent');
    const typed = call.form.get('amount');
    const amount = typed === null ? unrefunded(paid) : Number(typed);
    const made = makeRefund(paid, amount, fieldsUnder(call.form, 'metadata'));
    return 'refused' in made ? made.refused : { status: 200, body: refundJson(made.refund) };
  }

  function listRefunds(call: Call): Reply {
    const intent = call.query.get('payment_intent');
    const charge = call.query.get('charge');
    const since = Number(call.query.get('created[gte]') ?? 'NaN');
    const rows = [...refunds.values()].filter((refund) => {
      if (intent !== null) return refund.intent === intent;
      if (charge !== null) return refund.charge === charge;
      return Number.isFinite(since) ? refund.created >= since : true;
    });
    return list('/v1/refunds', newest(rows).map(refundJson));
  }

  function listDisputes(call: Call): Reply {
    const since = Number(call.query.get('created[gte]') ?? 'NaN');
    const rows = [...disputes.values()].filter((dispute) =>
      Number.isFinite(since) ? dispute.created >= since : true,
    );
    return list('/v1/disputes', newest(rows).map(disputeJson));
  }

  /** The calls of refunds and disputes; null for a call that is not one of them. */
  function answer(call: Call): Reply | null {
    const { method, path } = call;
    if (method === 'POST' && path === '/v1/refunds') return createRefund(call);
    if (method === 'GET' && path === '/v1/refunds') return listRefunds(call);
    const refundId = /^\/v1\/refunds\/([^/]+)$/.exec(path)?.[1];
    if (method === 'GET' && refundId !== undefined) {
      const refund = refunds.get(refundId);
      return refund === undefined ? missing('refund') : { status: 200, body: refundJson(refund) };
    }
    if (method === 'GET' && path === '/v1/disputes') return listDisputes(call);
    const disputeId = /^\/v1\/disputes\/([^/]+)$/.exec(path)?.[1];
    if (method === 'GET' && disputeId !== undefined) {
      const dispute = disputes.get(disputeId);
      return dispute === undefined
        ? missing('dispute')
        : { status: 200, body: disputeJson(dispute) };
    }
    return null;
  }

  /**
   * What the tests do, with a JSON body:
   * - POST refunds/hold {paymentIntent}: its refunds stay pending.
   * - POST refunds/settle {refund, status: succeeded|failed, failureReason?}
   * - POST refunds/dashboard {paymentIntent, amount?}: a refund made in
   *   Stripe's dashboard, the whole rest unless given.
   * - POST disputes/open {paymentIntent, amount?, reason?}: the money and
   *   the fee are withdrawn.
   * - POST disputes/close {dispute, outcome: won|lost}
   * - GET state?paymentIntent=…: the refunds and disputes of a payment.
   */
  async function testRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const action = url.pathname.slice('/e2e/reversals/'.length);
    if (request.method === 'GET' && action === 'state') {
      const intent = url.searchParams.get('paymentIntent') ?? '';
      json(response, 200, {
        refunds: newest([...refunds.values()].filter((row) => row.intent === intent)).map(
          refundJson,
        ),
        disputes: newest([...disputes.values()].filter((row) => row.intent === intent)).map(
          disputeJson,
        ),
      });
      return;
    }
    if (request.method !== 'POST') {
      json(response, 405, { error: 'POST only' });
      return;
    }
    const body = JSON.parse((await readBody(request)) || '{}') as Record<string, unknown>;
    const intentOf = () => find({ intent: String(body.paymentIntent ?? '') });

    if (action === 'refunds/hold') {
      const paid = intentOf();
      if (paid === null) {
        json(response, 404, { error: 'No such payment intent' });
        return;
      }
      held.add(paid.intent);
      json(response, 200, {});
      return;
    }
    if (action === 'refunds/settle') {
      const refund = refunds.get(String(body.refund ?? ''));
      const status = body.status;
      if (refund === undefined) {
        json(response, 404, { error: 'No such refund' });
        return;
      }
      if (status !== 'succeeded' && status !== 'failed') {
        json(response, 400, { error: 'status is succeeded or failed' });
        return;
      }
      if (refund.status !== 'pending' && !(refund.status === 'succeeded' && status === 'failed')) {
        json(response, 409, { error: `The refund is ${refund.status}` });
        return;
      }
      refund.status = status;
      refund.failureReason =
        status === 'failed'
          ? typeof body.failureReason === 'string'
            ? body.failureReason
            : 'expired_or_canceled_card'
          : null;
      refundEvent(refund, status === 'failed' ? 'failed' : 'updated');
      if (status === 'succeeded') chargeRefunded(refund);
      await outbox.flush();
      json(response, 200, refundJson(refund));
      return;
    }
    if (action === 'refunds/dashboard') {
      const paid = intentOf();
      if (paid === null) {
        json(response, 404, { error: 'No such payment intent' });
        return;
      }
      const amount = body.amount === undefined ? unrefunded(paid) : Number(body.amount);
      const made = makeRefund(paid, amount, {});
      if ('refused' in made) {
        json(response, 409, made.refused.body);
        return;
      }
      await outbox.flush();
      json(response, 200, refundJson(made.refund));
      return;
    }
    if (action === 'disputes/open') {
      const paid = intentOf();
      if (paid === null) {
        json(response, 404, { error: 'No such payment intent' });
        return;
      }
      const amount = body.amount === undefined ? paid.amount : Number(body.amount);
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > paid.amount) {
        json(response, 400, { error: 'amount is a positive part of the payment' });
        return;
      }
      const created = seconds(new Date());
      const dispute: Dispute = {
        id: id('dp'),
        intent: paid.intent,
        charge: paid.charge,
        amount,
        currency: paid.currency,
        reason: typeof body.reason === 'string' ? body.reason : 'fraudulent',
        status: 'needs_response',
        created,
        evidenceDueBy: created + EVIDENCE_DAYS * 86_400,
        transactions: [
          { id: id('txn'), amount: -amount, fee: DISPUTE_FEE, currency: paid.currency, created },
        ],
      };
      disputes.set(dispute.id, dispute);
      disputeEvent(dispute, 'created');
      disputeEvent(dispute, 'funds_withdrawn');
      await outbox.flush();
      json(response, 200, disputeJson(dispute));
      return;
    }
    if (action === 'disputes/close') {
      const dispute = disputes.get(String(body.dispute ?? ''));
      const outcome = body.outcome;
      if (dispute === undefined) {
        json(response, 404, { error: 'No such dispute' });
        return;
      }
      if (outcome !== 'won' && outcome !== 'lost') {
        json(response, 400, { error: 'outcome is won or lost' });
        return;
      }
      if (dispute.status === 'won' || dispute.status === 'lost') {
        json(response, 409, { error: `The dispute is ${dispute.status}` });
        return;
      }
      dispute.status = outcome;
      if (outcome === 'won') {
        dispute.transactions.push({
          id: id('txn'),
          amount: dispute.amount,
          fee: 0,
          currency: dispute.currency,
          created: seconds(new Date()),
        });
        disputeEvent(dispute, 'funds_reinstated');
      }
      disputeEvent(dispute, 'closed');
      await outbox.flush();
      json(response, 200, disputeJson(dispute));
      return;
    }
    json(response, 404, { error: `Unknown action ${action}` });
  }

  return { answer, testRoute };
}

export type Reversals = ReturnType<typeof createReversals>;
