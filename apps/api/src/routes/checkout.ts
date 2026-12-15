import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { IntlMessageFormat } from 'intl-messageformat';
import type { ApiConfig } from '@aera/config';
import {
  attachCheckoutSession,
  endOrder,
  findAttachment,
  findBuyerOrder,
  isUuid,
  openOrder,
  OrderError,
  refundsOfPayments,
  type Database,
  type NewOrder,
  type OrderBuyer,
  type OrderRow,
  type TenantDb,
} from '@aera/db';
import {
  amountToPay,
  ORDER_KINDS,
  ORDER_STATUSES,
  PLATFORM_TIME_ZONE,
  tipAmount,
  tipMessage,
  type CheckoutAmountResult,
} from '@aera/domain';
import { EMAIL_PATTERN } from '@aera/email/jobs';
import { locales, messages, type Locale } from '@aera/i18n';
import type { PaymentProvider } from '@aera/payments';
import { viewerFor } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { contentViewerOf, type PurchaseKeys } from '../auth/purchase-key.js';
import { buyerOf, pageToBuyFrom, paymentsOf, returnUrlOf } from '../buying.js';
import { digest } from '../auth/tokens.js';
import { ApiError } from '../errors.js';
import { messageText, savedInboxSettings } from '../inbox.js';
import { fanOffers } from '../offers.js';
import { notFound, type LoadedPage } from '../page-view.js';
import { noteOrigin, originCookie } from '../origins.js';
import { providerFailure } from '../payouts.js';
import { fanPost, type FanContext } from '../posts.js';
import { boughtViews, productFilesOf } from '../purchases.js';
import { receiptText, renderReceipt, type ReceiptContent } from '../receipt.js';
import { creditedRefund, documentIssuer, sendCreditNote } from '../refunds.js';

/**
 * Buying from a creator's page (section 19; PRD F-2, F-3, E-3 to E-5):
 * a post on its own, a product or a tip, in the provider's embedded
 * checkout; and in the inbox (section 24; D-2, D-3) a paid message or an
 * attachment of the team's answer, signed in only.
 *
 * - The server works out what is sold and for how much, from the page as
 *   this viewer sees it; the browser only names it and, for a flexible
 *   price or a tip, the amount.
 * - Signed-in fans buy with their account. A guest gives an address and
 *   confirms the minimum age (F-14); the browser keeps a purchase key to
 *   see what it bought at once (F-55).
 * - The order opens first (and holds a licence key); then the provider's
 *   checkout. Should the provider fail, the order fails at once and lets go
 *   of the key. The order's state follows the provider's events (worker).
 */

export interface CheckoutRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  purchaseKeys: PurchaseKeys;
  limiter: Limiter;
  now: () => Date;
}

const MINUTE_MS = 60_000;

const creatorParams = z.object({ creatorId: z.string() });
const orderParams = creatorParams.extend({ orderId: z.string() });
const refundParams = orderParams.extend({ refundId: z.string() });

const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const common = {
  /** ISO 4217; one of the currencies the creator has a price in. */
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/)
    .transform((code) => code.toUpperCase()),
  /** Language of the checkout and the receipt. */
  locale: z.enum(locales),
  /** The page the fan buys on; the fan comes back there after TWINT (F-16). */
  returnUrl: z.string().max(2000),
  /** A guest's address (F-55); a signed-in fan buys with their account. */
  email: z.string().trim().toLowerCase().max(254).regex(EMAIL_PATTERN).nullable().default(null),
  /** A guest confirms the minimum age of 16 (F-14). */
  ageConfirmed: z.boolean().default(false),
};

const checkoutBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('post'),
    postId: z.string(),
    /** The fan's amount for a flexible price; a fixed price needs none. */
    amount: amount.nullable().default(null),
    ...common,
  }),
  z.object({
    kind: z.literal('product'),
    productId: z.string(),
    amount: amount.nullable().default(null),
    ...common,
  }),
  z.object({
    kind: z.literal('tip'),
    amount,
    /** One line, optional (F-58). */
    message: z.string().max(4000).nullable().default(null),
    ...common,
  }),
  z.object({
    kind: z.literal('message'),
    /** The paid message (F-73 point 2); it reaches the page once paid. */
    text: z.string().max(10_000),
    ...common,
  }),
  z.object({
    kind: z.literal('attachment'),
    /** An attachment of the team's answer in the fan's own conversation (D-3). */
    attachmentId: z.string(),
    ...common,
  }),
]);

type CheckoutBody = z.infer<typeof checkoutBody>;

const checkoutView = z.object({
  orderId: z.string(),
  /** For Stripe.js to show the embedded checkout. */
  clientSecret: z.string(),
  publishableKey: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  /** The checkout ends unpaid at this time. */
  expiresAt: z.date(),
});

const orderView = z.object({
  id: z.string(),
  kind: z.enum(ORDER_KINDS),
  status: z.enum(ORDER_STATUSES),
  postId: z.string().nullable(),
  productId: z.string().nullable(),
  amount: z.number().int(),
  currency: z.string(),
  paidAt: z.date().nullable(),
  receiptNumber: z.string().nullable(),
  /** The licence key of a paid product, while the buyer may see the product. */
  licenseKey: z.string().nullable(),
  /** A paid product's checked files, for /v1/creators/:creatorId/media/:mediaId/files/original. */
  files: z.array(z.object({ mediaId: z.string(), fileName: z.string(), byteSize: z.number() })),
});

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
const conflict = (code: string, message: string) => new ApiError(409, code, message);

function amountOrThrow(result: CheckoutAmountResult): number {
  if (result.ok) return result.amount;
  throw unprocessable(`amount_${result.problem}`, 'The amount does not fit the price');
}

/** What the fan sees in the checkout: what they buy and from whom. */
function lineItem(
  locale: Locale,
  kind: 'post' | 'untitled' | 'product' | 'tip' | 'message' | 'attachment',
  item: string,
  page: string,
): string {
  const text = messages[locale].checkout.lineItem;
  return String(new IntlMessageFormat(text, locale).format({ kind, item, page }));
}

export const checkoutRoutes: FastifyPluginAsyncZod<CheckoutRouteDeps> = async (app, deps) => {
  const { config, db, purchaseKeys, limiter, now } = deps;
  const tenancy = { kind: 'creator' } as const;

  /** The price in force of a post or product in a currency. */
  async function priceOf(
    tenant: TenantDb,
    item: { postId: string } | { productId: string },
    currency: string,
  ) {
    const price = await tenant.price.findFirst({
      where: { ...item, currency, supersededAt: null },
      select: { id: true, kind: true, amount: true, currency: true },
    });
    if (price === null) {
      throw unprocessable('currency_unavailable', 'There is no price in this currency');
    }
    return { ...price, currency: price.currency.trim() };
  }

  type Sale = {
    readonly order: (buyer: OrderBuyer) => NewOrder;
    readonly description: string;
  };

  async function postSale(
    request: FastifyRequest,
    tenant: TenantDb,
    loaded: LoadedPage,
    body: Extract<CheckoutBody, { kind: 'post' }>,
  ): Promise<Sale> {
    if (!isUuid(body.postId)) throw notFound();
    const at = now();
    const viewer = contentViewerOf(request);
    const { creatorId } = tenant;
    const context: FanContext = {
      tenant,
      search: db.search,
      decide: (ids) => app.access.canAccessMany(viewer, creatorId, 'post', ids),
      tiers: loaded.offers.tiers,
      glass: loaded.glass,
      currencies: config.currencies,
      voterId: null,
      now: at,
    };
    const view = await fanPost(context, body.postId);
    if (view === null) throw notFound();
    if (view.unlock === null) throw conflict('already_open', 'This post is open to you already');
    if (view.unlock.single === null) {
      throw conflict('not_for_sale', 'This post is not sold on its own');
    }
    const price = await priceOf(tenant, { postId: body.postId }, body.currency);
    const toPay = amountOrThrow(amountToPay(price, body.amount));
    const title = view.title ?? '';
    return {
      order: (buyer) => ({
        kind: 'post',
        postId: body.postId,
        priceId: price.id,
        amount: toPay,
        currency: price.currency,
        buyer,
        locale: body.locale,
      }),
      description: lineItem(
        body.locale,
        title.trim() === '' ? 'untitled' : 'post',
        title,
        loaded.page.name,
      ),
    };
  }

  async function productSale(
    tenant: TenantDb,
    loaded: LoadedPage,
    body: Extract<CheckoutBody, { kind: 'product' }>,
  ): Promise<Sale> {
    // Fans find products in the shop of the page only.
    const shown = loaded.sections.includes('shop')
      ? fanOffers(loaded.offers).products.find((product) => product.id === body.productId)
      : undefined;
    if (shown === undefined) throw notFound();
    if (!shown.buyable) throw conflict('sold_out', 'This product cannot be bought right now');
    const price = await priceOf(tenant, { productId: body.productId }, body.currency);
    const toPay = amountOrThrow(amountToPay(price, body.amount));
    return {
      order: (buyer) => ({
        kind: 'product',
        productId: body.productId,
        priceId: price.id,
        amount: toPay,
        currency: price.currency,
        buyer,
        locale: body.locale,
      }),
      description: lineItem(body.locale, 'product', shown.name, loaded.page.name),
    };
  }

  function tipSale(loaded: LoadedPage, body: Extract<CheckoutBody, { kind: 'tip' }>): Sale {
    if (!loaded.sections.includes('tips')) throw notFound();
    // F-40: a tip may be in any currency the platform takes, with the same limits.
    if (!config.currencies.includes(body.currency)) {
      throw unprocessable('currency_unavailable', 'The platform takes no tips in this currency');
    }
    const toPay = amountOrThrow(tipAmount(body.amount, body.currency));
    const message = tipMessage(body.message, config.checkout.tipMessageMaxLength);
    if (!message.ok) throw unprocessable(`message_${message.problem}`, 'The message is invalid');
    return {
      order: (buyer) => ({
        kind: 'tip',
        amount: toPay,
        currency: body.currency,
        tipMessage: message.message,
        buyer,
        locale: body.locale,
      }),
      description: lineItem(body.locale, 'tip', '', loaded.page.name),
    };
  }

  /** The inbox is for signed-in fans only (F-73 point 1): the answer has to reach them. */
  function signedInBuyer(request: FastifyRequest) {
    if (request.viewer === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
    return viewerFor(request.viewer) as { readonly kind: 'user'; readonly userId: string };
  }

  async function messageSale(
    request: FastifyRequest,
    tenant: TenantDb,
    loaded: LoadedPage,
    body: Extract<CheckoutBody, { kind: 'message' }>,
  ): Promise<Sale> {
    const viewer = signedInBuyer(request);
    const terms = await app.access.writeTerms(viewer, tenant.creatorId);
    if (terms === 'closed')
      throw new ApiError(403, 'inbox_closed', 'You cannot write to this page');
    if (terms === 'free') throw conflict('message_free', 'Writing to this page is free');
    const text = messageText(body.text);
    const settings = await savedInboxSettings(tenant, config, now());
    const price = settings.prices.find((held) => held.currency === body.currency);
    if (price === undefined) {
      throw unprocessable('currency_unavailable', 'There is no price in this currency');
    }
    return {
      order: (buyer) => ({
        kind: 'message',
        priceId: price.id,
        messageBody: text,
        amount: price.amount,
        currency: price.currency,
        buyer,
        locale: body.locale,
      }),
      description: lineItem(body.locale, 'message', '', loaded.page.name),
    };
  }

  async function attachmentSale(
    request: FastifyRequest,
    tenant: TenantDb,
    loaded: LoadedPage,
    body: Extract<CheckoutBody, { kind: 'attachment' }>,
  ): Promise<Sale> {
    const viewer = signedInBuyer(request);
    const { creatorId } = tenant;
    const attachment = await findAttachment(tenant, body.attachmentId);
    // Only the fan of its conversation buys it, while they may read it (A-4).
    if (attachment === null || attachment.fanId !== viewer.userId) throw notFound();
    const side = await app.access.conversationAccess(viewer, creatorId, attachment.conversationId);
    if (side === null || attachment.lockedAt !== null) throw notFound();
    if (!attachment.paid) throw conflict('not_for_sale', 'This attachment is free');
    const open = await app.access.canAccess(viewer, {
      creatorId,
      type: 'attachment',
      id: attachment.id,
    });
    if (open.allowed) throw conflict('already_open', 'This attachment is open to you already');
    const price = await tenant.price.findFirst({
      where: { attachmentId: attachment.id, currency: body.currency, supersededAt: null },
      select: { id: true, amount: true, currency: true },
    });
    if (price === null) {
      throw unprocessable('currency_unavailable', 'There is no price in this currency');
    }
    return {
      order: (buyer) => ({
        kind: 'attachment',
        attachmentId: attachment.id,
        priceId: price.id,
        amount: price.amount,
        currency: price.currency.trim(),
        buyer,
        locale: body.locale,
      }),
      description: lineItem(body.locale, 'attachment', '', loaded.page.name),
    };
  }

  app.post(
    '/v1/creators/:creatorId/checkout',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Kauf'],
        summary:
          'Opens the checkout for a post, a product or a tip, also as a guest; for a paid message or attachment',
        params: creatorParams,
        body: checkoutBody,
        response: { 201: checkoutView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const { provider, publishableKey } = paymentsOf(config, deps.provider, request);
      const { body } = request;
      const returnUrl = returnUrlOf(body.returnUrl, config);
      const { tenant, loaded } = await pageToBuyFrom(
        app,
        db,
        config,
        request,
        request.params.creatorId,
      );
      let sale: Sale;
      switch (body.kind) {
        case 'post':
          sale = await postSale(request, tenant, loaded, body);
          break;
        case 'product':
          sale = await productSale(tenant, loaded, body);
          break;
        case 'tip':
          sale = tipSale(loaded, body);
          break;
        case 'message':
          sale = await messageSale(request, tenant, loaded, body);
          break;
        case 'attachment':
          sale = await attachmentSale(request, tenant, loaded, body);
          break;
      }
      // Until F-19 (bot protection): one address cannot hold every licence key.
      await withinLimit(limiter, `checkout:ip:${digest(request.ip)}`, config.checkout.perIpPerHour);
      const { buyer, email } = buyerOf(request, reply, body, purchaseKeys);

      let order: OrderRow;
      try {
        order = await openOrder(tenant, sale.order(buyer));
      } catch (error) {
        if (error instanceof OrderError && error.code === 'sold_out') {
          throw conflict('sold_out', 'This product cannot be bought right now');
        }
        throw error;
      }
      // A purchase on the page keeps the channel the fan came through (F-48).
      if (order.kind === 'post' || order.kind === 'product' || order.kind === 'tip') {
        await noteOrigin(db, originCookie(config), request, tenant.creatorId, {
          orderId: order.id,
        });
      }
      returnUrl.searchParams.set('order', order.id);
      const expiresAt = new Date(now().getTime() + config.checkout.expiryMinutes * MINUTE_MS);
      let checkout;
      try {
        checkout = await provider.createCheckout({
          orderId: order.id,
          creatorId: tenant.creatorId,
          description: sale.description,
          amount: order.amount,
          currency: order.currency,
          email,
          locale: order.locale,
          returnUrl: returnUrl.toString(),
          expiresAt,
          automaticTax: config.checkout.automaticTax,
          idempotencyKey: `checkout/${order.id}`,
        });
        if (checkout.clientSecret === null) throw new Error('An open checkout without its secret');
      } catch (error) {
        // Nothing was paid: the order ends and lets go of its licence key.
        await endOrder(tenant, { orderId: order.id, status: 'failed', at: now() });
        request.log.error({ err: error, orderId: order.id }, 'checkout not opened');
        throw Object.assign(providerFailure(error), { cause: error });
      }
      await attachCheckoutSession(tenant, order.id, checkout.id);
      return reply.code(201).send({
        orderId: order.id,
        clientSecret: checkout.clientSecret,
        publishableKey,
        amount: order.amount,
        currency: order.currency,
        expiresAt: checkout.expiresAt,
      });
    },
  );

  app.get(
    '/v1/creators/:creatorId/orders/:orderId',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Kauf'],
        summary: 'Where an order stands, for its buyer or the guest browser that placed it',
        params: orderParams,
        response: { 200: orderView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, orderId } = request.params;
      // Only the buyer follows an order, also once the page is gone (A-4).
      if (!isUuid(creatorId)) throw notFound();
      const order = await findBuyerOrder(db.forCreator(creatorId), orderId, {
        userId: request.viewer?.user.id ?? null,
        claimHash: request.purchaseClaim,
      });
      if (order === null) throw notFound();
      const bought =
        order.status === 'paid' && order.kind === 'product'
          ? (await boughtViews(app.access, db, contentViewerOf(request), creatorId, [order])).get(
              order.id,
            )
          : undefined;
      // The files only of a product the access check let the buyer open (title set).
      const files =
        bought?.title != null && order.productId !== null
          ? ((await productFilesOf(db.forCreator(creatorId), [order.productId])).get(
              order.productId,
            ) ?? [])
          : [];
      return {
        id: order.id,
        kind: order.kind,
        status: order.status,
        postId: order.postId,
        productId: order.productId,
        amount: order.amount,
        currency: order.currency,
        paidAt: order.paidAt,
        receiptNumber: order.receiptNumber,
        licenseKey: bought?.licenseKey ?? null,
        files,
      };
    },
  );

  /** What a receipt or credit note says about an order: the page, the title, the address. */
  async function documentFacts(
    request: FastifyRequest,
    tenant: TenantDb,
    order: OrderRow,
  ): Promise<Pick<ReceiptContent, 'pageName' | 'item' | 'buyerEmail'>> {
    const page = await tenant.page.findUnique({
      where: { creatorId: tenant.creatorId },
      select: { name: true },
    });
    if (page === null) throw notFound();
    const [bought, [address]] = await Promise.all([
      boughtViews(app.access, db, contentViewerOf(request), tenant.creatorId, [order]),
      order.buyerId === null ? Promise.resolve([]) : db.mail.addressesOf([order.buyerId]),
    ]);
    // A title only where the buyer may still see what they bought.
    const title = bought.get(order.id)?.title ?? null;
    return {
      pageName: page.name,
      item:
        order.kind === 'post' || order.kind === 'product'
          ? { kind: order.kind, title }
          : { kind: order.kind },
      buyerEmail: address?.email ?? null,
    };
  }

  /** The buyer's own order, or 404: a signed-in buyer, or the guest browser with its key. */
  async function buyersOrder(
    request: FastifyRequest<{ Params: z.infer<typeof orderParams> }>,
  ): Promise<{ tenant: TenantDb; order: OrderRow }> {
    const { creatorId, orderId } = request.params;
    if (!isUuid(creatorId)) throw notFound();
    const tenant = db.forCreator(creatorId);
    const order = await findBuyerOrder(tenant, orderId, {
      userId: request.viewer?.user.id ?? null,
      claimHash: request.purchaseClaim,
    });
    if (order === null) throw notFound();
    return { tenant, order };
  }

  app.get(
    '/v1/creators/:creatorId/orders/:orderId/receipt',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Kauf'],
        summary: 'The receipt of a paid order as a PDF, for its buyer (F-57)',
        params: orderParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { tenant, order } = await buyersOrder(request);
      if (order.status !== 'paid' || order.paidAt === null || order.receiptNumber === null) {
        throw notFound();
      }
      const issuer = documentIssuer(config);
      const content: ReceiptContent = {
        locale: order.locale,
        issuer,
        number: order.receiptNumber,
        paidAt: order.paidAt,
        timeZone: PLATFORM_TIME_ZONE,
        ...(await documentFacts(request, tenant, order)),
        amount: order.amount,
        currency: order.currency,
        paymentMethod: order.paymentMethod,
      };
      const pdf = await renderReceipt(content);
      reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${receiptText(content).fileName}"`);
      return reply.send(pdf);
    },
  );

  app.get(
    '/v1/creators/:creatorId/orders/:orderId/refunds/:refundId/credit-note',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Kauf'],
        summary: 'The credit note of a refund of a paid order as a PDF, for its buyer (section 22)',
        params: refundParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { tenant, order } = await buyersOrder(request);
      if (order.status !== 'paid' || order.paymentId === null) throw notFound();
      const refunds = await refundsOfPayments(tenant, [order.paymentId]);
      const refund = creditedRefund(refunds.get(order.paymentId), request.params.refundId);
      if (refund === null) throw notFound();
      const issuer = documentIssuer(config);
      return sendCreditNote(reply, {
        locale: order.locale,
        issuer,
        number: refund.creditNoteNumber,
        refundedAt: refund.succeededAt,
        timeZone: PLATFORM_TIME_ZONE,
        receiptNumber: order.receiptNumber,
        ...(await documentFacts(request, tenant, order)),
        amount: Number(refund.amount),
        currency: refund.currency,
        full: refund.full === true,
        paymentMethod: order.paymentMethod,
      });
    },
  );
};
