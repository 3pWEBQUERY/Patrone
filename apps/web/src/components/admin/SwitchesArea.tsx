'use client';

import { Button, Dialog, SwitchList, SwitchRow, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import own from './Admin.module.css';
import { Head, Lede, Loading, ReasonField, useAdminError, useWhen, type AreaProps } from './common';
import { SWITCHES, type SwitchKey, type SwitchView } from './model';

/** Each switch the platform knows; one without a row is on (domain PLATFORM_SWITCHES). */
interface SwitchState {
  readonly key: SwitchKey;
  readonly enabled: boolean;
  readonly updatedAt: string | null;
}

function statesOf(rows: readonly SwitchView[]): SwitchState[] {
  return SWITCHES.map((key) => {
    const row = rows.find((candidate) => candidate.key === key);
    return { key, enabled: row?.enabled ?? true, updatedAt: row?.updatedAt ?? null };
  });
}

/** Switches (A-9): a function off for everyone at once, with a reason in the log. */
export function SwitchesArea({ heading, csrfToken }: AreaProps) {
  const t = useTranslations('admin.switches');
  const toast = useToast();
  const when = useWhen();
  const [switches, setSwitches] = useState<SwitchState[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<SwitchState | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<{ switches: SwitchView[] }>('/v1/admin/switches').then((result) => {
      if (!current) return;
      if (result.ok) setSwitches(statesOf(result.data.switches));
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  return (
    <>
      <Head heading={heading} title={t('title')} />
      <Lede>{t('lede')}</Lede>
      {switches === null ? (
        <Loading
          failed={failed}
          onRetry={() => {
            setFailed(false);
            setAttempt((count) => count + 1);
          }}
        />
      ) : (
        <div className={own.panel}>
          <SwitchList>
            {switches.map((entry) => (
              <SwitchRow
                key={entry.key}
                label={t(`name.${entry.key}`)}
                description={t(`description.${entry.key}`)}
                {...(entry.updatedAt === null
                  ? {}
                  : { note: t('changedAt', { date: when(entry.updatedAt) }) })}
                checked={entry.enabled}
                // The switch moves once the reason is given and the API took it.
                onChange={() => setPending(entry)}
              />
            ))}
          </SwitchList>
        </div>
      )}
      {pending !== null && (
        <SwitchDialog
          entry={pending}
          csrfToken={csrfToken}
          onClose={() => setPending(null)}
          onDone={(changed) => {
            setSwitches((current) =>
              current === null
                ? current
                : current.map((entry) =>
                    entry.key === changed.key
                      ? { key: changed.key, enabled: changed.enabled, updatedAt: changed.updatedAt }
                      : entry,
                  ),
            );
            toast.show(
              t('changed', {
                name: t(`name.${changed.key}`),
                enabled: changed.enabled ? 'true' : 'false',
              }),
            );
            setPending(null);
          }}
        />
      )}
    </>
  );
}

function SwitchDialog({
  entry,
  csrfToken,
  onClose,
  onDone,
}: {
  entry: SwitchState;
  csrfToken: string;
  onClose: () => void;
  onDone: (changed: SwitchView) => void;
}) {
  const t = useTranslations('admin.switches');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = !entry.enabled;
  const name = t(`name.${entry.key}`);

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<SwitchView>(`/v1/admin/switches/${entry.key}`, {
      method: 'PUT',
      body: { enabled, reason },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) onDone(result.data);
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={enabled ? t('turnOn', { name }) : t('turnOff', { name })}
      lede={t(`description.${entry.key}`)}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {enabled ? t('confirmOn') : t('confirmOff')}
          </Button>
        </>
      }
    >
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}
