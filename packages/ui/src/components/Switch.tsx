import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import styles from './Switch.module.css';

export type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'>;

/** The bare on/off control (50 × 30). Needs a label via aria-label(ledby). */
export function Switch({ className, ...rest }: SwitchProps) {
  return (
    <span className={[styles.switch, className].filter(Boolean).join(' ')}>
      <input type="checkbox" role="switch" {...rest} />
      <i aria-hidden="true" />
    </span>
  );
}

export interface SwitchRowProps extends Omit<SwitchProps, 'children'> {
  label: ReactNode;
  description?: ReactNode;
  /** Small note next to the label, e.g. «Vorschlag für Streamer» or «Kommt später». */
  note?: ReactNode;
  noteTone?: 'suggestion' | 'later';
}

/** A list row with name, description and switch (onboarding step 3, studio). */
export function SwitchRow({
  label,
  description,
  note,
  noteTone = 'suggestion',
  disabled,
  ...switchProps
}: SwitchRowProps) {
  const id = useId();
  return (
    <label className={[styles.row, disabled && styles.offLimits].filter(Boolean).join(' ')}>
      <b id={`${id}-label`}>
        {label}
        {note !== undefined && (
          <span
            className={[styles.note, noteTone === 'later' && styles.later]
              .filter(Boolean)
              .join(' ')}
          >
            {note}
          </span>
        )}
      </b>
      {description !== undefined && <small id={`${id}-desc`}>{description}</small>}
      <Switch
        aria-labelledby={`${id}-label`}
        aria-describedby={description === undefined ? undefined : `${id}-desc`}
        disabled={disabled}
        {...switchProps}
      />
    </label>
  );
}

/** Groups switch rows with the hairline above the first row, as in onboarding step 3. */
export function SwitchList({ children }: { children: ReactNode }) {
  return <div className={styles.list}>{children}</div>;
}
