import { useId, type ReactNode } from 'react';
import styles from './ChipGroup.module.css';

export interface ChipOption<V extends string> {
  value: V;
  label: ReactNode;
}

interface BaseProps<V extends string> {
  legend: ReactNode;
  /** Hide the legend visually but keep it for screen readers. */
  hideLegend?: boolean;
  options: readonly ChipOption<V>[];
  name?: string;
}

export type ChipGroupProps<V extends string> = BaseProps<V> &
  (
    | { multiple?: false; value: V; onChange: (value: V) => void }
    | { multiple: true; value: readonly V[]; onChange: (value: V[]) => void }
  );

/** Filter chips (studio lists): one choice or several. */
export function ChipGroup<V extends string>(props: ChipGroupProps<V>) {
  const autoName = useId();
  const name = props.name ?? autoName;
  return (
    <fieldset className={styles.group}>
      <legend className={props.hideLegend ? 'sr-only' : styles.legend}>{props.legend}</legend>
      <div className={styles.chips}>
        {props.options.map((option) => {
          const checked = props.multiple
            ? props.value.includes(option.value)
            : props.value === option.value;
          return (
            <label key={option.value}>
              <input
                type={props.multiple ? 'checkbox' : 'radio'}
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => {
                  if (props.multiple) {
                    props.onChange(
                      checked
                        ? props.value.filter((value) => value !== option.value)
                        : [...props.value, option.value],
                    );
                  } else {
                    props.onChange(option.value);
                  }
                }}
              />
              <span>{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
