import type { ReactNode } from 'react';
import styles from './ProgressSegments.module.css';

export type SegmentState = 'current' | 'done' | 'reachable' | 'open';

export interface ProgressStep<Id extends string> {
  id: Id;
  label: string;
}

export interface ProgressSegmentsProps<Id extends string> {
  /** Accessible name of the navigation, e.g. «Fortschritt». */
  navLabel: string;
  steps: readonly ProgressStep<Id>[];
  /** Index of the current step, or -1 before the first, between steps and after the last. */
  current: number;
  /** Highest segment shown as filled; defaults to the current one. */
  filled?: number;
  /** Highest index the person has reached; -1 if no step can be revisited. */
  reached: number;
  /** Left text above the bar, e.g. «Schritt 2 von 5». */
  statusText: ReactNode;
  /** Right text above the bar, e.g. the step name. */
  nameText?: ReactNode;
  /** Accessible name of one segment, e.g. «Schritt 2: Profil, erledigt». */
  describe: (step: ProgressStep<Id>, index: number, state: SegmentState) => string;
  onSelect: (id: Id) => void;
}

export function segmentState(
  index: number,
  current: number,
  reached: number,
  filled: number = current,
): SegmentState {
  if (index === current) return 'current';
  if (index <= filled) return 'done';
  return index <= reached ? 'reachable' : 'open';
}

/** Onboarding progress: five segments, reached steps can be revisited. */
export function ProgressSegments<Id extends string>({
  navLabel,
  steps,
  current,
  filled = current,
  reached,
  statusText,
  nameText,
  describe,
  onSelect,
}: ProgressSegmentsProps<Id>) {
  return (
    <nav className={styles.progress} aria-label={navLabel}>
      <p className={styles.label}>
        <span>{statusText}</span>
        <span>{nameText}</span>
      </p>
      <ol
        className={styles.segments}
        style={{ gridTemplateColumns: `repeat(${steps.length}, 1fr)` }}
      >
        {steps.map((step, index) => {
          const state = segmentState(index, current, reached, filled);
          return (
            <li key={step.id}>
              <button
                type="button"
                className={index <= filled ? styles.filled : undefined}
                disabled={state === 'current' || index > reached}
                aria-current={state === 'current' ? 'step' : undefined}
                aria-label={describe(step, index, state)}
                onClick={() => onSelect(step.id)}
              />
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
