'use client';

import { formatMoney, money } from '@aera/domain';
import { Badge, Button, Card, type BadgeTone } from '@aera/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import { Loading, None, TableFrame, useWhen } from './common';
import {
  PAYMENT_TABS,
  paymentsPath,
  payoutReviewPath,
  type DisputeItem,
  type FraudWarningItem,
  type HeldItem,
  type MoneyView,
  type OverviewList,
  type PaymentTab,
  type RefundItem,
  type RefundStatus,
} from './model';
import { useMoneyList, useOverview } from './PayoutParts';

/**
 * The views of «Zahlungen» (F-75, point 4) as links, each with its own
 * path: «Zahlung finden» and the overviews across pages. They wrap onto a
 * second line on a phone rather than scroll, so none is cut off.
 */
export function PaymentTabs({ current }: { current: PaymentTab }) {
  const t = useTranslations('admin.payments');
  return (
    <nav className={own.tabs} aria-label={t('tabs')}>
      {PAYMENT_TABS.map((tab) => (
        <Link
          key={tab}
          href={paymentsPath(tab)}
          aria-current={tab === current ? 'page' : undefined}
        >
          {t(`tab.${tab}`)}
        </Link>
      ))}
    </nav>
  );
}

function useMoney(): (value: MoneyView) => string {
  const locale = useLocale();
  return (value) => formatMoney(money(value.amount, value.currency), locale);
}

interface Column<T> {
  readonly header: string;
  readonly cell: (row: T) => ReactNode;
  /** Hidden on a phone; the row keeps what matters most. */
  readonly wide?: boolean;
  readonly numeric?: boolean;
}

/**
 * One list across pages in a card: page by page, with «Mehr laden»; its
 * rows lead to the payment in «Zahlung finden» or to the page's decision.
 */
function OverviewCard<T>({
  list,
  keyOf,
  title,
  sub,
  empty,
  columns,
}: {
  list: OverviewList;
  keyOf: (row: T) => string;
  title: string;
  sub?: string;
  empty: string;
  columns: readonly Column<T>[];
}) {
  const t = useTranslations('admin.payments');
  const overview = useOverview<T>(list, keyOf);
  return (
    <Card
      title={title}
      sub={sub}
      action={
        overview.rows !== null && overview.rows.length > 0 ? (
          <span className={own.quiet}>{t('entries', { count: overview.total })}</span>
        ) : undefined
      }
    >
      {overview.rows === null ? (
        <Loading failed={overview.failed} onRetry={overview.retry} />
      ) : overview.rows.length === 0 ? (
        <None title={empty} />
      ) : (
        <>
          <TableFrame label={title}>
            <table className={studio.grid}>
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th
                      key={column.header}
                      scope="col"
                      className={
                        [column.wide ? studio.hideS : '', column.numeric ? studio.num : '']
                          .filter(Boolean)
                          .join(' ') || undefined
                      }
                    >
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {overview.rows.map((row) => (
                  <tr key={keyOf(row)}>
                    {columns.map((column) => (
                      <td
                        key={column.header}
                        className={
                          [column.wide ? studio.hideS : '', column.numeric ? studio.num : '']
                            .filter(Boolean)
                            .join(' ') || undefined
                        }
                      >
                        {column.cell(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
          {overview.rows.length < overview.total && (
            <div className={studio.more}>
              <Button
                variant="line"
                size="small"
                disabled={overview.loadingMore}
                onClick={() => void overview.more()}
              >
                {t('more')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** The page of a row: its name, its address under it. */
function PageCell({ pageName, slug }: { pageName: string | null; slug: string }) {
  return (
    <>
      <b className={own.cellTitle}>{pageName ?? slug}</b>
      <small>{slug}</small>
    </>
  );
}

/** Leads to the payment in «Zahlung finden», with its number filled in. */
function PaymentLink({
  receiptNumber,
  pageName,
  slug,
}: {
  receiptNumber: string | null;
  pageName: string | null;
  slug: string;
}) {
  const t = useTranslations('admin.payments');
  if (receiptNumber === null) return <span className={own.quiet}>{t('noNumber')}</span>;
  return (
    <>
      <Link
        className={`${studio.link} ${own.rowLink}`}
        href={paymentsPath('find', receiptNumber)}
        aria-label={t('showPaymentOf', { page: pageName ?? slug })}
      >
        {t('showPayment')}
      </Link>
      <small className={own.code}>{receiptNumber}</small>
    </>
  );
}

const OUTCOME_TONES: Record<NonNullable<DisputeItem['outcome']> | 'open', BadgeTone> = {
  open: 'warn',
  won: 'live',
  lost: 'off',
  closed: 'off',
};

function useDisputeColumns(): readonly Column<DisputeItem>[] {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useMoney();
  return [
    { header: t('columns.page'), cell: (row) => <PageCell {...row} /> },
    { header: t('columns.amount'), numeric: true, cell: (row) => amount(row.amount) },
    { header: t('columns.reason'), wide: true, cell: (row) => row.reason },
    {
      header: t('columns.state'),
      cell: (row) => (
        <>
          <Badge tone={OUTCOME_TONES[row.outcome ?? 'open']}>
            {t(`outcome.${row.outcome ?? 'open'}`)}
          </Badge>
          {/* Stripe's own word for it; on a phone the badge says enough. */}
          <small className={studio.hideS}>{row.providerStatus}</small>
        </>
      ),
    },
    {
      header: t('columns.due'),
      wide: true,
      // The deadline for evidence matters while the dispute is open.
      cell: (row) =>
        row.outcome === null && row.evidenceDueBy !== null ? when(row.evidenceDueBy) : t('noDue'),
    },
    { header: t('columns.payment'), cell: (row) => <PaymentLink {...row} /> },
  ];
}

/** «Rückbuchungen»: all of them, open ones first by their deadline for evidence. */
function DisputesView() {
  const t = useTranslations('admin.payments');
  const columns = useDisputeColumns();
  return (
    <OverviewCard<DisputeItem>
      list="disputes"
      keyOf={(row) => row.id}
      title={t('tab.disputes')}
      empty={t('emptyDisputes')}
      columns={columns}
    />
  );
}

const REFUND_TONES: Record<RefundStatus, BadgeTone> = {
  pending: 'draft',
  succeeded: 'live',
  failed: 'warn',
  canceled: 'off',
};

/** «Erstattungen»: the latest first, with how each was made. */
function RefundsView() {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useMoney();
  return (
    <OverviewCard<RefundItem>
      list="refunds"
      keyOf={(row) => row.id}
      title={t('tab.refunds')}
      empty={t('emptyRefunds')}
      columns={[
        { header: t('columns.page'), cell: (row) => <PageCell {...row} /> },
        { header: t('columns.amount'), numeric: true, cell: (row) => amount(row.amount) },
        { header: t('columns.origin'), wide: true, cell: (row) => t(`originShort.${row.origin}`) },
        {
          header: t('columns.state'),
          cell: (row) => (
            <Badge tone={REFUND_TONES[row.status]}>{t(`refundStatus.${row.status}`)}</Badge>
          ),
        },
        { header: t('columns.date'), wide: true, cell: (row) => when(row.requestedAt) },
        { header: t('columns.payment'), cell: (row) => <PaymentLink {...row} /> },
      ]}
    />
  );
}

/**
 * «Betrugsverdacht»: Stripe Radar's early warnings, with whether a refund
 * can still prevent the dispute (Aera does not refund by itself), and the
 * disputes the card issuer names as fraud.
 */
function FraudView() {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useMoney();
  const disputeColumns = useDisputeColumns();
  return (
    <div className={own.stack}>
      <OverviewCard<FraudWarningItem>
        list="fraudWarnings"
        keyOf={(row) => row.id}
        title={t('warnings')}
        sub={t('warningsSub')}
        empty={t('emptyWarnings')}
        columns={[
          { header: t('columns.page'), cell: (row) => <PageCell {...row} /> },
          { header: t('columns.amount'), numeric: true, cell: (row) => amount(row.amount) },
          {
            header: t('columns.warning'),
            cell: (row) => (
              <>
                <Badge tone={row.actionable ? 'warn' : 'off'}>
                  {row.actionable ? t('actionable') : t('notActionable')}
                </Badge>
                <small>{t('fraudType', { type: row.fraudType })}</small>
                {row.refunded.amount > 0 && (
                  <small>{t('refundedPart', { amount: amount(row.refunded) })}</small>
                )}
              </>
            ),
          },
          { header: t('columns.date'), wide: true, cell: (row) => when(row.warnedAt) },
          { header: t('columns.payment'), cell: (row) => <PaymentLink {...row} /> },
        ]}
      />
      <OverviewCard<DisputeItem>
        list="fraudDisputes"
        keyOf={(row) => row.id}
        title={t('fraudDisputes')}
        sub={t('fraudDisputesSub')}
        empty={t('emptyFraudDisputes')}
        columns={disputeColumns}
      />
    </div>
  );
}

/** «Angehalten»: pages whose payouts are held or whose review is open, with what Aera holds back. */
function HeldView() {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amounts = useMoneyList();
  return (
    <OverviewCard<HeldItem>
      list="held"
      keyOf={(row) => row.creatorId}
      title={t('tab.held')}
      empty={t('emptyHeld')}
      columns={[
        {
          header: t('columns.page'),
          // The page's decision: the review before the first payout, or the hold.
          cell: (row) => (
            <>
              <Link
                className={studio.link}
                href={payoutReviewPath(row.creatorId)}
                aria-label={t('openReviewOf', { page: row.pageName ?? row.slug })}
              >
                {row.pageName ?? row.slug}
              </Link>
              <small>{row.slug}</small>
            </>
          ),
        },
        {
          header: t('columns.why'),
          cell: (row) =>
            row.hold === null ? (
              <Badge tone="draft">{t('heldReview')}</Badge>
            ) : (
              <>
                <Badge tone="warn">{t('heldHold')}</Badge>
                <small>{t('heldSince', { date: when(row.hold.createdAt) })}</small>
                <small className={own.clip}>{row.hold.reason}</small>
              </>
            ),
        },
        {
          header: t('columns.held'),
          numeric: true,
          cell: (row) => (row.held.length === 0 ? t('nothingHeld') : amounts(row.held)),
        },
      ]}
    />
  );
}

/** The overview a view of «Zahlungen» shows; «Zahlung finden» is the area itself. */
export function PaymentOverview({ tab }: { tab: Exclude<PaymentTab, 'find'> }) {
  switch (tab) {
    case 'disputes':
      return <DisputesView />;
    case 'refunds':
      return <RefundsView />;
    case 'fraud':
      return <FraudView />;
    case 'held':
      return <HeldView />;
  }
}
