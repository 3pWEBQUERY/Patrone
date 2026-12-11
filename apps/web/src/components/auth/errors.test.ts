import { describe, expect, it } from 'vitest';
import { authError, passkeyError } from './errors';

describe('sign-in errors', () => {
  it('explain known codes and read anything else as unknown', () => {
    expect(authError('oauth_cancelled')).toBe('oauth_cancelled');
    expect(authError('<script>')).toBe('unknown');
    expect(authError(null)).toBe('unknown');
  });

  it('tell a cancelled passkey prompt from a failed one', () => {
    const cancelled = new Error('cancelled');
    cancelled.name = 'NotAllowedError';
    expect(passkeyError(cancelled)).toBe('passkey_cancelled');
    expect(passkeyError(new Error('broken'))).toBe('passkey_failed');
    expect(passkeyError('not an error')).toBe('passkey_failed');
  });
});
