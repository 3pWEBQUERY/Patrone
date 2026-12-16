'use client';

import { Button, ButtonLink, Display, Spinner } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import {
  SIGN_IN_PATH,
  TARGET_PARAM,
  destinationAfterSignIn,
  signInTargetOf,
  type SecondFactorState,
  type Session,
  type SignInTarget,
} from '../../auth/session';
import { addressOfHost, pageUrl } from '../page/host';
import { authError, type AuthError } from './errors';
import styles from './auth.module.css';

type Outcome =
  | { kind: 'checking' }
  | { kind: 'invalid' | 'used' | 'expired' | 'locked' }
  /** Asked for in another browser: sign in here only once the person agrees (F-33). */
  | { kind: 'confirm'; email: string }
  | { kind: 'failed'; error: AuthError };

type Verified =
  | { status: 'signed_in'; secondFactor: SecondFactorState; csrfToken: string }
  | { status: 'confirm'; email: string };

/** The platform's addresses, to go on to the page a fan follows. */
export interface LinkPlatform {
  readonly domain: string;
  readonly webOrigin: string;
}

const OUTCOMES: Readonly<Record<string, Outcome>> = {
  link_invalid: { kind: 'invalid' },
  link_used: { kind: 'used' },
  link_expired: { kind: 'expired' },
  account_locked: { kind: 'locked' },
};

/**
 * Reads the token from the fragment, signs in with it and moves on. In a
 * browser other than the one that asked for the link, it first shows the
 * address and signs in on «Hier anmelden» (F-33).
 */
export function LinkSignIn({ platform }: { platform: LinkPlatform }) {
  const t = useTranslations('auth');
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'checking' });
  const token = useRef<string | null>(null);
  const target = useRef<SignInTarget | null>(null);
  /** The page the link of «Folgen» was sent for (F-41). */
  const follow = useRef<string | null>(null);
  const started = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const verify = useCallback(
    async (confirm = false) => {
      setOutcome({ kind: 'checking' });
      if (token.current === null) {
        setOutcome({ kind: 'invalid' });
        return;
      }
      // A browser that is signed in already sends its CSRF token; the link then
      // replaces that session.
      const current = await callApi<Session>('/v1/auth/session');
      const csrfToken = current.ok && current.data.signedIn ? current.data.csrfToken : undefined;
      const result = await callApi<Verified>('/v1/auth/link/verify', {
        method: 'POST',
        body: { token: token.current, confirm },
        csrfToken,
      });
      if (result.ok) {
        if (result.data.status === 'confirm') {
          setOutcome({ kind: 'confirm', email: result.data.email });
          return;
        }
        const { secondFactor, csrfToken: signedInToken } = result.data;
        // From «Folgen» (F-41): follow, then back to the page. A second factor
        // still to enter comes first; the fan then follows on the page.
        if (
          follow.current !== null &&
          (secondFactor === 'confirmed' || secondFactor === 'not_set_up')
        ) {
          const followed = await callApi<{ following: boolean; pageHost: string }>(
            `/v1/creators/${follow.current}/follow`,
            { method: 'PUT', csrfToken: signedInToken },
          );
          const address = followed.ok ? addressOfHost(followed.data.pageHost, platform) : null;
          if (address !== null) {
            window.location.replace(pageUrl(address, platform));
            return;
          }
        }
        window.location.replace(destinationAfterSignIn(secondFactor, target.current));
        return;
      }
      setOutcome(OUTCOMES[result.code] ?? { kind: 'failed', error: authError(result.code) });
    },
    [platform],
  );

  useEffect(() => {
    // Runs once, also under React's strict mode: a link signs in only once.
    if (started.current) return;
    started.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    token.current = fragment.get('token');
    target.current = signInTargetOf(fragment.get(TARGET_PARAM));
    const followed = fragment.get('folgen');
    follow.current = followed !== null && /^[0-9a-f-]{36}$/i.test(followed) ? followed : null;
    // The token leaves the address bar and the history right away.
    window.history.replaceState(null, '', window.location.pathname);
    void verify();
  }, [verify]);

  useEffect(() => {
    if (outcome.kind !== 'checking') heading.current?.focus();
  }, [outcome]);

  if (outcome.kind === 'checking') {
    return (
      <div role="status">
        <Display second={t('link.checkingSecond')}>{t('link.checkingTitle')}</Display>
        <p className={styles.lede}>
          <Spinner />
        </p>
      </div>
    );
  }

  if (outcome.kind === 'confirm') {
    return (
      <div>
        <Display
          ref={heading}
          tabIndex={-1}
          className={styles.address}
          second={t('link.confirmSecond')}
        >
          {t('link.confirmTitle', { email: outcome.email })}
        </Display>
        <p className={styles.lede}>{t('link.confirmText')}</p>
        <div className={styles.actions}>
          <Button size="large" onClick={() => void verify(true)}>
            {t('link.confirm')}
          </Button>
        </div>
      </div>
    );
  }

  if (outcome.kind === 'failed') {
    return (
      <div>
        <Display ref={heading} tabIndex={-1} second={t('link.failedSecond')}>
          {t('link.failedTitle')}
        </Display>
        <p className={styles.lede}>{t(`errors.${outcome.error}`)}</p>
        <div className={styles.actions}>
          <Button size="large" onClick={() => void verify()}>
            {t('link.retry')}
          </Button>
          <ButtonLink size="large" variant="line" href={SIGN_IN_PATH}>
            {t('link.requestNew')}
          </ButtonLink>
        </div>
      </div>
    );
  }

  const kind = outcome.kind;
  return (
    <div>
      <Display ref={heading} tabIndex={-1} second={t(`link.${kind}Second`)}>
        {t(`link.${kind}Title`)}
      </Display>
      <p className={styles.lede}>{t(`link.${kind}Text`)}</p>
      {/* A new link would not help a locked account. */}
      {kind === 'locked' ? null : (
        <div className={styles.actions}>
          <ButtonLink size="large" href={SIGN_IN_PATH}>
            {t('link.requestNew')}
          </ButtonLink>
        </div>
      )}
    </div>
  );
}
