'use client';

import { Button, Dialog, TextField } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { EMAIL_PATTERN } from '../../auth/session';
import { useGeneralError } from '../onboarding/steps/common';
import styles from './Page.module.css';

/**
 * Following a page (PRD E-2, F-41): «Mitglied werden» on the free tier.
 * Signed in, one click follows and «Nicht mehr folgen» leaves; the page
 * then opens or locks the follower posts in place. A visitor gives an
 * address and confirms with the link of the e-mail, which signs in and
 * follows (`LinkSignIn`).
 */

export interface FollowState {
  readonly following: boolean;
  readonly busy: boolean;
  /** What happened last, read out to screen readers. */
  readonly said: string;
  readonly follow: () => void;
  readonly leave: () => void;
  /** Counts follows and leaves of this visit: the posts load again on each. */
  readonly turn: number;
}

const FollowContext = createContext<FollowState | null>(null);

/** Following this page; null where nobody follows (the preview, a draft). */
export function useFollow(): FollowState | null {
  return useContext(FollowContext);
}

export function Following({
  creatorId,
  pageName,
  csrfToken,
  initial,
  children,
}: {
  creatorId: string;
  pageName: string;
  /** The signed-in visitor's token; a visitor follows through an e-mail. */
  csrfToken: string | null;
  /** The signed-in visitor follows the page already. */
  initial: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('follow');
  const general = useGeneralError();
  const [following, setFollowing] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [turn, setTurn] = useState(0);
  const [asking, setAsking] = useState(false);

  const errorOf = useCallback(
    (code: string) =>
      code === 'own_page' || code === 'no_free_tier' || code === 'page_closing'
        ? t(`errors.${code}`)
        : general(code),
    [general, t],
  );

  const change = useCallback(
    async (next: boolean) => {
      if (csrfToken === null || busy) return;
      setBusy(true);
      setSaid('');
      const result = await callApi(`/v1/creators/${creatorId}/follow`, {
        method: next ? 'PUT' : 'DELETE',
        csrfToken,
      });
      setBusy(false);
      // Following twice, or leaving twice, ends where the fan wanted.
      const done =
        result.ok ||
        (next && result.code === 'already_member') ||
        (!next && result.code === 'not_found');
      if (!done) {
        setSaid(errorOf(result.code));
        return;
      }
      setFollowing(next);
      setSaid(next ? t('followed', { page: pageName }) : t('left', { page: pageName }));
      setTurn((count) => count + 1);
    },
    [busy, creatorId, csrfToken, errorOf, pageName, t],
  );

  const value = useMemo<FollowState>(
    () => ({
      following,
      busy,
      said,
      turn,
      follow: () => {
        if (csrfToken === null) setAsking(true);
        else void change(true);
      },
      leave: () => void change(false),
    }),
    [busy, change, csrfToken, following, said, turn],
  );

  return (
    <FollowContext.Provider value={value}>
      {children}
      {asking && (
        <FollowDialog creatorId={creatorId} pageName={pageName} onClose={() => setAsking(false)} />
      )}
    </FollowContext.Provider>
  );
}

/** The free tier's foot for a fan: «Mitglied werden», or «Du folgst» with the way out. */
export function FollowFoot({ follow }: { follow: FollowState }) {
  const t = useTranslations('follow');
  const page = useTranslations('page');
  if (follow.following) {
    return (
      <>
        <p className={styles.member}>{t('following')}</p>
        <p className={styles.meta}>{t('followingText')}</p>
        <button
          className={styles.memberLink}
          type="button"
          disabled={follow.busy}
          onClick={follow.leave}
          data-unfollow
        >
          {t('leave')}
        </button>
        <span className="sr-only" role="status">
          {follow.said}
        </span>
      </>
    );
  }
  return (
    <>
      {follow.said !== '' && (
        <p className={styles.meta} role="status">
          {follow.said}
        </p>
      )}
      <button
        className={styles.buy}
        type="button"
        disabled={follow.busy}
        onClick={follow.follow}
        data-follow
      >
        {page('joinTier')}
      </button>
    </>
  );
}

function FollowDialog({
  creatorId,
  pageName,
  onClose,
}: {
  creatorId: string;
  pageName: string;
  onClose: () => void;
}) {
  const t = useTranslations('follow.dialog');
  const follow = useTranslations('follow');
  const common = useTranslations('common');
  const general = useGeneralError();
  const locale = useLocale();
  const formId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; minutes: number } | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const address = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(address)) {
      setProblem(t('invalidEmail'));
      field.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<{ validMinutes: number }>(
      `/v1/creators/${creatorId}/follow/link`,
      { method: 'POST', body: { email: address, locale } },
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(
        result.code === 'no_free_tier' || result.code === 'page_closing'
          ? follow(`errors.${result.code}`)
          : general(result.code),
      );
      return;
    }
    setSent({ email: address, minutes: result.data.validMinutes });
  }

  if (sent !== null) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={t('sentTitle')}
        lede={t('sentText', { email: sent.email, minutes: sent.minutes })}
        closeLabel={common('close')}
        actions={
          <Button variant="black" onClick={onClose}>
            {t('done')}
          </Button>
        }
      >
        <p className={styles.meta}>{t('sentHint')}</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title', { page: pageName })}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={field}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy}>
            {t('send')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.nameForm}
        noValidate
        onSubmit={(event) => void send(event)}
      >
        <TextField
          ref={field}
          label={t('email')}
          type="email"
          autoComplete="email"
          inputMode="email"
          maxLength={254}
          value={email}
          error={problem ?? undefined}
          onChange={(event) => {
            setEmail(event.target.value);
            setProblem(null);
          }}
        />
      </form>
    </Dialog>
  );
}
