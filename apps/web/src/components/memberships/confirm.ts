import { paymentStepOf, type PaymentToConfirm } from './model';

/** How the bank's check ended; `unavailable` when Stripe.js could not run it. */
export type Confirmed = 'settled' | 'failed' | 'unavailable';

/**
 * Stripe.js shows the bank's check (3-D Secure, the TWINT app) for an open
 * payment: of a membership's action (section 20) or of a payment recovery
 * (section 21). Whatever it answers, the caller reads the state again from
 * the API, which asks the provider.
 */
export async function confirmWithStripe(payment: PaymentToConfirm): Promise<Confirmed> {
  try {
    const { loadStripe } = await import('@stripe/stripe-js/pure');
    const stripe = await loadStripe(payment.publishableKey);
    if (stripe === null) return 'unavailable';
    const found = await stripe.retrievePaymentIntent(payment.clientSecret);
    if (found.error !== undefined) return 'unavailable';
    let step = paymentStepOf(found.paymentIntent.status);
    if (step === 'authenticate') {
      const handled = await stripe.handleNextAction({ clientSecret: payment.clientSecret });
      if (handled.error !== undefined) return 'failed';
      const intent = 'paymentIntent' in handled ? handled.paymentIntent : undefined;
      step = paymentStepOf(intent?.status ?? 'requires_payment_method');
    }
    return step === 'settled' ? 'settled' : 'failed';
  } catch {
    return 'unavailable';
  }
}
