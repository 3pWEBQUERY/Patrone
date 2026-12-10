import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Dialog, DialogSpacer } from './Dialog';
import { ToastProvider, TOAST_DURATION_MS, TOAST_UNDO_DURATION_MS, useToast } from './Toast';

function DialogHarness({ withInitialFocus = false }: { withInitialFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Veröffentlichen</Button>
      <p data-testid="state">{open ? 'open' : 'closed'}</p>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Seite veröffentlichen?"
        lede="Deine Seite wird für alle sichtbar."
        closeLabel="Schliessen"
        {...(withInitialFocus ? { initialFocusRef: confirmRef } : {})}
        actions={
          <>
            <Button ref={confirmRef}>Jetzt veröffentlichen</Button>
            <DialogSpacer />
            <Button variant="line" onClick={() => setOpen(false)}>
              Noch nicht
            </Button>
          </>
        }
      />
    </>
  );
}

describe('Dialog', () => {
  it('renders no content while closed', () => {
    render(<DialogHarness />);
    expect(screen.queryByText('Seite veröffentlichen?')).toBeNull();
  });

  it('opens modally, is named by its title and focuses the close button', async () => {
    render(<DialogHarness />);
    await userEvent.click(screen.getByRole('button', { name: 'Veröffentlichen' }));
    const dialog = screen.getByRole('dialog', { name: 'Seite veröffentlichen?' });
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByText('Deine Seite wird für alle sichtbar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schliessen' })).toHaveFocus();
  });

  it('focuses the given element instead', async () => {
    render(<DialogHarness withInitialFocus />);
    await userEvent.click(screen.getByRole('button', { name: 'Veröffentlichen' }));
    expect(screen.getByRole('button', { name: 'Jetzt veröffentlichen' })).toHaveFocus();
  });

  it('closes with the close button and returns focus', async () => {
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Veröffentlichen' });
    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Schliessen' }));
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes when the parent sets open to false', async () => {
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Veröffentlichen' });
    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Noch nicht' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes on a click on the backdrop but not inside', async () => {
    render(<DialogHarness />);
    await userEvent.click(screen.getByRole('button', { name: 'Veröffentlichen' }));
    const dialog = screen.getByRole('dialog');
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 600,
      top: 100,
      bottom: 400,
      width: 500,
      height: 300,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });
    fireEvent.click(screen.getByText('Deine Seite wird für alle sichtbar.'), {
      clientX: 10,
      clientY: 10,
    });
    expect(screen.getByTestId('state')).toHaveTextContent('open');
    fireEvent.click(dialog, { clientX: 300, clientY: 200 });
    expect(screen.getByTestId('state')).toHaveTextContent('open');
    fireEvent.click(dialog, { clientX: 10, clientY: 10 });
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
  });

  it('reports a native close such as Escape', async () => {
    render(<DialogHarness />);
    await userEvent.click(screen.getByRole('button', { name: 'Veröffentlichen' }));
    act(() => (screen.getByRole('dialog') as HTMLDialogElement).close());
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
  });
});

function ToastHarness({ onUndo }: { onUndo?: () => void }) {
  const toast = useToast();
  return (
    <>
      <Button onClick={() => toast.show('Gespeichert.')}>Speichern</Button>
      <Button onClick={() => toast.show('Beitrag gelöscht.', onUndo ? { undo: onUndo } : {})}>
        Löschen
      </Button>
      <Button onClick={() => toast.announce('Seite online.')}>Ansagen</Button>
    </>
  );
}

function renderToast(onUndo?: () => void) {
  return render(
    <ToastProvider undoLabel="Rückgängig" undoneMessage="Rückgängig gemacht.">
      <ToastHarness {...(onUndo ? { onUndo } : {})} />
    </ToastProvider>,
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const toastElement = () => screen.getAllByRole('status')[0] as HTMLElement;

  it('shows a message and hides it after 3.6 s', async () => {
    renderToast();
    await user().click(screen.getByRole('button', { name: 'Speichern' }));
    expect(toastElement()).toHaveTextContent('Gespeichert.');
    expect(toastElement()).toHaveClass('on');
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS - 100));
    expect(toastElement()).toHaveClass('on');
    act(() => vi.advanceTimersByTime(200));
    expect(toastElement()).not.toHaveClass('on');
    act(() => vi.advanceTimersByTime(500));
    expect(toastElement()).toHaveTextContent('');
  });

  it('keeps an undo toast for 7 s and undoes once', async () => {
    const onUndo = vi.fn();
    renderToast(onUndo);
    await user().click(screen.getByRole('button', { name: 'Löschen' }));
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS + 500));
    expect(toastElement()).toHaveClass('on');
    await user().click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(toastElement()).not.toHaveClass('on');
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getAllByRole('status')[1]).toHaveTextContent('Rückgängig gemacht.');
  });

  it('hides an undo toast after 7 s', async () => {
    renderToast(vi.fn());
    await user().click(screen.getByRole('button', { name: 'Löschen' }));
    act(() => vi.advanceTimersByTime(TOAST_UNDO_DURATION_MS + 10));
    expect(toastElement()).not.toHaveClass('on');
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
  });

  it('pauses while the pointer rests on it', async () => {
    renderToast(vi.fn());
    await user().click(screen.getByRole('button', { name: 'Löschen' }));
    fireEvent.pointerEnter(toastElement());
    act(() => vi.advanceTimersByTime(TOAST_UNDO_DURATION_MS * 2));
    expect(toastElement()).toHaveClass('on');
    fireEvent.pointerLeave(toastElement());
    act(() => vi.advanceTimersByTime(TOAST_UNDO_DURATION_MS + 10));
    expect(toastElement()).not.toHaveClass('on');
  });

  it('pauses while the undo button has focus', async () => {
    renderToast(vi.fn());
    await user().click(screen.getByRole('button', { name: 'Löschen' }));
    act(() => screen.getByRole('button', { name: 'Rückgängig' }).focus());
    act(() => vi.advanceTimersByTime(TOAST_UNDO_DURATION_MS * 2));
    expect(toastElement()).toHaveClass('on');
    act(() => screen.getByRole('button', { name: 'Speichern' }).focus());
    act(() => vi.advanceTimersByTime(TOAST_UNDO_DURATION_MS + 10));
    expect(toastElement()).not.toHaveClass('on');
  });

  it('replaces an earlier toast', async () => {
    renderToast(vi.fn());
    await user().click(screen.getByRole('button', { name: 'Löschen' }));
    await user().click(screen.getByRole('button', { name: 'Speichern' }));
    expect(toastElement()).toHaveTextContent('Gespeichert.');
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS + 10));
    expect(toastElement()).not.toHaveClass('on');
  });

  it('announces without a visible toast', async () => {
    renderToast();
    await user().click(screen.getByRole('button', { name: 'Ansagen' }));
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getAllByRole('status')[1]).toHaveTextContent('Seite online.');
    expect(toastElement()).not.toHaveClass('on');
  });

  it('needs the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<ToastHarness />)).toThrow('useToast must be used inside <ToastProvider>');
  });
});
