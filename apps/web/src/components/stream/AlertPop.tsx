'use client';

import type { StreamAlertShown } from '@aera/domain';
import { Bars } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { CSSProperties } from 'react';
import { priceText } from '../page/offers';
import { alertLines, type AlertLine } from './model';
import styles from './Stream.module.css';

/** The words of one line, in the page's language; a message stays text, never markup. */
export function useAlertWords(): (line: AlertLine) => string {
  const t = useTranslations('studio.live.pop');
  const locale = useLocale();
  return (line) => {
    switch (line.key) {
      case 'tip':
        return t('tip', {
          amount: priceText({ amount: line.amount, currency: line.currency }, locale),
        });
      case 'tipNamed':
        return t('tipNamed', {
          name: line.name,
          amount: priceText({ amount: line.amount, currency: line.currency }, locale),
        });
      case 'memberNamed':
      case 'purchaseNamed':
        return t(line.key, { name: line.name });
      case 'tier':
        return line.tier;
      case 'message':
        return t('message', { message: line.message });
      default:
        return t(line.key);
    }
  };
}

export interface PopLook {
  readonly paper: string;
  readonly ink: string;
  readonly accent: string;
  /** In place of the four bars; null for the bars. */
  readonly imageUrl: string | null;
}

/**
 * One alert as the template draws it (`.alert-pop`): the bars or the
 * creator's picture, a title and a small line, on the alert's paper.
 */
export function AlertPop({
  shown,
  test,
  showMessage,
  look,
  className,
}: {
  shown: StreamAlertShown;
  test: boolean;
  showMessage: boolean;
  look: PopLook;
  className?: string | undefined;
}) {
  const words = useAlertWords();
  const lines = alertLines(shown, { test, showMessage });
  const style = {
    '--alert-paper': look.paper,
    '--alert-ink': look.ink,
    '--alert-accent': look.accent,
  } as CSSProperties;
  return (
    <div className={[styles.pop, className].filter(Boolean).join(' ')} style={style}>
      {look.imageUrl === null ? (
        <Bars className={styles.popBars} />
      ) : (
        // The creator's own picture, a signed link of the page's media.
        <img className={styles.popImage} src={look.imageUrl} alt="" />
      )}
      <span>
        <b>{words(lines.title)}</b>
        {lines.text !== null && <small>{words(lines.text)}</small>}
      </span>
    </div>
  );
}
