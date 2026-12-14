import { describe, expect, it } from 'vitest';
import { ProviderError } from '@aera/payments';
import { ApiError, causeForLog } from '../src/errors.js';

/**
 * What the log keeps when a request fails on the server's side: enough to
 * say why the payment provider refused, and nothing shaped like a key.
 */

// Shaped as Stripe's SDK builds its errors: the details are plain fields
// next to the message (the api does not depend on the SDK itself).
class StripeInvalidRequestError extends Error {
  readonly type = 'StripeInvalidRequestError';
  readonly code = 'parameter_invalid';
  readonly param = 'return_url';
  readonly requestId = 'req_123';
  readonly statusCode = 400;
  readonly headers = { 'request-id': 'req_123', 'stripe-account': 'acct_1' };
  readonly raw = { message: 'the whole answer' };
}

function stripeRefusal(message: string): StripeInvalidRequestError {
  return new StripeInvalidRequestError(message);
}

describe('causeForLog', () => {
  it('keeps the provider error and the Stripe error beneath it', () => {
    const stripe = stripeRefusal('Not a valid URL');
    const provider = new ProviderError('rejected', `Stripe: ${stripe.message}`, {
      code: stripe.code,
      cause: stripe,
    });
    expect(causeForLog(provider)).toEqual({
      name: 'ProviderError',
      message: 'Stripe: Not a valid URL',
      kind: 'rejected',
      code: 'parameter_invalid',
      'provider.name': 'Error',
      'provider.message': 'Not a valid URL',
      'provider.type': 'StripeInvalidRequestError',
      'provider.code': 'parameter_invalid',
      'provider.param': 'return_url',
      'provider.requestId': 'req_123',
      'provider.statusCode': 400,
    });
  });

  it('keeps nothing shaped like a key or signing secret', () => {
    const secret = ['sk', 'test', 'abcdefghijklmnop1234'].join('_');
    const restricted = ['rk', 'live', 'zyxwvutsrq9876'].join('_');
    const signing = ['whsec', 'qwertyuiop12345'].join('_');
    const stripe = stripeRefusal(`Invalid API Key provided: ${secret}, also "${signing}".`);
    const provider = new ProviderError('auth', `Stripe: ${restricted} expired`, { cause: stripe });
    const logged = JSON.stringify(causeForLog(provider));
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain(restricted);
    expect(logged).not.toContain(signing);
    expect(logged).toContain('Invalid API Key provided: [redacted], also \\"[redacted]\\".');
    expect(logged).toContain('Stripe: [redacted] expired');
  });

  it('cuts a long message short', () => {
    const logged = causeForLog(new Error('x'.repeat(2000)));
    expect(logged?.message).toBe(`${'x'.repeat(500)}…`);
  });

  it('reads one level beneath and copies nothing else', () => {
    const deepest = new Error('third');
    const middle = Object.assign(new Error('second', { cause: deepest }), {
      headers: { authorization: 'Bearer secret' },
    });
    const top = new ApiError(502, 'provider_rejected', 'first');
    Object.assign(top, { cause: middle });
    expect(causeForLog(top)).toEqual({
      name: 'ApiError',
      message: 'first',
      code: 'provider_rejected',
      statusCode: 502,
      'provider.name': 'Error',
      'provider.message': 'second',
    });
  });

  it('has nothing to say without a cause and words for one that is not an error', () => {
    expect(causeForLog(undefined)).toBeNull();
    expect(causeForLog(null)).toBeNull();
    expect(causeForLog('went away')).toEqual({ message: 'went away' });
    expect(causeForLog(42)).toEqual({ message: '42' });
  });
});
