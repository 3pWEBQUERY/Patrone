'use client';

import { fromDecimalString, money, type Money } from '@aera/domain';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useMemo, useState, type CSSProperties } from 'react';
import {
  amountText,
  calculate,
  CALC_MEMBERS,
  CALC_PRICE,
  fillPercent,
  minorUnitsOf,
  percentText,
  type CalcRates,
} from './calculator';
import { useCountUp } from './motion';
import { RevealTitle } from './Sections';
import { cx } from './Shell';
import styles from './Home.module.css';

/** The named platform compared with, with its source (F-28); null for a plain rate. */
export interface NamedComparison {
  readonly name: string;
  readonly sourceUrl: string;
  /** The day the source was read (YYYY-MM-DD). */
  readonly asOf: string;
}

/**
 * «Was bei dir ankommt»: the template's calculator with the configured
 * rates. The sums are worked out in integers ({@link calculate}); only the
 * counting on screen passes through whole units on its way.
 */
export function Calculator({ rates, named }: { rates: CalcRates; named: NamedComparison | null }) {
  const t = useTranslations('home.calc');
  const format = useFormatter();
  const locale = useLocale();
  const [members, setMembers] = useState<number>(CALC_MEMBERS.start);
  const [price, setPrice] = useState<number>(CALC_PRICE.start);
  const result = useMemo(() => calculate(members, price, rates), [members, price, rates]);
  const unit = useMemo(
    () => minorUnitsOf(fromDecimalString('1', rates.currency)),
    [rates.currency],
  );

  const aeraRate = percentText(rates.aeraBps, locale);
  const otherRate = percentText(rates.comparisonBps, locale);
  const currency = rates.currency;

  /** A sum counting up: on the way in whole units, at the end exactly. */
  function counted(target: Money, shown: number): string {
    const exact = minorUnitsOf(target);
    const value = shown === exact ? exact : Math.round(shown / unit) * unit;
    return amountText(money(value, currency), locale);
  }

  const difference = useCountUp(minorUnitsOf(result.difference));
  const atAera = useCountUp(minorUnitsOf(result.atAera));
  const atOther = useCountUp(minorUnitsOf(result.atComparison));

  const caption =
    named === null
      ? t(result.behind ? 'less' : 'more', { rate: otherRate })
      : t(result.behind ? 'lessNamed' : 'moreNamed', { name: named.name });
  const otherLabel =
    named === null
      ? t('atOther', { rate: otherRate })
      : t('atNamed', { name: named.name, rate: otherRate });

  return (
    <section id="preise" className={styles.calc} aria-labelledby="calc-title">
      <div className={cx(styles.wrap, styles.calcInner)}>
        <div>
          <RevealTitle id="calc-title" first={t('title')} second={t('titleSecond')} />
          <p className={styles.lede} data-reveal="soft" style={{ '--d': '160ms' } as CSSProperties}>
            {t('lede', { rate: aeraRate })}
          </p>
        </div>
        <div
          className={styles.calcPanel}
          data-reveal="soft"
          style={{ '--d': '100ms' } as CSSProperties}
        >
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label htmlFor="calc-members">{t('members')}</label>
              <output htmlFor="calc-members">{format.number(members)}</output>
            </div>
            <input
              id="calc-members"
              className={styles.range}
              type="range"
              min={CALC_MEMBERS.min}
              max={CALC_MEMBERS.max}
              step={CALC_MEMBERS.step}
              value={members}
              onChange={(event) => setMembers(Number(event.currentTarget.value))}
              style={
                {
                  '--fill': `${fillPercent(members, CALC_MEMBERS.min, CALC_MEMBERS.max)}%`,
                } as CSSProperties
              }
            />
          </div>
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label htmlFor="calc-price">{t('price')}</label>
              <output htmlFor="calc-price">
                {t('money', { currency, amount: format.number(price) })}
              </output>
            </div>
            <input
              id="calc-price"
              className={styles.range}
              type="range"
              min={CALC_PRICE.min}
              max={CALC_PRICE.max}
              step={CALC_PRICE.step}
              value={price}
              onChange={(event) => setPrice(Number(event.currentTarget.value))}
              style={
                {
                  '--fill': `${fillPercent(price, CALC_PRICE.min, CALC_PRICE.max)}%`,
                } as CSSProperties
              }
            />
          </div>
          {/* The numbers count up on screen; the live region reads only the result. */}
          <div className={styles.calcResult} aria-hidden="true">
            <p className={styles.calcBig}>
              <small>{currency}</small>
              <span>{counted(result.difference, difference)}</span>
            </p>
            <p className={styles.calcCap}>{caption}</p>
            <div className={styles.calcRows}>
              <div>
                <span>{t('atAera', { rate: aeraRate })}</span>
                <span>{t('perMonth', { currency, amount: counted(result.atAera, atAera) })}</span>
              </div>
              <div>
                <span>{otherLabel}</span>
                <span>
                  {t('perMonth', { currency, amount: counted(result.atComparison, atOther) })}
                </span>
              </div>
            </div>
          </div>
          <div className="sr-only" aria-live="polite">
            <p>
              {t('money', { currency, amount: amountText(result.difference, locale) })} {caption}
            </p>
            <p>
              {t('atAera', { rate: aeraRate })}:{' '}
              {t('perMonth', { currency, amount: amountText(result.atAera, locale) })}
            </p>
            <p>
              {otherLabel}:{' '}
              {t('perMonth', { currency, amount: amountText(result.atComparison, locale) })}
            </p>
          </div>
          <p className={styles.calcNote}>
            {t('note')}
            {named !== null && (
              <>
                {' '}
                {t('source', {
                  name: named.name,
                  rate: otherRate,
                  date: format.dateTime(new Date(`${named.asOf}T00:00:00Z`), {
                    dateStyle: 'long',
                    timeZone: 'UTC',
                  }),
                })}{' '}
                <a href={named.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {t('sourceLink')}
                </a>
              </>
            )}
          </p>
        </div>
      </div>
    </section>
  );
}
