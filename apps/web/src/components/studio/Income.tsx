'use client';

import { formatMoney, PLATFORM_TIME_ZONE } from '@aera/domain';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  ChipGroup,
  Dialog,
  Spinner,
  TextButton,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import {
  balanceTotals,
  bookingCount,
  bookingKindKey,
  convertedNote,
  deduction,
  incomeFilters,
  incomePath,
  incomeRows,
  monthDate,
  moneyOf,
  rowBadge,
  rowDate,
  rowId,
  showsTax,
  statementPath,
  zurichDay,
  type BalanceView,
  type ConvertedView,
  type IncomeBookingView,
  type IncomeFilter,
  type IncomeRow,
  type IncomeView,
  type RowBadge,
} from './income';
import { Kpi, NO_FIGURE, None, ReadTable } from './parts';
import styles from './Studio.module.css';

/**
 * The money of the studio (ST-2, ST-5; F-70, F-71; template «Mein
 * Bereich», studio «Start» and «Einnahmen»): every figure comes from the
 * API, every booking in its own currency.
 */

// ── Formatting ───────────────────────────────────────────────────────────

/** An amount of the API with its currency; a negative one as «− CHF 5.00», as the template writes deductions. */
export function useMoney(): (amount: number, currency: string) => string {
  const locale = useLocale();
  return useCallback(
    (amount: number, currency: string) =>
      amount < 0
        ? `− ${formatMoney(moneyOf(-amount, currency), locale)}`
        : formatMoney(moneyOf(amount, currency), locale),
    [locale],
  );
}

/** A converted sum in the main currency (F-70, point 1). */
export function useConverted(): (sum: ConvertedView) => string {
  const money = useMoney();
  return useCallback((sum: ConvertedView) => money(sum.amount, sum.currency), [money]);
}

/** The footnote under figures that add up several currencies (F-70, point 1). */
export function ConvertedNote({ sums, main }: { sums: readonly ConvertedView[]; main: string }) {
  const t = useTranslations('studio.income');
  const note = convertedNote(sums);
  if (note === null) return null;
  return (
    <p className={styles.footnote}>
      {note.kind === 'missing'
        ? t('missing', { currencies: note.currencies.join(', ') })
        : t('converted', { currency: main })}
    </p>
  );
}

/** Who paid: the fan's e-mail, or that the account was deleted (F-15). */
export function useFan(): (fan: { email: string | null }) => string {
  const t = useTranslations('studio.members');
  return useCallback((fan: { email: string | null }) => fan.email ?? t('deletedAccount'), [t]);
}

/** The words of a row: its kind, and what it was for. */
export function useRowWords(): (row: IncomeRow) => { kind: string; subject: string | null } {
  const t = useTranslations('studio.income');
  const statement = useTranslations('statement');
  return useCallback(
    (row: IncomeRow) => {
      if (row.type === 'failed')
        return { kind: t('kinds.membership'), subject: row.invoice.subject };
      const { booking } = row;
      const revenue = t(`kinds.${booking.revenueKind}`);
      // A refund or dispute says what it took back; a tip has no subject.
      return booking.kind === 'payment'
        ? { kind: revenue, subject: booking.subject }
        : {
            kind: statement('kind', { kind: bookingKindKey(booking) }),
            subject: booking.subject ?? revenue,
          };
    },
    [t, statement],
  );
}

export function titleOf(words: { kind: string; subject: string | null }): string {
  return words.subject === null ? words.kind : `${words.kind}: ${words.subject}`;
}

// ── Start: «Letzte Zahlungen» ────────────────────────────────────────────

export function RecentPayments({
  payments,
  onAll,
}: {
  payments: readonly IncomeBookingView[];
  onAll: () => void;
}) {
  const t = useTranslations('studio');
  const columnsT = useTranslations('studio.income.columns');
  const format = useFormatter();
  const money = useMoney();
  const fan = useFan();
  const words = useRowWords();
  return (
    <Card
      title={t('start.payments')}
      action={
        payments.length > 0 ? (
          <TextButton data-area="income" onClick={onAll}>
            {t('start.allIncome')}
          </TextButton>
        ) : undefined
      }
    >
      {payments.length === 0 ? (
        <None title={t('start.noPayments')}>{t('start.noPaymentsText')}</None>
      ) : (
        <ReadTable title={t('start.payments')}>
          {/* Images of 16.12.2026 (F-87): who, what, gross and net, as in «Einnahmen». */}
          <table className={styles.grid} data-recent-payments>
            <thead>
              <tr>
                <th scope="col">{columnsT('fan')}</th>
                <th scope="col">{columnsT('kind')}</th>
                <th scope="col" className={styles.num}>
                  {columnsT('gross')}
                </th>
                <th scope="col" className={styles.num}>
                  {columnsT('net')}
                </th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <b>{fan(payment.fan)}</b>
                    <small>
                      {format.dateTime(new Date(payment.bookedAt), {
                        day: 'numeric',
                        month: 'long',
                        timeZone: PLATFORM_TIME_ZONE,
                      })}
                    </small>
                  </td>
                  <td>{titleOf(words({ type: 'booking', booking: payment }))}</td>
                  <td className={styles.num}>{money(payment.gross, payment.currency)}</td>
                  <td className={styles.num}>
                    <b>{money(payment.net, payment.currency)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ReadTable>
      )}
    </Card>
  );
}

// ── Income: the list «Zahlungen» ─────────────────────────────────────────

/** GET …/income?kind=: the view of the filter asked for last, kept while the next one loads. */
export function useIncome(
  creatorId: string,
  filter: IncomeFilter,
): { view: IncomeView | null; busy: boolean; failed: boolean; retry: () => void } {
  const path = incomePath(creatorId, filter);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    attempt: number;
    view: IncomeView | null;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<IncomeView>(path).then((answer) => {
      if (!current) return;
      setResult((before) =>
        answer.ok
          ? { path, attempt, view: answer.data, failed: false }
          : { path, attempt, view: before?.view ?? null, failed: true },
      );
    });
    return () => {
      current = false;
    };
  }, [path, attempt]);

  const answered = result !== null && result.path === path && result.attempt === attempt;
  return {
    view: result?.view ?? null,
    busy: !answered,
    failed: answered && result.failed,
    retry: () => setAttempt((count) => count + 1),
  };
}

const BADGE_TONES: Record<RowBadge, 'default' | 'warn' | 'off'> = {
  failed: 'warn',
  lost: 'warn',
  recovered: 'default',
  refunded: 'off',
  partlyRefunded: 'off',
  dispute: 'warn',
};

export function PaymentsCard({
  view,
  filter,
  onFilter,
  busy,
  failed,
  onRetry,
}: {
  view: IncomeView | null;
  filter: IncomeFilter;
  onFilter: (filter: IncomeFilter) => void;
  busy: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('studio.income');
  const studioT = useTranslations('studio');
  const format = useFormatter();
  const money = useMoney();
  const fan = useFan();
  const words = useRowWords();
  const [open, setOpen] = useState<IncomeRow | null>(null);

  if (view === null) {
    return (
      <Card title={t('payments')}>
        {failed ? (
          <p className={styles.none} role="alert">
            <b>{t('paymentsLoadFailed')}</b>
            <Button variant="line" size="small" onClick={onRetry}>
              {studioT('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('payments')} />
        )}
      </Card>
    );
  }

  if (view.counts.all === 0 && view.unpaid.count === 0) {
    return (
      <Card title={t('payments')}>
        <None title={t('none')}>{t('noneText')}</None>
      </Card>
    );
  }

  const rows = incomeRows(view, filter);
  const tax = showsTax(rows);
  const shownBookings = rows.filter((row) => row.type === 'booking').length;
  const count = bookingCount(view, filter);
  const shortDay = (iso: string) =>
    format.dateTime(new Date(iso), {
      day: 'numeric',
      month: 'short',
      timeZone: PLATFORM_TIME_ZONE,
    });

  return (
    <Card title={t('payments')}>
      <div className={styles.tools}>
        <ChipGroup
          legend={t('filterLabel')}
          hideLegend
          name="studio-income"
          value={filter}
          onChange={onFilter}
          options={incomeFilters(view).map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))}
        />
      </div>
      {failed && (
        <p className={styles.problem} role="alert">
          {t('paymentsLoadFailed')} <TextButton onClick={onRetry}>{studioT('retry')}</TextButton>
        </p>
      )}
      <div className={`${styles.tableWrap} ${busy ? styles.loading : ''}`} aria-busy={busy}>
        <table className={styles.grid} data-income>
          <thead>
            <tr>
              <th scope="col">{t('columns.date')}</th>
              <th scope="col">{t('columns.fan')}</th>
              <th scope="col" className={styles.hideS}>
                {t('columns.kind')}
              </th>
              <th scope="col" className={styles.num}>
                {t('columns.gross')}
              </th>
              {tax && (
                <th scope="col" className={`${styles.num} ${styles.hideS}`}>
                  {t('columns.tax')}
                </th>
              )}
              <th scope="col" className={`${styles.num} ${styles.hideS}`}>
                {t('columns.paymentFee')}
              </th>
              <th scope="col" className={`${styles.num} ${styles.hideS}`}>
                {t('columns.platformFee')}
              </th>
              <th scope="col" className={styles.num}>
                {t('columns.net')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const said = words(row);
              const badge = rowBadge(row);
              const booking = row.type === 'booking' ? row.booking : null;
              const currency =
                booking?.currency ?? (row.type === 'failed' ? row.invoice.currency : '');
              const gross = booking?.gross ?? (row.type === 'failed' ? row.invoice.amount : 0);
              const paidLater =
                booking !== null &&
                booking.kind === 'payment' &&
                zurichDay(booking.occurredAt) !== zurichDay(booking.bookedAt);
              const who = fan(row.type === 'booking' ? row.booking.fan : row.invoice.fan);
              const figure = (amount: number | undefined) =>
                amount === undefined ? NO_FIGURE : money(amount, currency);
              return (
                <tr key={rowId(row)} data-row={rowId(row)}>
                  <td>
                    <span className={styles.day}>{shortDay(rowDate(row))}</span>
                    {paidLater && (
                      <small>{t('paidOn', { date: shortDay(booking.occurredAt) })}</small>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={styles.link}
                      aria-haspopup="dialog"
                      onClick={() => setOpen(row)}
                    >
                      {who}
                    </button>
                    <small className={styles.onlyS}>
                      {said.kind}
                      {row.type === 'failed' && t('failedShort')}
                    </small>
                  </td>
                  <td className={styles.hideS}>
                    {said.kind}
                    {badge !== null && (
                      <>
                        {' '}
                        <Badge tone={BADGE_TONES[badge]}>{t(`badges.${badge}`)}</Badge>
                      </>
                    )}
                    {said.subject !== null && <small>{said.subject}</small>}
                  </td>
                  <td className={styles.num}>{money(gross, currency)}</td>
                  {tax && (
                    <td className={`${styles.num} ${styles.hideS}`}>{figure(booking?.tax)}</td>
                  )}
                  <td className={`${styles.num} ${styles.hideS}`}>{figure(booking?.paymentFee)}</td>
                  <td className={`${styles.num} ${styles.hideS}`}>
                    {figure(booking?.platformFee)}
                  </td>
                  <td className={styles.num}>
                    <b>{figure(booking?.net)}</b>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {count > shownBookings && (
        <p className={styles.footnote}>{t('more', { shown: shownBookings, count })}</p>
      )}
      {open !== null && <PaymentDialog row={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** One payment with its deductions (template: paymentDialog). */
export function PaymentDialog({ row, onClose }: { row: IncomeRow; onClose: () => void }) {
  const t = useTranslations('studio.income');
  const common = useTranslations('common');
  const receipt = useTranslations('receipt');
  const format = useFormatter();
  const money = useMoney();
  const fan = useFan();
  const words = useRowWords();
  const [open, setOpen] = useState(true);
  const longDay = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'long', timeZone: PLATFORM_TIME_ZONE });
  const badge = rowBadge(row);

  let status: string | null = null;
  if (badge === 'failed') status = t('dialog.failed');
  else if (badge === 'lost') status = t('dialog.lost');
  else if (row.type === 'booking' && row.booking.recovered) status = t('dialog.recovered');

  const who = fan(row.type === 'booking' ? row.booking.fan : row.invoice.fan);
  const lede = [`${who}, ${longDay(rowDate(row))}`, status].filter(Boolean).join('. ');
  const figures: { label: string; value: string; strong?: boolean }[] = [];
  const facts: { label: string; value: string }[] = [];
  const states: string[] = [];

  if (row.type === 'failed') {
    figures.push({
      label: t('dialog.gross'),
      value: money(row.invoice.amount, row.invoice.currency),
    });
  } else {
    const { booking } = row;
    const { currency } = booking;
    figures.push({ label: t('dialog.gross'), value: money(booking.gross, currency) });
    if (booking.tax !== 0) {
      figures.push({ label: t('dialog.tax'), value: money(deduction(booking.tax), currency) });
    }
    figures.push(
      { label: t('dialog.paymentFee'), value: money(deduction(booking.paymentFee), currency) },
      { label: t('dialog.platformFee'), value: money(deduction(booking.platformFee), currency) },
      { label: t('dialog.net'), value: money(booking.net, currency), strong: true },
    );
    facts.push({ label: t('dialog.bookedOn'), value: longDay(booking.bookedAt) });
    if (booking.kind === 'payment') {
      facts.push({ label: t('dialog.paidOn'), value: longDay(booking.occurredAt) });
    }
    if (booking.documentNumber !== null) {
      facts.push({ label: t('dialog.document'), value: booking.documentNumber });
    }
    if (booking.paymentMethod !== null) {
      facts.push({
        label: t('dialog.method'),
        value: receipt('method', { method: booking.paymentMethod }),
      });
    }
    if (booking.tipMessage !== null) {
      facts.push({ label: t('dialog.message'), value: booking.tipMessage });
    }
    if (booking.kind === 'payment' && booking.refunded !== null) {
      states.push(t('dialog.refunded', { state: booking.refunded }));
    }
    if (booking.kind === 'payment' && booking.dispute !== null) {
      states.push(t('dialog.dispute', { state: booking.dispute }));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={titleOf(words(row))}
      lede={lede}
      closeLabel={common('close')}
      // Closing the dialog first gives the focus back to the row (template: modal).
      actions={<Button onClick={() => setOpen(false)}>{common('close')}</Button>}
    >
      <table className={`${styles.grid} ${styles.figures}`} data-payment-figures>
        <tbody>
          {figures.map((figure) => (
            <tr key={figure.label}>
              <td>{figure.label}</td>
              <td className={styles.num}>
                {figure.strong === true ? <b>{figure.value}</b> : figure.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {states.length > 0 && <p className={styles.footnote}>{states.join(' ')}</p>}
      {facts.length > 0 && (
        <dl className={styles.paymentFacts}>
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Dialog>
  );
}

// ── Income: the balance (F-70, point 5) ──────────────────────────────────

/** The balance, asked apart: Stripe may take a moment or not answer at all. */
export function BalanceKpi({
  creatorId,
  main,
  ready,
  synced,
}: {
  creatorId: string;
  main: string;
  ready: boolean;
  synced: number;
}) {
  const t = useTranslations('studio.income');
  const money = useMoney();
  const [result, setResult] = useState<{ key: string; balance: BalanceView | null } | null>(null);
  const key = `${creatorId}|${synced}`;

  useEffect(() => {
    let current = true;
    void callApi<BalanceView>(`/v1/creators/${creatorId}/income/balance`).then((answer) => {
      if (current) setResult({ key, balance: answer.ok ? answer.data : null });
    });
    return () => {
      current = false;
    };
  }, [creatorId, key]);

  const answered = result !== null && result.key === key;
  if (!answered || result.balance === null) {
    return (
      <Kpi
        label={t('balance')}
        value={NO_FIGURE}
        busy={!answered}
        note={answered ? t('balanceFailed') : ready ? t('balanceSince') : t('balanceOpen')}
      />
    );
  }
  const { balance } = result;
  const totals = balanceTotals(balance, main);
  const [first = { currency: main, amount: 0 }, ...rest] = totals;
  let note = t('balanceOpen');
  if (balance.state === 'unreachable') note = t('balanceUnreachable');
  else if (balance.state === 'ok' && ready) note = t('balanceSince');
  return (
    <Kpi
      label={t('balance')}
      value={money(first.amount, first.currency)}
      also={
        rest.length > 0
          ? t('balanceAlso', {
              amounts: rest.map((entry) => money(entry.amount, entry.currency)).join(', '),
            })
          : undefined
      }
      note={note}
    />
  );
}

// ── Income: monthly statements (F-71) ────────────────────────────────────

export function StatementsCard({
  creatorId,
  statements,
  secondFactor,
}: {
  creatorId: string;
  statements: IncomeView['statements'];
  secondFactor: boolean;
}) {
  const t = useTranslations('studio.income');
  const format = useFormatter();
  const locale = useLocale();
  const toast = useToast();
  return (
    <Card title={t('statements')} sub={t('statementsSub')}>
      {statements.length === 0 ? (
        <None title={t('statementsNone')}>{t('statementsNoneText')}</None>
      ) : (
        statements.map((statement) => {
          const month = format.dateTime(monthDate(statement.month), {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          });
          return (
            <div key={statement.month} className={styles.setting} data-statement={statement.month}>
              <b>{month}</b>
              <small>
                {t('statementReady', {
                  date: format.dateTime(new Date(statement.readyAt), {
                    dateStyle: 'long',
                    timeZone: PLATFORM_TIME_ZONE,
                  }),
                })}
              </small>
              <ButtonLink
                variant="line"
                size="small"
                icon="download"
                href={statementPath(creatorId, statement.month, locale)}
                download
                aria-label={`${t('pdf')}: ${month}`}
                onClick={(event) => {
                  if (!secondFactor) {
                    event.preventDefault();
                    toast.show(t('statementSecondFactor'));
                  }
                }}
              >
                {t('pdf')}
              </ButtonLink>
            </div>
          );
        })
      )}
    </Card>
  );
}
