import { useId, type CSSProperties, type ReactNode } from 'react';
import styles from './ColorSwatches.module.css';

export interface SwatchColor {
  /** Lower-case hex, e.g. #ffb38c. */
  hex: string;
  name: string;
}

export interface ColorSwatchesProps {
  legend: ReactNode;
  colors: readonly SwatchColor[];
  /** Current colour as lower-case hex. */
  value: string;
  onChange: (hex: string) => void;
  /** Accessible label of the custom colour picker, e.g. «Eigene Farbe wählen». */
  customLabel?: string;
  /** Text under the swatches for a colour that is not in the list. */
  describeCustom?: (hex: string) => string;
}

const HEX = /^#[0-9a-f]{6}$/;

/** Colour choice from the onboarding (step 4): presets plus an own colour. */
export function ColorSwatches({
  legend,
  colors,
  value,
  onChange,
  customLabel,
  describeCustom,
}: ColorSwatchesProps) {
  const name = useId();
  const current = value.toLowerCase();
  const preset = colors.find((color) => color.hex === current);
  const custom = preset === undefined && HEX.test(current);
  const caption = preset ? preset.name : custom && describeCustom ? describeCustom(current) : '';

  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{legend}</legend>
      <div className={styles.swatches}>
        {colors.map((color) => (
          <label
            key={color.hex}
            className={styles.swatch}
            style={{ '--c': color.hex } as CSSProperties}
          >
            <input
              type="radio"
              name={name}
              value={color.hex}
              aria-label={color.name}
              checked={color.hex === current}
              onChange={() => onChange(color.hex)}
            />
            <i />
          </label>
        ))}
        {customLabel !== undefined && (
          <label
            className={[styles.swatch, styles.custom, custom && styles.checked]
              .filter(Boolean)
              .join(' ')}
            style={custom ? ({ '--c': current } as CSSProperties) : undefined}
          >
            <input
              type="color"
              aria-label={customLabel}
              value={HEX.test(current) ? current : '#000000'}
              onChange={(event) => onChange(event.target.value.toLowerCase())}
            />
            <i />
          </label>
        )}
      </div>
      <p className={styles.caption} aria-live="polite">
        {caption}
      </p>
    </fieldset>
  );
}
