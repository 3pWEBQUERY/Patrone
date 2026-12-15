'use client';

import { Button, Card, Dialog, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { SIGN_IN_PATH } from '../../auth/session';
import { useGeneralError } from '../onboarding/steps/common';
import {
  canDelete,
  DELETED_PATH,
  DELETION_API,
  problemOf,
  typedRight,
  type DeletionView,
} from './deletion';
import styles from './AccountDeletion.module.css';

/**
 * «Konto löschen» under «Daten» (PRD F-7; F-15, F-54; F-06: no template,
 * built from the prototypes' parts: a card, the danger text button and a
 * dialog whose action comes first). The person reads what goes and what
 * stays, then types their own address. What stops the deletion is named
 * instead of the button; the server checks it all again.
 */
export function AccountDeletion({
  csrfToken,
  initial,
}: {
  csrfToken: string;
  initial: DeletionView;
}) {
  const t = useTranslations('fanArea.deletion');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [view, setView] = useState(initial);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const formId = useId();

  function close() {
    setOpen(false);
    setTyped('');
    setMismatch(false);
    setProblem(null);
  }

  async function reload() {
    const result = await callApi<DeletionView>(DELETION_API);
    if (result.ok) setView(result.data);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!typedRight(typed, view)) {
      setMismatch(true);
      fieldRef.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi(DELETION_API, {
      method: 'POST',
      body: { confirm: typed },
      csrfToken,
    });
    if (result.ok) {
      // The session is gone: a full load, so that nothing shows it as signed in.
      window.location.assign(DELETED_PATH);
      return;
    }
    setBusy(false);
    const kind = problemOf(result.code);
    if (kind === 'mismatch') {
      setMismatch(true);
      fieldRef.current?.focus();
    } else if (kind === 'blocked') {
      close();
      setNotice(t('blockedNow'));
      await reload();
    } else if (kind === 'gone') {
      window.location.assign(SIGN_IN_PATH);
    } else {
      setProblem(general(result.code));
    }
  }

  const blocked = !canDelete(view);
  return (
    <div className={styles.cards}>
      <Card title={t('cardTitle')} sub={t('cardSub')}>
        {blocked ? (
          <div className={styles.blocked}>
            <p className={styles.blockedTitle}>{t('blockedTitle')}</p>
            <ul className={styles.reasons}>
              {view.blockers.map((blocker) => (
                <li key={blocker}>{t(`blockers.${blocker}`)}</li>
              ))}
            </ul>
          </div>
        ) : (
          <TextButton danger onClick={() => setOpen(true)}>
            {t('open')}
          </TextButton>
        )}
        <p className={styles.notice} role="status">
          {notice}
        </p>
      </Card>
      <Dialog
        open={open}
        onClose={close}
        title={t('dialogTitle')}
        lede={t('dialogLede')}
        closeLabel={common('close')}
        initialFocusRef={fieldRef}
        actions={
          // As in the prototype's dialogs: the action first, then the way out.
          <>
            <Button type="submit" form={formId} loading={busy}>
              {t('confirm')}
            </Button>
            <TextButton onClick={close}>{common('cancel')}</TextButton>
          </>
        }
      >
        <ul className={styles.facts}>
          <li>{t('factSignIn')}</li>
          <li>{t('factHoldings')}</li>
          {view.runningMemberships > 0 && (
            <li data-fact="memberships">
              {t('factMemberships', { count: view.runningMemberships })}
            </li>
          )}
          {view.pages.map((page) => (
            <li key={page.creatorId}>
              {page.pageName === null
                ? t('factPageUnnamed', { host: page.pageHost, days: view.trashDays })
                : t('factPage', {
                    name: page.pageName,
                    host: page.pageHost,
                    days: view.trashDays,
                  })}
            </li>
          ))}
          {view.payoutAccounts > 0 && <li data-fact="payout">{t('factPayout')}</li>}
          <li>{t('factLedger')}</li>
          <li>{t('factExport')}</li>
        </ul>
        <form
          id={formId}
          className={styles.form}
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          <TextField
            ref={fieldRef}
            label={t('confirmLabel')}
            hint={t('confirmHint', { email: view.email })}
            error={mismatch ? t('mismatch') : undefined}
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              if (mismatch) setMismatch(false);
            }}
          />
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
        </form>
      </Dialog>
    </div>
  );
}
