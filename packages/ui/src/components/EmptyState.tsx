import type { ReactNode } from 'react';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  title: ReactNode;
  children?: ReactNode;
  /** Usually one button that starts the first item. */
  action?: ReactNode;
}

/** Dashed box shown where a list has no entries yet. */
export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className={styles.empty}>
      <p>
        <b>{title}</b>
        {children}
      </p>
      {action}
    </div>
  );
}
