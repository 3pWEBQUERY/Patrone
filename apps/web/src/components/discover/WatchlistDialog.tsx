'use client';

import { Icon } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import { cx, useShell } from '../home/Shell';
import { cardPicture, type DiscoverCard, type WatchlistView } from './model';
import styles from '../home/Home.module.css';

/**
 * «Merkliste» (F-29): with an account the server's list, without one the
 * creators kept on this device. Pages that left the feed drop out of it.
 */
export function WatchlistDialog() {
  const t = useTranslations('home.watchlist');
  const shell = useShell();
  const { learnSaved, keepDeviceList, session } = shell;
  const kept = useRef(shell.deviceList);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [cards, setCards] = useState<readonly DiscoverCard[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const ids = kept.current;
    async function load() {
      if (session.signedIn) {
        const result = await callApi<WatchlistView>('/v1/me/watchlist', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!result.ok) return setFailed(true);
        const shown = result.data.cards.map((card) => card.creatorId);
        learnSaved(shown, shown);
        return setCards(result.data.cards);
      }
      if (ids.length === 0) return setCards([]);
      const result = await callApi<WatchlistView>(
        `/v1/discover/cards?ids=${ids.map(encodeURIComponent).join(',')}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (!result.ok) return setFailed(true);
      const listed = new Set(result.data.cards.map((card) => card.creatorId));
      if (listed.size !== ids.length) keepDeviceList(ids.filter((id) => listed.has(id)));
      setCards(result.data.cards);
    }
    void load();
    return () => controller.abort();
  }, [session.signedIn, learnSaved, keepDeviceList]);

  const rows = (cards ?? []).filter((card) => shell.isSaved(card.creatorId));

  async function remove(card: DiscoverCard) {
    const done = await shell.toggleSave(card, false);
    if (!done) return;
    // Focus stays in the list: on the next row's button, else on the heading.
    requestAnimationFrame(() => {
      const next = list.current?.querySelector<HTMLButtonElement>('[data-remove]');
      (next ?? heading.current)?.focus();
    });
  }

  return (
    <div className={styles.modalBody}>
      <h2 id={shell.dialogTitleId} ref={heading} tabIndex={-1}>
        {t('title')}
      </h2>
      {failed && (
        <p className={styles.note} role="alert">
          {t('failed')}
        </p>
      )}
      {cards !== null && rows.length === 0 && (
        <>
          <p>{t('empty')}</p>
          <button
            type="button"
            className={cx(styles.pill, styles.black)}
            onClick={shell.focusSearch}
          >
            {t('discover')}
          </button>
        </>
      )}
      {rows.length > 0 && (
        <div ref={list}>
          {rows.map((card) => {
            const picture = cardPicture(card);
            return (
              <div key={card.creatorId} className={styles.savedRow}>
                {picture === null ? (
                  <span className={styles.savedThumb} />
                ) : (
                  <img src={picture.src} srcSet={picture.srcSet} sizes="55px" alt="" />
                )}
                <button type="button" onClick={() => shell.open({ kind: 'profile', card })}>
                  {card.name}
                </button>
                <button
                  type="button"
                  data-remove=""
                  aria-label={t('remove', { name: card.name })}
                  onClick={() => void remove(card)}
                >
                  <Icon name="cross" className={styles.icon} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {!session.signedIn && <p className={styles.note}>{t('device')}</p>}
    </div>
  );
}
