import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Badge, StatusDot } from './Badge';
import { Button, ButtonLink, IconButton, TextButton } from './Button';
import { Card } from './Card';
import { Display } from './Display';
import { EmptyState } from './EmptyState';
import { Icon, iconNames } from './Icon';
import { SaveStatus } from './SaveStatus';
import { Spinner } from './Spinner';
import { Bars, Wordmark } from './Wordmark';

describe('Wordmark', () => {
  it('uses the visible text as its name and hides the bars', () => {
    const { container } = render(<Wordmark size={26} />);
    expect(container.textContent).toBe('aera');
    const bars = container.querySelector('.bars');
    expect(bars).toHaveAttribute('aria-hidden', 'true');
    expect(bars?.querySelectorAll('i')).toHaveLength(4);
    expect(container.firstElementChild).toHaveStyle({ fontSize: '26px' });
  });

  it('adds the beat animation on request', () => {
    const { container } = render(<Bars beat />);
    expect(container.firstElementChild).toHaveClass('bars', 'beat');
  });
});

describe('Display', () => {
  it('renders the second line as emphasis inside the heading', () => {
    render(<Display second="dein Studio.">Eröffne</Display>);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Eröffne dein Studio.');
    expect(heading.querySelector('em')).toHaveTextContent('dein Studio.');
  });

  it('can be rendered as another element', () => {
    render(<Display as="h2">Titel</Display>);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Titel');
  });
});

describe('Icon', () => {
  it('is always hidden from assistive technology', () => {
    const { container } = render(<Icon name="tick" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
  });

  it('offers every icon of the prototypes', () => {
    expect(iconNames.length).toBeGreaterThanOrEqual(27);
    for (const name of iconNames) {
      const { container, unmount } = render(<Icon name={name} />);
      expect(container.querySelector('svg')?.childNodes.length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('takes an explicit size', () => {
    const { container } = render(<Icon name="plus" size={16} />);
    expect(container.querySelector('svg')).toHaveStyle({ width: '16px', height: '16px' });
  });
});

describe('Button', () => {
  it('is a plain button by default and fires clicks', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Seite veröffentlichen</Button>);
    const button = screen.getByRole('button', { name: 'Seite veröffentlichen' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('pill', 'black');
    expect(button).not.toHaveClass('small');
    expect(button).not.toHaveClass('large');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('blocks clicks and reports busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Speichern
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Speichern' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('supports the variants and sizes of the prototypes', () => {
    render(
      <Button variant="line" size="small" wide icon="plus">
        Stufe anlegen
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Stufe anlegen' });
    expect(button).toHaveClass('line', 'small', 'wide');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders links that look like buttons', () => {
    render(
      <ButtonLink href="/onboarding" variant="peach" size="large">
        Onboarding fortsetzen
      </ButtonLink>,
    );
    const link = screen.getByRole('link', { name: 'Onboarding fortsetzen' });
    expect(link).toHaveAttribute('href', '/onboarding');
    expect(link).toHaveClass('pill', 'peach', 'large');
  });

  it('marks destructive text buttons', () => {
    render(<TextButton danger>Löschen</TextButton>);
    expect(screen.getByRole('button', { name: 'Löschen' })).toHaveClass('textButton', 'danger');
  });

  it('gives icon buttons an accessible name', () => {
    render(<IconButton icon="cross" label="Schliessen" bordered />);
    const button = screen.getByRole('button', { name: 'Schliessen' });
    expect(button).toHaveClass('round', 'bordered');
    expect(button).toHaveAttribute('type', 'button');
  });
});

describe('Spinner', () => {
  it('is silent without a label', () => {
    const { container } = render(<Spinner />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('announces its label', () => {
    render(<Spinner label="Lädt" />);
    expect(screen.getByRole('status')).toHaveTextContent('Lädt');
  });
});

describe('SaveStatus', () => {
  const labels = { saving: 'Speichert …', saved: 'Gespeichert', error: 'Nicht gespeichert' };

  it('is empty while idle but keeps the live region', () => {
    render(<SaveStatus state="idle" labels={labels} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('');
    expect(status).not.toHaveClass('on');
  });

  it.each([
    ['saving', 'Speichert …'],
    ['saved', 'Gespeichert'],
    ['error', 'Nicht gespeichert'],
  ] as const)('shows %s', (state, text) => {
    render(<SaveStatus state={state} labels={labels} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(text);
    expect(status).toHaveClass('on');
    expect(status.classList.contains('error')).toBe(state === 'error');
  });

  it('offers to try again once saving failed for good (F-32)', async () => {
    const onClick = vi.fn();
    render(
      <SaveStatus
        state="failed"
        labels={{ ...labels, failed: 'Prüfe deine Verbindung.' }}
        retry={{ label: 'Erneut versuchen', onClick }}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Prüfe deine Verbindung.');
    expect(status).toHaveClass('error');
    // The button stays out of the live region, so it is not read out each time.
    expect(status).not.toContainElement(screen.getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('shows no button while it still tries by itself', () => {
    render(
      <SaveStatus
        state="error"
        labels={labels}
        retry={{ label: 'Erneut versuchen', onClick() {} }}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Badge and StatusDot', () => {
  it('applies the tone', () => {
    render(
      <>
        <Badge>Öffentlich</Badge>
        <Badge tone="live">Aktiv</Badge>
        <Badge tone="warn">Zahlung offen</Badge>
        <Badge tone="off">Gekündigt</Badge>
        <Badge tone="draft" icon="lock">
          Entwurf
        </Badge>
      </>,
    );
    expect(screen.getByText('Öffentlich')).toHaveClass('badge');
    expect(screen.getByText('Öffentlich')).not.toHaveClass('default');
    expect(screen.getByText('Aktiv')).toHaveClass('live');
    expect(screen.getByText('Zahlung offen')).toHaveClass('warn');
    expect(screen.getByText('Gekündigt')).toHaveClass('off');
    expect(screen.getByText('Entwurf').querySelector('svg')).not.toBeNull();
  });

  it('marks a live page', () => {
    const { container, rerender } = render(<StatusDot live={false}>Entwurf</StatusDot>);
    expect(container.firstElementChild).toHaveAttribute('data-live', 'false');
    rerender(<StatusDot live>Online</StatusDot>);
    expect(container.firstElementChild).toHaveAttribute('data-live', 'true');
    expect(container.firstElementChild).toHaveTextContent('Online');
  });
});

describe('Card and EmptyState', () => {
  it('labels the card region by its title', () => {
    render(
      <Card
        title="Einnahmen"
        sub="Letzte 30 Tage"
        action={<Button size="small">Exportieren</Button>}
      >
        <p>Inhalt</p>
      </Card>,
    );
    const region = screen.getByRole('region', { name: 'Einnahmen' });
    expect(region).toHaveTextContent('Letzte 30 Tage');
    expect(region).toHaveTextContent('Inhalt');
  });

  it('shows title, text and action of an empty list', () => {
    render(
      <EmptyState title="Noch keine Beiträge" action={<Button>Beitrag schreiben</Button>}>
        Dein erster Beitrag erscheint hier.
      </EmptyState>,
    );
    expect(screen.getByText('Noch keine Beiträge').tagName).toBe('B');
    expect(screen.getByText(/Dein erster Beitrag/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Beitrag schreiben' })).toBeInTheDocument();
  });
});
