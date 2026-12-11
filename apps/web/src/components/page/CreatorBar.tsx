'use client';

import { Button, Icon, SaveStatus, Wordmark, type IconName } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import styles from './MyArea.module.css';

/** What «Erstellen» can make now; posts follow with BAUPLAN section 8. */
export type Creatable = 'tier' | 'product';

export type Mode = 'page' | 'fan';

interface MenuItem {
  readonly id: Creatable | 'post' | 'stream' | 'forum';
  readonly icon: IconName;
  readonly name: string;
  readonly text: string;
}

/**
 * The dark bar of «Mein Bereich» (MB-3, MB-4): wordmark, the switch between
 * page, studio and fan view, «Gespeichert», the status and «Erstellen».
 *
 * Until the sections that build them, these stay disabled: the studio
 * (BAUPLAN section 12) and posts (8); stream and forum topics come with
 * later stages (F-03).
 */
export function CreatorBar({
  mode,
  onMode,
  onCreate,
  saved,
  locked = false,
}: {
  mode: Mode;
  onMode?: (mode: Mode) => void;
  /** Opens the dialog for a new tier or product. */
  onCreate?: (kind: Creatable) => void;
  /** «Gespeichert» shows after each save for a moment. */
  saved: boolean;
  /** While the onboarding is open, nothing in the bar can be used. */
  locked?: boolean;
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
  ];
  const later: MenuItem[] = [
    { id: 'stream', icon: 'live', name: t('createStream'), text: t('later') },
    { id: 'forum', icon: 'talk', name: t('createForum'), text: t('later') },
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
    const kind = entry.id === 'tier' || entry.id === 'product' ? entry.id : null;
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
      <Wordmark size={26} />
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
          <input type="radio" name="mode" value="studio" checked={false} disabled />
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
        {/* The other two labels wait for F-32; only «Gespeichert» is shown. */}
        <SaveStatus
          state={saved ? 'saved' : 'idle'}
          labels={{ saving: common('saved'), saved: common('saved'), error: common('saved') }}
        />
        {!locked && (
          <p className={styles.status}>
            <i aria-hidden="true" />
            <span>{t('status.draft')}</span>
          </p>
        )}
        <div className={styles.create} ref={anchor}>
          <Button
            ref={button}
            variant="peach"
            icon="plus"
            className={styles.createButton}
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
