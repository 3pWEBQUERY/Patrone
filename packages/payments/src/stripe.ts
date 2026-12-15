import Stripe from 'stripe';
import type { StripeConfig } from '@aera/config';
import {
  CAPABILITY_STATUSES,
  MONTHLY_PAYOUT_DAY,
  WEEKLY_PAYOUT_DAY,
  type CapabilityStatus,
  type PayoutInterval,
} from '@aera/domain';
import {
  ProviderError,
  ProviderSignatureError,
  type CheckoutPayment,
  type CheckoutSetup,
  type CheckoutStatus,
  type LinkRequest,
  type NewAccount,
  type NewCheckout,
  type NewTransfer,
  type PaymentProvider,
  type ProviderAccount,
  type ProviderCheckout,
  type ProviderEvent,
  type ProviderBalance,
  type ProviderBalanceAmount,
  type ProviderPayout,
  type ProviderPayoutStatus,
  type ProviderTransfer,
} from './provider.js';
import {
  CREATOR_KEY,
  HOLDER_KEY,
  ORDER_KEY,
  RECOVERY_KEY,
  SUBSCRIPTION_KEY,
  TRANSFER_KEY,
  bookedPayment,
  call,
  idOf,
  metadataValue,
  paged,
} from './stripe-common.js';
import { membershipMethods } from './stripe-memberships.js';
import { reversalMethods } from './stripe-reversals.js';

export { feeInPaymentCurrency, providerError } from './stripe-common.js';
export { toInvoice, toSubscription } from './stripe-memberships.js';

/**
 * The Stripe adapter (PRD section 9; F-26, F-09).
 *
 * - Accounts v2 with the recipient configuration: the platform charges the
 *   fan and transfers the creator's share (separate charges and transfers),
 *   so creators only receive transfers and pay out. Stripe's Express
 *   dashboard lets the holder see payouts; the platform collects fees and
 *   carries losses.
 * - Every write sends an idempotency key the caller derives from what it
 *   does, so a retry never does it twice.
 * - Events come thin: only ids. Whatever handles one reads the object again,
 *   so the order of delivery does not matter.
 * - Fans pay in Stripe's embedded checkout (section 19): one line with the
 *   final price, tax included (F-56), dynamic payment methods (TWINT shows
 *   for CHF), no Adaptive Pricing, as Aera's prices are set per currency.
 */

/** Stripe's label for this checkout flow in the Dashboard. */
const CHECKOUT_FLOW = 'aera_einzelkauf_qzmwtrkx';
/** What a retrieved checkout needs to tell whether and how it was paid. */
// A checkout in setup mode (section 21) brings the payment method it saved.
const CHECKOUT_EXPAND = ['payment_intent.latest_charge.balance_transaction', 'setup_intent'];

/** Where a test points the client: a local server that speaks Stripe's API. */
export interface StripeEndpoint {
  readonly host: string;
  readonly port: number;
  readonly protocol: 'http' | 'https';
}

export interface StripeProviderOptions {
  /** Tests only. */
  readonly endpoint?: StripeEndpoint;
  /** Seconds a webhook signature stays valid (Stripe's default: 300). */
  readonly signatureTolerance?: number;
  /** Network retries per request; Stripe repeats with the same idempotency key. */
  readonly maxNetworkRetries?: number;
}

const STATUSES: ReadonlySet<string> = new Set(CAPABILITY_STATUSES);

function capability(
  status: string | undefined,
  details: readonly { code: string; resolution: string }[] | undefined,
): { status: CapabilityStatus | null; reasons: string[]; provideInfo: boolean } {
  return {
    status: status !== undefined && STATUSES.has(status) ? (status as CapabilityStatus) : null,
    reasons: (details ?? []).map((detail) => detail.code),
    provideInfo: (details ?? []).some((detail) => detail.resolution === 'provide_info'),
  };
}

/** Reads what Aera keeps of a v2 account. Exported for tests. */
export function toProviderAccount(account: Stripe.V2.Core.Account): ProviderAccount {
  const balance = account.configuration?.recipient?.capabilities?.stripe_balance;
  const transfers = capability(
    balance?.stripe_transfers?.status,
    balance?.stripe_transfers?.status_details,
  );
  const payouts = capability(balance?.payouts?.status, balance?.payouts?.status_details);
  const entries = account.requirements?.entries ?? [];
  const userMustAct = entries.some(
    (entry) =>
      entry.awaiting_action_from === 'user' && entry.minimum_deadline.status !== 'eventually_due',
  );
  // Typed as an optional string, but Stripe answers `time: null` when a
  // requirement is past due without a date; null is not 1 January 1970.
  const deadline: unknown = account.requirements?.summary?.minimum_deadline?.time;
  const creatorId = account.metadata?.[CREATOR_KEY];
  return {
    id: account.id,
    creatorId: typeof creatorId === 'string' && creatorId !== '' ? creatorId : null,
    transfers: transfers.status,
    payouts: payouts.status,
    actionNeeded: userMustAct || transfers.provideInfo || payouts.provideInfo,
    deadline: typeof deadline === 'string' && deadline !== '' ? new Date(deadline) : null,
    reasons: [...new Set([...transfers.reasons, ...payouts.reasons])].sort(),
    closed: account.closed === true,
  };
}

const INCLUDE: Stripe.V2.Core.AccountRetrieveParams.Include[] = [
  'configuration.recipient',
  'requirements',
];

function toTransfer(transfer: Stripe.Transfer): ProviderTransfer {
  const destination = transfer.destination;
  const transferId = transfer.metadata?.[TRANSFER_KEY];
  return {
    id: transfer.id,
    amount: BigInt(transfer.amount),
    currency: transfer.currency.toUpperCase(),
    destination:
      destination === null ? null : typeof destination === 'string' ? destination : destination.id,
    amountReversed: BigInt(transfer.amount_reversed),
    transferId: typeof transferId === 'string' && transferId !== '' ? transferId : null,
    createdAt: new Date(transfer.created * 1000),
  };
}

const PAYOUT_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'in_transit',
  'paid',
  'failed',
  'canceled',
]);

function toPayout(payout: Stripe.Payout): ProviderPayout {
  if (!PAYOUT_STATUSES.has(payout.status)) {
    throw new ProviderError('rejected', `Unknown payout status ${payout.status}`);
  }
  return {
    id: payout.id,
    amount: BigInt(payout.amount),
    currency: payout.currency.toUpperCase(),
    status: payout.status as ProviderPayoutStatus,
    arrivalAt: new Date(payout.arrival_date * 1000),
    failureCode: payout.failure_code ?? null,
    createdAt: new Date(payout.created * 1000),
  };
}

function toBalanceAmounts(
  amounts: readonly { readonly amount: number; readonly currency: string }[],
): ProviderBalanceAmount[] {
  return amounts
    .map((entry) => ({ currency: entry.currency.toUpperCase(), amount: BigInt(entry.amount) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

function toBalance(balance: Stripe.Balance): ProviderBalance {
  return {
    available: toBalanceAmounts(balance.available),
    pending: toBalanceAmounts(balance.pending),
  };
}

function toInterval(interval: string | null | undefined): PayoutInterval | null {
  return interval === 'daily' || interval === 'weekly' || interval === 'monthly' ? interval : null;
}

/** Stripe's amount for a bigint; refuses what JavaScript cannot carry exactly. */
function stripeAmount(amount: bigint): number {
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('A transfer needs a positive amount Stripe can carry');
  }
  return Number(amount);
}

const CHECKOUT_STATUSES: ReadonlySet<string> = new Set(['open', 'complete', 'expired']);

function checkoutPayment(session: Stripe.Checkout.Session): CheckoutPayment | null {
  if (session.payment_status !== 'paid') return null;
  return (
    bookedPayment(session.payment_intent, session.total_details?.amount_tax ?? 0)?.payment ?? null
  );
}

/** The payment method a checkout in setup mode saved; read with its setup intent expanded. */
function checkoutSetup(session: Stripe.Checkout.Session): CheckoutSetup {
  const intent = session.setup_intent;
  if (intent === null) return { succeeded: false, paymentMethodId: null, mandateId: null };
  if (typeof intent === 'string') {
    throw new ProviderError('rejected', 'The checkout was read without its setup intent');
  }
  return {
    succeeded: intent.status === 'succeeded',
    paymentMethodId: idOf(intent.payment_method),
    mandateId: idOf(intent.mandate),
  };
}

/** Reads what Aera keeps of a checkout session. Exported for tests. */
export function toCheckout(session: Stripe.Checkout.Session): ProviderCheckout {
  if (session.status === null || !CHECKOUT_STATUSES.has(session.status)) {
    throw new ProviderError('rejected', `Unknown checkout status ${String(session.status)}`);
  }
  const status = session.status as CheckoutStatus;
  return {
    id: session.id,
    clientSecret: status === 'open' ? session.client_secret : null,
    status,
    paid: session.payment_status === 'paid',
    orderId:
      metadataValue(session.metadata, ORDER_KEY) ??
      (session.mode === 'payment' ? session.client_reference_id : null),
    subscriptionId: metadataValue(session.metadata, SUBSCRIPTION_KEY),
    creatorId: metadataValue(session.metadata, CREATOR_KEY),
    providerSubscriptionId: idOf(session.subscription),
    amount: session.amount_total,
    currency: session.currency === null ? null : session.currency.toUpperCase(),
    expiresAt: new Date(session.expires_at * 1000),
    payment: checkoutPayment(session),
    recoveryId: metadataValue(session.metadata, RECOVERY_KEY),
    setup: session.mode === 'setup' ? checkoutSetup(session) : null,
  };
}

export function createStripeProvider(
  config: StripeConfig,
  options: StripeProviderOptions = {},
): PaymentProvider {
  // Tests point the client at a local server; the configuration refuses
  // that in production and with a live key.
  const endpoint = options.endpoint ?? config.endpoint;
  const stripe = new Stripe(config.secretKey, {
    apiVersion: '2026-11-18.endive',
    maxNetworkRetries: options.maxNetworkRetries ?? 2,
    timeout: 30_000,
    appInfo: { name: 'Aera' },
    ...(endpoint === null
      ? {}
      : { host: endpoint.host, port: endpoint.port, protocol: endpoint.protocol }),
  });
  const tolerance = options.signatureTolerance ?? 300;

  return {
    livemode: config.livemode,
    ...membershipMethods(stripe, toCheckout, { testClocks: config.testClocks }),
    ...reversalMethods(stripe),

    createCheckout: (input: NewCheckout) =>
      call(async () => {
        if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
          throw new RangeError('A checkout needs a positive whole amount');
        }
        const metadata = { [ORDER_KEY]: input.orderId, [CREATOR_KEY]: input.creatorId };
        const session = await stripe.checkout.sessions.create(
          {
            mode: 'payment',
            ui_mode: 'embedded_page',
            redirect_on_completion: 'if_required',
            return_url: input.returnUrl,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: input.currency.toLowerCase(),
                  unit_amount: input.amount,
                  tax_behavior: 'inclusive',
                  product_data: { name: input.description },
                },
              },
            ],
            customer_email: input.email,
            client_reference_id: input.orderId,
            metadata,
            payment_intent_data: { metadata },
            locale: input.locale === 'de-CH' ? 'de' : 'en',
            expires_at: Math.floor(input.expiresAt.getTime() / 1000),
            adaptive_pricing: { enabled: false },
            automatic_tax: { enabled: input.automaticTax },
            integration_identifier: CHECKOUT_FLOW,
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toCheckout(session);
      }),

    retrieveCheckout: (checkoutId) =>
      call(async () =>
        toCheckout(
          await stripe.checkout.sessions.retrieve(checkoutId, { expand: CHECKOUT_EXPAND }),
        ),
      ),

    expireCheckout: (checkoutId) =>
      call(async () => {
        const session = await stripe.checkout.sessions.retrieve(checkoutId, {
          expand: CHECKOUT_EXPAND,
        });
        if (session.status === 'expired') return toCheckout(session);
        // Stripe refuses a session that is no longer open; so does this.
        return toCheckout(
          await stripe.checkout.sessions.expire(checkoutId, { expand: CHECKOUT_EXPAND }),
        );
      }),

    createAccount: (input: NewAccount) =>
      call(async () => {
        const account = await stripe.v2.core.accounts.create(
          {
            contact_email: input.email,
            display_name: input.displayName,
            dashboard: 'express',
            identity: {
              country: input.country.toLowerCase(),
              // The person with parental responsibility holds it as an individual (F-09).
              ...(input.holder === 'guardian' ? { entity_type: 'individual' as const } : {}),
            },
            configuration: {
              recipient: {
                capabilities: { stripe_balance: { stripe_transfers: { requested: true } } },
              },
            },
            defaults: {
              locales: [input.locale === 'de-CH' ? 'de' : 'en'],
              responsibilities: { fees_collector: 'application', losses_collector: 'application' },
            },
            metadata: { [CREATOR_KEY]: input.creatorId, [HOLDER_KEY]: input.holder },
            include: INCLUDE,
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toProviderAccount(account);
      }),

    retrieveAccount: (accountId) =>
      call(async () =>
        toProviderAccount(await stripe.v2.core.accounts.retrieve(accountId, { include: INCLUDE })),
      ),

    listAccounts: () =>
      paged(
        stripe.v2.core.accounts.list({ applied_configurations: ['recipient'], limit: 100 }),
        (account) => toProviderAccount(account),
      ),

    link: (request: LinkRequest) =>
      call(async () => {
        const useCase: Stripe.V2.Core.AccountLinkCreateParams.UseCase =
          request.purpose === 'dashboard'
            ? {
                type: 'account_dashboard',
                account_dashboard: { refresh_url: request.refreshUrl },
              }
            : {
                type: 'account_onboarding',
                account_onboarding: {
                  refresh_url: request.refreshUrl,
                  return_url: request.returnUrl,
                  // Everything at once, so payouts do not stop later for details.
                  collection_options: { fields: 'eventually_due' },
                },
              };
        const link = await stripe.v2.core.accountLinks.create(
          { account: request.accountId, use_case: useCase },
          { idempotencyKey: request.idempotencyKey },
        );
        return { url: link.url, expiresAt: new Date(link.expires_at) };
      }),

    payoutInterval: (accountId) =>
      call(async () => {
        const settings = await stripe.balanceSettings.retrieve({}, { stripeAccount: accountId });
        return toInterval(settings.payments.payouts?.schedule?.interval);
      }),

    setPayoutInterval: (accountId, interval, idempotencyKey) =>
      call(async () => {
        const schedule: Stripe.BalanceSettingsUpdateParams.Payments.Payouts.Schedule =
          interval === 'weekly'
            ? { interval, weekly_payout_days: [WEEKLY_PAYOUT_DAY] }
            : interval === 'monthly'
              ? { interval, monthly_payout_days: [MONTHLY_PAYOUT_DAY] }
              : { interval };
        const settings = await stripe.balanceSettings.update(
          { payments: { payouts: { schedule } } },
          { stripeAccount: accountId, idempotencyKey },
        );
        return toInterval(settings.payments.payouts?.schedule?.interval);
      }),

    createTransfer: (input: NewTransfer) =>
      call(async () => {
        const transfer = await stripe.transfers.create(
          {
            amount: stripeAmount(input.amount),
            currency: input.currency.toLowerCase(),
            destination: input.destination,
            ...(input.sourceCharge === null ? {} : { source_transaction: input.sourceCharge }),
            metadata: { [TRANSFER_KEY]: input.transferId, [CREATOR_KEY]: input.creatorId },
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toTransfer(transfer);
      }),

    retrieveTransfer: (transferId) =>
      call(async () => toTransfer(await stripe.transfers.retrieve(transferId))),

    listTransfers: (from, destination) =>
      paged(
        stripe.transfers.list({
          created: { gte: Math.floor(from.getTime() / 1000) },
          ...(destination === undefined ? {} : { destination }),
          limit: 100,
        }),
        toTransfer,
      ),

    retrievePayout: (accountId, payoutId) =>
      call(async () =>
        toPayout(await stripe.payouts.retrieve(payoutId, {}, { stripeAccount: accountId })),
      ),

    listPayouts: (accountId, from) =>
      paged(
        stripe.payouts.list(
          { created: { gte: Math.floor(from.getTime() / 1000) }, limit: 100 },
          { stripeAccount: accountId },
        ),
        toPayout,
      ),

    retrieveBalance: (accountId) =>
      call(async () => toBalance(await stripe.balance.retrieve({}, { stripeAccount: accountId }))),

    closeAccount: (accountId, idempotencyKey) =>
      call(async () => {
        // Every configuration of the account must be named, as a safeguard
        // against closing the wrong one: Aera's accounts only receive transfers.
        await stripe.v2.core.accounts.close(
          accountId,
          { applied_configurations: ['recipient'] },
          { idempotencyKey },
        );
      }),

    parseEvent(payload, signature): ProviderEvent {
      if (config.webhookSecret === null) {
        throw new ProviderSignatureError('No signing secret is configured');
      }
      // The platform's destination first, then the one for connected
      // accounts, if there is one: an event is taken once either holds.
      const secrets =
        config.connectedWebhookSecret === null
          ? [config.webhookSecret]
          : [config.webhookSecret, config.connectedWebhookSecret];
      let event: Stripe.V2.Core.EventNotification | undefined;
      for (const secret of secrets) {
        try {
          event = stripe.parseEventNotification(payload, signature, secret, tolerance);
          break;
        } catch (error) {
          if (error instanceof Stripe.errors.StripeSignatureVerificationError) continue;
          // The JSON is read only once the signature holds.
          if (error instanceof SyntaxError)
            throw new ProviderSignatureError('The payload is no JSON');
          throw error;
        }
      }
      if (event === undefined) {
        throw new ProviderSignatureError('The signature does not match the payload');
      }
      // A singleton such as the balance has a type but no id.
      const related =
        'related_object' in event
          ? (event.related_object as { readonly id?: string; readonly type: string } | null)
          : null;
      const context = event.context?.toString() ?? '';
      return {
        id: event.id,
        type: event.type,
        livemode: event.livemode,
        accountId: context === '' ? null : context,
        relatedObject: related?.id === undefined ? null : { id: related.id, type: related.type },
        occurredAt: new Date(event.created),
      };
    },
  };
}
