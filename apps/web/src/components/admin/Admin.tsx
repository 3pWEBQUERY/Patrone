'use client';

import { Badge, Icon, ToastProvider, Wordmark } from '@aera/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type CSSProperties } from 'react';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import { AuditArea } from './AuditArea';
import { MessagesArea } from './MessagesArea';
import { MetricsArea } from './MetricsArea';
import { PaymentsArea } from './PaymentsArea';
import { PayoutReviewArea } from './PayoutReviewArea';
import {
  ADMIN_ICONS,
  adminPath,
  areasFor,
  type AdminArea,
  type PaymentTab,
  type PlatformRole,
} from './model';
import { QueueArea, ReportArea } from './QueueArea';
import { SupportArea } from './SupportArea';
import { SwitchesArea } from './SwitchesArea';

export interface AdminProps {
  role: PlatformRole;
  userId: string;
  email: string;
  csrfToken: string;
  area: AdminArea;
  /** The view of «Zahlungen»; «Zahlung finden» elsewhere. */
  paymentTab: PaymentTab;
  /** The number «Zahlung finden» starts with; empty for none. */
  number: string;
  /** The report the queue opens, if any. */
  reportId: string | null;
  /** The page whose review before the first payout the queue opens, if any. */
  payoutReviewId: string | null;
  platform: { domain: string; webOrigin: string };
}

/**
 * The admin area (PRD A-1 to A-9; F-06: no template, built from the studio's
 * parts): Aera's dark bar, the studio's navigation and one area at a time.
 * «Zahlungen» has views of its own, each with its path (F-75, point 4).
 */
export function Admin(props: AdminProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Shell {...props} />
    </ToastProvider>
  );
}

function Shell({
  role,
  userId,
  email,
  csrfToken,
  area,
  paymentTab,
  number,
  reportId,
  payoutReviewId,
  platform,
}: AdminProps) {
  const t = useTranslations('admin');
  const areas = areasFor(role);
  const view = reportId ?? payoutReviewId ?? (area === 'payments' ? `${area}/${paymentTab}` : area);

  // A new area or report: its title takes the focus, as in the studio.
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus({ preventScroll: true });
  }, [view]);

  const panel = { heading, role, userId, csrfToken, platform };
  return (
    <div className={own.admin}>
      <header className={own.bar}>
        <Wordmark size={26} />
        <span className={own.tag}>{t('bar')}</span>
        <p className={own.who}>
          <span className={own.email}>{t('signedInAs', { email })}</span>
          <Badge>{t(`role.${role}`)}</Badge>
        </p>
      </header>
      <div className={areas.length > 1 ? studio.studio : `${studio.studio} ${own.solo}`}>
        {areas.length > 1 && <Navigation areas={areas} area={area} />}
        <main id="main" className={studio.main}>
          {area === 'queue' &&
            (reportId !== null ? (
              <ReportArea key={reportId} {...panel} reportId={reportId} />
            ) : payoutReviewId !== null ? (
              <PayoutReviewArea key={payoutReviewId} {...panel} creatorId={payoutReviewId} />
            ) : (
              <QueueArea {...panel} />
            ))}
          {area === 'support' && <SupportArea {...panel} />}
          {area === 'payments' && (
            <PaymentsArea
              key={`${paymentTab}/${number}`}
              {...panel}
              tab={paymentTab}
              number={number}
            />
          )}
          {area === 'metrics' && <MetricsArea {...panel} />}
          {area === 'switches' && <SwitchesArea {...panel} />}
          {area === 'messages' && <MessagesArea {...panel} />}
          {area === 'audit' && <AuditArea {...panel} />}
        </main>
      </div>
    </div>
  );
}

/** The studio's navigation: at the side on wide screens, the dock on the phone. */
function Navigation({ areas, area }: { areas: readonly AdminArea[]; area: AdminArea }) {
  const t = useTranslations('admin.nav');
  const link = (entry: AdminArea, short: boolean) => (
    <Link key={entry} href={adminPath(entry)} aria-current={entry === area ? 'page' : undefined}>
      <Icon name={ADMIN_ICONS[entry]} />
      {/* «Systemmeldungen» does not fit a sixth of a phone: the dock says «System». */}
      {short && entry === 'messages' ? t('messagesShort') : t(entry)}
    </Link>
  );
  return (
    <>
      {/* The studio's side panel, which hides on the phone, where the dock takes over. */}
      <div className={studio.panel}>
        <nav className={studio.side} aria-label={t('label')}>
          {areas.map((entry) => link(entry, false))}
        </nav>
      </div>
      <nav
        className={`${studio.dock} ${own.dock}`}
        style={{ '--areas': areas.length } as CSSProperties}
        aria-label={t('label')}
      >
        {areas.map((entry) => link(entry, true))}
      </nav>
    </>
  );
}
