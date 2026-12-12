import type { BrowserContext, Page } from '@playwright/test';

/**
 * Stripe.js for the browser tests (BAUPLAN section 19). The real script
 * comes from js.stripe.com and mounts Stripe's checkout in a frame; the
 * tests serve this stand-in in its place. Its embedded checkout has one
 * button per way to pay and pays through the local Stripe stand-in
 * (apps/api/test/e2e-stripe.ts), which completes the session and sends the
 * webhook. Like Stripe it calls onComplete for a card and sends the browser
 * to the return URL for TWINT.
 *
 * For memberships (section 20) it also reads a payment intent and runs its
 * 3-D Secure step (retrievePaymentIntent, handleNextAction) through the
 * stand-in's billing part.
 */

const STRIPE = 'http://127.0.0.1:4466';

/** The way to pay, as the buttons of the stand-in offer it. */
export const PAY_WITH = {
  card: 'Mit Karte bezahlen (Test)',
  twint: 'Mit TWINT bezahlen (Test)',
  later: 'Per Lastschrift bezahlen (Test)',
  /** A card that asks for 3-D Secure on each later payment (Stripe's 4000 0027 6000 3184). */
  secureCard: 'Mit Karte mit 3-D Secure bezahlen (Test)',
} as const;

/** What the stand-in's 3-D Secure step does: the bank confirms or refuses. */
export type BankAnswer = 'pass' | 'fail';

function script(bank: BankAnswer): string {
  return `(() => {
  const standIn = ${JSON.stringify(STRIPE)};
  const ways = ${JSON.stringify(PAY_WITH)};
  const bank = ${JSON.stringify(bank)};
  async function asked(response) {
    const body = await response.json();
    return response.ok ? body : { error: body.error };
  }
  function Stripe(key) {
    if (typeof key !== 'string' || !key.startsWith('pk_test_')) {
      throw new Error('The Stripe.js stand-in takes test keys only');
    }
    return {
      _registerWrapper() {},
      async retrievePaymentIntent(clientSecret) {
        return asked(
          await fetch(standIn + '/e2e/billing/intent?secret=' + encodeURIComponent(clientSecret)),
        );
      },
      async handleNextAction({ clientSecret }) {
        const answer = await asked(
          await fetch(standIn + '/e2e/billing/intent/confirm', {
            method: 'POST',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ clientSecret, pass: bank === 'pass' }),
          }),
        );
        if (answer.error) return answer;
        if (answer.paymentIntent.status !== 'succeeded') {
          return { error: { type: 'card_error', code: 'payment_intent_authentication_failure' } };
        }
        return answer;
      },
      async createEmbeddedCheckoutPage({ clientSecret, onComplete }) {
        let root = null;
        async function pay(method, outcome, buttons, problem) {
          for (const button of buttons) button.disabled = true;
          problem.textContent = '';
          try {
            const response = await fetch(standIn + '/e2e/checkout/pay', {
              method: 'POST',
              headers: { 'content-type': 'text/plain' },
              body: JSON.stringify({ clientSecret, method, outcome }),
            });
            if (!response.ok) throw new Error('The stand-in answered ' + response.status);
            const { redirect } = await response.json();
            if (redirect) {
              window.location.assign(redirect);
              return;
            }
            if (onComplete) onComplete();
          } catch (error) {
            problem.textContent = String(error);
            for (const button of buttons) button.disabled = false;
          }
        }
        return {
          mount(target) {
            const host = typeof target === 'string' ? document.querySelector(target) : target;
            root = document.createElement('div');
            root.dataset.stripeStandIn = 'true';
            root.style.cssText = 'display:grid;gap:8px;padding:12px 0';
            const problem = document.createElement('p');
            problem.setAttribute('role', 'alert');
            const buttons = [
              ['card', 'paid', ways.card],
              ['twint', 'paid', ways.twint],
              ['card', 'pending', ways.later],
              ['card', 'authenticate', ways.secureCard],
            ].map(([method, outcome, label]) => {
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = label;
              button.style.cssText = 'padding:10px;font:inherit';
              button.addEventListener('click', () => pay(method, outcome, buttons, problem));
              return button;
            });
            root.append(...buttons, problem);
            host.append(root);
          },
          unmount() {
            root?.remove();
          },
          destroy() {
            root?.remove();
            root = null;
          },
        };
      },
    };
  }
  Stripe.version = 'endive';
  window.Stripe = Stripe;
})();`;
}

export interface StripeJs {
  /** How often a page asked for Stripe.js. */
  loads(): number;
}

/**
 * Serves the stand-in wherever a page of `scope` loads Stripe.js; `bank`
 * is what its 3-D Secure step answers.
 */
export async function useStripeStandIn(
  scope: BrowserContext | Page,
  bank: BankAnswer = 'pass',
): Promise<StripeJs> {
  let loads = 0;
  await scope.route('https://js.stripe.com/**', async (route) => {
    loads += 1;
    await route.fulfill({ contentType: 'text/javascript', body: script(bank) });
  });
  return { loads: () => loads };
}

export interface StripeSession {
  readonly id: string;
  readonly status: 'open' | 'complete' | 'expired';
  readonly paid: boolean;
  readonly amount: number;
  readonly currency: string;
  readonly email: string | null;
  readonly method: string | null;
}

/** What the Stripe stand-in knows about an order's checkout sessions. */
export async function sessionsOf(page: Page, orderId: string): Promise<StripeSession[]> {
  const response = await page.request.get(`${STRIPE}/e2e/checkout/sessions?order=${orderId}`);
  if (!response.ok()) throw new Error(`sessions: ${response.status()}`);
  return (await response.json()) as StripeSession[];
}

/** The money of a payment that was on its way arrives, or the session runs out. */
export async function endSession(
  page: Page,
  sessionId: string,
  how: 'settle' | 'expire',
): Promise<void> {
  const response = await page.request.post(`${STRIPE}/e2e/checkout/${how}`, {
    data: { session: sessionId },
  });
  if (!response.ok()) throw new Error(`${how}: ${response.status()} ${await response.text()}`);
}
