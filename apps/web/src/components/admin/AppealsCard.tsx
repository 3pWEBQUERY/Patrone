'use client';

import { Badge, Button, Card, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import own from './Admin.module.css';
import { Facts, Loading, None, ReasonField, useAdminError, useWhen } from './common';
import { appealsPath, mayDecideAppeal, type AppealItem, type AppealPage } from './model';

/**
 * Appeals against locks in the queue (F-49, point 5), oldest first. The
 * person who locked sees the appeal but leaves the decision to another
 * person of the moderation. Granting lifts the lock; rejecting keeps it.
 * Either way the reason goes to the person concerned by e-mail.
 */
export function AppealsCard({ csrfToken, userId }: { csrfToken: string; userId: string }) {
  const t = useTranslations('admin.appeals');
  const queue = useTranslations('admin.queue');
  const toast = useToast();
  const problem = useAdminError();
  const [page, setPage] = useState<{ items: AppealItem[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let current = true;
    void callApi<AppealPage>(appealsPath('open', 0)).then((result) => {
      if (!current) return;
      if (result.ok) setPage({ items: [...result.data.items], total: result.data.total });
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  const reload = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  async function loadMore() {
    if (page === null) return;
    setLoadingMore(true);
    const result = await callApi<AppealPage>(appealsPath('open', page.items.length));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(problem(result.code));
      return;
    }
    const seen = new Set(page.items.map((item) => item.id));
    setPage({
      items: [...page.items, ...result.data.items.filter((item) => !seen.has(item.id))],
      total: result.data.total,
    });
  }

  return (
    <Card
      title={t('title')}
      sub={t('sub')}
      action={
        page !== null && page.items.length > 0 ? (
          <span className={own.quiet}>{t('count', { count: page.total })}</span>
        ) : undefined
      }
    >
      {page === null ? (
        <Loading failed={failed} onRetry={reload} />
      ) : page.items.length === 0 ? (
        <None title={t('empty')} />
      ) : (
        <>
          <ul className={own.appeals}>
            {page.items.map((appeal) => (
              <li key={appeal.id}>
                <AppealEntry
                  appeal={appeal}
                  csrfToken={csrfToken}
                  userId={userId}
                  onDecided={(message) => {
                    toast.show(message);
                    reload();
                  }}
                  onStale={reload}
                />
              </li>
            ))}
          </ul>
          {page.items.length < page.total && (
            <div className={own.after}>
              <Button
                variant="line"
                size="small"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {queue('more')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function AppealEntry({
  appeal,
  csrfToken,
  userId,
  onDecided,
  onStale,
}: {
  appeal: AppealItem;
  csrfToken: string;
  userId: string;
  onDecided: (message: string) => void;
  onStale: () => void;
}) {
  const t = useTranslations('admin.appeals');
  const admin = useTranslations('admin');
  const problem = useAdminError();
  const when = useWhen();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mayDecide = mayDecideAppeal(appeal, userId);

  async function decide(outcome: 'granted' | 'rejected') {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await callApi<{ unlocked: boolean; notified: boolean }>(
      `/v1/admin/appeals/${appeal.id}/decide`,
      { method: 'POST', body: { outcome, reason }, csrfToken },
    );
    setBusy(false);
    if (!result.ok) {
      setError(problem(result.code));
      if (result.status === 409) onStale();
      return;
    }
    onDecided(
      t(outcome === 'granted' ? 'grantedToast' : 'rejectedToast', {
        notified: result.data.notified ? 'true' : 'false',
      }),
    );
  }

  const what =
    appeal.target.type === 'user'
      ? admin('type.user')
      : `${admin(`type.${appeal.target.type}`)}: ${appeal.targetName ?? admin('queue.gone')}`;

  return (
    <article className={own.appeal} aria-label={what}>
      <p className={own.subject}>
        <span className={own.inline}>
          {what}
          {!appeal.lockHolds && <Badge tone="off">{t('lifted')}</Badge>}
        </span>
      </p>
      <Facts
        rows={[
          appeal.pageName === null && appeal.creatorSlug === null
            ? null
            : [admin('queue.columnPage'), appeal.pageName ?? appeal.creatorSlug],
          [
            t('locked'),
            t('lockedBy', { email: appeal.lockedBy.email, date: when(appeal.lockedAt) }),
          ],
          [
            t('lockReason'),
            <span key="lock" className={own.text}>
              {appeal.lockReason}
            </span>,
          ],
          [t('filed'), when(appeal.filedAt)],
          [
            t('text'),
            <span key="text" className={own.text}>
              {appeal.text}
            </span>,
          ],
        ]}
      />
      {mayDecide ? (
        <form
          className={`${own.decide} ${own.after}`}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void decide('granted');
          }}
        >
          <ReasonField
            label={admin('report.reason')}
            hint={t('reasonHint')}
            value={reason}
            error={error}
            disabled={busy}
            onChange={(value) => {
              setReason(value);
              setError(null);
            }}
          />
          <div className={own.actions}>
            <Button type="submit" variant="black" disabled={busy}>
              {t('grant')}
            </Button>
            <Button variant="line" disabled={busy} onClick={() => void decide('rejected')}>
              {t('reject')}
            </Button>
          </div>
        </form>
      ) : (
        <p className={`${own.quiet} ${own.after}`}>{t('ownLock')}</p>
      )}
    </article>
  );
}
