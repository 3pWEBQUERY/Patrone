'use client';

import { Button, Icon, SaveStatus, Wordmark, type IconName, type SaveState } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import styles from './MyArea.module.css';

/** What «Erstellen» can make now; a forum topic while the forum is on (F-94). */
export type Creatable = 'tier' | 'product' | 'post' | 'topic';

export type Mode = 'page' | 'studio' | 'fan';

interface MenuItem {
  readonly id: Creatable | 'stream' | 'forum';
  readonly icon: IconName;
  readonly name: string;
  readonly text: string;
}

/**
 * The dark bar of «Mein Bereich» (MB-3, MB-4): wordmark, the switch between
 * page, studio and fan view, «Gespeichert», the status and «Erstellen».
 *
 * Streams come with a later stage (F-03): until then the item stays
 * disabled. A forum topic can be started while the forum is on (F-94).
 */
export function CreatorBar({
  mode,
  onMode,
  onCreate,
  save,
  live = false,
  quietCreate = false,
  beat = false,
  locked = false,
  forum = false,
  bell = null,
}: {
  mode: Mode;
  onMode?: (mode: Mode) => void;
  /** Opens the dialog for a new tier, product or post. */
  onCreate?: (kind: Creatable) => void;
  /** «Speichert …», «Gespeichert» for a moment, or a failed save to try again (F-32). */
  save: { readonly state: SaveState; readonly retry: () => void } | null;
  /** The page is public (S-1): the status says so. */
  live?: boolean;
  /** Once the page can go live, «Erstellen» steps back (template: highlightCreate). */
  quietCreate?: boolean;
  /** The bars of the wordmark beat once, after publishing. */
  beat?: boolean;
  /** While the onboarding is open, nothing in the bar can be used. */
  locked?: boolean;
  /** The forum is on: «Forenthema» starts a topic in the studio. */
  forum?: boolean;
  /** The bell (F-96 point 2), before «Erstellen». */
  bell?: ReactNode;
}) {
  const t = useTranslations('page');
  const common = useTranslations('common');
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);

  // A click elsewhere or Escape closes the menu.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Node) || !anchor.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }, [open]);

  const now: MenuItem[] = [
    { id: 'post', icon: 'doc', name: t('createPost'), text: t('createPostText') },
    { id: 'tier', icon: 'star', name: t('createTier'), text: t('createTierText') },
    { id: 'product', icon: 'box', name: t('createProduct'), text: t('createProductText') },
    ...(forum
      ? [{ id: 'topic', icon: 'talk', name: t('createForum'), text: t('createForumText') } as const]
      : []),
  ];
  const later: MenuItem[] = [
    { id: 'stream', icon: 'live', name: t('createStream'), text: t('later') },
    ...(forum
      ? []
      : [
          { id: 'forum', icon: 'talk', name: t('createForum'), text: t('createForumOff') } as const,
        ]),
  ];

  // A menu: the arrow keys, Home and End move between the items, which stay
  // reachable while they are disabled; Tab leaves and closes it.
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const index = items.findIndex((entry) => entry === document.activeElement);
    const target =
      event.key === 'ArrowDown'
        ? (index + 1) % items.length
        : event.key === 'ArrowUp'
          ? (index - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (target === null) return;
    event.preventDefault();
    items[target]?.focus();
  };

  const item = (entry: MenuItem) => {
    const kind = entry.id === 'stream' || entry.id === 'forum' ? null : entry.id;
    const usable = kind !== null && onCreate !== undefined;
    return (
      <button
        key={entry.id}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-disabled={usable ? undefined : 'true'}
        onClick={
          usable
            ? () => {
                // The dialog gives the focus back to «Erstellen» when it closes.
                button.current?.focus();
                setOpen(false);
                onCreate(kind);
              }
            : undefined
        }
      >
        <Icon name={entry.icon} />
        <b>{entry.name}</b>
        <small>{entry.text}</small>
      </button>
    );
  };

  return (
    <header className={styles.bar}>
      <Wordmark size={26} beat={beat} />
      <fieldset className={styles.modes}>
        <legend className="sr-only">{t('modes')}</legend>
        <label>
          <input
            type="radio"
            name="mode"
            value="page"
            checked={mode === 'page'}
            disabled={locked}
            onChange={() => onMode?.('page')}
          />
          <span className={styles.mode}>{t('modePage')}</span>
        </label>
        <label>
          <input
            type="radio"
            name="mode"
            value="studio"
            checked={mode === 'studio'}
            disabled={locked}
            onChange={() => onMode?.('studio')}
          />
          <span className={styles.mode}>{t('modeStudio')}</span>
        </label>
        <label>
          <input
            type="radio"
            name="mode"
            value="fan"
            checked={mode === 'fan'}
            disabled={locked}
            onChange={() => onMode?.('fan')}
          />
          <span className={styles.mode}>
            {t.rich('modeFan', { long: (text) => <span className={styles.long}>{text}</span> })}
          </span>
        </label>
      </fieldset>
      <div className={styles.barEnd}>
        <SaveStatus
          state={save?.state ?? 'idle'}
          labels={{
            saving: common('saving'),
            saved: common('saved'),
            error: common('saveRetrying'),
            failed: common('saveFailed'),
          }}
          {...(save === null ? {} : { retry: { label: common('saveRetry'), onClick: save.retry } })}
        />
        {!locked && (
          <p className={styles.status} data-live={live}>
            <i aria-hidden="true" />
            <span>{live ? t('status.live') : t('status.draft')}</span>
          </p>
        )}
        {!locked && bell}
        <div className={styles.create} ref={anchor}>
          <Button
            ref={button}
            variant="peach"
            icon="plus"
            className={
              quietCreate ? `${styles.createButton} ${styles.createQuiet}` : styles.createButton
            }
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            disabled={locked}
            onClick={() => setOpen((value) => !value)}
          >
            {t('create')}
          </Button>
          <div
            className={styles.menu}
            id={menuId}
            ref={menu}
            role="menu"
            aria-label={t('create')}
            hidden={!open}
            onKeyDown={onMenuKey}
          >
            {now.map(item)}
            <hr />
            {later.map(item)}
          </div>
        </div>
      </div>
    </header>
  );
}
