'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import { Button, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { SIGN_IN_PATH, destinationAfterSignIn } from '../../auth/session';
import { authError, passkeyError, type AuthError } from './errors';
import styles from './auth.module.css';

export interface ConfirmFactorProps {
  /** The account has at least one passkey. */
  passkey: boolean;
  authenticatorApp: boolean;
  csrfToken: string;
}

const CODE_PATTERN = /^\d{6}$/;

/** Confirms a session with a passkey or a code from the authenticator app. */
export function ConfirmFactor({ passkey, authenticatorApp, csrfToken }: ConfirmFactorProps) {
  const t = useTranslations('auth');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<'codeMissing' | 'code_invalid' | null>(null);
  const [error, setError] = useState<AuthError | null>(null);
  const [busy, setBusy] = useState<'passkey' | 'code' | 'signOut' | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  // A code typed before the page was ready is in the field but not yet in the
  // state: take it over.
  useEffect(() => {
    const early = codeRef.current?.value ?? '';
    if (early !== '') setCode(early);
  }, []);
  const confirmed = () => window.location.assign(destinationAfterSignIn('confirmed'));

  async function confirmWithPasskey() {
    setError(null);
    setBusy('passkey');
    const options = await callApi<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
      '/v1/auth/second-factor/passkey/options',
      { method: 'POST', csrfToken },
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
    const result = await callApi('/v1/auth/second-factor/passkey', {
      method: 'POST',
      body: answer,
      csrfToken,
    });
    if (result.ok) return confirmed();
    setBusy(null);
    setError(result.code === 'rate_limited' ? 'rate_limited' : 'passkey_failed');
  }

  async function confirmWithCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    // The field itself: a click can come before the effect above has run.
    const value = (codeRef.current?.value ?? code).replace(/\s/g, '');
    if (!CODE_PATTERN.test(value)) {
      setCodeError('codeMissing');
      codeRef.current?.focus();
      return;
    }
    setCodeError(null);
    setBusy('code');
    const result = await callApi('/v1/auth/second-factor/totp', {
      method: 'POST',
      body: { code: value },
      csrfToken,
    });
    if (result.ok) return confirmed();
    setBusy(null);
    if (result.code === 'code_invalid') {
      setCodeError('code_invalid');
      codeRef.current?.select();
    } else {
      setError(authError(result.code));
    }
  }

  async function signOut() {
    setBusy('signOut');
    await callApi('/v1/auth/sign-out', { method: 'POST', csrfToken });
    window.location.assign(SIGN_IN_PATH);
  }

  return (
    <div>
      {error !== null && (
        <p className={styles.error} role="alert">
          {t(`errors.${error}`)}
        </p>
      )}
      {passkey && (
        <div className={styles.actions}>
          <Button
            size="large"
            wide
            icon="lock"
            loading={busy === 'passkey'}
            disabled={busy !== null}
            onClick={() => void confirmWithPasskey()}
          >
            {t('confirm.passkey')}
          </Button>
        </div>
      )}
      {passkey && authenticatorApp && <p className={styles.or}>{t('or')}</p>}
      {authenticatorApp && (
        <form method="post" noValidate onSubmit={(event) => void confirmWithCode(event)}>
          <div className={passkey ? undefined : styles.fields}>
            <TextField
              ref={codeRef}
              size="large"
              label={t('confirm.code')}
              hint={t('confirm.codeHint')}
              error={
                codeError === null
                  ? undefined
                  : codeError === 'codeMissing'
                    ? t('confirm.codeMissing')
                    : t('errors.code_invalid')
              }
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <div className={styles.actions}>
            <Button
              type="submit"
              size="large"
              wide
              variant={passkey ? 'line' : 'black'}
              loading={busy === 'code'}
              disabled={busy !== null}
            >
              {t('confirm.confirmCode')}
            </Button>
          </div>
        </form>
      )}
      <p className={styles.footer}>
        <TextButton onClick={() => void signOut()} disabled={busy !== null}>
          {t('confirm.otherAccount')}
        </TextButton>
      </p>
    </div>
  );
}
