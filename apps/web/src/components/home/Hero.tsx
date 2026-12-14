'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { examplesFor } from './examples';
import { FilmToggle, Loop } from './films';
import { ExampleMark } from './HomeDialogs';
import { useReducedMotion, useScrollFrame } from './motion';
import { easeInOut, pinProgress } from './scroll';
import { cx, DISCOVER_SECTION_ID, useShell } from './Shell';
import base from './Home.module.css';
import styles from './Landing.module.css';

const START_PATH = '/start';

/** The wall stands fully open for the last stretch of the pin, so it can be looked at. */
const OPEN_BY = 0.8;
/** The second bar is the tallest, so its picture is the largest of the first view. */
const TALLEST_BAR = 1;

/** Where the hero is pinned; the same condition stands in Landing.module.css. */
const PINNED = '(min-height: 560px)';

/**
 * The top of the start page. The four bars of the wordmark are windows onto
 * four example profiles (F-01); while the person scrolls, the bars straighten
 * and grow into a wall of four films. Each bar opens its example profile.
 * Without motion the bars stay as they are in the mark.
 */
export function Hero() {
  const t = useTranslations('home.hero');
  const home = useTranslations('home');
  const profileText = useTranslations('home.profile');
  const shell = useShell();
  const reduced = useReducedMotion();
  const content = examplesFor(shell.locale);
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(true);
  const [open, setOpen] = useState(false);

  useScrollFrame(() => {
    const section = ref.current;
    if (section === null) return;
    const box = section.getBoundingClientRect();
    setInView(box.bottom > 0);
    if (reduced || !window.matchMedia(PINNED).matches) {
      section.style.removeProperty('--o');
      setOpen(false);
      return;
    }
    const o = easeInOut(pinProgress(box, window.innerHeight) / OPEN_BY);
    section.style.setProperty('--o', o.toFixed(4));
    setOpen(o > 0.5);
  }, reduced);

  return (
    <section
      ref={ref}
      className={styles.hero}
      aria-labelledby="hero-title"
      data-open={open ? 'true' : undefined}
      data-mast="over"
    >
      <div className={styles.heroStage}>
        <div className={styles.heroCopy}>
          <h1 id="hero-title" className={cx(base.display, styles.heroTitle)}>
            <span>{t('title1')}</span> <span>{t('title2')}</span> <em>{t('title3')}</em>
          </h1>
          <p className={styles.heroLede}>{t('lede')}</p>
          <div className={styles.heroActions}>
            <Link className={cx(base.pill, styles.peachPill)} href={START_PATH}>
              {t('start')}
            </Link>
            <a className={cx(base.pill, styles.ghostPill)} href={`#${DISCOVER_SECTION_ID}`}>
              {t('discover')}
            </a>
          </div>
        </div>
        <div className={styles.bars} role="group" aria-label={t('films')}>
          {content.bars.map((id, index) => {
            const profile = content.profiles[id];
            const position = { objectPosition: profile.film.position };
            const place = profileText('kicker', { category: profile.category, city: profile.city });
            return (
              <button
                key={id}
                type="button"
                className={styles.bar}
                aria-label={t('open', { name: profile.name, place, example: home('example') })}
                onClick={() => shell.open({ kind: 'example', id })}
              >
                <span className={styles.barFilm}>
                  <Image
                    src={profile.film.poster}
                    alt=""
                    fill
                    loading="eager"
                    preload={index === TALLEST_BAR}
                    fetchPriority={index === TALLEST_BAR ? 'high' : 'auto'}
                    sizes="(max-width: 760px) 50vw, 25vw"
                    style={position}
                  />
                  <Loop film={profile.film} inView={inView} style={position} />
                </span>
                {/* The spaces keep the words apart for tools that read the
                    caption as one line: the name above starts with it. */}
                <span className={styles.barCap} aria-hidden="true">
                  <b>{profile.name}</b> <span>{place}</span> <ExampleMark />
                </span>
              </button>
            );
          })}
        </div>
        <p className={styles.barsNote}>
          <ExampleMark /> {t('filmsHint')}
        </p>
        <FilmToggle className={styles.heroToggle} />
      </div>
    </section>
  );
}
