'use client';

import { Bars } from '@aera/ui';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { DISCOVER_PATH } from '../discover/model';
import { CLUB_AUDIO, examplesFor, type ExampleId } from './examples';
import { cx, focusPassSoon, useShell } from './Shell';
import styles from './Home.module.css';

/** The «Beispiel» mark of F-01, wherever an example appears. */
export function ExampleMark({ className }: { className?: string }) {
  const t = useTranslations('home');
  return <span className={cx(styles.example, className)}>{t('example')}</span>;
}

/** An example profile (F-01): its story, never «Merken» or a page to open. */
export function ExampleView({ id }: { id: ExampleId }) {
  const t = useTranslations('home.profile');
  const shell = useShell();
  const profile = examplesFor(shell.locale).profiles[id];
  return (
    <>
      <Image
        className={styles.modalCover}
        src={profile.photo}
        alt={profile.alt}
        width={724}
        height={543}
        sizes="(max-width: 560px) 100vw, 520px"
      />
      <div className={styles.modalBody}>
        <div className={styles.kicker}>
          <Bars />
          {t('kicker', { category: profile.category, city: profile.city })}
          <ExampleMark />
        </div>
        <h2 id={shell.dialogTitleId}>{profile.name}</h2>
        <p>{profile.intro}</p>
        <details open>
          <summary>{t('publicPost', { title: profile.post })}</summary>
          <p>{profile.excerpt}</p>
        </details>
        <details>
          <summary>{t('members')}</summary>
          <p>{profile.member}</p>
        </details>
      </div>
    </>
  );
}

/** «Beispielbeitrag öffnen»: the example post of the chosen tier, with the sound. */
export function MemberView({ tier }: { tier: 0 | 1 }) {
  const t = useTranslations('home.pass');
  const shell = useShell();
  const content = examplesFor(shell.locale);
  const example = content.pass.tiers[tier];
  const owner = content.profiles[content.club.profile];
  return (
    <div className={styles.modalBody}>
      <div className={styles.kicker}>
        <Bars />
        {t('kicker', { name: owner.name, tier: example.name })}
        <ExampleMark />
      </div>
      <h2 id={shell.dialogTitleId}>{example.title}</h2>
      <p>{example.body}</p>
      <audio
        className={styles.memberAudio}
        controls
        preload="none"
        aria-label={content.club.memberAudioLabel}
        src={CLUB_AUDIO}
      />
    </div>
  );
}

export function ResourcesView() {
  const t = useTranslations('home.resources');
  const shell = useShell();
  return (
    <div className={styles.modalBody}>
      <h2 id={shell.dialogTitleId}>{t('title')}</h2>
      <details open>
        <summary>{t('startQuestion')}</summary>
        <p>{t('startAnswer')}</p>
      </details>
      <details>
        <summary>{t('savedQuestion')}</summary>
        <p>{t('savedAnswer')}</p>
      </details>
      <button
        type="button"
        className={cx(styles.pill, styles.black)}
        onClick={() => shell.open({ kind: 'watchlist' })}
      >
        {t('action')}
      </button>
    </div>
  );
}

/** The menu of narrow screens: the masthead's links and the watch list. */
export function MenuView() {
  const t = useTranslations('home.menu');
  const nav = useTranslations('home.nav');
  const shell = useShell();
  return (
    <div className={styles.modalBody}>
      <h2 id={shell.dialogTitleId}>{t('title')}</h2>
      <nav className={styles.menuBox} aria-label={nav('label')}>
        <Link href={DISCOVER_PATH} onClick={shell.close}>
          {t('discover')}
        </Link>
        <a href={shell.hrefTo('fuer-creator')} onClick={shell.close}>
          {nav('forCreators')}
        </a>
        <a href={shell.hrefTo('preise')} onClick={shell.close}>
          {nav('prices')}
        </a>
        <Link href="/studio" onClick={shell.close}>
          {nav('studio')}
        </Link>
        <a
          href={shell.hrefTo('mitgliedschaft')}
          onClick={() => {
            shell.close();
            if (shell.onHome) focusPassSoon();
          }}
        >
          {nav('membership')}
        </a>
        <button type="button" onClick={() => shell.open({ kind: 'resources' })}>
          {nav('resources')}
        </button>
        <button type="button" onClick={() => shell.open({ kind: 'watchlist' })}>
          {t('watchlist')}
        </button>
      </nav>
    </div>
  );
}
