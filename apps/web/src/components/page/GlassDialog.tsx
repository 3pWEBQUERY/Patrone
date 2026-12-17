'use client';

import {
  GLASS_STRENGTHS,
  GLASS_TEXT_MAX_LENGTH,
  TEASER_LENGTHS,
  type GlassTextProblem,
  type TeaserLength,
} from '@aera/domain';
import { Button, Dialog, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import type { GlassSettings, GlassStrength } from './model';
import { readGlass } from './posts';
import offerStyles from './OfferDialogs.module.css';
import styles from './PostDialog.module.css';

/**
 * The frosted glass of the page (PRD M-7): how strong it is, what fans
 * without access still see, and the creator's words over it. The template
 * has the glass but no settings for it; the dialog is built from the
 * template's form parts (F-06). A post can have its own (PostDialog).
 */

const DETAILS = [
  'showTitle',
  'showDate',
  'showMediaCount',
  'showDuration',
  'showFileDetails',
  'showCommentCount',
] as const;
type Detail = (typeof DETAILS)[number];

/** Duration and file details would tell the number of files: they need it shown. */
const NEEDS_COUNT: ReadonlySet<Detail> = new Set(['showDuration', 'showFileDetails']);

export function GlassFields({
  value,
  onChange,
  ids,
  textProblem,
  firstRef,
  wordsOnly = false,
}: {
  value: GlassSettings;
  onChange: (next: GlassSettings) => void;
  ids: (key: string) => string;
  textProblem: GlassTextProblem | null;
  firstRef?: RefObject<HTMLInputElement | null>;
  /** Only the words over the glass and the details: the studio's editor has the rest beside. */
  wordsOnly?: boolean;
}) {
  const t = useTranslations('glass');
  const posts = useTranslations('posts');
  return (
    <>
      {!wordsOnly && (
        <fieldset className={styles.fieldset}>
          <legend>{t('strength')}</legend>
          <div className={styles.choices}>
            {GLASS_STRENGTHS.map((strength: GlassStrength, index) => (
              <label key={strength} className={styles.choice}>
                <input
                  ref={index === 0 ? firstRef : undefined}
                  id={ids(`strength-${strength}`)}
                  type="radio"
                  name={ids('strength')}
                  value={strength}
                  checked={value.strength === strength}
                  onChange={() => onChange({ ...value, strength })}
                />
                <i aria-hidden="true" />
                <b>{t(`strengths.${strength}`)}</b>
                <small>{t(`strengthsText.${strength}`)}</small>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <TextField
        id={ids('glass-text')}
        label={t('text')}
        hint={t('textHint', { max: GLASS_TEXT_MAX_LENGTH })}
        maxLength={GLASS_TEXT_MAX_LENGTH * 2}
        value={value.text}
        error={
          textProblem === 'too_long' ? t('textTooLong', { max: GLASS_TEXT_MAX_LENGTH }) : undefined
        }
        onChange={(event) => onChange({ ...value, text: event.target.value })}
      />
      <fieldset className={styles.fieldset}>
        <legend>{t('details')}</legend>
        <div className={styles.detailChecks}>
          {DETAILS.map((detail) => {
            const off = NEEDS_COUNT.has(detail) && !value.showMediaCount;
            return (
              <label key={detail} className={styles.checkLine}>
                <input
                  id={ids(detail)}
                  type="checkbox"
                  checked={value[detail] && !off}
                  disabled={off}
                  aria-describedby={off ? ids('needs-count') : undefined}
                  onChange={(event) => onChange({ ...value, [detail]: event.target.checked })}
                />
                {t(`detail.${detail}`)}
              </label>
            );
          })}
        </div>
        {!value.showMediaCount && (
          <p className={offerStyles.hint} id={ids('needs-count')}>
            {t('needsCount')}
          </p>
        )}
      </fieldset>
      {!wordsOnly && (
        <fieldset className={styles.fieldset} aria-describedby={ids('teaser-hint')}>
          <legend>{t('teaser')}</legend>
          <p className={offerStyles.hint} id={ids('teaser-hint')}>
            {t('teaserHint', { mark: posts('mark') })}
          </p>
          <div className={styles.choices}>
            {TEASER_LENGTHS.map((teaser: TeaserLength) => (
              <label key={teaser} className={styles.choice}>
                <input
                  id={ids(`teaser-${teaser}`)}
                  type="radio"
                  name={ids('teaser')}
                  value={teaser}
                  checked={value.teaser === teaser}
                  onChange={() => onChange({ ...value, teaser })}
                />
                <i aria-hidden="true" />
                <b>{t(`teasers.${teaser}`)}</b>
                <small>{t(`teasersText.${teaser}`)}</small>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </>
  );
}

/** «Milchglas einstellen»: the glass of every post without its own. */
export function GlassDialog({
  glass,
  onSave,
  onClosed,
}: {
  glass: GlassSettings;
  /** Null once saved, else the API's code. */
  onSave: (glass: GlassSettings) => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('glass');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [value, setValue] = useState(glass);
  const [textProblem, setTextProblem] = useState<GlassTextProblem | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(true);
  const tried = useRef(false);
  const formId = useId();
  const ids = (key: string) => `${formId}-${key}`;
  const firstRef = useRef<HTMLInputElement>(null);

  function update(next: GlassSettings) {
    setValue(next);
    if (tried.current) {
      const result = readGlass(next);
      setTextProblem(result.ok ? null : result.errors.text);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    tried.current = true;
    const result = readGlass(value);
    if (!result.ok) {
      setTextProblem(result.errors.text);
      document.getElementById(ids('glass-text'))?.focus();
      return;
    }
    setTextProblem(null);
    setProblem(null);
    setSaving(true);
    void onSave(result.body).then((code) => {
      setSaving(false);
      if (code === null) setOpen(false);
      else if (code === 'glass_text_too_long') setTextProblem('too_long');
      else setProblem(general(code));
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={firstRef}
      actions={
        <Button type="submit" form={formId} disabled={saving} aria-busy={saving || undefined}>
          {t('save')}
        </Button>
      }
    >
      <form id={formId} className={offerStyles.form} noValidate onSubmit={submit}>
        <GlassFields
          value={value}
          onChange={update}
          ids={ids}
          textProblem={textProblem}
          firstRef={firstRef}
        />
        {problem !== null && (
          <p className={offerStyles.error} role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}
