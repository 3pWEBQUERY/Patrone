import { Icon } from './Icon';
import { Spinner } from './Spinner';
import styles from './SaveStatus.module.css';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveStatusProps {
  state: SaveState;
  labels: { saving: string; saved: string; error: string };
}

/**
 * «Gespeichert» next to the wordmark. Fades in after each save; announces the
 * state politely to screen readers.
 */
export function SaveStatus({ state, labels }: SaveStatusProps) {
  const text = state === 'idle' ? '' : labels[state];
  return (
    <p
      role="status"
      className={[styles.saved, state !== 'idle' && styles.on, state === 'error' && styles.error]
        .filter(Boolean)
        .join(' ')}
    >
      {state === 'saving' && <Spinner />}
      {state === 'saved' && <Icon name="tick" />}
      <span>{text}</span>
    </p>
  );
}
