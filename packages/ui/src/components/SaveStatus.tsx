import { TextButton } from './Button';
import { Icon } from './Icon';
import { Spinner } from './Spinner';
import styles from './SaveStatus.module.css';

/**
 * idle: nothing to say; saving: a request runs; saved: it went through;
 * error: it failed and is tried again by itself; failed: it failed for good
 * until the person tries again (F-32).
 */
export type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'failed';

export interface SaveStatusProps {
  state: SaveState;
  labels: { saving: string; saved: string; error: string; failed?: string };
  /** The button shown once saving failed for good, e.g. «Erneut versuchen». */
  retry?: { label: string; onClick: () => void };
}

/**
 * «Gespeichert» next to the wordmark. Fades in after each save; announces the
 * state politely to screen readers.
 */
export function SaveStatus({ state, labels, retry }: SaveStatusProps) {
  const text =
    state === 'idle' ? '' : state === 'failed' ? (labels.failed ?? labels.error) : labels[state];
  const bad = state === 'error' || state === 'failed';
  return (
    <div className={styles.box} data-save-state={state}>
      <p
        role="status"
        className={[styles.saved, state !== 'idle' && styles.on, bad && styles.error]
          .filter(Boolean)
          .join(' ')}
      >
        {state === 'saving' && <Spinner />}
        {state === 'saved' && <Icon name="tick" />}
        <span>{text}</span>
      </p>
      {state === 'failed' && retry !== undefined && (
        <TextButton className={styles.retry} onClick={retry.onClick}>
          {retry.label}
        </TextButton>
      )}
    </div>
  );
}
