'use client';

import type { Locale } from '@aera/i18n';
import { Bars, Icon, Wordmark } from '@aera/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { localizedHref } from '../../i18n/paths';
import { LanguageForm } from '../LanguageForm';
import { deviceWatchlist } from '../discover/deviceWatchlist';
import { DISCOVER_PATH, toggled, type DiscoverCard, type WatchlistView } from '../discover/model';
import { ProfileView } from '../discover/ProfileView';
import { Bell } from '../bell/Bell';
import { WatchlistDialog } from '../discover/WatchlistDialog';
import { ExampleView, MenuView, ResourcesView } from './HomeDialogs';
import type { ExampleId } from './examples';
import { useHydrated, useReducedMotion, useScrollFrame } from './motion';
import styles from './Home.module.css';

/**
 * The frame of the start page and of /entdecken: the masthead, the footer,
 * one dialog for profiles, the watch list and the menus, and the live region
 * that tells what changed. It also keeps the watch list (F-29): with an
 * account on the server, without one on the device; what the device kept
 * moves into the account once signed in.
 */

export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

export type DialogView =
  | { readonly kind: 'example'; readonly id: ExampleId }
  | { readonly kind: 'profile'; readonly card: DiscoverCard }
  | { readonly kind: 'watchlist' }
  | { readonly kind: 'resources' }
  | { readonly kind: 'menu' };

export interface Platform {
  readonly domain: string;
  readonly webOrigin: string;
}

export interface ShellSession {
  readonly signedIn: boolean;
  /** The session's CSRF token; null without a session. */
  readonly csrfToken: string | null;
  /** Whether the bell shows: signed in with the second factor settled (`bellReady`). */
  readonly bell?: boolean;
}

type Signal =
  | { readonly kind: 'profile'; readonly creatorId: string }
  | { readonly kind: 'category'; readonly category: string };

export interface ShellApi {
  readonly onHome: boolean;
  readonly locale: Locale;
  readonly platform: Platform;
  readonly session: ShellSession;
  readonly dialogOpen: boolean;
  /** The id the open dialog's heading carries. */
  readonly dialogTitleId: string;
  open(view: DialogView): void;
  close(): void;
  announce(text: string): void;
  isSaved(creatorId: string): boolean;
  /** Saves or removes a creator; tells the result through the live region. */
  toggleSave(card: Pick<DiscoverCard, 'creatorId' | 'name'>, save: boolean): Promise<boolean>;
  /** What the feed said about the watch list for the cards it showed (with an account). */
  learnSaved(shown: readonly string[], saved: readonly string[]): void;
  /** The ids kept on the device, the newest first (without an account). */
  readonly deviceList: readonly string[];
  /** Replaces the device's list, e.g. without the creators no longer listed. */
  keepDeviceList(ids: readonly string[]): void;
  /** The feed follows the personal recommendation (F-08); signals count only then. */
  setPersonal(personal: boolean): void;
  signal(body: Signal): void;
  /** Takes the person to the search field of the feed. */
  focusSearch(): void;
  /** A part of the start page: an anchor there, the start page with it elsewhere. */
  hrefTo(hash: string): string;
  /** A path of the platform in the language of this page (F-31: / and /entdecken have /en). */
  pathTo(path: string): string;
}

const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const api = useContext(ShellContext);
  if (api === null) throw new Error('useShell outside of <Shell>');
  return api;
}

/** The search field of the feed; the masthead and the menus take people there. */
export const SEARCH_INPUT_ID = 'creator-suche';
export const DISCOVER_SECTION_ID = 'entdecken';

export interface ShellProps {
  readonly children: ReactNode;
  readonly session: ShellSession;
  readonly platform: Platform;
  /** The start page: anchors stay on the page and the masthead lies over the hero. */
  readonly onHome: boolean;
}

/**
 * Lays the scroll scenes out before the first paint, where motion is welcome.
 * React sets the same attribute once it runs. Were it set only then, the page
 * would grow by several windows after the browser has answered a link to a
 * section or restored the place of an earlier visit, and the person would
 * stand somewhere else.
 */
const SCENES_BEFORE_PAINT =
  "if(!matchMedia('(prefers-reduced-motion: reduce)').matches)" +
  "document.currentScript.parentElement.setAttribute('data-motion','on')";

export function Shell({ children, session, platform, onHome }: ShellProps) {
  const t = useTranslations('home');
  const d = useTranslations('discover');
  const locale = useLocale() as Locale;
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const dialogTitleId = useId();
  const [view, setView] = useState<DialogView | null>(null);
  const [status, setStatus] = useState('');
  /** With an account: what the server said is on the list. */
  const [accountSaved, setAccountSaved] = useState<ReadonlySet<string>>(new Set());
  /** Without one: what this device keeps, the newest first. */
  const deviceList = useSyncExternalStore(
    deviceWatchlist.subscribe,
    deviceWatchlist.snapshot,
    deviceWatchlist.serverSnapshot,
  );
  const deviceSaved = useMemo(() => new Set(deviceList), [deviceList]);
  const saved = session.signedIn ? accountSaved : deviceSaved;
  const personal = useRef(false);

  const announce = useCallback((text: string) => {
    // Cleared first, so the same sentence is read again.
    setStatus('');
    requestAnimationFrame(() => setStatus(text));
  }, []);

  // ── The watch list ──────────────────────────────────────────────────────

  // Signed in with a list on the device: it moves into the account (F-29).
  const merging = useRef(false);
  useEffect(() => {
    const csrfToken = session.csrfToken;
    if (!session.signedIn || csrfToken === null || deviceList.length === 0 || merging.current)
      return;
    merging.current = true;
    void callApi<WatchlistView>('/v1/me/watchlist/merge', {
      method: 'POST',
      body: { creatorIds: deviceList },
      csrfToken,
    }).then((result) => {
      merging.current = false;
      if (!result.ok) return;
      deviceWatchlist.write([]);
      const merged = result.data.cards.map((card) => card.creatorId);
      setAccountSaved((before) => new Set([...before, ...merged]));
    });
  }, [session.signedIn, session.csrfToken, deviceList]);

  const learnSaved = useCallback(
    (shown: readonly string[], savedIds: readonly string[]) => {
      if (!session.signedIn) return;
      setAccountSaved((before) => {
        const next = new Set(before);
        for (const id of shown) next.delete(id);
        for (const id of savedIds) next.add(id);
        return next;
      });
    },
    [session.signedIn],
  );

  const keepDeviceList = useCallback((ids: readonly string[]) => {
    deviceWatchlist.write(ids);
  }, []);

  const toggleSave = useCallback(
    async (card: Pick<DiscoverCard, 'creatorId' | 'name'>, save: boolean): Promise<boolean> => {
      const id = card.creatorId;
      const done = save
        ? d('savedNotice', { name: card.name })
        : d('removedNotice', { name: card.name });
      if (!session.signedIn) {
        const stored = deviceWatchlist.write(toggled(deviceList, id, save));
        announce(stored ? done : `${done} ${d('onlyThisVisit')}`);
        return true;
      }
      const flip = (on: boolean) =>
        setAccountSaved((before) => {
          const next = new Set(before);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        });
      flip(save);
      const result = await callApi(`/v1/me/watchlist/${encodeURIComponent(id)}`, {
        method: save ? 'PUT' : 'DELETE',
        csrfToken: session.csrfToken ?? undefined,
      });
      if (result.ok) {
        announce(done);
        return true;
      }
      flip(!save);
      announce(result.status === 404 ? t('profile.gone') : d('failed'));
      return false;
    },
    [announce, d, deviceList, session.csrfToken, session.signedIn, t],
  );

  const setPersonal = useCallback((on: boolean) => {
    personal.current = on;
  }, []);

  const signal = useCallback(
    (body: Signal) => {
      // Only with the person's consent (F-08); the server checks it again.
      if (!session.signedIn || !personal.current || session.csrfToken === null) return;
      void callApi('/v1/me/recommendation/signals', {
        method: 'POST',
        body,
        csrfToken: session.csrfToken,
      });
    },
    [session.csrfToken, session.signedIn],
  );

  // ── The dialog ──────────────────────────────────────────────────────────

  const open = useCallback((next: DialogView) => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setView(next);
  }, []);

  const close = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open === true) dialog.close();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null || view === null) return;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    closeRef.current?.focus({ preventScroll: true });
  }, [view]);

  function onClosed() {
    setView(null);
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected === true) back.focus({ preventScroll: true });
  }

  function onDialogClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    const outside =
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom;
    if (outside) close();
  }

  const focusSearch = useCallback(() => {
    const input = document.getElementById(SEARCH_INPUT_ID);
    if (input === null) {
      window.location.assign(localizedHref(DISCOVER_PATH, locale));
      return;
    }
    document
      .getElementById(DISCOVER_SECTION_ID)
      ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    const dialog = dialogRef.current;
    if (dialog?.open === true) {
      // The close event arrives later and hands focus back; send it to the search instead.
      opener.current = input;
      dialog.close();
    } else {
      input.focus({ preventScroll: true });
    }
  }, [reduced, locale]);

  const hrefTo = useCallback(
    (hash: string) => (onHome ? `#${hash}` : localizedHref(`/#${hash}`, locale)),
    [onHome, locale],
  );
  const pathTo = useCallback((path: string) => localizedHref(path, locale), [locale]);

  const api = useMemo<ShellApi>(
    () => ({
      onHome,
      locale,
      platform,
      session,
      dialogOpen: view !== null,
      dialogTitleId,
      open,
      close,
      announce,
      isSaved: (id) => saved.has(id),
      toggleSave,
      learnSaved,
      deviceList,
      keepDeviceList,
      setPersonal,
      signal,
      focusSearch,
      hrefTo,
      pathTo,
    }),
    [
      onHome,
      locale,
      platform,
      session,
      view,
      dialogTitleId,
      open,
      close,
      announce,
      saved,
      toggleSave,
      learnSaved,
      deviceList,
      keepDeviceList,
      setPersonal,
      signal,
      focusSearch,
      hrefTo,
      pathTo,
    ],
  );

  return (
    <ShellContext.Provider value={api}>
      {/* Scroll scenes are laid out only where motion is welcome and scripts run.
          The script below has set the attribute before React does, hence no warning. */}
      <div
        className={styles.root}
        id="oben"
        data-motion={reduced ? undefined : 'on'}
        suppressHydrationWarning
      >
        {/* Only in the page as the server sends it: React runs no script it renders itself. */}
        {hydrated ? null : <script dangerouslySetInnerHTML={{ __html: SCENES_BEFORE_PAINT }} />}
        <Masthead solid={!onHome} />
        <main id="main">{children}</main>
        <Footer />
        <div role="status" className="sr-only">
          {status}
        </div>
        <dialog
          ref={dialogRef}
          className={styles.dialog}
          aria-labelledby={dialogTitleId}
          onClose={onClosed}
          onClick={onDialogClick}
        >
          <button
            ref={closeRef}
            type="button"
            className={styles.close}
            aria-label={t('close')}
            onClick={close}
          >
            <Icon name="cross" className={styles.icon} />
          </button>
          {view !== null && <DialogContent view={view} />}
        </dialog>
      </div>
    </ShellContext.Provider>
  );
}

function DialogContent({ view }: { view: DialogView }) {
  switch (view.kind) {
    case 'example':
      return <ExampleView id={view.id} />;
    case 'profile':
      return <ProfileView key={view.card.creatorId} card={view.card} />;
    case 'watchlist':
      return <WatchlistDialog />;
    case 'resources':
      return <ResourcesView />;
    case 'menu':
      return <MenuView />;
  }
}

/** The part of the start page the masthead lies over in white: the hero. */
const OVER_SELECTOR = '[data-mast="over"]';

function Masthead({ solid }: { solid: boolean }) {
  const t = useTranslations('home.nav');
  const shell = useShell();
  const ref = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(solid);
  const [away, setAway] = useState(false);
  const lastY = useRef(0);

  useScrollFrame(() => {
    const y = window.scrollY;
    const height = ref.current?.offsetHeight ?? 0;
    // Over the hero the masthead stays clear, however far the hero's scene runs.
    const over = document.querySelector(OVER_SELECTOR)?.getBoundingClientRect();
    setScrolled(solid || (over === undefined ? y > 60 : over.bottom <= height));
    const focused = ref.current?.matches(':focus-within') === true;
    setAway(y > window.innerHeight * 0.8 && y > lastY.current && !focused);
    lastY.current = y;
  });

  return (
    <header ref={ref} className={cx(styles.mast, scrolled && styles.scrolled, away && styles.away)}>
      <div className={styles.mastInner}>
        <nav className={styles.mastLinks} aria-label={t('label')}>
          <Link href={shell.pathTo(DISCOVER_PATH)}>{t('creators')}</Link>
          <a href={shell.hrefTo('fuer-creator')}>{t('forCreators')}</a>
          <a href={shell.hrefTo('mitgliedschaft')}>{t('membership')}</a>
          <a href={shell.hrefTo('preise')}>{t('prices')}</a>
          <button type="button" onClick={() => shell.open({ kind: 'resources' })}>
            {t('resources')}
          </button>
        </nav>
        <button
          type="button"
          className={styles.mastMenu}
          aria-label={t('menu')}
          onClick={() => shell.open({ kind: 'menu' })}
        >
          <Icon name="menu" className={styles.icon} />
        </button>
        <Link className={styles.wordmark} href={shell.pathTo('/')} aria-label={t('home')}>
          <Wordmark />
        </Link>
        <div className={styles.headTools}>
          {shell.session.bell === true && shell.session.csrfToken !== null && (
            <Bell csrfToken={shell.session.csrfToken} platform={shell.platform} />
          )}
          <button
            type="button"
            className={cx(styles.headPill, styles.glass, styles.headSearch)}
            onClick={shell.focusSearch}
          >
            <Icon name="find" className={styles.icon} />
            <span>{t('search')}</span>
          </button>
          <Link className={cx(styles.headPill, styles.glass, styles.studio)} href="/studio">
            {t('studio')}
          </Link>
          <Link className={cx(styles.headPill, styles.solid)} href="/start">
            {t('create')}
          </Link>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const t = useTranslations('home.footer');
  const nav = useTranslations('home.nav');
  const language = useTranslations('language');
  const shell = useShell();
  // Without JavaScript the switch leads to the page itself; with it, LanguageForm adds the search.
  const here = shell.onHome ? '/' : DISCOVER_PATH;
  return (
    <footer className={styles.footer}>
      <div className={styles.footerNav}>
        <Link href={shell.pathTo('/')} className={styles.footWord} aria-label={nav('home')}>
          <Wordmark />
        </Link>
        <div>
          <b>{t('creators')}</b>
          <Link href={shell.pathTo(DISCOVER_PATH)}>{t('discover')}</Link>
          <button type="button" onClick={() => shell.open({ kind: 'watchlist' })}>
            {t('watchlist')}
          </button>
        </div>
        <div>
          <b>{t('studio')}</b>
          <Link href="/mein-bereich">{t('draft')}</Link>
          <a href={shell.hrefTo('mitgliedschaft')}>{nav('membership')}</a>
          <a href={shell.hrefTo('preise')}>{nav('prices')}</a>
        </div>
        <div>
          <b>{t('about')}</b>
          <a href={shell.hrefTo('community')}>{t('community')}</a>
          <button type="button" onClick={() => shell.open({ kind: 'resources' })}>
            {nav('resources')}
          </button>
        </div>
      </div>
      <div className={styles.footBottom}>
        <small>{t('examples')}</small>
        <LanguageForm
          current={shell.locale}
          label={language('label')}
          names={{ 'de-CH': language('de-CH'), en: language('en') }}
          next={{
            'de-CH': localizedHref(here, 'de-CH'),
            en: localizedHref(here, 'en'),
          }}
        />
      </div>
      <div className={styles.footMark} aria-hidden="true">
        <Bars />
      </div>
    </footer>
  );
}
