'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { ExampleMark } from './HomeDialogs';
import { examplesFor, type ExampleStory } from './examples';
import { useReducedMotion, useScrollFrame } from './motion';
import { cx, useShell } from './Shell';
import styles from './Home.module.css';

/** How long a story stays, as in the template. */
export const STORY_MS = 9000;

interface Reel {
  readonly slide: number;
  /** The story fading out; null before the first change. */
  readonly previous: number | null;
  /** How often the story changed: the title lines rise again each time. */
  readonly changes: number;
}

type ReelStep = { readonly to: number } | { readonly by: number };

/** A story by its place in the film; the place always comes from {@link reelAfter}. */
function storyAt(stories: readonly ExampleStory[], index: number): ExampleStory {
  const story = stories[index];
  if (story === undefined) throw new RangeError(`No story ${index}`);
  return story;
}

/** The film's position after a step, around the four stories. */
export function reelAfter(reel: Reel, step: ReelStep, count: number): Reel {
  const target = 'to' in step ? step.to : reel.slide + step.by;
  const slide = ((target % count) + count) % count;
  if (slide === reel.slide) return reel;
  return { slide, previous: reel.slide, changes: reel.changes + 1 };
}

/**
 * The film at the top of the start page: four example stories (F-01) that
 * change every nine seconds. The clock is the filling bar of the current
 * story; it stands still while the person reads elsewhere, has a dialog open,
 * keeps focus inside the film, has scrolled away or asked for less motion.
 */
export function Film() {
  const t = useTranslations('home.film');
  const home = useTranslations('home');
  const shell = useShell();
  const reduced = useReducedMotion();
  const content = examplesFor(shell.locale);
  const stories = content.stories;
  const count = stories.length;
  const sectionRef = useRef<HTMLElement>(null);
  const [{ slide, previous, changes }, step] = useReducer(
    (reel: Reel, move: ReelStep) => reelAfter(reel, move, count),
    { slide: 0, previous: null, changes: 0 },
  );
  const [chosenPause, setChosenPause] = useState<boolean | null>(null);
  const [hidden, setHidden] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const [nearTop, setNearTop] = useState(true);

  const paused = chosenPause ?? reduced;
  const running = !paused && !hidden && !shell.dialogOpen && !focusInside && nearTop;

  // Asking for less motion while the page is open stops the film, as in the template.
  const [reducedBefore, setReducedBefore] = useState(reduced);
  if (reduced !== reducedBefore) {
    setReducedBefore(reduced);
    if (reduced) setChosenPause(null);
  }

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useScrollFrame(() => {
    const y = window.scrollY;
    setNearTop(y < window.innerHeight * 0.5);
    if (!reduced && y < window.innerHeight * 1.2) {
      sectionRef.current?.style.setProperty('--scroll', y.toFixed(1));
    }
  });

  /** A change the person made: the new story is told through the live region. */
  function show(move: ReelStep) {
    const next = reelAfter({ slide, previous, changes }, move, count).slide;
    step(move);
    const profile = content.profiles[storyAt(stories, next).profile];
    shell.announce(t('spotlight', { name: profile.name }));
  }

  // The clock: the current bar fills over nine seconds and ends the story. A
  // script animation, as in the template, also runs where the bars are hidden
  // (narrow screens). Without motion a plain timer takes its place.
  const fillRef = useRef<HTMLElement>(null);
  const clockRef = useRef<Animation | null>(null);
  useEffect(() => {
    const fill = fillRef.current;
    if (reduced || fill === null) return;
    const clock = fill.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], {
      duration: STORY_MS,
      easing: 'linear',
      fill: 'forwards',
    });
    clock.pause();
    clock.onfinish = () => step({ by: 1 });
    clockRef.current = clock;
    return () => {
      clock.onfinish = null;
      clock.cancel();
      clockRef.current = null;
    };
  }, [reduced, slide, changes]);

  useEffect(() => {
    const clock = clockRef.current;
    if (clock === null) return;
    if (running) clock.play();
    else clock.pause();
  }, [running, reduced, slide, changes]);

  useEffect(() => {
    if (!reduced || !running) return;
    const timer = window.setTimeout(() => step({ by: 1 }), STORY_MS);
    return () => window.clearTimeout(timer);
  }, [reduced, running, slide]);

  const story = storyAt(stories, slide);
  const profile = content.profiles[story.profile];
  // The current frame, the one fading out and the next one, loaded ahead.
  const frames = new Set([slide, (slide + 1) % count, ...(previous === null ? [] : [previous])]);

  return (
    <section
      ref={sectionRef}
      className={styles.film}
      aria-label={t('label')}
      data-scene={slide}
      onFocus={() => setFocusInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocusInside(false);
      }}
    >
      <div className={styles.filmBack}>
        {stories.map((entry, i) =>
          frames.has(i) ? (
            <Image
              key={entry.frame.src + i}
              className={cx(
                styles.frame,
                i === slide && styles.frameOn,
                i === previous && i !== slide && styles.frameWas,
              )}
              src={entry.frame.src}
              alt={i === slide ? entry.frame.alt : ''}
              aria-hidden={i === slide ? undefined : true}
              fill
              sizes="100vw"
              priority={i === 0}
              style={{ objectPosition: entry.frame.position }}
            />
          ) : null,
        )}
      </div>
      <div className={styles.filmGrid}>
        <h1 className={styles.filmTitle}>
          {story.lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && ' '}
              <span className={styles.ln}>
                <span
                  key={`${slide}-${changes}`}
                  className={styles.go}
                  style={{ '--i': i, '--lead': changes === 0 ? '350ms' : '120ms' } as CSSProperties}
                >
                  {line}
                </span>
              </span>
            </Fragment>
          ))}
        </h1>
        <button
          type="button"
          className={styles.credit}
          onClick={() => shell.open({ kind: 'example', id: story.profile })}
        >
          <Image src={profile.photo} alt="" width={72} height={72} sizes="72px" />
          <span>
            <b>{profile.name}</b> <span>{story.description}</span>
            <ExampleMark />
            <span className="sr-only">, {home('openHint')}</span>
          </span>
        </button>
      </div>
      <div className={styles.filmUtils}>
        <a href="#community" className={styles.down} aria-label={t('down')}>
          <svg viewBox="0 0 36 40" aria-hidden="true">
            <path d="M18 2v33M3 21l15 15 15-15" />
          </svg>
        </a>
        <div className={styles.filmControls}>
          <div className={styles.filmBars} role="group" aria-label={t('choose')}>
            {stories.map((entry, i) => (
              <button
                key={i}
                type="button"
                className={cx(i === slide && styles.on, i < slide && styles.done)}
                aria-label={t('story', {
                  n: i + 1,
                  total: count,
                  name: content.profiles[entry.profile].name,
                })}
                aria-current={i === slide ? 'true' : 'false'}
                onClick={() => show({ to: i })}
              >
                <span>{i === slide ? <i key={`run-${changes}`} ref={fillRef} /> : <i />}</span>
              </button>
            ))}
          </div>
          <button type="button" aria-label={t('prev')} onClick={() => show({ by: -1 })}>
            ‹
          </button>
          <span className={styles.counter}>{t('counter', { n: slide + 1, total: count })}</span>
          <button type="button" aria-label={t('next')} onClick={() => show({ by: 1 })}>
            ›
          </button>
          <button
            type="button"
            className={styles.motionToggle}
            aria-label={paused ? t('play') : t('pause')}
            onClick={() => setChosenPause(!paused)}
          >
            {paused ? '▷' : 'Ⅱ'}
          </button>
        </div>
      </div>
    </section>
  );
}
