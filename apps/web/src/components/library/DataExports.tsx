'use client';

import { Badge, Button, Card, type BadgeTone } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { fileSizeText } from '../page/offers';
import { useDay } from '../page/PostCards';
import {
  downloadPath,
  EXPORT_POLL_MS,
  EXPORTS_API,
  pendingExport,
  type ExportStatus,
  type ExportView,
  type ExportsView,
} from './model';
import styles from './DataExports.module.css';

const TONES: Readonly<Record<ExportStatus, BadgeTone>> = {
  queued: 'draft',
  running: 'draft',
  ready: 'live',
  failed: 'warn',
  expired: 'off',
};

/**
 * The export of a person's own data (PRD F-7, section 12; F-50): asked for
 * here, written in the background, announced by e-mail and downloaded here
 * while it is kept. While one is being written, the list asks again now
 * and then, and no other can be asked for.
 */
export function DataExports({ csrfToken, initial }: { csrfToken: string; initial: ExportsView }) {
  const t = useTranslations('fanArea.data');
  const general = useGeneralError();
  const locale = useLocale();
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const pending = pendingExport(view.exports);

  useEffect(() => {
    if (pending === null) return;
    const timer = window.setInterval(() => {
      void callApi<ExportsView>(EXPORTS_API).then((result) => {
        if (!result.ok) return;
        setView(result.data);
        // "You get an e-mail once it is ready" is stale once it is.
        if (pendingExport(result.data.exports) === null) setNotice(null);
      });
    }, EXPORT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [pending]);

  async function request() {
    if (busy || pending !== null) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    const result = await callApi<ExportsView>(EXPORTS_API, {
      method: 'POST',
      body: { locale },
      csrfToken,
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    setView(result.data);
    setNotice(result.status === 202 ? t('requested') : t('underWay'));
  }

  return (
    <div className={styles.cards}>
      <Card title={t('cardTitle')} sub={t('cardSub', { days: view.keepDays })}>
        <div className={styles.ask}>
          <Button onClick={() => void request()} disabled={pending !== null} loading={busy}>
            {t('request')}
          </Button>
          {pending !== null && <span className={styles.wait}>{t('pending')}</span>}
        </div>
        <p className={styles.notice} role="status">
          {notice}
        </p>
        {problem !== null && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        <h3 className={styles.listTitle}>{t('listTitle')}</h3>
        {view.exports.length === 0 ? (
          <p className={styles.empty}>{t('empty')}</p>
        ) : (
          <ul className={styles.list}>
            {view.exports.map((entry) => (
              <ExportRow key={entry.id} entry={entry} keepDays={view.keepDays} locale={locale} />
            ))}
          </ul>
        )}
        <p className={styles.studio}>{t('studio')}</p>
      </Card>
    </div>
  );
}

function ExportRow({
  entry,
  keepDays,
  locale,
}: {
  entry: ExportView;
  keepDays: number;
  locale: string;
}) {
  const t = useTranslations('fanArea.data');
  const day = useDay();
  let detail: string | null = null;
  if (entry.status === 'ready' && entry.expiresAt !== null) {
    detail =
      entry.byteSize === null
        ? t('until', { date: day(entry.expiresAt, true) })
        : t('untilSize', {
            date: day(entry.expiresAt, true),
            size: fileSizeText(entry.byteSize, locale),
          });
  } else if (entry.status === 'failed') {
    detail = t('failedText');
  } else if (entry.status === 'expired') {
    detail = t('expiredText', { days: keepDays });
  }
  return (
    <li className={styles.row}>
      <div className={styles.rowText}>
        <b>{t('requestedAt', { date: day(entry.requestedAt, true) })}</b>
        {detail !== null && <small>{detail}</small>}
      </div>
      <div className={styles.rowEnd}>
        <Badge tone={TONES[entry.status]}>{t(`status.${entry.status}`)}</Badge>
        {entry.available && (
          <a
            className={styles.download}
            href={downloadPath(entry.id)}
            aria-label={t('downloadLabel', { date: day(entry.requestedAt, true) })}
          >
            {t('download')}
          </a>
        )}
      </div>
    </li>
  );
}
