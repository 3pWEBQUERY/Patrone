import { useId, type CSSProperties, type ReactNode } from 'react';
import styles from './SegmentedControl.module.css';

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
}

export interface SegmentedControlProps<V extends string> {
  legend: ReactNode;
  options: readonly SegmentOption<V>[];
  value: V;
  onChange: (value: V) => void;
  name?: string;
}

/** Two or more mutually exclusive options with a sliding marker (onboarding step 5). */
export function SegmentedControl<V extends string>({
  legend,
  options,
  value,
  onChange,
  name,
}: SegmentedControlProps<V>) {
  const autoName = useId();
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const style = { '--count': options.length, '--index': index } as CSSProperties;
  return (
    <fieldset className={styles.seg} style={style}>
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name={name ?? autoName}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
