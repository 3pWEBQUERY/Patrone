import type { HTMLAttributes } from 'react';
import styles from './Wordmark.module.css';

export interface BarsProps extends HTMLAttributes<HTMLSpanElement> {
  /** Plays the short beat animation (e.g. after publishing). */
  beat?: boolean;
}

/** The four slanted bars of the Aera mark. Decorative. */
export function Bars({ className, beat = false, ...rest }: BarsProps) {
  return (
    <span
      aria-hidden="true"
      className={[styles.bars, beat && styles.beat, className].filter(Boolean).join(' ')}
      {...rest}
    >
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export interface WordmarkProps extends HTMLAttributes<HTMLSpanElement> {
  /** Font size in pixels; the bars scale with it. */
  size?: number;
  beat?: boolean;
}

/** «aera» with the four bars. The visible text is the accessible name. */
export function Wordmark({ size, beat = false, className, style, ...rest }: WordmarkProps) {
  return (
    <span
      className={[styles.wordmark, className].filter(Boolean).join(' ')}
      style={size === undefined ? style : { ...style, fontSize: size }}
      {...rest}
    >
      <Bars beat={beat} />
      aera
    </span>
  );
}
