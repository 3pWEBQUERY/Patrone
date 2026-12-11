'use client';

import { PAGE_COLORS } from '@aera/domain';
import { Button, ColorSwatches, Icon, Spinner } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { hasPicture } from '../model';
import type { Pictures, StepContext } from '../OnboardingFlow';
import { PICTURE_TYPES, type PicturePurpose, type UploadProblem } from '../upload';
import styles from '../Onboarding.module.css';
import { Dock, SaveProblem, StepTitle, useGeneralError } from './common';

/** Colour changes are saved once the picker rests this long. */
const COLOR_SAVE_DELAY_MS = 300;

/** Step 4: profile picture, cover picture and colour (ON-5). */
export function LookStep({
  state,
  drafts,
  setDrafts,
  submit,
  autosave,
  autosaveError,
  back,
  announce,
  pictures,
}: StepContext & { pictures: Pictures }) {
  const t = useTranslations('onboarding.look');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const colorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(colorTimer.current), []);

  const pictureIds = () => ({
    avatarId: hasPicture(pictures.saved.avatar) ? pictures.saved.avatar.id : null,
    coverId: hasPicture(pictures.saved.cover) ? pictures.saved.cover.id : null,
  });

  function onColor(hex: string) {
    setDrafts((previous) => ({ ...previous, color: hex }));
    clearTimeout(colorTimer.current);
    colorTimer.current = setTimeout(
      () => autosave('look', { accentColor: hex, ...pictureIds() }),
      COLOR_SAVE_DELAY_MS,
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    clearTimeout(colorTimer.current);
    setBusy(true);
    await pictures.settled();
    const result = await submit('look', { accentColor: drafts.color, ...pictureIds() });
    setBusy(false);
    if (!result.ok) setFormError(general(result.code));
  }

  const colors = PAGE_COLORS.map((color) => ({ hex: color.hex, name: t(`colors.${color.id}`) }));

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('title')} second={t('titleSecond')} />
      <p className={styles.lede}>{t('lede')}</p>
      <div className={styles.uploads}>
        {(['avatar', 'cover'] as const).map((purpose) => (
          <PictureRow
            key={purpose}
            purpose={purpose}
            pictures={pictures}
            maxBytes={state.settings.pictureMaxBytes}
            announce={announce}
          />
        ))}
      </div>
      <div className={styles.color}>
        <ColorSwatches
          legend={t('colorLegend')}
          colors={colors}
          value={drafts.color}
          onChange={onColor}
          customLabel={t('customColor')}
          describeCustom={(hex) => t('customColorName', { hex: hex.toUpperCase() })}
        />
      </div>
      {formError !== null ? (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      ) : (
        <SaveProblem code={autosaveError} />
      )}
      <Dock onBack={back}>
        <Button type="submit" size="large" loading={busy} className={styles.primary}>
          {common('next')}
        </Button>
      </Dock>
    </form>
  );
}

function PictureRow({
  purpose,
  pictures,
  maxBytes,
  announce,
}: {
  purpose: PicturePurpose;
  pictures: Pictures;
  maxBytes: number;
  announce: (message: string) => void;
}) {
  const t = useTranslations('onboarding.look');
  const format = useFormatter();
  const general = useGeneralError();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = pictures.uploads[purpose];
  const picture = pictures.saved[purpose];
  const present = hasPicture(picture);
  const shown = pictures.shown[purpose];
  const checking = present && picture.status !== 'ready';

  // Say so once the worker has checked a picture chosen here.
  const status = picture?.status;
  const lastStatus = useRef(status);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = status;
    if (status === 'ready' && before !== undefined && before !== 'ready') {
      announce(purpose === 'avatar' ? t('uploadedAvatar') : t('uploadedCover'));
    }
  }, [announce, purpose, status, t]);

  function problemText(problem: UploadProblem): string {
    switch (problem) {
      case 'wrong_type':
        return t('wrongType');
      case 'too_large':
        return t('tooLarge', {
          size: format.number(maxBytes / (1024 * 1024), { maximumFractionDigits: 0 }) + ' MB',
        });
      case 'unreadable':
        return t('unreadable');
      case 'rejected':
        return t('rejected');
      case 'network':
      case 'unknown':
        return general(problem);
    }
  }

  function take(file: File | undefined) {
    if (file !== undefined) pictures.choose(purpose, file);
  }

  const drag = (on: boolean) => (event: DragEvent) => {
    event.preventDefault();
    setOver(on);
  };

  let message;
  if (upload.phase === 'uploading') {
    message = (
      <small>
        <Spinner />
        {t('uploading')}
      </small>
    );
  } else if (upload.phase === 'error') {
    message = <small className={styles.uploadError}>{problemText(upload.problem)}</small>;
  } else if (checking) {
    message = (
      <small>
        <Spinner />
        {t('checking')}
      </small>
    );
  } else {
    message = <small>{present ? t('uploaded') : t(`${purpose}Hint`)}</small>;
  }

  const busy = upload.phase === 'uploading';
  return (
    <div
      className={over ? `${styles.upload} ${styles.over}` : styles.upload}
      data-kind={purpose}
      onDragEnter={drag(true)}
      onDragOver={drag(true)}
      onDragLeave={drag(false)}
      onDrop={(event) => {
        drag(false)(event);
        if (!busy) take(event.dataTransfer.files[0]);
      }}
    >
      <div className={styles.uploadThumb}>
        <Icon name={purpose === 'avatar' ? 'person' : 'picture'} />
        {shown !== null && <img src={shown} alt="" />}
      </div>
      <div>
        <b>{t(purpose)}</b>
        <span aria-live="polite">{message}</span>
      </div>
      <div className={styles.uploadActions}>
        <label className={styles.pickFile} aria-disabled={busy || undefined}>
          <input
            ref={input}
            type="file"
            accept={PICTURE_TYPES.join(',')}
            aria-label={purpose === 'avatar' ? t('chooseAvatar') : t('chooseCover')}
            disabled={busy}
            onChange={(event) => {
              take(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <span>{present ? t('replace') : t('choose')}</span>
        </label>
        {present && (
          <button
            className={styles.remove}
            type="button"
            aria-label={purpose === 'avatar' ? t('removeAvatar') : t('removeCover')}
            onClick={() => {
              pictures.remove(purpose);
              input.current?.focus();
            }}
          >
            {t('remove')}
          </button>
        )}
      </div>
    </div>
  );
}
