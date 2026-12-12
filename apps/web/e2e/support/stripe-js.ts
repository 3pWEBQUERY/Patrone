import type { BrowserContext, Page } from '@playwright/test';

/**
 * Stripe.js for the browser tests (BAUPLAN section 19). The real script
 * comes from js.stripe.com and mounts Stripe's checkout in a frame; the
 * tests serve this stand-in in its place. Its embedded checkout has one
 * button per way to pay and pays through the local Stripe stand-in
 * (apps/api/test/e2e-stripe.ts), which completes the session and sends the
 * webhook. Like Stripe it calls onComplete for a card and sends the browser
 * to the return URL for TWINT.
 */

const STRIPE = 'http://127.0.0.1:4466';

/** The way to pay, as the buttons of the stand-in offer it. */
export const PAY_WITH = {
  card: 'Mit Karte bezahlen (Test)',
  twint: 'Mit TWINT bezahlen (Test)',
  later: 'Per Lastschrift bezahlen (Test)',
} as const;

function script(): string {
  return `(() => {
  const standIn = ${JSON.stringify(STRIPE)};
  const ways = ${JSON.stringify(PAY_WITH)};
  function Stripe(key) {
    if (typeof key !== 'string' || !key.startsWith('pk_test_')) {
      throw new Error('The Stripe.js stand-in takes test keys only');
    }
    return {
      _registerWrapper() {},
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

/** Serves the stand-in wherever a page of `scope` loads Stripe.js. */
export async function useStripeStandIn(scope: BrowserContext | Page): Promise<StripeJs> {
  let loads = 0;
  await scope.route('https://js.stripe.com/**', async (route) => {
    loads += 1;
    await route.fulfill({ contentType: 'text/javascript', body: script() });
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
