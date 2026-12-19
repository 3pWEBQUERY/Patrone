import type { ReactNode } from 'react';
import { Wordmark } from '@aera/ui';
import { LanguageSwitch } from '../LanguageSwitch';
import styles from './AuthShell.module.css';

export interface AuthShellProps {
  /** The dark stage on the right, as in the onboarding prototype. */
  stage?: ReactNode;
  /** Above the content, e.g. the onboarding progress. */
  progress?: ReactNode;
  /** Under the wordmark, e.g. the navigation of the person's own area. */
  nav?: ReactNode;
  /** `desk` is the studio's background, on which its cards stand out. */
  surface?: 'paper' | 'desk';
  /** Beside the language switch: the bell of a signed-in person (F-96). */
  bell?: ReactNode;
  children: ReactNode;
}

/**
 * The frame of the onboarding prototype: a panel with the wordmark and the
 * content, and on wide screens the stage beside it. Pages without a stage
 * keep the panel alone (F-06).
 */
export function AuthShell({
  stage,
  progress,
  nav,
  surface = 'paper',
  bell,
  children,
}: AuthShellProps) {
  const layout = stage === undefined ? styles.single : styles.shell;
  return (
    <div className={surface === 'desk' ? `${layout} ${styles.desk}` : layout}>
      <div className={styles.panel}>
        <header className={styles.top}>
          <Wordmark size={27} />
          {bell === undefined || bell === null ? (
            <LanguageSwitch />
          ) : (
            <div className={styles.tools}>
              {bell}
              <LanguageSwitch />
            </div>
          )}
        </header>
        {nav}
        {progress}
        <main id="main" className={styles.main}>
          {children}
        </main>
      </div>
      {stage}
    </div>
  );
}
