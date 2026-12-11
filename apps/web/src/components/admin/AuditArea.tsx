'use client';

import { Button, Card, TextButton, TextField, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import {
  Head,
  Lede,
  Loading,
  None,
  TableFrame,
  useAdminError,
  useWhen,
  type AreaProps,
} from './common';
import {
  auditFilterProblem,
  auditPath,
  NO_AUDIT_FILTER,
  type AuditEntry,
  type AuditFilter,
  type AuditPage,
} from './model';

/** The log (A-6): every action of the moderation and every look, newest first. */
export function AuditArea({ heading }: AreaProps) {
  const t = useTranslations('admin.audit');
  const errors = useTranslations('admin.errors');
  const toast = useToast();
  const problem = useAdminError();
  const when = useWhen();
  const [typed, setTyped] = useState<AuditFilter>(NO_AUDIT_FILTER);
  const [filter, setFilter] = useState<AuditFilter>(NO_AUDIT_FILTER);
  const [invalid, setInvalid] = useState<keyof AuditFilter | null>(null);
  const [page, setPage] = useState<AuditPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let current = true;
    void callApi<AuditPage>(auditPath(filter, null)).then((result) => {
      if (!current) return;
      if (result.ok) setPage(result.data);
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [filter, attempt]);

  function apply(next: AuditFilter) {
    setPage(null);
    setFailed(false);
    setFilter(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const wrong = auditFilterProblem(typed);
    setInvalid(wrong);
    if (wrong === null) apply(typed);
  }

  async function loadMore() {
    if (page?.next == null) return;
    setLoadingMore(true);
    const result = await callApi<AuditPage>(auditPath(filter, page.next));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(problem(result.code));
      return;
    }
    setPage({ entries: [...page.entries, ...result.data.entries], next: result.data.next });
  }

  const field = (key: keyof AuditFilter) => ({
    value: typed[key],
    error: invalid === key ? errors('filter') : undefined,
    autoComplete: 'off',
    spellCheck: false,
    onChange: (event: { target: { value: string } }) => {
      setTyped((current) => ({ ...current, [key]: event.target.value }));
      if (invalid === key) setInvalid(null);
    },
  });

  const filtered = filter.action !== '' || filter.creatorId !== '' || filter.actorUserId !== '';

  return (
    <>
      <Head heading={heading} title={t('title')} />
      <Lede>{t('lede')}</Lede>
      <form className={own.filters} noValidate onSubmit={submit}>
        <TextField label={t('filterAction')} hint={t('filterActionHint')} {...field('action')} />
        <TextField label={t('filterCreator')} {...field('creatorId')} />
        <TextField label={t('filterActor')} {...field('actorUserId')} />
        <div className={own.actions}>
          <Button type="submit" variant="black" size="small">
            {t('apply')}
          </Button>
          {filtered && (
            <TextButton
              type="button"
              onClick={() => {
                setTyped(NO_AUDIT_FILTER);
                setInvalid(null);
                apply(NO_AUDIT_FILTER);
              }}
            >
              {t('reset')}
            </TextButton>
          )}
        </div>
      </form>
      <Card title={t('title')}>
        {page === null ? (
          <Loading
            failed={failed}
            onRetry={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
            }}
          />
        ) : page.entries.length === 0 ? (
          <None title={t('empty')} />
        ) : (
          <>
            <TableFrame label={t('entries')}>
              <table className={studio.grid}>
                <thead>
                  <tr>
                    <th scope="col">{t('columnTime')}</th>
                    <th scope="col">{t('columnAction')}</th>
                    <th scope="col">{t('columnActor')}</th>
                    <th scope="col" className={studio.hideS}>
                      {t('columnTarget')}
                    </th>
                    <th scope="col">{t('columnReason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className={own.nowrap}>{when(entry.occurredAt)}</td>
                      <td className={[own.code, own.nowrap].join(' ')}>{entry.action}</td>
                      <td>
                        <Actor entry={entry} />
                      </td>
                      <td className={studio.hideS}>
                        {entry.targetType}
                        {entry.targetId !== null && (
                          <small className={own.code}>{entry.targetId}</small>
                        )}
                      </td>
                      <td>{entry.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
            {page.next !== null && (
              <div className={studio.more}>
                <Button
                  variant="line"
                  size="small"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {t('more')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}

function Actor({ entry }: { entry: AuditEntry }) {
  const t = useTranslations('admin.audit');
  if (entry.actorEmail !== null) return <>{entry.actorEmail}</>;
  if (entry.actorService !== null) return <>{t('service', { name: entry.actorService })}</>;
  return <>{t('nobody')}</>;
}
