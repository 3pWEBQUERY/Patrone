import styles from './Spinner.module.css';

export interface SpinnerProps {
  /** Text for screen readers; omit when the surrounding text already says it. */
  label?: string;
}

/** Small circular loading indicator (13 px) from the prototypes. */
export function Spinner({ label }: SpinnerProps) {
  return label ? (
    <span role="status" className={styles.wrap}>
      <i className={styles.spin} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  ) : (
    <i className={styles.spin} aria-hidden="true" />
  );
}
