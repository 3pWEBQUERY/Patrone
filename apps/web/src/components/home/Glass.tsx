'use client';

import { Icon } from '@aera/ui';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { examplesFor } from './examples';
import { FilmToggle, Loop } from './films';
import { ExampleMark } from './HomeDialogs';
import { useReducedMotion, useScrollFrame } from './motion';
import { between, crossProgress, easeInOut, pinProgress } from './scroll';
import { Title } from './Sections';
import { cx, useShell } from './Shell';
import base from './Home.module.css';
import styles from './Landing.module.css';

/** Where the scene is pinned; the same condition stands in Landing.module.css. */
const PINNED = '(min-width: 900px) and (min-height: 620px)';

/** Without motion both states stand side by side; otherwise one of the two. */
type Step = 'both' | 'before' | 'after';

/**
 * «Zeig, dass es mehr gibt»: an example post (F-01) behind frosted glass.
 * While the person scrolls, the glass is wiped off along the slant of the
 * wordmark's bars. As in the product, the frosted picture is a small file of
 * its own; the original is not blurred in the browser.
 */
export function Glass() {
  const t = useTranslations('home.glass');
  const profileText = useTranslations('home.profile');
  const shell = useShell();
  const reduced = useReducedMotion();
  const content = examplesFor(shell.locale);
  const locked = content.locked;
  const owner = content.profiles[locked.profile];
  const sectionRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [step, setStep] = useState<Step>('both');

  useScrollFrame(() => {
    const section = sectionRef.current;
    const card = cardRef.current;
    if (section === null || card === null) return;
    const viewport = window.innerHeight;
    const box = section.getBoundingClientRect();
    setInView(box.top < viewport && box.bottom > 0);
    if (reduced) {
      section.style.removeProperty('--w');
      setStep('both');
      return;
    }
    const wiped = easeInOut(
      window.matchMedia(PINNED).matches
        ? between(pinProgress(box, viewport), 0.16, 0.7)
        : crossProgress(card.getBoundingClientRect(), viewport, 0.52, 0.14),
    );
    section.style.setProperty('--w', wiped.toFixed(4));
    setStep(wiped < 0.5 ? 'before' : 'after');
  }, reduced);

  return (
    <section
      ref={sectionRef}
      id="mitgliedschaft"
      className={cx(styles.sheet, styles.glass)}
      aria-labelledby="glass-title"
      data-step={step}
    >
      <div className={styles.glassStage}>
        <div className={cx(base.wrap, styles.glassGrid)}>
          <div className={styles.glassCopy}>
            <Title id="glass-title" first={t('title')} second={t('titleSecond')} />
            <p className={base.lede}>{t('lede')}</p>
            <ol className={styles.glassSteps}>
              <li data-step="before">
                <b>{t('before')}</b>
                <span>{t('beforeText')}</span>
              </li>
              <li data-step="after">
                <b>{t('after')}</b>
                <span>{t('afterText')}</span>
              </li>
            </ol>
          </div>
          <div className={styles.glassSide}>
            <div
              ref={cardRef}
              className={styles.post}
              role="img"
              aria-label={t('figure', { name: owner.name })}
            >
              <div className={styles.postHead}>
                <Image src={owner.photo} alt="" width={96} height={72} sizes="48px" />
                <span>
                  <b>{owner.name}</b>
                  <span>
                    {profileText('kicker', { category: owner.category, city: owner.city })}
                  </span>
                </span>
                <ExampleMark />
              </div>
              <div className={styles.postMedia}>
                <Image src={locked.image} alt="" fill sizes="(max-width: 900px) 92vw, 44vw" />
                <Loop film={locked.film} inView={inView && step !== 'before'} />
                <span className={styles.postOpen}>
                  <Icon name="tick" className={base.icon} />
                  {t('open')}
                </span>
                <span className={styles.frost}>
                  {/* The frosted file is 48 px wide: the browser only enlarges it. */}
                  <img src={locked.frosted} alt="" width={64} height={48} decoding="async" />
                  <span className={styles.frostNote}>
                    <Icon name="lock" className={base.icon} />
                    {t('locked', { price: locked.price })}
                  </span>
                  <span className={styles.frostBuy}>{t('unlock')}</span>
                </span>
                <i className={styles.frostEdge} />
              </div>
              <div className={styles.postText}>
                <b>{locked.title}</b>
                <span>{locked.excerpt}</span>
              </div>
            </div>
            <FilmToggle className={styles.glassToggle} />
          </div>
        </div>
      </div>
    </section>
  );
}
