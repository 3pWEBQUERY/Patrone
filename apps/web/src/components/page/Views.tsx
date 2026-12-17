'use client';

import type { PageSection } from '@aera/domain';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  sectionAnchor,
  viewOfAnchor,
  viewOfPath,
  viewPath,
  viewShowing,
  type PageView,
} from './model';
import styles from './Page.module.css';

/**
 * The tabs of the page as views of their own (F-91 point 3): «Start» and one
 * view per tab. On the page's host each view has its address (`/`,
 * `/beitraege`, …); a tab changes it without loading the page again, so the
 * dialogs and what a visitor bought or joined on this visit stay (M-10,
 * F-16). In «Als Fan ansehen» the views change in place.
 */
export interface PageNavigation {
  readonly view: PageView;
  readonly views: readonly PageView[];
  /** The address of a view, with an anchor in it. */
  readonly href: (view: PageView, anchor?: string) => string;
  /** Shows a view and brings the anchor into sight. */
  readonly go: (view: PageView, anchor?: string) => void;
}

const PageNavigationContext = createContext<PageNavigation | null>(null);

/** The views of the page; null outside the fan view (the editor's preview of a post). */
export function usePageNavigation(): PageNavigation | null {
  return useContext(PageNavigationContext);
}

export function PageNavigationProvider({
  value,
  children,
}: {
  value: PageNavigation;
  children: ReactNode;
}) {
  return <PageNavigationContext.Provider value={value}>{children}</PageNavigationContext.Provider>;
}

/** Moves the focus to an element that is not focusable by itself, until it is left. */
function focusOn(node: HTMLElement): void {
  if (!node.hasAttribute('tabindex')) {
    node.setAttribute('tabindex', '-1');
    node.addEventListener('blur', () => node.removeAttribute('tabindex'), { once: true });
  }
  node.focus({ preventScroll: true });
}

/** Brings an anchor into sight and the focus there; false while it is not shown. */
function reach(anchor: string): boolean {
  const node = document.getElementById(anchor);
  if (node === null) return false;
  node.scrollIntoView({ block: 'start' });
  focusOn(node);
  return true;
}

/**
 * After a tab is opened without an anchor: where the page was scrolled past
 * the tabs, the new view starts right under them, as its own page would.
 */
function reachViewStart(): void {
  const tabs = document.querySelector('[data-view-tabs]');
  const start = tabs?.nextElementSibling;
  if (tabs === null || tabs === undefined || start === null || start === undefined) return;
  const under = tabs.getBoundingClientRect().bottom;
  const top = start.getBoundingClientRect().top;
  if (top < under) window.scrollBy(0, top - under);
}

/**
 * The view shown and the way to the others. `addressed`: on the page's host,
 * where each view has its address and the browser's back and forward lead
 * between them.
 */
export function usePageViews(
  views: readonly PageView[],
  initial: PageView,
  addressed: boolean,
): PageNavigation {
  const [view, setView] = useState<PageView>(views.includes(initial) ? initial : 'start');
  /** Where to go once the view is shown: an anchor, or the start of the view. */
  const pending = useRef<{ anchor?: string } | null>(null);

  const go = useCallback(
    (next: PageView, anchor?: string) => {
      const target = views.includes(next) ? next : 'start';
      if (addressed) {
        const url = `${viewPath(target)}${anchor === undefined ? '' : `#${anchor}`}`;
        if (`${window.location.pathname}${window.location.hash}` !== url) {
          window.history.pushState(null, '', url);
        }
      }
      if (target === view) {
        if (anchor !== undefined) reach(anchor);
        return;
      }
      pending.current = anchor === undefined ? {} : { anchor };
      setView(target);
    },
    [views, addressed, view],
  );

  useEffect(() => {
    const target = pending.current;
    pending.current = null;
    if (target === null) return;
    if (target.anchor === undefined) reachViewStart();
    else reach(target.anchor);
  }, [view]);

  // Back and forward between the views.
  useEffect(() => {
    if (!addressed) return;
    const moved = () => {
      const shown = viewOfPath(window.location.pathname);
      if (shown === null) return;
      setView(views.includes(shown) ? shown : 'start');
    };
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, [addressed, views]);

  // A link from before the views (a post e-mail, the library) names a post
  // or the shop on the root: the view that shows it now, at the same anchor.
  useEffect(() => {
    if (!addressed || viewOfPath(window.location.pathname) !== 'start') return;
    const moved = viewOfAnchor(window.location.hash, views);
    if (moved !== null) window.location.replace(`${viewPath(moved)}${window.location.hash}`);
  }, [addressed, views]);

  const href = useCallback(
    (target: PageView, anchor?: string) => {
      const hash = anchor === undefined ? '' : `#${anchor}`;
      // In «Als Fan ansehen» the address stays that of «Mein Bereich».
      return addressed ? `${viewPath(target)}${hash}` : hash === '' ? '#' : hash;
    },
    [addressed],
  );

  return useMemo(() => ({ view, views, href, go }), [view, views, href, go]);
}

/** A plain click: one with a modifier key opens the address elsewhere, as links do. */
function plainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** A link to a view of the page, shown in place. */
export function ViewLink({
  view,
  anchor,
  className,
  children,
}: {
  view: PageView;
  anchor?: string;
  className?: string | undefined;
  children: ReactNode;
}) {
  const navigation = usePageNavigation();
  if (navigation === null) {
    return (
      <a className={className} href={anchor === undefined ? '#' : `#${anchor}`}>
        {children}
      </a>
    );
  }
  return (
    <a
      className={className}
      href={navigation.href(view, anchor)}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        navigation.go(view, anchor);
      }}
    >
      {children}
    </a>
  );
}

/** A link to a section: where it stands in the view shown, else in the view that shows it. */
export function SectionLink({
  section,
  className,
  children,
}: {
  section: PageSection;
  className?: string | undefined;
  children: ReactNode;
}) {
  const navigation = usePageNavigation();
  const anchor = sectionAnchor(section);
  const view =
    navigation === null ? 'start' : viewShowing(section, navigation.view, navigation.views);
  return (
    <ViewLink view={view} anchor={anchor} className={className}>
      {children}
    </ViewLink>
  );
}

/** «Start» and the tabs of the page (images 2 and 3 of 17.12.2026); none with «Start» alone. */
export function ViewTabs() {
  const t = useTranslations('page');
  const navigation = usePageNavigation();
  if (navigation === null || navigation.views.length < 2) return null;
  return (
    <nav className={styles.tabs} aria-label={t('views.label')} data-view-tabs="">
      {navigation.views.map((view) => (
        <a
          key={view}
          href={navigation.href(view)}
          aria-current={view === navigation.view ? 'page' : undefined}
          onClick={(event) => {
            if (!plainClick(event)) return;
            event.preventDefault();
            navigation.go(view);
          }}
        >
          {view === 'start' ? t('views.start') : t(`sections.${view}`)}
        </a>
      ))}
    </nav>
  );
}
