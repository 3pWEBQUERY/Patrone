import { describe, expect, it } from 'vitest';
import { EMAIL_PATTERN as API_PATTERN } from '@aera/email/jobs';
import { EMAIL_PATTERN, destinationAfterSignIn } from './session';

describe('the sign-in helpers', () => {
  it('check addresses exactly as the API does', () => {
    expect(EMAIL_PATTERN.source).toBe(API_PATTERN.source);
  });

  it('send a pending second factor to its confirmation first', () => {
    expect(destinationAfterSignIn('pending')).toBe('/anmelden/bestaetigen');
    expect(destinationAfterSignIn('confirmed')).toBe('/anmelden/weiter');
    expect(destinationAfterSignIn('not_set_up')).toBe('/anmelden/weiter');
  });

  it('send staff without a factor to set one up, where the API answers them (F-07)', () => {
    expect(destinationAfterSignIn('setup_required')).toBe('/konto/sicherheit');
  });
});
