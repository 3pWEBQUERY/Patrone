'use client';

import { Icon } from '@aera/ui';
import type { Locale } from '@aera/i18n/locale';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { callApi } from '../../auth/api';
import {
  BELL_EVERY_MS,
  BELL_PATH,
  BELL_READ_PATH,
  badgeText,
  bellHref,
  markedRead,
  mentionAuthor,
  type BellItem,
  type BellView,
  type Platform,
} from './model';
import styles from './Bell.module.css';

/**
 * The bell in Aera's bars (F-96 point 2, F-97): how many things are new,
 * and the list of them, newest first. It asks when the page loads, when the
 * window comes back into focus and every minute while it is shown; a row
 * opened is read, and «Alle als gelesen markieren» reads them all.
 *
 * `tone` follows the bar: `dark` on the studio's ink bar, `light` elsewhere;
 * the icon takes the bar's colour either way.
 */
export function Bell({
  csrfToken,
  platform,
  tone = 'light',
}: {
  csrfToken: string;
  platform: Platform;
  tone?: 'dark' | 'light';
}) {
  const t = useTranslations('bell');
  const format = useFormatter();
  const locale = useLocale() as Locale;
  const [view, setView] = useState<BellView | null>(null);
  // When the list was asked for: the times read «vor 5 Minuten» from there.
  const [askedAt, setAskedAt] = useState(() => new Date(0));
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const titleId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const asking = useRef<AbortController | null>(null);

  // The state changes once the answer is in, never while the effect runs.
  const load = useCallback(() => {
    asking.current?.abort();
    const controller = new AbortController();
    asking.current = controller;
    return callApi<BellView>(BELL_PATH, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setView(result.data);
        setAskedAt(new Date());
        setFailed(false);
      } else {
        setFailed(true);
      }
    });
  }, []);

  useEffect(() => {
    void load();
    const again = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(again, BELL_EVERY_MS);
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
      asking.current?.abort();
    };
  }, [load]);

  // Escape and a click outside close the list; the focus goes back to the bell.
  useEffect(() => {
    if (!open) return;
    const close = (focus: boolean) => {
      setOpen(false);
      if (focus) button.current?.focus();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true);
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const markRead = async (ids: readonly string[] | 'all') => {
    if (view !== null) setView(markedRead(view, ids));
    const result = await callApi(BELL_READ_PATH, {
      method: 'POST',
      csrfToken,
      body: ids === 'all' ? { all: true } : { ids },
    });
    // What the server holds wins; a failed call shows the rows unread again.
    if (!result.ok) void load();
  };

  const follow = async (event: MouseEvent<HTMLAnchorElement>, item: BellItem) => {
    if (item.read || event.defaultPrevented) return;
    // A new tab or window keeps the bell open: mark it and let the browser go.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
      void markRead([item.id]);
      return;
    }
    event.preventDefault();
    const href = event.currentTarget.href;
    await markRead([item.id]);
    window.location.assign(href);
  };

  const unread = view?.unread ?? 0;
  const badge = badgeText(unread);
  const label = badge === null ? t('label') : t('labelUnread', { count: badge });

  const textOf = (item: BellItem): string => {
    const title = item.topic?.title ?? null;
    switch (item.kind) {
      case 'forum_reply': {
        const count = item.newReplies ?? 0;
        return title === null ? t('repliesUntitled', { count }) : t('replies', { count, title });
      }
      case 'forum_mention': {
        const author = mentionAuthor(item) ?? t('someone');
        if (item.mention?.team === true) {
          return title === null
            ? t('mentionTeamUntitled', { author, page: item.page.name })
            : t('mentionTeam', { author, page: item.page.name, title });
        }
        return title === null
          ? t('mentionYouUntitled', { author })
          : t('mentionYou', { author, title });
      }
      case 'new_post':
        return t('newPost', { title: item.post?.title ?? '' });
      case 'broadcast':
        return t('broadcast', { page: item.page.name });
      case 'inbox_answer':
        return t('inboxAnswer', { page: item.page.name });
      case 'channel_mention': {
        const author = mentionAuthor(item) ?? t('someone');
        const channel = item.channel?.name ?? '';
        return item.mention?.team === true
          ? t('channelMentionTeam', { author, page: item.page.name, channel })
          : t('channelMentionYou', { author, channel });
      }
      case 'channel_reply':
        return t('channelReply', { channel: item.channel?.name ?? '' });
    }
  };

  return (
    <div className={styles.bell} data-tone={tone}>
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((value) => !value);
          if (!open) void load();
        }}
      >
        <Icon name="bell" />
        {badge !== null && (
          <span className={styles.badge} aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      <div
        ref={panel}
        id={panelId}
        className={styles.panel}
        role="region"
        aria-labelledby={titleId}
        hidden={!open}
      >
        <div className={styles.head}>
          <h2 id={titleId}>{t('title')}</h2>
          {unread > 0 && (
            <button type="button" className={styles.markAll} onClick={() => void markRead('all')}>
              {t('markAll')}
            </button>
          )}
        </div>
        {failed && view === null ? (
          <div className={styles.empty} role="alert">
            <p>{t('error')}</p>
            <button type="button" className={styles.markAll} onClick={() => void load()}>
              {t('retry')}
            </button>
          </div>
        ) : view !== null && view.items.length === 0 ? (
          <div className={styles.empty}>
            <p>
              <b>{t('empty')}</b>
            </p>
            <p>{t('emptyHint')}</p>
          </div>
        ) : (
          <ul className={styles.list}>
            {(view?.items ?? []).map((item) => (
              <li key={item.id} data-read={item.read}>
                <a
                  href={bellHref(item, platform, locale)}
                  onClick={(event) => void follow(event, item)}
                  onAuxClick={(event) => void follow(event, item)}
                >
                  <span className={styles.text}>{textOf(item)}</span>
                  <span className={styles.meta}>
                    {item.page.name} ·{' '}
                    <time dateTime={item.at}>
                      {format.relativeTime(new Date(item.at), askedAt)}
                    </time>
                  </span>
                  {!item.read && <span className={styles.dot}>{t('unread')}</span>}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
