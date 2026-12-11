import type { HTMLAttributes, ReactNode, Ref } from 'react';
import styles from './Display.module.css';

export interface DisplayProps extends HTMLAttributes<HTMLHeadingElement> {
  as?: 'h1' | 'h2' | 'h3' | 'p';
  /** First line in Instrument Sans (narrow). */
  children: ReactNode;
  /** Optional second line, set in Instrument Serif italic. */
  second?: ReactNode;
  /** The heading, e.g. to move focus to it when the page's state changes. */
  ref?: Ref<HTMLHeadingElement>;
}

/** The large title of the prototypes: narrow sans, second line in serif italic. */
export function Display({ as: Tag = 'h1', children, second, className, ...rest }: DisplayProps) {
  return (
    <Tag className={[styles.display, className].filter(Boolean).join(' ')} {...rest}>
      <span className={styles.line}>{children}</span>
      {second !== undefined && (
        <>
          {' '}
          <em className={styles.line}>{second}</em>
        </>
      )}
    </Tag>
  );
}
