'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import { Button, ButtonLink, TextButton, TextField } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import {
  EMAIL_PATTERN,
  destinationAfterSignIn,
  type Providers,
  type SecondFactorState,
} from '../../auth/session';
import { authError, passkeyError, type AuthError } from './errors';
import styles from './auth.module.css';

export interface SignInOptionsProps {
  /** `start` opens a studio (onboarding, step «Start»); `signIn` returns to one. */
  mode: 'start' | 'signIn';
  providers: Providers;
  /** Why the last attempt failed, from `?error=` after Apple or Google. */
  initialError?: string | undefined;
}

type FieldError = 'emailMissing' | 'emailInvalid' | null;

/**
 * The ways to sign in: a link by e-mail and, beside it, Apple, Google and on
 * the sign-in page a passkey. A new address creates the account.
 */
export function SignInOptions({ mode, providers, initialError }: SignInOptionsProps) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [error, setError] = useState<AuthError | null>(
    initialError === undefined ? null : authError(initialError),
  );
  const [busy, setBusy] = useState<'link' | 'passkey' | null>(null);
  const [sent, setSent] = useState<{ email: string; minutes: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentRef = useRef<HTMLParagraphElement>(null);

  // An address typed or filled in by the browser before the page was ready is
  // in the field but not yet in the state: take it over.
  useEffect(() => {
    const early = inputRef.current?.value ?? '';
    if (early !== '') setEmail(early);
  }, []);

  async function sendLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The field itself: a click can come before the effect above has run.
    const value = (inputRef.current?.value ?? email).trim();
    const problem: FieldError =
      value === '' ? 'emailMissing' : EMAIL_PATTERN.test(value) ? null : 'emailInvalid';
    setFieldError(problem);
    setError(null);
    if (problem !== null) {
      inputRef.current?.focus();
      return;
    }
    setBusy('link');
    const result = await callApi<{ validMinutes: number }>('/v1/auth/link', {
      method: 'POST',
      // From «/anmelden» the link may lead a fan into the library (F-50).
      body: { email: value, locale, intent: mode === 'signIn' ? 'sign_in' : 'start' },
    });
    setBusy(null);
    if (result.ok) {
      setSent({ email: value, minutes: result.data.validMinutes });
      requestAnimationFrame(() => sentRef.current?.focus());
    } else if (result.code === 'validation_failed') {
      setFieldError('emailInvalid');
      inputRef.current?.focus();
    } else {
      setError(authError(result.code));
    }
  }

  async function signInWithPasskey() {
    setError(null);
    setBusy('passkey');
    const options = await callApi<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
      '/v1/auth/passkey/options',
      { method: 'POST' },
    );
    if (!options.ok) {
      setBusy(null);
      setError(authError(options.code));
      return;
    }
    let answer: Awaited<ReturnType<typeof startAuthentication>>;
    try {
      answer = await startAuthentication({ optionsJSON: options.data });
    } catch (cause) {
      setBusy(null);
      setError(passkeyError(cause));
      return;
    }
    const result = await callApi<{ secondFactor: SecondFactorState }>('/v1/auth/passkey/verify', {
      method: 'POST',
      body: answer,
    });
    if (result.ok) {
      window.location.assign(destinationAfterSignIn(result.data.secondFactor, 'bibliothek'));
      return;
    }
    setBusy(null);
    setError(
      result.code === 'rate_limited' || result.code === 'account_locked'
        ? result.code
        : 'passkey_failed',
    );
  }

  function useOtherAddress() {
    setSent(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  if (sent !== null) {
    return (
      <div>
        <p className={styles.lede} ref={sentRef} tabIndex={-1}>
          {t.rich('sent', { email: sent.email, b: (chunks) => <b>{chunks}</b> })}
        </p>
        <p className={styles.hint}>{t('sentSameBrowser', { minutes: sent.minutes })}</p>
        <div className={styles.actions}>
          <TextButton onClick={useOtherAddress}>{t('otherEmail')}</TextButton>
        </div>
      </div>
    );
  }

  const providerLink = (provider: 'apple' | 'google') =>
    `/v1/auth/oauth/${provider}?locale=${encodeURIComponent(locale)}&intent=${
      mode === 'signIn' ? 'sign_in' : 'start'
    }`;
  const alternatives = [
    mode === 'signIn' && (
      <Button
        key="passkey"
        variant="line"
        size="large"
        icon="lock"
        loading={busy === 'passkey'}
        disabled={busy !== null}
        onClick={() => void signInWithPasskey()}
      >
        {t('passkey')}
      </Button>
    ),
    providers.apple && (
      <ButtonLink key="apple" variant="line" size="large" href={providerLink('apple')}>
        {t('apple')}
      </ButtonLink>
    ),
    providers.google && (
      <ButtonLink key="google" variant="line" size="large" href={providerLink('google')}>
        {t('google')}
      </ButtonLink>
    ),
  ].filter(Boolean);

  return (
    // POST: sent before the page is ready, the address stays out of the URL.
    <form method="post" noValidate onSubmit={(event) => void sendLink(event)}>
      <p className={styles.lede}>{t(`${mode}.lede`)}</p>
      {error !== null && (
        <p className={styles.error} role="alert">
          {t(`errors.${error}`)}
        </p>
      )}
      <div className={styles.fields}>
        <TextField
          ref={inputRef}
          size="large"
          label={t('email')}
          hint={t('emailHint')}
          error={fieldError === null ? undefined : t(fieldError)}
          type="email"
          name="email"
          autoComplete="email webauthn"
          inputMode="email"
          spellCheck={false}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className={styles.actions}>
        <Button type="submit" size="large" wide loading={busy === 'link'} disabled={busy !== null}>
          {t('sendLink')}
        </Button>
      </div>
      {alternatives.length > 0 && (
        <>
          <p className={styles.or}>{t('or')}</p>
          <div className={styles.alt}>{alternatives}</div>
        </>
      )}
    </form>
  );
}
