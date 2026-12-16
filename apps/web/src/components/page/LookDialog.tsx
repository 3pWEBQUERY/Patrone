'use client';

import { PAGE_FONTS, PAGE_MODES, type PageFont, type PageMode } from '@aera/domain';
import { Button, Dialog, Icon, Spinner, TextButton } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { PICTURE_TYPES } from '../onboarding/upload';
import offerStyles from './OfferDialogs.module.css';
import styles from './PostDialog.module.css';
import look from './MyArea.module.css';

/**
 * «Weitere Einstellungen» of the design (PRD S-2, F-38): the font of the
 * name and headings, light or dark, and a logo in place of the name. The
 * template has only the colours; the dialog is built from the choices of
 * the glass dialog. Every change is saved at once, as the colours are.
 */
export function LookDialog({
  font,
  mode,
  logo,
  logoBusy,
  onFont,
  onMode,
  onLogo,
  onLogoRemove,
  onClosed,
}: {
  font: PageFont;
  mode: PageMode;
  /** The logo as shown on the page; null for none. */
  logo: string | null;
  /** The logo is being uploaded. */
  logoBusy: boolean;
  onFont: (font: PageFont) => void;
  onMode: (mode: PageMode) => void;
  onLogo: (file: File) => void;
  onLogoRemove: () => void;
  onClosed: () => void;
}) {
  const t = useTranslations('page.look');
  const common = useTranslations('common');
  const uploads = useTranslations('onboarding.look');
  const [open, setOpen] = useState(true);
  const first = useRef<HTMLInputElement>(null);
  const id = useId();

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('title')}
      closeLabel={common('close')}
      initialFocusRef={first}
      actions={<Button onClick={() => setOpen(false)}>{t('done')}</Button>}
    >
      <div className={offerStyles.form}>
        <fieldset className={styles.fieldset}>
          <legend>{t('font')}</legend>
          <div className={styles.choices}>
            {PAGE_FONTS.map((entry, index) => (
              <label key={entry} className={styles.choice}>
                <input
                  ref={index === 0 ? first : undefined}
                  type="radio"
                  name={`${id}-font`}
                  value={entry}
                  checked={font === entry}
                  onChange={() => onFont(entry)}
                />
                <i aria-hidden="true" />
                <b className={look.fontSample} data-font={entry}>
                  {t(`fonts.${entry}`)}
                </b>
                <small>{t(`fontsText.${entry}`)}</small>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className={styles.fieldset}>
          <legend>{t('mode')}</legend>
          <div className={styles.choices}>
            {PAGE_MODES.map((entry) => (
              <label key={entry} className={styles.choice}>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  value={entry}
                  checked={mode === entry}
                  onChange={() => onMode(entry)}
                />
                <i aria-hidden="true" />
                <b>{t(`modes.${entry}`)}</b>
                <small>{t(`modesText.${entry}`)}</small>
              </label>
            ))}
          </div>
          <p className={offerStyles.hint}>{t('modeHint')}</p>
        </fieldset>
        <fieldset className={styles.fieldset}>
          <legend>{t('logo')}</legend>
          {logo !== null && (
            <div className={look.logoPreview}>
              <img src={logo} alt={t('logoPreview')} />
            </div>
          )}
          <p className={offerStyles.hint}>{t('logoText')}</p>
          <div className={look.logoActions}>
            <label className={look.logoUpload} aria-busy={logoBusy || undefined}>
              <input
                className="sr-only"
                type="file"
                accept={PICTURE_TYPES.join(',')}
                disabled={logoBusy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file !== undefined) onLogo(file);
                }}
              />
              {logoBusy ? <Spinner /> : <Icon name="camera" />}
              <span>
                {logoBusy
                  ? uploads('uploading')
                  : logo === null
                    ? t('logoUpload')
                    : t('logoChange')}
              </span>
            </label>
            {logo !== null && !logoBusy && (
              <TextButton type="button" onClick={onLogoRemove}>
                {t('logoRemove')}
              </TextButton>
            )}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}
