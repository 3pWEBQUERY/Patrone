import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProgressSegments, segmentState, type SegmentState } from './ProgressSegments';

const steps = [
  { id: 'type', label: 'Was du machst' },
  { id: 'profile', label: 'Profil' },
  { id: 'offer', label: 'Angebot' },
  { id: 'look', label: 'Aussehen' },
  { id: 'address', label: 'Adresse' },
] as const;

const suffix: Record<SegmentState, string> = {
  current: ', aktuell',
  done: ', erledigt',
  reachable: '',
  open: ', noch offen',
};

function renderProgress(current: number, reached: number, onSelect = vi.fn()) {
  render(
    <ProgressSegments
      navLabel="Fortschritt"
      steps={steps}
      current={current}
      reached={reached}
      statusText={`Schritt ${current + 1} von 5`}
      nameText={steps[current]?.label}
      describe={(step, index, state) => `Schritt ${index + 1}: ${step.label}${suffix[state]}`}
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

describe('segmentState', () => {
  it('derives the state of each segment', () => {
    expect(segmentState(1, 1, 3)).toBe('current');
    expect(segmentState(0, 1, 3)).toBe('done');
    expect(segmentState(3, 1, 3)).toBe('reachable');
    expect(segmentState(4, 1, 3)).toBe('open');
  });

  it('marks segments as done between steps, e.g. on the consent after step 1', () => {
    expect(segmentState(0, -1, 2, 0)).toBe('done');
    expect(segmentState(1, -1, 2, 0)).toBe('reachable');
    expect(segmentState(4, -1, 4, 4)).toBe('done');
  });
});

describe('ProgressSegments', () => {
  it('labels the navigation and the current step', () => {
    renderProgress(1, 3);
    const nav = screen.getByRole('navigation', { name: 'Fortschritt' });
    expect(nav).toHaveTextContent('Schritt 2 von 5');
    expect(nav).toHaveTextContent('Profil');
    const current = screen.getByRole('button', { name: 'Schritt 2: Profil, aktuell' });
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(current).toBeDisabled();
  });

  it('fills done and current segments and blocks unreached ones', () => {
    renderProgress(1, 3);
    const done = screen.getByRole('button', { name: 'Schritt 1: Was du machst, erledigt' });
    const reachable = screen.getByRole('button', { name: 'Schritt 4: Aussehen' });
    const open = screen.getByRole('button', { name: 'Schritt 5: Adresse, noch offen' });
    expect(done).toHaveClass('filled');
    expect(done).toBeEnabled();
    expect(screen.getByRole('button', { name: /Schritt 2/ })).toHaveClass('filled');
    expect(reachable).not.toHaveClass('filled');
    expect(reachable).toBeEnabled();
    expect(open).toBeDisabled();
  });

  it('jumps to a reached step', async () => {
    const onSelect = renderProgress(2, 3);
    await userEvent.click(screen.getByRole('button', { name: /Schritt 1/ }));
    await userEvent.click(screen.getByRole('button', { name: /Schritt 4/ }));
    await userEvent.click(screen.getByRole('button', { name: /Schritt 5/ }));
    expect(onSelect.mock.calls).toEqual([['type'], ['look']]);
  });

  it('blocks every segment when nothing can be revisited', () => {
    renderProgress(-1, -1);
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled();
      expect(button).not.toHaveClass('filled');
    }
  });
});
