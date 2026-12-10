import { useId, type ReactNode } from 'react';
import styles from './Card.module.css';

export interface CardProps {
  title: ReactNode;
  /** Short explanation under the title. */
  sub?: ReactNode;
  /** Action on the right of the head, e.g. a small line button. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
}

/** Studio card: a titled section with the asymmetric corner. */
export function Card({ title, sub, action, children, className }: CardProps) {
  const titleId = useId();
  return (
    <section
      className={[styles.card, className].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
    >
      <div className={styles.head}>
        <div>
          <h2 id={titleId}>{title}</h2>
          {sub !== undefined && <p className={styles.sub}>{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
