'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Fragment, useRef, type CSSProperties, type ReactNode } from 'react';
import { examplesFor, WAY_IDS } from './examples';
import { ExampleMark } from './HomeDialogs';
import { useReducedMotion, useScrollFrame } from './motion';
import { crossProgress } from './scroll';
import { cx, DISCOVER_SECTION_ID, useShell } from './Shell';
import base from './Home.module.css';
import styles from './Landing.module.css';

/**
 * The sheets of the start page between the hero and the footer. Each one is
 * a field of colour with the asymmetric corner that lies over the one before.
 * Everything that shows a made-up person or offer carries the «Beispiel»
 * mark (F-01); what the texts promise is what the platform does today.
 */

const START_PATH = '/start';

type Tone = 'paper' | 'ink';

/** A display title: the second line in serif italic. */
export function Title({
  id,
  first,
  second,
  className,
}: {
  id: string;
  first: ReactNode;
  second: ReactNode;
  className?: string | undefined;
}) {
  return (
    <h2 id={id} className={cx(base.display, styles.title, className)}>
      <span>{first}</span> <em>{second}</em>
    </h2>
  );
}

/** A sheet around a part that brings its own section, e.g. the feed. */
export function Sheet({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <div className={cx(styles.sheet, tone === 'ink' ? styles.inkSheet : styles.paperSheet)}>
      {children}
    </div>
  );
}

/** What Aera is, in three sentences that take on ink while they are read. */
export function Manifest() {
  const t = useTranslations('home.manifest');
  const reduced = useReducedMotion();
  const ref = useRef<HTMLParagraphElement>(null);
  const words = t('text').split(' ');

  useScrollFrame(() => {
    const statement = ref.current;
    if (statement === null) return;
    if (reduced) {
      statement.style.removeProperty('--p');
      return;
    }
    const read = crossProgress(statement.getBoundingClientRect(), window.innerHeight, 0.88, 0.2);
    statement.style.setProperty('--p', read.toFixed(4));
  }, reduced);

  return (
    <section className={cx(styles.sheet, styles.manifest)} aria-labelledby="manifest-title">
      <div className={base.wrap}>
        <h2 id="manifest-title" className="sr-only">
          {t('title')}
        </h2>
        <p ref={ref} className={styles.statement} style={{ '--n': words.length } as CSSProperties}>
          {words.map((word, i) => (
            <Fragment key={i}>
              <span style={{ '--i': i } as CSSProperties}>{word}</span>{' '}
            </Fragment>
          ))}
        </p>
      </div>
    </section>
  );
}

/** The five ways of being paid that exist today, as a deck of cards that stack. */
export function Ways() {
  const t = useTranslations('home.ways');
  const shell = useShell();
  const content = examplesFor(shell.locale);
  return (
    <section
      id="fuer-creator"
      className={cx(styles.sheet, styles.ways)}
      aria-labelledby="ways-title"
    >
      <div className={base.wrap}>
        <div className={styles.head}>
          <Title id="ways-title" first={t('title')} second={t('titleSecond')} />
          <p className={base.lede}>{t('lede')}</p>
        </div>
        <ul className={styles.deck}>
          {WAY_IDS.map((id, i) => {
            const way = content.ways[id];
            const owner = content.profiles[way.profile];
            return (
              <li
                key={id}
                className={styles.way}
                data-way={id}
                style={{ '--i': i } as CSSProperties}
              >
                <div className={styles.wayText}>
                  <h3 className={base.display}>{t(`items.${id}.name`)}</h3>
                  <p className={styles.wayLede}>{t(`items.${id}.text`)}</p>
                  <p className={styles.wayOffer}>
                    <ExampleMark />
                    <span>
                      <b>{owner.name}</b> {way.offer}
                    </span>
                  </p>
                </div>
                <div className={styles.wayImage}>
                  <Image src={way.image} alt={way.alt} fill sizes="(max-width: 900px) 92vw, 42vw" />
                </div>
              </li>
            );
          })}
        </ul>
        <p className={styles.waysNote}>{t('note')}</p>
      </div>
    </section>
  );
}

const FACTS = ['guest', 'pay', 'pause'] as const;

/** The fans' side, and the way on to the real creators in the feed below. */
export function Fans() {
  const t = useTranslations('home.fans');
  const shell = useShell();
  const content = examplesFor(shell.locale);
  return (
    <section id="community" className={cx(styles.sheet, styles.fans)} aria-labelledby="fans-title">
      <div className={cx(base.wrap, styles.fansGrid)}>
        <div className={styles.fansCopy}>
          <Title id="fans-title" first={t('title')} second={t('titleSecond')} />
          <p className={base.lede}>{t('lede')}</p>
          <a className={cx(base.pill, base.black)} href={`#${DISCOVER_SECTION_ID}`}>
            {t('action')}
          </a>
        </div>
        <div className={styles.fansImage}>
          <Image
            src={content.fan.image}
            alt={content.fan.alt}
            fill
            sizes="(max-width: 900px) 92vw, 52vw"
          />
        </div>
        <ul className={styles.facts}>
          {FACTS.map((id) => (
            <li key={id}>
              <b>{t(`facts.${id}.name`)}</b>
              <span>{t(`facts.${id}.text`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const STUDIO_ROWS = ['income', 'payout', 'recovery', 'inbox', 'alerts', 'export'] as const;

/** What the studio does with the money, row by row. */
export function StudioLedger() {
  const t = useTranslations('home.studio');
  return (
    <section className={cx(styles.sheet, styles.studio)} aria-labelledby="studio-title">
      <div className={cx(base.wrap, styles.studioGrid)}>
        <div className={styles.studioHead}>
          <Title id="studio-title" first={t('title')} second={t('titleSecond')} />
          <p className={base.lede}>{t('lede')}</p>
        </div>
        <ul className={styles.ledger}>
          {STUDIO_ROWS.map((id) => (
            <li key={id}>
              <h3>{t(`rows.${id}.name`)}</h3>
              <p>{t(`rows.${id}.text`)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const STEPS = ['name', 'types', 'areas', 'look', 'offer'] as const;

/** The five steps of the onboarding, under their own names, and the way in. */
export function Start() {
  const t = useTranslations('home.start');
  const steps = useTranslations('onboarding.steps');
  return (
    <section className={cx(styles.sheet, styles.start)} aria-labelledby="start-title">
      <div className={base.wrap}>
        <Title id="start-title" first={t('title')} second={t('titleSecond')} />
        <ol className={styles.steps}>
          {STEPS.map((id) => (
            <li key={id}>
              <b>{steps(id)}</b>
              <span>{t(`steps.${id}`)}</span>
            </li>
          ))}
        </ol>
        <div className={styles.startEnd}>
          <Link className={cx(base.pill, base.black, styles.bigPill)} href={START_PATH}>
            {t('action')}
          </Link>
          <p>{t('note')}</p>
        </div>
      </div>
    </section>
  );
}
