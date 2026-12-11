'use client';

import {
  PAGE_SEO_DESCRIPTION_MAX_LENGTH,
  PAGE_SEO_TITLE_MAX_LENGTH,
  seoDescriptionTooLong,
  seoTitleTooLong,
} from '@aera/domain';
import { Button, Dialog, TextAreaField, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import type { PageSeo } from './model';
import styles from './LaunchRail.module.css';
import offerStyles from './OfferDialogs.module.css';

/**
 * «Suchmaschinen» (PRD S-6): the title and description search engines and
 * link previews show. Empty fields fall back to the page's name and
 * tagline. The template has no such form; it is built from the template's
 * form parts (F-06).
 */
export function SeoDialog({
  seo,
  fallbackTitle,
  tagline,
  onSave,
  onClosed,
}: {
  seo: PageSeo;
  /** What shows when the fields stay empty: the page's title and tagline. */
  fallbackTitle: string;
  tagline: string;
  /** Null once saved, else the API's code. */
  onSave: (seo: PageSeo) => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('page.seo');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [title, setTitle] = useState(seo.title);
  const [description, setDescription] = useState(seo.description);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const formId = useId();
  const first = useRef<HTMLInputElement>(null);
  const titleLong = seoTitleTooLong(title);
  const descriptionLong = seoDescriptionTooLong(description);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (titleLong || descriptionLong) {
      // The field that is too long says so already; it gets the focus.
      event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    if (saving) return;
    setSaving(true);
    setProblem(null);
    void onSave({ title, description }).then((code) => {
      setSaving(false);
      if (code === null) setOpen(false);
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
      initialFocusRef={first}
      actions={
        <Button type="submit" form={formId} loading={saving}>
          {t('save')}
        </Button>
      }
    >
      <form id={formId} className={offerStyles.form} onSubmit={submit} noValidate>
        <TextField
          ref={first}
          label={t('titleLabel')}
          hint={t('titleHint', { title: fallbackTitle })}
          error={titleLong ? t('tooLong', { max: PAGE_SEO_TITLE_MAX_LENGTH }) : undefined}
          value={title}
          placeholder={fallbackTitle}
          onChange={(event) => setTitle(event.target.value)}
        />
        <TextAreaField
          label={t('descriptionLabel')}
          hint={tagline === '' ? t('descriptionHintEmpty') : t('descriptionHint')}
          error={
            descriptionLong ? t('tooLong', { max: PAGE_SEO_DESCRIPTION_MAX_LENGTH }) : undefined
          }
          value={description}
          placeholder={tagline}
          rows={3}
          onChange={(event) => setDescription(event.target.value)}
        />
        {problem !== null && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}
