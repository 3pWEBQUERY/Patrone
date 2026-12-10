import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChipGroup } from './ChipGroup';
import { ColorSwatches } from './ColorSwatches';
import { SegmentedControl } from './SegmentedControl';

const filters = [
  { value: 'all', label: 'Alle' },
  { value: 'active', label: 'Aktiv' },
  { value: 'cancelled', label: 'Gekündigt' },
] as const;
type Filter = (typeof filters)[number]['value'];

describe('ChipGroup', () => {
  it('chooses one option as a radio group', async () => {
    function Controlled() {
      const [value, setValue] = useState<Filter>('all');
      return <ChipGroup legend="Status" options={filters} value={value} onChange={setValue} />;
    }
    render(<Controlled />);
    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Alle' })).toBeChecked();
    await userEvent.click(screen.getByText('Gekündigt'));
    expect(screen.getByRole('radio', { name: 'Gekündigt' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Alle' })).not.toBeChecked();
  });

  it('chooses several options as checkboxes', async () => {
    const onChange = vi.fn();
    function Controlled() {
      const [value, setValue] = useState<Filter[]>(['active']);
      return (
        <ChipGroup
          legend="Status"
          hideLegend
          multiple
          options={filters}
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Controlled />);
    expect(screen.getByText('Status')).toHaveClass('sr-only');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Gekündigt' }));
    expect(onChange).toHaveBeenLastCalledWith(['active', 'cancelled']);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Aktiv' }));
    expect(onChange).toHaveBeenLastCalledWith(['cancelled']);
    expect(screen.getByRole('checkbox', { name: 'Aktiv' })).not.toBeChecked();
  });
});

describe('SegmentedControl', () => {
  const intervals = [
    { value: 'month', label: 'Monatlich' },
    { value: 'year', label: 'Jährlich' },
  ] as const;

  it('moves the marker to the chosen option', async () => {
    function Controlled() {
      const [value, setValue] = useState<'month' | 'year'>('month');
      return (
        <SegmentedControl
          legend="Abrechnung"
          options={intervals}
          value={value}
          onChange={setValue}
        />
      );
    }
    const { container } = render(<Controlled />);
    const group = screen.getByRole('group', { name: 'Abrechnung' });
    expect(group.style.getPropertyValue('--count')).toBe('2');
    expect(group.style.getPropertyValue('--index')).toBe('0');
    await userEvent.click(screen.getByText('Jährlich'));
    expect(screen.getByRole('radio', { name: 'Jährlich' })).toBeChecked();
    expect(group.style.getPropertyValue('--index')).toBe('1');
    expect(container.querySelectorAll('input[type=radio]')).toHaveLength(2);
  });

  it('works with the arrow keys', async () => {
    function Controlled() {
      const [value, setValue] = useState<'month' | 'year'>('month');
      return (
        <SegmentedControl
          legend="Abrechnung"
          options={intervals}
          value={value}
          onChange={setValue}
        />
      );
    }
    render(<Controlled />);
    screen.getByRole('radio', { name: 'Monatlich' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Jährlich' })).toBeChecked();
  });
});

describe('ColorSwatches', () => {
  const colors = [
    { hex: '#ffb38c', name: 'Pfirsich' },
    { hex: '#cddbe7', name: 'Himmel' },
  ];

  function Controlled({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return (
      <ColorSwatches
        legend="Farbe"
        colors={colors}
        value={value}
        onChange={setValue}
        customLabel="Eigene Farbe wählen"
        describeCustom={(hex) => `Eigene Farbe ${hex}`}
      />
    );
  }

  it('names each preset and shows the chosen name', async () => {
    render(<Controlled initial="#ffb38c" />);
    expect(screen.getByRole('radio', { name: 'Pfirsich' })).toBeChecked();
    expect(screen.getByText('Pfirsich', { selector: 'p' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Himmel' }));
    expect(screen.getByRole('radio', { name: 'Himmel' })).toBeChecked();
    expect(screen.getByText('Himmel', { selector: 'p' })).toBeInTheDocument();
  });

  it('describes an own colour', () => {
    render(<Controlled initial="#123456" />);
    expect(screen.getByText('Eigene Farbe #123456')).toBeInTheDocument();
    expect(screen.getByLabelText('Eigene Farbe wählen')).toHaveValue('#123456');
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
  });

  it('normalises the case of the value', () => {
    render(<Controlled initial="#FFB38C" />);
    expect(screen.getByRole('radio', { name: 'Pfirsich' })).toBeChecked();
  });

  it('can leave out the own colour', () => {
    render(
      <ColorSwatches legend="Farbe" colors={colors} value="#ffb38c" onChange={() => undefined} />,
    );
    expect(screen.queryByLabelText('Eigene Farbe wählen')).toBeNull();
  });
});
