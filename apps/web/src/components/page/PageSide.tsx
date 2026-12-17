'use client';

import { isSectionOpen, PAGE_COLORS, type PageSection } from '@aera/domain';
import { PICTURE_TYPES } from '../onboarding/upload';
import { Icon, Spinner } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import { absentSections } from './model';
import styles from './PageSide.module.css';

/** What the editor shows: the head of the page or one of its sections. */
export type Selected = 'head' | PageSection;

export type Device = 'desktop' | 'phone';

export interface PageSideProps {
  name: string;
  host: string;
  /** The sections on the page in their order, hidden ones included. */
  sections: readonly PageSection[];
  hidden: readonly PageSection[];
  selected: Selected | null;
  onSelect: (selected: Selected) => void;
  /** Puts a section at a place among the sections (drag or arrow keys). */
  onMoveTo: (section: PageSection, index: number) => void;
  onHidden: (section: PageSection, hidden: boolean) => void;
  onAdd: (section: PageSection) => void;
  color: string;
  onColor: (hex: string) => void;
  coverPresent: boolean;
  coverBusy: boolean;
  avatarBusy: boolean;
  onPicture: (purpose: 'cover' | 'avatar', file: File) => void;
  /** Opens «Aussehen» with font, light or dark and the logo. */
  onLook: () => void;
  device: Device;
  onDevice: (device: Device) => void;
}

/**
 * The left column of «Seite» (image 1 of 17.12.2026): the sections to
 * choose, move and hide, «Abschnitt hinzufügen», the look of the page and
 * the preview's width.
 */
export function PageSide(props: PageSideProps) {
  const t = useTranslations('page.side');
  const page = useTranslations('page');
  const look = useTranslations('onboarding.look');
  const [dragging, setDragging] = useState<PageSection | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const addId = useId();
  const absent = absentSections(props.sections);
  const name = (section: PageSection) => page(`sections.${section}`);

  function drop(event: DragEvent, index: number) {
    event.preventDefault();
    if (dragging !== null) props.onMoveTo(dragging, index);
    setDragging(null);
    setOver(null);
  }

  function keys(event: KeyboardEvent, section: PageSection, index: number) {
    const delta = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const to = index + delta;
    if (to < 0 || to >= props.sections.length) return;
    props.onMoveTo(section, to);
  }

  return (
    <nav className={styles.side} aria-label={t('label')}>
      <div className={styles.who}>
        <b>{props.name}</b>
        <span>{props.host}</span>
      </div>

      <h2 className={styles.heading} id={`${addId}-sections`}>
        {t('sections')}
      </h2>
      <ol className={styles.list} aria-labelledby={`${addId}-sections`}>
        <li className={styles.row} data-selected={props.selected === 'head' || undefined}>
          <span className={styles.grip} aria-hidden="true" data-fixed>
            <Icon name="grip" />
          </span>
          <button
            type="button"
            className={styles.pick}
            aria-current={props.selected === 'head' || undefined}
            onClick={() => props.onSelect('head')}
          >
            {t('head')}
          </button>
        </li>
        {props.sections.map((section, index) => {
          const hidden = props.hidden.includes(section);
          return (
            <li
              key={section}
              className={styles.row}
              data-side-section={section}
              data-selected={props.selected === section || undefined}
              data-hidden={hidden || undefined}
              data-over={over === index || undefined}
              draggable
              onDragStart={(event) => {
                setDragging(section);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', section);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              onDragOver={(event) => {
                if (dragging === null) return;
                event.preventDefault();
                setOver(index);
              }}
              onDrop={(event) => drop(event, index)}
            >
              <button
                type="button"
                className={styles.grip}
                aria-label={t('move', { name: name(section) })}
                aria-describedby={`${addId}-move`}
                data-grip={section}
                onKeyDown={(event) => keys(event, section, index)}
              >
                <Icon name="grip" />
              </button>
              <button
                type="button"
                className={styles.pick}
                aria-current={props.selected === section || undefined}
                onClick={() => props.onSelect(section)}
              >
                {name(section)}
                {hidden && <small>{t('hiddenNote')}</small>}
              </button>
              <button
                type="button"
                className={styles.eye}
                aria-pressed={!hidden}
                aria-label={t('visible', { name: name(section) })}
                title={
                  hidden ? t('show', { name: name(section) }) : t('hide', { name: name(section) })
                }
                onClick={() => props.onHidden(section, !hidden)}
              >
                <Icon name={hidden ? 'eyeOff' : 'eye'} />
              </button>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" id={`${addId}-move`}>
        {t('moveHint')}
      </p>
      {absent.length > 0 && (
        <div className={styles.add}>
          <button
            type="button"
            className={styles.addButton}
            data-add-toggle
            aria-expanded={adding}
            aria-controls={addId}
            onClick={() => setAdding((open) => !open)}
          >
            <Icon name="plus" />
            {t('add')}
          </button>
          <ul id={addId} className={styles.addList} hidden={!adding}>
            {absent.map((section) => {
              const later = !isSectionOpen(section);
              return (
                <li key={section}>
                  <button
                    type="button"
                    data-add={section}
                    disabled={later}
                    onClick={() => {
                      setAdding(false);
                      props.onAdd(section);
                    }}
                  >
                    {name(section)}
                    {later && <span className={styles.soon}>{page('later')}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <h2 className={styles.heading}>{t('look')}</h2>
      <dl className={styles.look}>
        <div>
          <dt id={`${addId}-color`}>{t('color')}</dt>
          <dd>
            <fieldset className={styles.swatches} aria-labelledby={`${addId}-color`}>
              {PAGE_COLORS.map((color) => (
                <label
                  key={color.id}
                  className={styles.swatch}
                  style={{ '--c': color.hex } as CSSProperties}
                >
                  <input
                    type="radio"
                    name={`${addId}-color`}
                    value={color.hex}
                    aria-label={look(`colors.${color.id}`)}
                    checked={color.hex === props.color.toLowerCase()}
                    onChange={() => props.onColor(color.hex)}
                  />
                  <i />
                </label>
              ))}
            </fieldset>
          </dd>
        </div>
        <div>
          <dt>{t('cover')}</dt>
          <dd>
            <PictureLink
              label={props.coverPresent ? t('change') : t('upload')}
              accessible={`${t('cover')}: ${props.coverPresent ? t('change') : t('upload')}`}
              busy={props.coverBusy}
              onFile={(file) => props.onPicture('cover', file)}
            />
          </dd>
        </div>
        <div>
          <dt>{t('avatar')}</dt>
          <dd>
            <PictureLink
              label={t('change')}
              accessible={`${t('avatar')}: ${t('change')}`}
              busy={props.avatarBusy}
              onFile={(file) => props.onPicture('avatar', file)}
            />
          </dd>
        </div>
        <div>
          <dt>{t('font')}</dt>
          <dd>
            <button
              type="button"
              className={styles.link}
              aria-haspopup="dialog"
              aria-label={`${t('font')}: ${t('change')}`}
              onClick={props.onLook}
            >
              {t('change')}
            </button>
          </dd>
        </div>
      </dl>

      <DeviceSwitch device={props.device} onDevice={props.onDevice} />
    </nav>
  );
}

/**
 * «Desktop» and «Handy»: the preview at a large screen's or a phone's width
 * (F-91). In the side column and in the bar of «Als Fan ansehen»; only wide
 * windows show it.
 */
export function DeviceSwitch({
  device: chosen,
  onDevice,
  compact = false,
}: {
  device: Device;
  onDevice: (device: Device) => void;
  /** The small form in the bar of «Als Fan ansehen». */
  compact?: boolean;
}) {
  const t = useTranslations('page.side');
  const name = useId();
  return (
    <fieldset className={styles.device} data-compact={compact || undefined}>
      <legend className="sr-only">{t('device')}</legend>
      {(['desktop', 'phone'] as const).map((device) => (
        <label key={device}>
          <input
            type="radio"
            name={`${name}-device`}
            value={device}
            checked={chosen === device}
            onChange={() => onDevice(device)}
          />
          <span>{t(device)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function PictureLink({
  label,
  accessible,
  busy,
  onFile,
}: {
  label: string;
  accessible: string;
  busy: boolean;
  onFile: (file: File) => void;
}) {
  const look = useTranslations('onboarding.look');
  return (
    <label className={styles.link} aria-busy={busy || undefined}>
      <input
        className="sr-only"
        type="file"
        accept={PICTURE_TYPES.join(',')}
        aria-label={busy ? look('uploading') : accessible}
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) onFile(file);
        }}
      />
      {busy ? <Spinner /> : <span aria-hidden="true">{label}</span>}
    </label>
  );
}
