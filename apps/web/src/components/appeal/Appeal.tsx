'use client';

import { appealProblem, APPEAL_TEXT_MAX_LENGTH } from '@aera/domain';
import { Button, Display, Spinner, TextAreaField } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { tokenOf } from '../guardian/token';
import { useGeneralError } from '../onboarding/steps/common';
import styles from '../onboarding/Onboarding.module.css';
import own from './Appeal.module.css';
import {
  appealErrorOf,
  appealPath,
  isTextError,
  typeOfTexts,
  type AppealError,
  type AppealPageView,
} from './model';

/**
 * The page of an appeal against a lock (F-49, point 5). The e-mail of the
 * lock links here: a locked account cannot sign in, so the token in the
 * fragment says whose lock it is. The person sees what is locked and why,
 * and files one appeal while the lock holds; afterwards the page shows
 * their appeal and, once there is one, the moderation's answer.
 */

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'view'; readonly view: AppealPageView };

function subscribeToHash(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

export function Appeal({ csrfToken }: { csrfToken: string | undefined }) {
  const t = useTranslations('appeal');
  const general = useGeneralError();
  const format = useFormatter();
  // Only the browser knows the token; on the server it is not known yet.
  const token = useSyncExternalStore(
    subscribeToHash,
    () => tokenOf(window.location.hash),
    () => undefined,
  );
  const [answer, setAnswer] = useState<{ token: string; loaded: Loaded } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AppealError | 'general' | null>(null);
  const [generalCode, setGeneralCode] = useState('unknown');
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (typeof token !== 'string') return;
    let current = true;
    void callApi<AppealPageView>(appealPath(token)).then((result) => {
      if (!current) return;
      const loaded: Loaded = result.ok
        ? { kind: 'view', view: result.data }
        : result.status === 404
          ? { kind: 'invalid' }
          : { kind: 'failed', code: result.code };
      setAnswer({ token, loaded });
    });
    return () => {
      current = false;
    };
  }, [token, attempt]);

  const loaded: Loaded =
    token === null
      ? { kind: 'invalid' }
      : answer !== null && answer.token === token
        ? answer.loaded
        : { kind: 'loading' };

  if (loaded.kind === 'loading') {
    return (
      <p className={styles.lede}>
        <Spinner label={t('title')} />
      </p>
    );
  }
  if (loaded.kind === 'invalid') {
    return (
      <>
        <Display>{t('invalidTitle')}</Display>
        <p className={styles.errorBlock} role="alert">
          {t('invalid')}
        </p>
      </>
    );
  }
  if (loaded.kind === 'failed' || typeof token !== 'string') {
    return (
      <>
        <Display>{t('title')}</Display>
        <p className={styles.errorBlock} role="alert">
          {loaded.kind === 'failed' && loaded.code !== 'network'
            ? general(loaded.code)
            : t('loadFailed')}
        </p>
        <div className={styles.actions}>
          <Button
            variant="line"
            size="large"
            onClick={() => {
              setAnswer(null);
              setAttempt((count) => count + 1);
            }}
          >
            {t('retry')}
          </Button>
        </div>
      </>
    );
  }

  const { view } = loaded;
  const type = typeOfTexts(view.target.type);
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || typeof token !== 'string') return;
    const local = appealProblem(text);
    if (local !== null) {
      setProblem(local);
      field.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<AppealPageView>(appealPath(token), {
      method: 'POST',
      csrfToken,
      body: { text },
    });
    setBusy(false);
    if (result.ok) {
      setAnswer({ token, loaded: { kind: 'view', view: result.data } });
      return;
    }
    if (result.status === 404) {
      setAnswer({ token, loaded: { kind: 'invalid' } });
      return;
    }
    const known = appealErrorOf(result.code);
    if (known === 'appeal_closed') {
      // The lock was lifted or the time ran out meanwhile: show how it stands now.
      setAnswer(null);
      setAttempt((count) => count + 1);
      return;
    }
    if (known === null) setGeneralCode(result.code);
    setProblem(known ?? 'general');
    if (known !== null && isTextError(known)) field.current?.focus();
  }

  const facts: [string, string][] = [];
  if (view.target.type === 'user') facts.push([t('what'), t('account')]);
  else if (view.targetName !== null) facts.push([t('what'), `«${view.targetName}»`]);
  facts.push([t('since'), day(view.lockedAt)], [t('reason'), view.lockReason]);

  const title =
    view.state === 'open'
      ? t('title')
      : view.state === 'filed'
        ? t('filedTitle')
        : view.state === 'decided'
          ? view.outcome === 'granted'
            ? t('grantedTitle')
            : t('rejectedTitle')
          : view.state === 'expired'
            ? t('expiredTitle')
            : t('liftedTitle');

  const yourText =
    view.text !== null && view.filedAt !== null ? (
      <section className={own.quote}>
        <h2>{t('yourText', { date: day(view.filedAt) })}</h2>
        <p>{view.text}</p>
      </section>
    ) : null;

  return (
    <div data-appeal={view.state}>
      <Display>{title}</Display>
      {view.state === 'open' && <p className={styles.lede}>{t('lede', { type })}</p>}
      {view.state === 'filed' && (
        <p className={styles.lede} role="status">
          {t('filed')}
        </p>
      )}
      {view.state === 'expired' && (
        <p className={styles.lede}>{t('expired', { date: day(view.expiresAt) })}</p>
      )}
      {view.state === 'lifted' && <p className={styles.lede}>{t('lifted')}</p>}
      {view.state === 'decided' && view.decidedAt !== null && (
        <section className={own.quote}>
          <h2>{t('decision', { date: day(view.decidedAt) })}</h2>
          <p>{view.decisionReason}</p>
        </section>
      )}
      {view.state !== 'lifted' && (
        <dl className={own.facts}>
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {view.state === 'open' && (
            <div>
              <dt>{t('until')}</dt>
              <dd>{day(view.expiresAt)}</dd>
            </div>
          )}
        </dl>
      )}
      {yourText}
      {view.state === 'open' && (
        <form className={own.form} onSubmit={(event) => void send(event)} noValidate>
          <TextAreaField
            ref={field}
            label={t('text')}
            hint={t('textHint')}
            rows={7}
            maxLength={APPEAL_TEXT_MAX_LENGTH}
            required
            value={text}
            disabled={busy}
            error={
              problem !== null && problem !== 'general' && isTextError(problem)
                ? t(`errors.${problem}`)
                : undefined
            }
            onChange={(event) => {
              setText(event.target.value);
              if (problem !== null && problem !== 'general' && isTextError(problem)) {
                setProblem(null);
              }
            }}
          />
          {problem !== null && (problem === 'general' || !isTextError(problem)) && (
            <p className={styles.errorBlock} role="alert">
              {problem === 'general' ? general(generalCode) : t(`errors.${problem}`)}
            </p>
          )}
          <div className={styles.actions}>
            <Button type="submit" size="large" className={styles.primary} loading={busy}>
              {t('send')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
