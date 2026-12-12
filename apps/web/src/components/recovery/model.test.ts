import { describe, expect, it } from 'vitest';
import {
  canPay,
  forgetCheckout,
  isRecoveryReturn,
  isSettled,
  recoveryCall,
  recoveryProblemOf,
  recoveryReturnUrlOf,
  rememberCheckout,
  rememberedCheckout,
  REMEMBERED_KEY,
  sameAddress,
  withoutRecoveryReturn,
  type RecoveryView,
} from './model';

const SUBSCRIPTION = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';

function view(overrides: Partial<RecoveryView> = {}): RecoveryView {
  return {
    id: 'r1',
    subscriptionId: SUBSCRIPTION,
    status: 'open',
    pageName: 'Mara',
    pageHost: 'mara.aera.test',
    tierName: 'Basis',
    amount: 500,
    currency: 'CHF',
    deadline: '2026-12-19T10:00:00.000Z',
    daysLeft: 7,
    keepsAccess: true,
    attemptCount: 1,
    failureCode: 'card_declined',
    nextAttemptAt: null,
    paymentMethod: 'card',
    payment: null,
    ...overrides,
  };
}

/** A storage like the browser's, in memory. */
function memory(): Storage & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  };
}

describe('recoveryCall', () => {
  const link = { kind: 'link', token: 'abc.def' } as const;
  const own = { kind: 'own', subscriptionId: SUBSCRIPTION } as const;

  it('sends the link in the body of a POST, never in the address', () => {
    expect(recoveryCall(link, 'view')).toEqual({
      path: '/v1/recovery-link',
      method: 'POST',
      body: { token: 'abc.def' },
    });
    expect(recoveryCall(link, 'checkout', { returnUrl: 'https://x/', locale: 'en' })).toEqual({
      path: '/v1/recovery-link/checkout',
      method: 'POST',
      body: { returnUrl: 'https://x/', locale: 'en', token: 'abc.def' },
    });
    expect(recoveryCall(link, 'apply', { checkoutId: 'cs_1' }).body).toEqual({
      checkoutId: 'cs_1',
      token: 'abc.def',
    });
    expect(recoveryCall(link, 'retry').path).toBe('/v1/recovery-link/retry');
  });

  it('keeps the token from the input from replacing the link', () => {
    expect(recoveryCall(link, 'retry', { token: 'other' }).body).toEqual({ token: 'abc.def' });
  });

  it('reads and acts on a signed-in member’s own membership', () => {
    const base = `/v1/me/subscriptions/${SUBSCRIPTION}/recovery`;
    expect(recoveryCall(own, 'view')).toEqual({ path: base, method: 'GET', body: undefined });
    expect(recoveryCall(own, 'checkout', { returnUrl: 'https://x/', locale: 'de-CH' })).toEqual({
      path: `${base}/checkout`,
      method: 'POST',
      body: { returnUrl: 'https://x/', locale: 'de-CH' },
    });
    expect(recoveryCall(own, 'apply', { checkoutId: 'cs_1' })).toEqual({
      path: `${base}/apply`,
      method: 'POST',
      body: { checkoutId: 'cs_1' },
    });
    expect(recoveryCall(own, 'retry')).toEqual({
      path: `${base}/retry`,
      method: 'POST',
      body: undefined,
    });
  });

  it('escapes the membership in the path', () => {
    expect(recoveryCall({ kind: 'own', subscriptionId: 'a/b' }, 'view').path).toBe(
      '/v1/me/subscriptions/a%2Fb/recovery',
    );
  });
});

describe('the status', () => {
  it('takes a payment only while open', () => {
    expect(canPay(view())).toBe(true);
    for (const status of ['processing', 'paid', 'recovered', 'lost'] as const) {
      expect(canPay(view({ status }))).toBe(false);
    }
  });

  it('counts paid and booked alike as settled', () => {
    expect(isSettled('paid')).toBe(true);
    expect(isSettled('recovered')).toBe(true);
    expect(isSettled('open')).toBe(false);
    expect(isSettled('processing')).toBe(false);
    expect(isSettled('lost')).toBe(false);
  });
});

describe('recoveryProblemOf', () => {
  it('names the codes with a text of their own', () => {
    expect(recoveryProblemOf('recovery_closed')).toBe('recovery_closed');
    expect(recoveryProblemOf('checkout_open')).toBe('checkout_open');
    expect(recoveryProblemOf('no_payment_method')).toBe('no_payment_method');
    expect(recoveryProblemOf('provider_unavailable')).toBe('provider_unavailable');
  });

  it('leaves the rest to the general texts', () => {
    expect(recoveryProblemOf('rate_limited')).toBeNull();
    expect(recoveryProblemOf('network')).toBeNull();
    expect(recoveryProblemOf('')).toBeNull();
  });
});

describe('the return from the checkout', () => {
  it('drops the fragment with the token and marks the return', () => {
    expect(recoveryReturnUrlOf('https://aera.test/zahlung#token=secret')).toBe(
      'https://aera.test/zahlung?recovery=returned',
    );
    expect(recoveryReturnUrlOf('https://aera.test/konto/mitgliedschaften?recovery=returned')).toBe(
      'https://aera.test/konto/mitgliedschaften?recovery=returned',
    );
    expect(recoveryReturnUrlOf('https://aera.test/zahlung?a=1')).toBe(
      'https://aera.test/zahlung?a=1&recovery=returned',
    );
  });

  it('knows a return by its mark', () => {
    expect(isRecoveryReturn('https://aera.test/zahlung?recovery=returned')).toBe(true);
    expect(isRecoveryReturn('https://aera.test/zahlung?recovery=other')).toBe(false);
    expect(isRecoveryReturn('https://aera.test/zahlung')).toBe(false);
  });

  it('takes the mark away once handled', () => {
    expect(withoutRecoveryReturn('https://aera.test/zahlung?recovery=returned')).toBe('/zahlung');
    expect(withoutRecoveryReturn('https://aera.test/zahlung?a=1&recovery=returned#x')).toBe(
      '/zahlung?a=1#x',
    );
  });
});

describe('the remembered checkout', () => {
  it('keeps a checkout of a link and of the member’s own membership', () => {
    const storage = memory();
    rememberCheckout(storage, {
      address: { kind: 'link', token: 'abc.def' },
      checkoutId: 'cs_test_1',
    });
    expect(rememberedCheckout(storage)).toEqual({
      address: { kind: 'link', token: 'abc.def' },
      checkoutId: 'cs_test_1',
    });
    rememberCheckout(storage, {
      address: { kind: 'own', subscriptionId: SUBSCRIPTION },
      checkoutId: 'cs_test_2',
    });
    expect(rememberedCheckout(storage)).toEqual({
      address: { kind: 'own', subscriptionId: SUBSCRIPTION },
      checkoutId: 'cs_test_2',
    });
    forgetCheckout(storage);
    expect(rememberedCheckout(storage)).toBeNull();
    expect(storage.entries.size).toBe(0);
  });

  it('ignores whatever else stands under its key', () => {
    const storage = memory();
    const kept = (value: string) => {
      storage.setItem(REMEMBERED_KEY, value);
      return rememberedCheckout(storage);
    };
    expect(rememberedCheckout(storage)).toBeNull();
    expect(kept('not json')).toBeNull();
    expect(kept('null')).toBeNull();
    expect(kept('"cs_1"')).toBeNull();
    expect(kept(JSON.stringify({ checkoutId: 'cs_1' }))).toBeNull();
    expect(kept(JSON.stringify({ address: null, checkoutId: 'cs_1' }))).toBeNull();
    expect(
      kept(JSON.stringify({ address: { kind: 'link', token: 'x' }, checkoutId: 'pi_1' })),
    ).toBeNull();
    expect(
      kept(JSON.stringify({ address: { kind: 'link', token: 'x' }, checkoutId: 42 })),
    ).toBeNull();
    expect(
      kept(JSON.stringify({ address: { kind: 'link', token: '' }, checkoutId: 'cs_1' })),
    ).toBeNull();
    expect(
      kept(
        JSON.stringify({ address: { kind: 'link', token: 'x'.repeat(201) }, checkoutId: 'cs_1' }),
      ),
    ).toBeNull();
    expect(
      kept(JSON.stringify({ address: { kind: 'own', subscriptionId: 'x' }, checkoutId: 'cs_1' })),
    ).toBeNull();
    expect(
      kept(JSON.stringify({ address: { kind: 'other', token: 'x' }, checkoutId: 'cs_1' })),
    ).toBeNull();
  });
});

describe('sameAddress', () => {
  it('compares the way in', () => {
    const link = { kind: 'link', token: 'a' } as const;
    const own = { kind: 'own', subscriptionId: SUBSCRIPTION } as const;
    expect(sameAddress(link, { kind: 'link', token: 'a' })).toBe(true);
    expect(sameAddress(link, { kind: 'link', token: 'b' })).toBe(false);
    expect(sameAddress(link, own)).toBe(false);
    expect(sameAddress(own, { kind: 'own', subscriptionId: SUBSCRIPTION })).toBe(true);
    expect(sameAddress(own, { kind: 'own', subscriptionId: 'x' })).toBe(false);
    expect(sameAddress(own, link)).toBe(false);
  });
});
