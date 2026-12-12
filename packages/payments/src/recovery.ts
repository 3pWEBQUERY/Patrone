import type { InvoicePayResult, PaymentProvider } from './provider.js';

/** The key of what follows a checkout for a new payment method; the API and the worker share it. */
export function recoveryCheckoutKey(recoveryId: string, checkoutId: string): string {
  return `recovery/${recoveryId}/checkout/${checkoutId}`;
}

/**
 * Pays the open invoice of a payment recovery with a new payment method
 * (section 21, F-66): the method becomes the subscription's, so that the
 * next payments use it too, and the invoice is paid with it at once.
 *
 * The API does this with the fan on the page, who can then confirm a
 * payment that asks for it (3-D Secure). When the checkout's event comes,
 * the worker moves the subscription to the method under the same key and
 * pays only if, a while later, nothing paid or tried the invoice since
 * (apps/worker/src/recoveries.ts). Each attempt sends its own keys, derived
 * from `key`, so a retry of the same attempt repeats nothing.
 */
export async function payWithNewMethod(
  provider: Pick<PaymentProvider, 'setPaymentMethod' | 'payInvoice'>,
  input: {
    readonly providerSubscriptionId: string;
    readonly providerInvoiceId: string;
    readonly paymentMethodId: string;
    /** The mandate the method keeps (TWINT); null for a card. */
    readonly mandateId: string | null;
    readonly onSession: boolean;
    /** Names the attempt, e.g. the recovery and the checkout that gave the method. */
    readonly key: string;
  },
): Promise<InvoicePayResult> {
  await provider.setPaymentMethod({
    id: input.providerSubscriptionId,
    paymentMethodId: input.paymentMethodId,
    idempotencyKey: `${input.key}/method`,
  });
  return provider.payInvoice({
    id: input.providerInvoiceId,
    paymentMethodId: input.paymentMethodId,
    mandateId: input.mandateId,
    onSession: input.onSession,
    idempotencyKey: `${input.key}/pay/${input.onSession ? 'on' : 'off'}`,
  });
}
