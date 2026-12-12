'use client';

import { Bars, Icon } from '@aera/ui';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';
import { ExampleMark } from './HomeDialogs';
import { CLUB_AUDIO, examplesFor } from './examples';
import { useFinePointer, useReducedMotion, useScrollFrame } from './motion';
import { cx, useShell } from './Shell';
import styles from './Home.module.css';

/**
 * The sections of the start page between the film and the feed, in the
 * template's order. Everything that shows a person is an example (F-01) and
 * carries the «Beispiel» mark.
 */

const START_PATH = '/start';

/** A display title whose lines rise one by one when it scrolls into view. */
export function RevealTitle({
  as: Tag = 'h2',
  id,
  className,
  first,
  second,
}: {
  as?: ElementType;
  id?: string;
  className?: string;
  first: ReactNode;
  second?: ReactNode;
}) {
  return (
    <Tag id={id} className={cx(styles.display, className)} data-reveal="lines">
      <span className={styles.rl}>
        <span className={styles.rlI} style={{ '--i': 0 } as CSSProperties}>
          {first}
        </span>
      </span>
      {second !== undefined && (
        <>
          {' '}
          <span className={styles.rl}>
            <span className={styles.rlI} style={{ '--i': 1 } as CSSProperties}>
              <em>{second}</em>
            </span>
          </span>
        </>
      )}
    </Tag>
  );
}

const delay = (ms: number) => ({ '--d': `${ms}ms` }) as CSSProperties;

export function Ticker() {
  const t = useTranslations('home.ticker');
  const words = t.raw('words') as string[];
  const list = (hidden: boolean, key: number) => (
    <ul
      key={key}
      aria-hidden={hidden ? true : undefined}
      aria-label={hidden ? undefined : t('label')}
    >
      {words.map((word) => (
        <li key={word}>
          {word}
          <Bars />
        </li>
      ))}
    </ul>
  );
  return (
    <div className={styles.ticker}>
      <div className={styles.tickerTrack}>{[false, true, true, true].map(list)}</div>
    </div>
  );
}

const PORTRAIT_SPEEDS = [0.05, -0.04, 0.07, -0.06] as const;
const PORTRAIT_CLASSES = ['portrait0', 'portrait1', 'portrait2', 'portrait3'] as const;

export function Community() {
  const t = useTranslations('home.community');
  const home = useTranslations('home');
  const shell = useShell();
  const reduced = useReducedMotion();
  const content = examplesFor(shell.locale);
  const strip = useRef<HTMLDivElement>(null);

  // The portraits drift at their own speed while the page scrolls.
  useScrollFrame(() => {
    if (reduced || strip.current === null) return;
    const middle = window.innerHeight / 2;
    strip.current.querySelectorAll<HTMLElement>('[data-speed]').forEach((element) => {
      const box = element.getBoundingClientRect();
      if (box.bottom < -200 || box.top > window.innerHeight + 200) return;
      const speed = Number(element.dataset.speed);
      element.style.setProperty('--py', ((box.top + box.height / 2 - middle) * speed).toFixed(1));
    });
  });

  return (
    <section id="community" className={styles.community} aria-labelledby="community-title">
      <RevealTitle id="community-title" first={t('title')} second={t('titleSecond')} />
      <div className={styles.portraitStrip} ref={strip}>
        {content.portraits.map((id, i) => {
          const profile = content.profiles[id];
          return (
            <button
              key={id}
              type="button"
              className={cx(styles.portrait, styles[PORTRAIT_CLASSES[i] ?? ''])}
              data-reveal="curtain"
              data-speed={PORTRAIT_SPEEDS[i]}
              style={delay(i * 110)}
              onClick={() => shell.open({ kind: 'example', id })}
            >
              <Image
                src={profile.photo}
                alt=""
                width={724}
                height={543}
                sizes="(max-width: 620px) 50vw, 25vw"
              />
              <span className={styles.portraitTag}>
                <ExampleMark />
              </span>
              <span>
                {profile.name}
                <small>
                  {profile.category}, {profile.city}
                </small>
                <span className="sr-only">, {home('openHint')}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className={styles.communityCopy} data-reveal="soft">
        <p className={styles.lede}>{t('lede')}</p>
        <Link href="/entdecken" className={styles.inkLink}>
          {t('action')}
        </Link>
      </div>
    </section>
  );
}

const TILT_DEG = 10;

export function ForCreators() {
  const t = useTranslations('home.forCreators');
  const home = useTranslations('home');
  const shell = useShell();
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const card = useRef<HTMLButtonElement>(null);
  const kobalt = examplesFor(shell.locale).profiles.kobalt;
  const tilt = fine && !reduced;

  function follow(event: React.PointerEvent<HTMLButtonElement>) {
    const element = card.current;
    if (!tilt || element === null) return;
    const box = element.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    element.classList.add(styles.tilting ?? '');
    element.style.setProperty('--ry', `${(x * TILT_DEG).toFixed(2)}deg`);
    element.style.setProperty('--rx', `${(-y * TILT_DEG).toFixed(2)}deg`);
  }

  function rest() {
    const element = card.current;
    if (element === null) return;
    element.classList.remove(styles.tilting ?? '');
    element.style.setProperty('--ry', '0deg');
    element.style.setProperty('--rx', '0deg');
  }

  return (
    <section
      id="fuer-creator"
      className={styles.featureSpread}
      aria-labelledby="for-creators-title"
    >
      <div className={styles.featureCopy}>
        <RevealTitle id="for-creators-title" first={t('title')} second={t('titleSecond')} />
        <div data-reveal="soft" style={delay(180)}>
          <p className={styles.lede}>{t('lede')}</p>
          <Link href={START_PATH} className={cx(styles.pill, styles.white)}>
            {t('action')}
          </Link>
        </div>
      </div>
      <div className={styles.artwork} data-reveal="soft" style={delay(120)}>
        <button
          ref={card}
          type="button"
          className={styles.printCard}
          onClick={() => shell.open({ kind: 'example', id: 'kobalt' })}
          onPointerMove={follow}
          onPointerLeave={rest}
        >
          <Image
            src={kobalt.photo}
            alt=""
            width={724}
            height={543}
            sizes="(max-width: 620px) 73vw, 385px"
          />
          <span>
            {kobalt.name}
            <ExampleMark />
          </span>
          <strong>
            {t('printFirst')}
            <br />
            {t('printSecond')}
          </strong>
          <span className="sr-only">, {home('openHint')}</span>
        </button>
      </div>
    </section>
  );
}

interface Way {
  readonly name: string;
  readonly eg: string;
  readonly text: string;
}

export function Ways() {
  const t = useTranslations('home.ways');
  const ways = t.raw('list') as Way[];
  return (
    <section className={cx(styles.wrap, styles.ways)} aria-labelledby="ways-title">
      <div className={styles.waysCopy}>
        <RevealTitle id="ways-title" first={t('title')} second={t('titleSecond')} />
        <p className={styles.lede} data-reveal="soft" style={delay(160)}>
          {t('lede')}
        </p>
      </div>
      <div>
        <ul className={styles.waysList}>
          {ways.map((way, i) => (
            <li key={way.name} data-reveal="soft" style={delay(i * 60)}>
              <h3>{way.name}</h3>
              <span className={styles.eg}>{way.eg}</span>
              <p>{way.text}</p>
            </li>
          ))}
        </ul>
        <p className={styles.waysNote}>{t('note')}</p>
      </div>
    </section>
  );
}

/** Mira Vale's listening club: the example sound and a vote for this visit only. */
export function Listening() {
  const t = useTranslations('home.club');
  const shell = useShell();
  const content = examplesFor(shell.locale);
  const club = content.club;
  const owner = content.profiles[club.profile];
  const [playing, setPlaying] = useState(false);
  const [vote, setVote] = useState<string | null>(null);

  function onSound(event: React.SyntheticEvent<HTMLAudioElement>) {
    const player = event.currentTarget;
    setPlaying(!player.paused && !player.ended);
  }

  return (
    <section className={styles.listening} aria-labelledby="listening-title">
      <div className={styles.copy}>
        <p className={styles.label}>
          <Bars />
          {club.label}
          <ExampleMark />
        </p>
        <RevealTitle id="listening-title" first={t('title')} second={t('titleSecond')} />
        <p className={styles.lede} data-reveal="soft" style={delay(160)}>
          {club.lede}
        </p>
      </div>
      <article
        className={cx(styles.session, playing && styles.playing)}
        data-reveal="soft"
        style={delay(100)}
        aria-labelledby="listening-track"
      >
        <header>
          <Image src={owner.photo} alt="" width={43} height={43} sizes="43px" />
          <div>
            <b>{owner.name}</b>
            <small>{club.studio}</small>
          </div>
          <Bars className={styles.sessionBars} />
        </header>
        <div className={styles.sessionTrack}>
          <span>{club.trackNote}</span>
          <h3 id="listening-track">{club.track}</h3>
          <audio
            controls
            preload="none"
            aria-label={club.audioLabel}
            src={CLUB_AUDIO}
            onPlay={onSound}
            onPause={onSound}
            onEnded={onSound}
          />
        </div>
        <fieldset className={styles.mixVote}>
          <legend>{club.vote.question}</legend>
          <div>
            {club.vote.choices.map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={vote === choice}
                onClick={() => setVote(choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </fieldset>
        <p role="status">{vote === null ? t('voteStart') : t('voted', { choice: vote })}</p>
      </article>
    </section>
  );
}

/** «Ein Platz im Studio»: an example pass; switching the tier opens the frosted note. */
export function Pass() {
  const t = useTranslations('home.pass');
  const shell = useShell();
  const content = examplesFor(shell.locale);
  const pass = content.pass;
  const owner = content.profiles[content.club.profile];
  const [tier, setTier] = useState<0 | 1>(0);
  const chosen = pass.tiers[tier];
  const locked = tier === 0;

  return (
    <section id="mitgliedschaft" className={styles.club} aria-labelledby="club-title">
      <div className={styles.copy}>
        <p className={styles.label}>
          <Bars />
          {t('label')}
        </p>
        <RevealTitle id="club-title" first={t('title')} second={t('titleSecond')} />
        <p className={styles.lede} data-reveal="soft" style={delay(160)}>
          {pass.lede}
        </p>
      </div>
      <div className={styles.pass} data-reveal="soft" style={delay(100)}>
        <div className={styles.passTop}>
          <span>
            <Bars />
            {owner.name}
            <ExampleMark />
          </span>
          <span>{pass.club}</span>
        </div>
        <fieldset className={styles.tierSwitch}>
          <legend className="sr-only">{t('legend')}</legend>
          {pass.tiers.map((entry, i) => (
            <label key={entry.name}>
              <input
                type="radio"
                name="beispiel-stufe"
                value={i}
                checked={tier === i}
                onChange={() => setTier(i === 0 ? 0 : 1)}
              />
              <span>{entry.name}</span>
            </label>
          ))}
        </fieldset>
        <div aria-live="polite">
          <h3 key={tier} className={styles.priceIn}>
            {chosen.price}
          </h3>
          <p className={styles.tierCopy}>{chosen.benefit}</p>
        </div>
        <div className={styles.peek} data-locked={String(locked)}>
          <b>{pass.peekTitle}</b>
          {!locked && <p className={styles.peekReal}>{pass.peekText}</p>}
          <div className={styles.peekFake} aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className={styles.peekLock} aria-hidden={locked ? undefined : true}>
            <Icon name="lock" className={styles.icon} />
            {t('locked')}
          </div>
        </div>
        <button
          type="button"
          className={cx(styles.pill, styles.black)}
          onClick={() => shell.open({ kind: 'member', tier })}
        >
          {t('open')}
        </button>
        <small>{t('note')}</small>
      </div>
    </section>
  );
}

export function FinalCta() {
  const t = useTranslations('home.final');
  return (
    <section className={styles.finalCta} aria-labelledby="final-title">
      <h2 id="final-title" className={styles.display} data-reveal="lines">
        <span className={styles.rl}>
          <span className={styles.rlI}>
            {t('before')} <em>{t('you')}</em> {t('after')}
          </span>
        </span>
      </h2>
      <Link href={START_PATH} className={cx(styles.pill, styles.white)}>
        {t('action')}
      </Link>
    </section>
  );
}
