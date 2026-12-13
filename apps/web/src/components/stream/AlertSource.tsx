'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertPop } from './AlertPop';
import {
  followSource,
  lookRefreshMs,
  socketUrl,
  streamPaths,
  STREAM_TOKEN_HEADER,
  tokenOfHash,
  withQueued,
  type SourceAlert,
  type SourceView,
} from './model';
import styles from './Stream.module.css';

/** Waits before opening the socket again after it ended early, growing to the last. */
const RETRY_MS = [1_000, 2_000, 5_000, 15_000, 30_000] as const;
/** Asks again this often while the link holds no more (renewed, page locked, «Stream» off). */
const GONE_MS = 60_000;
/** Reads the look again this long after it could not be read. */
const LOOK_RETRY_MS = 30_000;

function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The token behind «#»: it reaches no server log and no proxy (F-74 point 1). */
function useToken(): string | null {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => '',
  );
  return tokenOfHash(hash);
}

type Look = { readonly view: SourceView } | { readonly gone: true } | null;

/**
 * The browser source (BAUPLAN section 25, F-74 point 4): reads the look
 * with the token in a header, follows the page's alerts on a socket, and
 * shows them one after the other, each for the time the creator chose,
 * with the creator's sound. Nothing to click, nothing behind it.
 */
export function AlertSource() {
  const t = useTranslations('studio.live');
  const token = useToken();
  const [look, setLook] = useState<Look>(null);
  const [reads, setReads] = useState(0);
  const [queue, setQueue] = useState<readonly SourceAlert[]>([]);
  const audio = useRef<HTMLAudioElement | null>(null);
  const gone = useRef(false);
  const timing = useRef({ seconds: 0, volume: 0 });

  // The look: colours, time on screen, picture and sound, as signed links.
  useEffect(() => {
    if (token === null) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const again = () => {
      retry = setTimeout(() => setReads((count) => count + 1), LOOK_RETRY_MS);
    };
    void fetch(streamPaths.source, {
      headers: { [STREAM_TOKEN_HEADER]: token },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
      .then(async (response) => {
        if (!current) return;
        if (response.status === 404) {
          setLook({ gone: true });
          return;
        }
        if (!response.ok) {
          again();
          return;
        }
        const view = (await response.json()) as SourceView;
        if (current) setLook({ view });
      })
      .catch(() => {
        if (current) again();
      });
    return () => {
      current = false;
      if (retry !== null) clearTimeout(retry);
    };
  }, [token, reads]);

  // Signed links end: the look is read again a minute before.
  const view = look !== null && 'view' in look ? look.view : null;
  useEffect(() => {
    gone.current = look !== null && 'gone' in look;
    timing.current = { seconds: view?.look.seconds ?? 0, volume: view?.look.volume ?? 0 };
  }, [look, view]);
  useEffect(() => {
    if (view === null) return;
    const wait = lookRefreshMs(view, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => setReads((count) => count + 1), wait);
    return () => clearTimeout(timer);
  }, [view]);

  // The sound, loaded once per link.
  const soundUrl = view?.sound?.url ?? null;
  useEffect(() => {
    if (soundUrl === null) {
      audio.current = null;
      return;
    }
    const sound = new Audio(soundUrl);
    sound.preload = 'auto';
    audio.current = sound;
    return () => {
      sound.pause();
      if (audio.current === sound) audio.current = null;
    };
  }, [soundUrl]);

  // The alerts of the page, each once, in the order they came.
  useEffect(() => {
    if (token === null) return;
    return followSource({
      token,
      open: (events) => {
        const socket = new WebSocket(socketUrl(window.location.href, streamPaths.live));
        socket.addEventListener('open', () => events.opened());
        socket.addEventListener('message', (event) => events.message(event.data));
        socket.addEventListener('close', (event) => events.closed(event.code));
        return {
          send: (text) => {
            if (socket.readyState === WebSocket.OPEN) socket.send(text);
          },
          close: () => {
            if (
              socket.readyState === WebSocket.CONNECTING ||
              socket.readyState === WebSocket.OPEN
            ) {
              socket.close(1000);
            }
          },
        };
      },
      onAlert: (alert) => setQueue((waiting) => withQueued(waiting, alert)),
      onSettings: () => setReads((count) => count + 1),
      onGone: () => {
        setLook({ gone: true });
        setQueue([]);
      },
      onReady: () => {
        // Back after the link held no more (page unlocked, «Stream» on again).
        if (gone.current) setReads((count) => count + 1);
      },
      retryMs: RETRY_MS,
      goneMs: GONE_MS,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
  }, [token]);

  // One alert at a time, for the time the creator chose, with the sound.
  const shown = view === null ? null : (queue[0] ?? null);
  const shownId = shown?.id ?? null;
  useEffect(() => {
    if (shownId === null) return;
    const sound = audio.current;
    if (sound !== null) {
      sound.currentTime = 0;
      sound.volume = Math.min(1, Math.max(0, timing.current.volume / 100));
      // OBS and Streamlabs play sound in a source; a browser that refuses stays silent.
      void sound.play().catch(() => undefined);
    }
    const timer = setTimeout(
      () => setQueue((waiting) => (waiting[0]?.id === shownId ? waiting.slice(1) : waiting)),
      timing.current.seconds * 1000,
    );
    return () => clearTimeout(timer);
  }, [shownId]);

  return (
    <main id="main" className={styles.source}>
      <h1 className="sr-only">{t('pageTitle')}</h1>
      {shown !== null && view !== null && (
        <div className={styles.place} data-position={view.look.position}>
          <AlertPop
            key={shown.id}
            className={styles.entering}
            shown={shown.shown}
            test={shown.test}
            showMessage={view.look.showMessage}
            look={{
              paper: view.look.paper,
              ink: view.look.ink,
              accent: view.look.accent,
              imageUrl: view.image?.url ?? null,
            }}
          />
        </div>
      )}
    </main>
  );
}
