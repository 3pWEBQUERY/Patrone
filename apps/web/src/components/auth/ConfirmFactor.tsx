'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import { Button, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { SIGN_IN_PATH, destinationAfterSignIn, type SignInTarget } from '../../auth/session';
import { authError, passkeyError, type AuthError } from './errors';
import styles from './auth.module.css';

export interface ConfirmFactorProps {
  /** The account has at least one passkey. */
  passkey: boolean;
  authenticatorApp: boolean;
  csrfToken: string;
  /** Where the sign-in may end instead of the onboarding (F-50). */
  target?: SignInTarget | null;
}

const CODE_PATTERN = /^\d{6}$/;

/**
 * Confirms a session with a passkey, a code from the authenticator app or,
 * when both are lost, a recovery code (F-34).
 */
export function ConfirmFactor({
  passkey,
  authenticatorApp,
  csrfToken,
  target = null,
}: ConfirmFactorProps) {
  const t = useTranslations('auth');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<'codeMissing' | 'code_invalid' | null>(null);
  const [error, setError] = useState<AuthError | null>(null);
  const [busy, setBusy] = useState<'passkey' | 'code' | 'recovery' | 'signOut' | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<'recoveryMissing' | 'recoveryInvalid' | null>(
    null,
  );
  const recoveryRef = useRef<HTMLInputElement>(null);

  // A code typed before the page was ready is in the field but not yet in the
  // state: take it over.
  useEffect(() => {
    const early = codeRef.current?.value ?? '';
    if (early !== '') setCode(early);
  }, []);
  const confirmed = () => window.location.assign(destinationAfterSignIn('confirmed', target));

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

  function openRecovery() {
    setError(null);
    setRecovery('');
    requestAnimationFrame(() => recoveryRef.current?.focus());
  }

  async function confirmWithRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const value = (recoveryRef.current?.value ?? recovery ?? '').trim();
    if (value === '') {
      setRecoveryError('recoveryMissing');
      recoveryRef.current?.focus();
      return;
    }
    setRecoveryError(null);
    setBusy('recovery');
    const result = await callApi('/v1/auth/second-factor/recovery-code', {
      method: 'POST',
      body: { code: value },
      csrfToken,
    });
    if (result.ok) return confirmed();
    setBusy(null);
    if (result.code === 'code_invalid' || result.code === 'validation_failed') {
      setRecoveryError('recoveryInvalid');
      recoveryRef.current?.select();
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
      {recovery === null ? (
        <p className={styles.footer}>
          <TextButton onClick={openRecovery} disabled={busy !== null}>
            {t('confirm.recovery')}
          </TextButton>
        </p>
      ) : (
        <form
          method="post"
          noValidate
          className={styles.recovery}
          onSubmit={(event) => void confirmWithRecovery(event)}
        >
          <TextField
            ref={recoveryRef}
            size="large"
            label={t('confirm.recoveryCode')}
            hint={t('confirm.recoveryHint')}
            error={recoveryError === null ? undefined : t(`confirm.${recoveryError}`)}
            name="recovery"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={40}
            value={recovery}
            onChange={(event) => setRecovery(event.target.value)}
          />
          <div className={styles.actions}>
            <Button
              type="submit"
              size="large"
              wide
              variant="line"
              loading={busy === 'recovery'}
              disabled={busy !== null}
            >
              {t('confirm.confirmRecovery')}
            </Button>
          </div>
          <p className={styles.hint}>{t('confirm.noCodes')}</p>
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
