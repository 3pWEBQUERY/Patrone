'use client';

import { Icon } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { callApi } from '../../auth/api';
import styles from './MyArea.module.css';

interface LockedItem {
  readonly id: string;
  readonly title: string;
  readonly lockedAt: string;
  readonly reason: string;
}

/** GET /v1/creators/:creatorId/locks */
export interface LockNoticesView {
  readonly page: { readonly lockedAt: string; readonly reason: string } | null;
  readonly posts: readonly LockedItem[];
  readonly products: readonly LockedItem[];
}

export function hasLocks(view: LockNoticesView): boolean {
  return view.page !== null || view.posts.length > 0 || view.products.length > 0;
}

/**
 * What the moderation has locked on the page, with its reasons (A-4): the
 * team sees it above the page and the studio. Nothing shows while nothing
 * is locked. The marks on the posts and products stay even if this fails.
 */
export function LockNotices({
  creatorId,
  version,
}: {
  creatorId: string;
  /** Changes when posts or products come or go: the list is asked again. */
  version: string;
}) {
  const t = useTranslations('moderation.locks');
  const format = useFormatter();
  const headingId = useId();
  const [notices, setNotices] = useState<LockNoticesView | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<LockNoticesView>(`/v1/creators/${creatorId}/locks`).then((result) => {
      if (current && result.ok) setNotices(result.data);
    });
    return () => {
      current = false;
    };
  }, [creatorId, version]);

  if (notices === null || !hasLocks(notices)) return null;
  const since = (iso: string) =>
    t('since', { date: format.dateTime(new Date(iso), { dateStyle: 'medium' }) });
  const items = [
    ...notices.posts.map((item) => ({ ...item, label: t('post', { title: item.title }) })),
    ...notices.products.map((item) => ({ ...item, label: t('product', { title: item.title }) })),
  ];
  return (
    <section className={styles.locks} aria-labelledby={headingId}>
      <h2 id={headingId}>
        <Icon name="lock" />
        {t('heading')}
      </h2>
      {notices.page !== null && (
        <div className={styles.lockItem}>
          <b>{t('page')}</b>
          <small>{since(notices.page.lockedAt)}</small>
          <p>{t('reason', { reason: notices.page.reason })}</p>
        </div>
      )}
      {items.length > 0 && (
        <>
          <ul>
            {items.map((item) => (
              <li key={item.id} className={styles.lockItem}>
                <b>{item.label}</b>
                <small>{since(item.lockedAt)}</small>
                <p>{t('reason', { reason: item.reason })}</p>
              </li>
            ))}
          </ul>
          <p className={styles.lockNote}>{t('itemsNote')}</p>
        </>
      )}
    </section>
  );
}
