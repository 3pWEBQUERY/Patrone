import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from 'react';
import styles from './TextField.module.css';

interface FieldFrameProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Error text; when set the control is marked invalid and describes itself by it. */
  error?: ReactNode;
  /** large = onboarding (54 px), medium = dialogs and studio (52 px). */
  size?: 'medium' | 'large';
  className?: string | undefined;
}

function describedBy(...ids: (string | false | undefined)[]): string | undefined {
  const list = ids.filter(Boolean).join(' ');
  return list === '' ? undefined : list;
}

export type TextFieldProps = FieldFrameProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & {
    /** Fixed text inside the field before the value, e.g. «CHF». */
    prefix?: string;
    /** Text after the field on the same line, e.g. «im Monat» (template: price-row). */
    suffix?: ReactNode;
    /** The input element, e.g. to focus it after a failed check. */
    ref?: Ref<HTMLInputElement>;
  };

/** Labelled text input with hint and error text, as in the prototypes. */
export function TextField({
  label,
  hint,
  error,
  size = 'medium',
  prefix,
  suffix,
  className,
  id,
  ...inputProps
}: TextFieldProps) {
  const autoId = useId();
  const inputId = id ?? `${autoId}-input`;
  const hintId = `${autoId}-hint`;
  const errorId = `${autoId}-error`;
  const suffixId = `${autoId}-suffix`;
  const hasError = error !== undefined && error !== null && error !== false;

  const input = (
    <input
      id={inputId}
      className={[styles.input, styles[size]].join(' ')}
      aria-invalid={hasError || undefined}
      aria-describedby={describedBy(
        suffix !== undefined && suffixId,
        hasError && errorId,
        hint !== undefined && hintId,
      )}
      {...inputProps}
    />
  );

  const control =
    prefix === undefined ? (
      input
    ) : (
      <div className={styles.affix}>
        <span aria-hidden="true">{prefix}</span>
        {input}
      </div>
    );

  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      <label htmlFor={inputId} className={styles.label}>
        {label}
      </label>
      {suffix === undefined ? (
        control
      ) : (
        <div className={styles.row}>
          {control}
          <span id={suffixId}>{suffix}</span>
        </div>
      )}
      {hasError && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
    </div>
  );
}

export type TextAreaFieldProps = FieldFrameProps &
  TextareaHTMLAttributes<HTMLTextAreaElement> & {
    /** The textarea, e.g. to focus it after a failed check or an insert. */
    ref?: Ref<HTMLTextAreaElement>;
  };

/** Multi-line variant of TextField. */
export function TextAreaField({
  label,
  hint,
  error,
  size = 'medium',
  className,
  id,
  ...areaProps
}: TextAreaFieldProps) {
  const autoId = useId();
  const areaId = id ?? `${autoId}-input`;
  const hintId = `${autoId}-hint`;
  const errorId = `${autoId}-error`;
  const hasError = error !== undefined && error !== null && error !== false;

  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      <label htmlFor={areaId} className={styles.label}>
        {label}
      </label>
      <textarea
        id={areaId}
        className={[styles.input, styles.textarea, styles[size]].join(' ')}
        aria-invalid={hasError || undefined}
        aria-describedby={describedBy(hasError && errorId, hint !== undefined && hintId)}
        {...areaProps}
      />
      {hasError && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
    </div>
  );
}
