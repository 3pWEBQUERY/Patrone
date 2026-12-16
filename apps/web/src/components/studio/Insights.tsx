'use client';

import { Button, Card, Spinner } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { callApi } from '../../auth/api';
import {
  chartScale,
  churnPercent,
  purchaseRatePercent,
  monthDate,
  partsOf,
  perMember,
  share,
  unitOf,
  type InsightsView,
} from './income';
import { ConvertedNote, useConverted } from './Income';
import { channelKey, channelText } from './model';
import { ShortLinksCard } from './ShortLinks';
import { Head, Kpi, NO_FIGURE, None, ReadTable } from './parts';
import styles from './Studio.module.css';

/**
 * «Auswertungen» (ST-3; F-70; template «Mein Bereich», studio): recurring
 * revenue, cancellations, rescued payments and where the money and the
 * members come from (F-48), with the short links that name the channels.
 */
export function InsightsArea({
  heading,
  creatorId,
  csrfToken,
  address,
  domain,
  main,
  hasPayments,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  creatorId: string;
  csrfToken: string;
  /** The page's address and domain, for the short links. */
  address: string;
  domain: string;
  main: string;
  /** Without any payment the template shows the empty state, and the short links. */
  hasPayments: boolean;
}) {
  const t = useTranslations('studio');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    view: InsightsView | null;
  } | null>(null);

  useEffect(() => {
    if (!hasPayments) return;
    let current = true;
    void callApi<InsightsView>(`/v1/creators/${creatorId}/insights`).then((answer) => {
      if (current) setResult({ attempt, view: answer.ok ? answer.data : null });
    });
    return () => {
      current = false;
    };
  }, [creatorId, hasPayments, attempt]);

  const head = <Head heading={heading} title={t('nav.insights')} sub={t('subtitle.insights')} />;
  const links = (
    <ShortLinksCard creatorId={creatorId} csrfToken={csrfToken} address={address} domain={domain} />
  );
  if (!hasPayments) {
    return (
      <>
        {head}
        <Card title={t('nav.insights')}>
          <None title={t('insights.none')}>{t('insights.noneText')}</None>
        </Card>
        {links}
      </>
    );
  }
  if (result === null || result.attempt !== attempt || result.view === null) {
    const failed = result !== null && result.attempt === attempt;
    return (
      <>
        {head}
        {failed ? (
          <p className={styles.none} role="alert">
            <b>{t('insights.loadFailed')}</b>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {t('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('nav.insights')} />
        )}
        {links}
      </>
    );
  }
  return (
    <>
      {head}
      <Figures view={result.view} main={main} />
      {links}
    </>
  );
}

function Figures({ view, main }: { view: InsightsView; main: string }) {
  const t = useTranslations('studio.insights');
  const kinds = useTranslations('studio.income.kinds');
  const channels = useTranslations('studio.channels');
  const format = useFormatter();
  const converted = useConverted();
  const churn = churnPercent(view.churn.permille);
  /** A percentage with one decimal, as the churn shows it; «–» without one. */
  const percent = (value: number | null) =>
    value === null
      ? NO_FIGURE
      : format.number(value / 100, {
          style: 'percent',
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        });
  const month = (key: string, style: 'short' | 'long') =>
    style === 'short'
      ? // Template: «Jul», «Dez», without the abbreviation's dot.
        format.dateTime(monthDate(key), { month: 'short', timeZone: 'UTC' }).replace('.', '')
      : format.dateTime(monthDate(key), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const each = perMember(view.mrr, view.payingMembers);
  const sums = [
    view.mrr,
    view.recovered.total,
    ...view.months.map((entry) => entry.mrr),
    ...view.byKind.map((entry) => entry.revenue),
    ...view.byPost.map((entry) => entry.revenue),
    ...view.byChannel.map((entry) => entry.revenue),
    ...(each === null ? [] : [each]),
  ];
  const chart = view.mrr.amount > 0 || view.months.some((entry) => entry.mrr.amount > 0);
  const steps = [
    { key: 'visits', name: t('funnelVisits'), value: view.funnel.visits },
    { key: 'previews', name: t('funnelPreviews'), value: view.funnel.previewViews },
    { key: 'checkouts', name: t('funnelCheckouts'), value: view.funnel.checkouts },
    { key: 'members', name: t('funnelMembers'), value: view.funnel.members },
  ].map((step) => {
    const shown = format.number(step.value);
    return { ...step, shown, label: t('funnelLabel', { name: step.name, count: shown }) };
  });

  return (
    <Tips className={styles.stack}>
      <div className={styles.kpis}>
        <Kpi
          label={t('mrr')}
          value={converted(view.mrr)}
          note={t('mrrNote', { count: view.payingMembers })}
        />
        <Kpi
          label={t('churn')}
          value={percent(churn)}
          note={t('churnNote', { count: view.churn.cancellations })}
        />
        <Kpi
          label={t('recovered')}
          value={converted(view.recovered.total)}
          note={t('recoveredNote', { count: view.recovered.count })}
        />
        <Kpi
          label={t('perMember')}
          value={each === null ? NO_FIGURE : converted(each)}
          note={t('perMemberNote')}
        />
      </div>
      <ConvertedNote sums={sums} main={main} />
      {/* Images of 16.12.2026 (F-87): two columns, the way to a membership first. */}
      <div className={styles.pair}>
        <Card title={t('funnel')} sub={t('funnelSub')}>
          <MeterList rows={steps} tone="one" />
        </Card>
        <Card title={t('byKind')} sub={t('byKindSub')}>
          {view.byKind.length === 0 ? (
            <None title={t('byKindNone')}>{t('byKindNoneText')}</None>
          ) : (
            <MeterList
              rows={view.byKind.map((entry) => ({
                key: entry.kind,
                name: kinds(entry.kind),
                value: entry.revenue.amount,
                shown: converted(entry.revenue),
              }))}
            />
          )}
        </Card>
        {view.membersByChannel.length > 0 && (
          <Card title={t('byOrigin')} sub={t('byOriginSub')}>
            <MeterList
              rows={view.membersByChannel.map((entry) => ({
                key: channelKey(entry.channel),
                name: channelText(entry.channel, channels),
                value: entry.members,
                shown: format.number(entry.members),
              }))}
            />
          </Card>
        )}
        {view.byChannel.length > 0 && (
          <Card title={t('byChannel')} sub={t('byChannelSub')}>
            <MeterList
              rows={view.byChannel.map((entry) => ({
                key: channelKey(entry.channel),
                name: channelText(entry.channel, channels),
                value: entry.revenue.amount,
                shown: converted(entry.revenue),
              }))}
            />
          </Card>
        )}
      </div>
      {view.byPost.length > 0 && (
        <Card title={t('byPost')} sub={t('byPostSub')}>
          <ReadTable title={t('byPost')}>
            <table className={styles.grid} data-by-post>
              <thead>
                <tr>
                  <th scope="col">{t('post')}</th>
                  <th scope="col" className={styles.num}>
                    {t('views')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('purchases')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('purchaseRate')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('revenue')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.byPost.map((entry) => (
                  <tr key={entry.postId}>
                    <td>{entry.title}</td>
                    <td className={styles.num}>{format.number(entry.views)}</td>
                    <td className={styles.num}>{format.number(entry.purchases)}</td>
                    <td className={styles.num}>
                      {percent(purchaseRatePercent(entry.purchaseRatePermille))}
                    </td>
                    <td className={styles.num}>{converted(entry.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ReadTable>
        </Card>
      )}
      {chart && (
        <Card title={t('mrr')} sub={t('chartSub', { currency: view.currency })}>
          <ColumnChart
            label={t('chartLabel')}
            currency={view.currency}
            points={view.months.map((entry) => ({
              key: entry.month,
              short: month(entry.month, 'short'),
              long: month(entry.month, 'long'),
              value: entry.mrr.amount,
              shown: converted(entry.mrr),
            }))}
          />
        </Card>
      )}
    </Tips>
  );
}

// ── The start's chart (images of 16.12.2026, F-87) ──────────────────────

/** «Wiederkehrender Monatsumsatz» on the start: the six months of the insights. */
export function MrrCard({ creatorId, main }: { creatorId: string; main: string }) {
  const t = useTranslations('studio');
  const format = useFormatter();
  const converted = useConverted();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; view: InsightsView | null } | null>(null);
  useEffect(() => {
    let current = true;
    void callApi<InsightsView>(`/v1/creators/${creatorId}/insights`).then((answer) => {
      if (current) setResult({ attempt, view: answer.ok ? answer.data : null });
    });
    return () => {
      current = false;
    };
  }, [creatorId, attempt]);

  const card = (body: ReactNode) => (
    <Card title={t('insights.mrr')} sub={t('start.mrrSub')}>
      {body}
    </Card>
  );
  if (result === null || result.attempt !== attempt) {
    return card(<Spinner label={t('insights.mrr')} />);
  }
  const { view } = result;
  if (view === null) {
    return card(
      <p className={styles.none} role="alert">
        <b>{t('insights.loadFailed')}</b>
        <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
          {t('retry')}
        </Button>
      </p>,
    );
  }
  if (!(view.mrr.amount > 0 || view.months.some((entry) => entry.mrr.amount > 0))) {
    return card(<None title={t('start.mrrNone')}>{t('start.mrrNoneText')}</None>);
  }
  const month = (key: string, style: 'short' | 'long') =>
    style === 'short'
      ? format.dateTime(monthDate(key), { month: 'short', timeZone: 'UTC' }).replace('.', '')
      : format.dateTime(monthDate(key), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return card(
    <Tips>
      <ColumnChart
        label={t('insights.chartLabel')}
        currency={view.currency}
        points={view.months.map((entry) => ({
          key: entry.month,
          short: month(entry.month, 'short'),
          long: month(entry.month, 'long'),
          value: entry.mrr.amount,
          shown: converted(entry.mrr),
        }))}
      />
      <ConvertedNote sums={view.months.map((entry) => entry.mrr)} main={main} />
    </Tips>,
  );
}

// ── The chart (template: columnChart) ────────────────────────────────────

interface Point {
  readonly key: string;
  readonly short: string;
  readonly long: string;
  /** Minor units of the main currency. */
  readonly value: number;
  readonly shown: string;
}

function ColumnChart({
  label,
  currency,
  points,
}: {
  label: string;
  currency: string;
  points: readonly Point[];
}) {
  const t = useTranslations('studio.insights');
  const format = useFormatter();
  const { max, ticks } = chartScale(
    points.map((point) => point.value),
    currency,
  );
  const unit = unitOf(currency);
  const height = (value: number) => ({ '--h': `${share(value, max)}%` }) as CSSProperties;
  return (
    <>
      <div className={styles.chart} role="group" aria-label={label} data-chart>
        <div className={styles.ticks} aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ bottom: `${share(tick, max)}%` }}>
              {format.number(tick / unit, { maximumFractionDigits: 2 })}
            </span>
          ))}
        </div>
        <div className={styles.plot}>
          {ticks.map((tick) => (
            <i key={tick} className={styles.gridline} style={{ bottom: `${share(tick, max)}%` }} />
          ))}
          {points.map((point, index) => (
            <button
              key={point.key}
              type="button"
              className={styles.col}
              style={height(point.value)}
              data-tip-value={point.shown}
              data-tip-label={point.long}
              aria-label={`${point.long}: ${point.shown}`}
            >
              {index === points.length - 1 && <b>{point.shown}</b>}
              <span />
            </button>
          ))}
        </div>
        <div className={styles.xlabels} aria-hidden="true">
          {points.map((point) => (
            <span key={point.key}>{point.short}</span>
          ))}
        </div>
      </div>
      <details className={styles.asTable}>
        <summary>{t('asTable')}</summary>
        <table className={styles.grid}>
          <thead>
            <tr>
              <th scope="col">{t('month')}</th>
              <th scope="col" className={styles.num}>
                {t('amount')}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.key}>
                <td>{point.long}</td>
                <td className={styles.num}>{point.shown}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

// ── The bars (template: meterList) ───────────────────────────────────────

function MeterList({
  rows,
  tone = 'many',
}: {
  /** `label` replaces the share of the total, for steps that are no parts of one. */
  rows: readonly { key: string; name: string; value: number; shown: string; label?: string }[];
  /** Images of 16.12.2026: steps of one way in one colour, parts in a colour each. */
  tone?: 'one' | 'many';
}) {
  const t = useTranslations('studio.insights');
  const max = Math.max(0, ...rows.map((row) => row.value));
  const parts = partsOf(rows.map((row) => row.value));
  return (
    <ul className={styles.meters} data-meters data-tone={tone}>
      {rows.map((row, index) => {
        const part = row.label ?? t('share', { name: row.name, percent: parts[index] ?? 0 });
        return (
          <li key={row.key}>
            <span className={styles.meterName}>{row.name}</span>
            <span
              className={styles.meterTrack}
              tabIndex={0}
              role="img"
              aria-label={`${part}: ${row.shown}`}
              data-tip-value={row.shown}
              data-tip-label={part}
            >
              <i style={{ width: `${share(row.value, max)}%` }} />
            </span>
            <span className={styles.meterValue}>{row.shown}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ── The tooltip (template: values on hover and on keyboard focus) ────────

interface Tip {
  readonly value: string;
  readonly label: string;
  readonly left: number;
  readonly top: number;
}

/**
 * Shows the value of a mark above it while the pointer or the focus is on
 * it. Screen readers read the mark's own name, so the tooltip is hidden
 * from them.
 */
function Tips({ children, className }: { children: ReactNode; className?: string | undefined }) {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    if (tip === null) return;
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, { passive: true });
    return () => window.removeEventListener('scroll', hide);
  }, [tip]);

  function show(event: SyntheticEvent) {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-tip-value]')
        : null;
    if (target === null) {
      setTip(null);
      return;
    }
    const mark = (target.querySelector('span, i') ?? target).getBoundingClientRect();
    setTip({
      value: target.dataset.tipValue ?? '',
      label: target.dataset.tipLabel ?? '',
      left: Math.min(window.innerWidth - 90, Math.max(90, mark.left + mark.width / 2)),
      top: mark.top - 8,
    });
  }

  return (
    <div
      className={className}
      onPointerOver={show}
      onFocus={show}
      onPointerLeave={() => setTip(null)}
      onBlur={() => setTip(null)}
    >
      {children}
      {tip !== null &&
        createPortal(
          <div className={styles.tip} aria-hidden="true" style={{ left: tip.left, top: tip.top }}>
            <b>{tip.value}</b>
            {tip.label}
          </div>,
          document.body,
        )}
    </div>
  );
}
