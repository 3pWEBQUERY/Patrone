'use client';

import { Display, Icon } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useEffectEvent, type ReactNode, type RefObject } from 'react';
import styles from '../Onboarding.module.css';

/** The large two-line title of a step; the flow focuses it when the step opens. */
export function StepTitle({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <Display tabIndex={-1} second={second}>
      {first}
    </Display>
  );
}

/** The navigation at the bottom of a step; it stays in reach on long steps. */
export function Dock({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  const t = useTranslations('common');
  return (
    <div className={`${styles.actions} ${styles.dock}`}>
      {onBack !== undefined && (
        <button className={styles.back} type="button" onClick={onBack}>
          <Icon name="left" />
          {t('back')}
        </button>
      )}
      <span className={styles.spacer} />
      {children}
    </div>
  );
}

/** Errors that are not about a field: the texts of the sign-in pages (section 3). */
export function useGeneralError(): (code: string) => string {
  const t = useTranslations('auth.errors');
  // Stable while the language stays: callers list it among an effect's dependencies.
  return useCallback(
    (code: string) => {
      if (code === 'network') return t('network');
      if (code === 'rate_limited') return t('rate_limited');
      if (code === 'switched_off') return t('switched_off');
      if (code === 'locked') return t('locked');
      return t('unknown');
    },
    [t],
  );
}

/** Error of a save that did not go on, shown below the step's fields. */
export function SaveProblem({ code }: { code: string | null }) {
  const general = useGeneralError();
  if (code === null) return null;
  return (
    <p className={styles.errorBlock} role="alert">
      {general(code)}
    </p>
  );
}

/** What was typed into a field before the page was ready, if it is not what the step holds. */
export function typedEarly(field: RefObject<HTMLInputElement | null>, held: string): string | null {
  const typed = field.current?.value;
  return typed === undefined || typed === held ? null : typed;
}

/**
 * Runs once the step is ready, to take over what was typed before: the
 * browser shows it in the fields, but not every browser lets React replay
 * the typing (WebKit does not), so the step would not know about it.
 */
export function useEarlyInput(takeOver: () => void) {
  const run = useEffectEvent(takeOver);
  useEffect(() => run(), []);
}
