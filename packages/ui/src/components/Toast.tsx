import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import styles from './Toast.module.css';

/** Display times from the prototype. */
export const TOAST_DURATION_MS = 3600;
export const TOAST_UNDO_DURATION_MS = 7000;
const FADE_MS = 400;

export interface ToastOptions {
  /** Offers an undo button; called once if the person uses it. */
  undo?: () => void;
}

export interface ToastApi {
  show: (message: string, options?: ToastOptions) => void;
  /** Screen-reader-only announcement without a visible toast. */
  announce: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}

export interface ToastProviderProps {
  /** Label of the undo button, e.g. «Rückgängig». */
  undoLabel: string;
  /** Announced after an undo, e.g. «Rückgängig gemacht.» */
  undoneMessage: string;
  children: ReactNode;
}

interface ToastState {
  id: number;
  message: string;
  undo: (() => void) | null;
  visible: boolean;
}

/**
 * One toast at a time at the bottom of the screen. With an undo action it stays
 * 7 s instead of 3.6 s; it pauses while the pointer or the focus is on it.
 */
export function ToastProvider({ undoLabel, undoneMessage, children }: ToastProviderProps) {
  const [toast, setToast] = useState<ToastState>({
    id: 0,
    message: '',
    undo: null,
    visible: false,
  });
  const [announcement, setAnnouncement] = useState('');
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deadline = useRef(0);
  const remaining = useRef(0);
  const paused = useRef(false);

  const hide = useCallback(() => {
    clearTimeout(hideTimer.current);
    setToast((current) => ({ ...current, visible: false }));
    clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(
      () =>
        setToast((current) =>
          current.visible ? current : { ...current, message: '', undo: null },
        ),
      FADE_MS,
    );
  }, []);

  const schedule = useCallback(
    (ms: number) => {
      clearTimeout(hideTimer.current);
      remaining.current = ms;
      deadline.current = Date.now() + ms;
      if (!paused.current) hideTimer.current = setTimeout(hide, ms);
    },
    [hide],
  );

  const show = useCallback(
    (message: string, options?: ToastOptions) => {
      clearTimeout(clearTimer.current);
      setToast((current) => ({
        id: current.id + 1,
        message,
        undo: options?.undo ?? null,
        visible: true,
      }));
      schedule(options?.undo ? TOAST_UNDO_DURATION_MS : TOAST_DURATION_MS);
    },
    [schedule],
  );

  const announce = useCallback((message: string) => {
    // Clearing first makes a repeated message count as a change.
    setAnnouncement('');
    setTimeout(() => setAnnouncement(message), 50);
  }, []);

  const pause = () => {
    if (paused.current) return;
    paused.current = true;
    clearTimeout(hideTimer.current);
    remaining.current = Math.max(0, deadline.current - Date.now());
  };
  const resume = (element: HTMLElement) => {
    if (!paused.current || element.matches(':hover') || element.contains(document.activeElement))
      return;
    paused.current = false;
    if (toast.visible) schedule(Math.max(remaining.current, 1000));
  };

  useEffect(
    () => () => {
      clearTimeout(hideTimer.current);
      clearTimeout(clearTimer.current);
    },
    [],
  );

  const api = useMemo(() => ({ show, announce }), [show, announce]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className={[styles.toast, toast.visible && styles.on].filter(Boolean).join(' ')}
        role="status"
        onPointerEnter={pause}
        onPointerLeave={(event) => resume(event.currentTarget)}
        onFocus={pause}
        onBlur={(event) => {
          const element = event.currentTarget;
          // Wait until focus has moved to its new place.
          setTimeout(() => resume(element), 0);
        }}
      >
        <span key={toast.id}>{toast.message}</span>
        {toast.visible && toast.undo && (
          <button
            type="button"
            onClick={() => {
              const undo = toast.undo;
              paused.current = false;
              setToast((current) => ({ ...current, undo: null }));
              hide();
              if (undo) {
                undo();
                announce(undoneMessage);
              }
            }}
          >
            {undoLabel}
          </button>
        )}
      </div>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </ToastContext.Provider>
  );
}
