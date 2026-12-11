import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Switch, SwitchList, SwitchRow } from './Switch';
import { TextAreaField, TextField } from './TextField';

describe('TextField', () => {
  it('connects label and hint', () => {
    render(<TextField label="Name deiner Seite" hint="Du kannst ihn später ändern." />);
    const input = screen.getByLabelText('Name deiner Seite');
    expect(input).toHaveAccessibleDescription('Du kannst ihn später ändern.');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks errors and puts them first in the description', () => {
    render(<TextField label="E-Mail" hint="Für deine Anmeldung." error="Prüfe die Adresse." />);
    const input = screen.getByLabelText('E-Mail');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Prüfe die Adresse. Für deine Anmeldung.');
  });

  it('keeps the currency prefix out of the accessible name', () => {
    render(<TextField label="Preis pro Monat" prefix="CHF" inputMode="numeric" />);
    const input = screen.getByLabelText('Preis pro Monat');
    expect(screen.getByText('CHF')).toHaveAttribute('aria-hidden', 'true');
    expect(input).toHaveAttribute('inputmode', 'numeric');
  });

  it('puts a suffix on the line of the field and describes the field by it', () => {
    render(
      <TextField
        label="Preis"
        prefix="CHF"
        suffix="im Monat"
        error="Der kleinste Preis ist CHF 1."
      />,
    );
    expect(screen.getByLabelText('Preis')).toHaveAccessibleDescription(
      'im Monat Der kleinste Preis ist CHF 1.',
    );
  });

  it('accepts typing', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return (
        <TextField label="Titel" value={value} onChange={(event) => setValue(event.target.value)} />
      );
    }
    render(<Controlled />);
    await userEvent.type(screen.getByLabelText('Titel'), 'Hörclub');
    expect(screen.getByLabelText('Titel')).toHaveValue('Hörclub');
  });

  it('uses a given id', () => {
    render(<TextField label="Adresse" id="address" />);
    expect(screen.getByLabelText('Adresse')).toHaveAttribute('id', 'address');
  });
});

describe('TextAreaField', () => {
  it('works like the text field', () => {
    render(<TextAreaField label="Beschreibung" error="Zu lang." />);
    const area = screen.getByLabelText('Beschreibung');
    expect(area.tagName).toBe('TEXTAREA');
    expect(area).toHaveAttribute('aria-invalid', 'true');
    expect(area).toHaveAccessibleDescription('Zu lang.');
  });
});

describe('Switch', () => {
  it('is a switch that toggles with the keyboard', async () => {
    function Controlled() {
      const [on, setOn] = useState(false);
      return (
        <Switch
          aria-label="Trinkgeld"
          checked={on}
          onChange={(event) => setOn(event.target.checked)}
        />
      );
    }
    render(<Controlled />);
    const control = screen.getByRole('switch', { name: 'Trinkgeld' });
    expect(control).not.toBeChecked();
    control.focus();
    await userEvent.keyboard(' ');
    expect(control).toBeChecked();
  });

  it('names a row by its label and describes it', async () => {
    function Controlled() {
      const [on, setOn] = useState(true);
      return (
        <SwitchRow
          label="Mitgliedschaften"
          description="Fans zahlen monatlich."
          note="Vorschlag"
          checked={on}
          onChange={(event) => setOn(event.target.checked)}
        />
      );
    }
    render(<Controlled />);
    const control = screen.getByRole('switch', { name: /Mitgliedschaften/ });
    expect(control).toHaveAccessibleDescription('Fans zahlen monatlich.');
    expect(control).toBeChecked();
    await userEvent.click(screen.getByText('Fans zahlen monatlich.'));
    expect(control).not.toBeChecked();
  });

  it('shows features that come later as off limits', () => {
    const { container } = render(
      <SwitchRow
        label="Kurse"
        note="Kommt später"
        noteTone="later"
        disabled
        checked={false}
        readOnly
      />,
    );
    expect(screen.getByRole('switch', { name: /Kurse/ })).toBeDisabled();
    expect(container.firstElementChild).toHaveClass('offLimits');
    expect(screen.getByText('Kommt später')).toHaveClass('note', 'later');
  });
});

describe('SwitchList', () => {
  it('wraps the rows', () => {
    const { container } = render(
      <SwitchList>
        <SwitchRow label="Beiträge" checked readOnly />
      </SwitchList>,
    );
    expect(container.firstElementChild).toHaveClass('list');
    expect(screen.getByRole('switch', { name: 'Beiträge' })).toBeChecked();
  });
});
