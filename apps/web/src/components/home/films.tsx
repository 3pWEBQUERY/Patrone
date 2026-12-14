'use client';

import { useTranslations } from 'next-intl';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { ExampleFilm } from './examples';
import { useHydrated, useReducedMotion } from './motion';
import { cx, useShell } from './Shell';
import styles from './Landing.module.css';

/**
 * The short silent loops of the start page. They play only while their scene
 * is on screen and once the page has loaded, never with reduced motion or
 * data saving unless the person starts them, and one switch stops all of
 * them (WCAG 2.2.2). A film that may not play leaves its still picture in
 * place.
 */

interface FilmsApi {
  /** The person wants films: what the switch shows. */
  readonly wanted: boolean;
  /** Films may run this second: wanted, the tab in front and no dialog open. */
  readonly playing: boolean;
  toggle(): void;
}

const FilmsContext = createContext<FilmsApi | null>(null);

function useFilms(): FilmsApi {
  const api = useContext(FilmsContext);
  if (api === null) throw new Error('useFilms outside of <Films>');
  return api;
}

const tab = {
  subscribe(change: () => void) {
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  },
  hidden: () => document.hidden,
};

/** The page with its pictures, scripts and fonts has arrived. */
const page = {
  subscribe(change: () => void) {
    window.addEventListener('load', change);
    return () => window.removeEventListener('load', change);
  },
  loaded: () => document.readyState === 'complete',
};

const never = () => () => {};

/** The browser was asked to save data (not known everywhere: then it was not). */
function savesData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

/** The films narrow screens get: a third of the bytes. */
const SMALL_SCREEN = '(max-width: 700px)';

export function Films({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const saving = useSyncExternalStore(never, savesData, () => true);
  const hidden = useSyncExternalStore(tab.subscribe, tab.hidden, () => true);
  const loaded = useSyncExternalStore(page.subscribe, page.loaded, () => false);
  const shell = useShell();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const wanted = chosen ?? (!reduced && !saving);
  // On their own the films wait for the page, so they take no bandwidth from
  // what it needs first. A person who asks for them gets them at once.
  const playing = wanted && (loaded || chosen === true) && !hidden && !shell.dialogOpen;

  const api = useMemo<FilmsApi>(
    () => ({ wanted, playing, toggle: () => setChosen(!wanted) }),
    [wanted, playing],
  );
  return <FilmsContext.Provider value={api}>{children}</FilmsContext.Provider>;
}

/** «Filme anhalten» and back; appears once the page knows what the person prefers. */
export function FilmToggle({ className }: { className?: string | undefined }) {
  const t = useTranslations('home.films');
  const films = useFilms();
  const hydrated = useHydrated();
  // Until the scripts run the button could do nothing. It keeps its place, so
  // nothing below it moves when it appears, and stays out of sight and reach.
  return (
    <button
      type="button"
      className={cx(styles.filmToggle, className)}
      aria-label={films.wanted ? t('pause') : t('play')}
      onClick={films.toggle}
      disabled={!hydrated}
      data-ready={hydrated ? 'true' : undefined}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {films.wanted ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4.5 2.5v11l9-5.5z" />}
      </svg>
    </button>
  );
}

/**
 * One loop over its still picture. The file is fetched the first time the
 * film may play; until its first frame shows, the still stays visible.
 */
export function Loop({
  film,
  inView,
  className,
  style,
}: {
  film: Pick<ExampleFilm, 'video' | 'videoSmall'>;
  inView: boolean;
  className?: string | undefined;
  style?: CSSProperties;
}) {
  const films = useFilms();
  const ref = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState(false);
  const run = films.playing && inView;

  useEffect(() => {
    const video = ref.current;
    if (video === null) return;
    if (!run) {
      video.pause();
      return;
    }
    if (video.getAttribute('src') === null) {
      video.muted = true;
      video.src = window.matchMedia(SMALL_SCREEN).matches ? film.videoSmall : film.video;
    }
    // A browser may refuse to start a film; the still picture stays then.
    video.play().catch(() => {});
  }, [run, film.video, film.videoSmall]);

  return (
    <video
      ref={ref}
      className={cx(styles.loop, shown && styles.loopOn, className)}
      style={style}
      muted
      loop
      playsInline
      preload="none"
      disablePictureInPicture
      aria-hidden="true"
      onPlaying={() => setShown(true)}
    />
  );
}
