'use client';

import { Button } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import styles from './CopyKey.module.css';

/** How long «Kopiert» stays after copying. */
const COPIED_MS = 2_000;

/**
 * A bought product's licence key, or a short link (F-48): shown in full,
 * selectable by hand, and copied with one button where the browser offers
 * the clipboard.
 */
export function CopyKey({
  value,
  label,
  className,
}: {
  value: string;
  /** The button's text; «Schlüssel kopieren» by default. */
  label?: string | undefined;
  className?: string | undefined;
}) {
  const t = useTranslations('checkout.dialog');
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Without the clipboard the key stays on screen, to select by hand.
      return;
    }
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  }

  return (
    <p className={[styles.key, className].filter(Boolean).join(' ')}>
      <code>{value}</code>
      <Button variant="line" size="small" icon="copy" onClick={() => void copy()}>
        {label ?? t('copyKey')}
      </Button>
      <span className={styles.copied} role="status">
        {copied ? t('copied') : ''}
      </span>
    </p>
  );
}
