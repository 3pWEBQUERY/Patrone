import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { IconButton } from './Button';
import styles from './Dialog.module.css';

export interface DialogProps {
  open: boolean;
  /** Called on Escape, the close button, a click on the backdrop or a form with method="dialog". */
  onClose: () => void;
  title: ReactNode;
  /** Text under the title. */
  lede?: ReactNode;
  /** Accessible name of the close button, e.g. «Schliessen». */
  closeLabel: string;
  /** Element to focus when the dialog opens; defaults to the close button. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  children?: ReactNode;
  /** Buttons at the bottom; use <DialogSpacer /> to push items to the right. */
  actions?: ReactNode;
}

/**
 * Modal dialog on the native <dialog> element: focus is trapped by the browser,
 * Escape closes it and focus returns to where it was before opening.
 */
export function Dialog({
  open,
  onClose,
  title,
  lede,
  closeLabel,
  initialFocusRef,
  children,
  actions,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnTo.current = document.activeElement;
      dialog.showModal();
      dialog.scrollTop = 0;
      (initialFocusRef?.current ?? closeRef.current)?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      const target = returnTo.current;
      returnTo.current = null;
      if (target instanceof HTMLElement && document.contains(target)) {
        target.focus({ preventScroll: true });
      }
      onCloseRef.current();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  // A click on the backdrop lands on the <dialog> itself, outside its box.
  const handleClick = (event: MouseEvent<HTMLDialogElement>) => {
    const dialog = ref.current;
    if (!dialog || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const outside =
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom;
    if (outside) dialog.close();
  };

  return (
    // Escape closes the dialog natively; the click handler only adds backdrop clicks.
    <dialog ref={ref} className={styles.modal} aria-labelledby={titleId} onClick={handleClick}>
      <IconButton
        ref={closeRef}
        icon="cross"
        label={closeLabel}
        bordered
        className={styles.close}
        onClick={() => ref.current?.close()}
      />
      {open && (
        <div className={styles.inner}>
          <h2 id={titleId}>{title}</h2>
          {lede !== undefined && <p className={styles.lede}>{lede}</p>}
          {children}
          {actions !== undefined && <div className={styles.actions}>{actions}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Flexible gap inside the dialog actions. */
export function DialogSpacer() {
  return <span className={styles.spacer} />;
}
