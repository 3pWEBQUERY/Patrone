'use client';

import { Button, ButtonLink, Display, Spinner, ToastProvider, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { callApi } from '../../auth/api';
import { tokenOf } from '../guardian/token';
import { useGeneralError } from '../onboarding/steps/common';
import { studioPath } from '../studio/model';
import styles from '../onboarding/Onboarding.module.css';
import { linkPath, NOTIFICATIONS_PATH, type NotificationLinkView } from './model';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'link'; readonly link: NotificationLinkView };

function subscribeToHash(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

/**
 * The page the link «Keine E-Mails mehr» of a post e-mail leads to (I-8).
 * It needs no account: the signed token in the fragment names the fan and
 * the creator. Mail programs that open links ahead of the reader change
 * nothing here; only the button does (the one-click POST of RFC 8058 goes
 * to the API directly).
 */
export function Unsubscribe({ csrfToken }: { csrfToken: string | undefined }) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Choice csrfToken={csrfToken} />
    </ToastProvider>
  );
}

function Choice({ csrfToken }: { csrfToken: string | undefined }) {
  const t = useTranslations('notifications');
  const general = useGeneralError();
  const toast = useToast();
  const token = useSyncExternalStore(
    subscribeToHash,
    () => tokenOf(window.location.hash),
    () => undefined,
  );
  const [answer, setAnswer] = useState<{ token: string; loaded: Loaded } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (typeof token !== 'string') return;
    let current = true;
    void callApi<NotificationLinkView>(linkPath(token)).then((result) => {
      if (!current) return;
      const loaded: Loaded = result.ok
        ? { kind: 'link', link: result.data }
        : result.status === 404
          ? { kind: 'notFound' }
          : { kind: 'failed', code: result.code };
      setAnswer({ token, loaded });
    });
    return () => {
      current = false;
    };
  }, [token]);

  const loaded: Loaded =
    token === null
      ? { kind: 'missing' }
      : answer !== null && answer.token === token
        ? answer.loaded
        : { kind: 'loading' };

  if (loaded.kind === 'loading') {
    return (
      <p className={styles.lede}>
        <Spinner label={t('loading')} />
      </p>
    );
  }
  if (loaded.kind !== 'link' || typeof token !== 'string') {
    return (
      <>
        <Display second={t('unsubscribe.brokenSecond')}>{t('unsubscribe.brokenTitle')}</Display>
        <p className={styles.errorBlock} role="alert">
          {loaded.kind === 'failed' ? general(loaded.code) : t('unsubscribe.broken')}
        </p>
        <div className={styles.actions}>
          <ButtonLink href={NOTIFICATIONS_PATH} variant="line" size="large">
            {t('unsubscribe.manage')}
          </ButtonLink>
        </div>
      </>
    );
  }

  const { link } = loaded;
  /** Turns the e-mails on or off; null once done, else the API's code. */
  async function choose(email: boolean): Promise<string | null> {
    if (typeof token !== 'string') return null;
    const result = await callApi<NotificationLinkView>(linkPath(token), {
      method: 'PUT',
      body: { email },
      csrfToken,
    });
    if (!result.ok) return result.status === 404 ? 'not_found' : result.code;
    setAnswer({ token, loaded: { kind: 'link', link: result.data } });
    return null;
  }

  async function change(email: boolean) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const code = await choose(email);
    setBusy(false);
    if (code !== null) {
      setProblem(code === 'not_found' ? t('unsubscribe.broken') : general(code));
      return;
    }
    if (email) {
      toast.show(t('unsubscribe.resubscribed', { pageName: link.pageName, kind: link.kind }));
      return;
    }
    const done = link.following
      ? t('unsubscribe.doneFollow', { pageName: link.pageName })
      : t('unsubscribe.done', { pageName: link.pageName, kind: link.kind });
    toast.show(done, {
      undo: () =>
        void choose(true).then((code) => {
          if (code !== null) toast.show(general(code));
        }),
    });
  }

  return (
    <>
      <Display
        second={
          link.email
            ? t('unsubscribe.secondOn', { pageName: link.pageName })
            : t('unsubscribe.secondOff', { pageName: link.pageName })
        }
      >
        {link.email ? t('unsubscribe.titleOn') : t('unsubscribe.titleOff')}
      </Display>
      <p className={styles.lede}>
        {/* For a follower, the e-mails of new posts are the follow (F-41). */}
        {link.email
          ? link.following
            ? t('unsubscribe.ledeOnFollow', { pageName: link.pageName, pageHost: link.pageHost })
            : t('unsubscribe.ledeOn', {
                pageName: link.pageName,
                pageHost: link.pageHost,
                kind: link.kind,
              })
          : link.leftFollow
            ? t('unsubscribe.ledeOffFollow', { pageName: link.pageName, pageHost: link.pageHost })
            : t('unsubscribe.ledeOff', {
                pageName: link.pageName,
                pageHost: link.pageHost,
                kind: link.kind,
              })}
      </p>
      {problem !== null && (
        <p className={styles.errorBlock} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          size="large"
          variant={link.email ? 'black' : 'line'}
          loading={busy}
          onClick={() => void change(!link.email)}
        >
          {link.email ? t('unsubscribe.stop') : t('unsubscribe.start')}
        </Button>
      </div>
      <p className={styles.note}>
        {/* The team's e-mails about the inbox are chosen in the studio. */}
        {link.kind === 'inbox_paid' || link.kind === 'inbox_free' ? (
          <a href={studioPath('community')}>{t('unsubscribe.manageStudio')}</a>
        ) : (
          <a href={NOTIFICATIONS_PATH}>{t('unsubscribe.manageAll')}</a>
        )}
      </p>
    </>
  );
}
