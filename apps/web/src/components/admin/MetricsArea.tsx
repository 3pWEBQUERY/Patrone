'use client';

import { formatMoney, money } from '@aera/domain';
import { Card, SegmentedControl } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import type { ConvertedView } from '../studio/income';
import { Kpi } from '../studio/parts';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import { Head, Lede, Loading, None, TableFrame, type AreaProps } from './common';
import {
  DEFAULT_METRICS_PERIOD,
  METRICS_FIGURES,
  METRICS_PERIODS,
  metricsPath,
  missingCurrencies,
  type MetricsFigures,
  type MetricsPeriod,
  type MetricsView,
} from './model';

/** A day of the window (YYYY-MM-DD, already in Zurich time) as «13.12.2026». */
function useDay(): (day: string) => string {
  const format = useFormatter();
  return (day) =>
    format.dateTime(new Date(`${day}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
}

/**
 * The platform's figures (section 27, A-8; F-75 point 5): straight from the
 * ledger, for a period and the one before it. Only admins reach this area;
 * the server logs every look.
 */
export function MetricsArea({ heading }: AreaProps) {
  const t = useTranslations('admin.metrics');
  const [period, setPeriod] = useState<MetricsPeriod>(DEFAULT_METRICS_PERIOD);
  const [view, setView] = useState<MetricsView | null>(null);
  const [asOf, setAsOf] = useState<Date | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void callApi<MetricsView>(metricsPath(period)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setView(result.data);
        setAsOf(new Date());
      } else {
        setFailed(true);
      }
    });
    return () => {
      current = false;
    };
  }, [period, attempt]);

  // The figures of the period before stay in place, dimmed, until the new ones are there.
  const stale = view !== null && view.period !== period;

  return (
    <>
      <Head heading={heading} title={t('title')} />
      <Lede>{t('lede')}</Lede>
      <div className={studio.tools}>
        <SegmentedControl<MetricsPeriod>
          legend={t('period')}
          options={METRICS_PERIODS.map((value) => ({ value, label: t(`periods.${value}`) }))}
          value={period}
          onChange={(value) => {
            setFailed(false);
            setPeriod(value);
          }}
        />
      </div>
      {failed || view === null || asOf === null ? (
        <Loading
          failed={failed}
          onRetry={() => {
            setFailed(false);
            setAttempt((count) => count + 1);
          }}
        />
      ) : (
        <Figures view={view} asOf={asOf} stale={stale} />
      )}
    </>
  );
}

function Figures({ view, asOf, stale }: { view: MetricsView; asOf: Date; stale: boolean }) {
  const t = useTranslations('admin.metrics');
  const format = useFormatter();
  const locale = useLocale();
  const day = useDay();
  const converted = (sum: ConvertedView) => formatMoney(money(sum.amount, sum.currency), locale);
  const before = (value: string) => t('before', { value });
  const { total } = view;
  const sums = [...Object.values(total.current), ...Object.values(total.previous)];
  const anyConverted = sums.some((sum) => sum.converted);
  const missing = missingCurrencies(sums);

  return (
    <div aria-busy={stale || undefined} className={stale ? own.stale : undefined}>
      <p className={[own.quiet, own.window].join(' ')}>
        <span>{t('window', { from: day(view.current.from), to: day(view.current.to) })}</span>
        <span>
          {before(t('window', { from: day(view.previous.from), to: day(view.previous.to) }))}
        </span>
        <span>{t('asOf', { time: format.dateTime(asOf, { timeStyle: 'short' }) })}</span>
      </p>
      <div className={studio.kpis}>
        <Kpi
          label={t('volume')}
          value={converted(total.current.volume)}
          also={before(converted(total.previous.volume))}
          note={t('volumeNote')}
        />
        <Kpi
          label={t('platformRevenue')}
          value={converted(total.current.platformRevenue)}
          also={before(converted(total.previous.platformRevenue))}
        />
        <Kpi
          label={t('activeCreators')}
          value={format.number(view.activeCreators.current)}
          also={before(format.number(view.activeCreators.previous))}
          note={t('activeNote')}
        />
        <Kpi
          label={t('publishedPages')}
          value={format.number(view.publishedPages)}
          note={t('publishedNote')}
        />
      </div>
      {(anyConverted || missing.length > 0) && (
        <p className={[own.quiet, own.footnote].join(' ')}>
          {anyConverted && t('converted', { currency: total.current.volume.currency })}{' '}
          {missing.length > 0 && t('missing', { currencies: missing.join(', ') })}
        </p>
      )}
      <Card title={t('currencies')} sub={t('currenciesSub')}>
        {view.currencies.length === 0 ? (
          <None title={t('none')} />
        ) : (
          <TableFrame label={t('currencies')}>
            <table className={[studio.grid, own.metrics].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">{t('currency')}</th>
                  {METRICS_FIGURES.map((figure) => (
                    <th key={figure} scope="col" className={studio.num}>
                      {t(figure)}
                    </th>
                  ))}
                </tr>
              </thead>
              {view.currencies.map((row) => (
                <tbody key={row.currency}>
                  <FigureRow currency={row.currency} figures={row.current} label={row.currency} />
                  <FigureRow
                    currency={row.currency}
                    figures={row.previous}
                    label={t('previousRow')}
                    previous
                  />
                </tbody>
              ))}
            </table>
          </TableFrame>
        )}
      </Card>
    </div>
  );
}

/** One currency's figures, exactly in that currency; the period before in a quieter row. */
function FigureRow({
  currency,
  figures,
  label,
  previous = false,
}: {
  currency: string;
  figures: MetricsFigures;
  label: string;
  previous?: boolean;
}) {
  const locale = useLocale();
  return (
    <tr className={previous ? own.previous : undefined}>
      <th scope="row">
        {label}
        {previous && <span className="sr-only"> {currency}</span>}
      </th>
      {METRICS_FIGURES.map((figure) => (
        <td key={figure} className={studio.num}>
          {formatMoney(money(figures[figure], currency), locale)}
        </td>
      ))}
    </tr>
  );
}
