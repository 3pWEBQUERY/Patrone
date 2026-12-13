'use client';

import { REPORT_TEXT_MAX_LENGTH, reportProblems } from '@aera/domain';
import { Button, Dialog, TextAreaField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { inboxPaths } from './model';
import styles from './Inbox.module.css';

/** The problems the moderation texts explain (moderation.errors). */
const KNOWN = [
  'description_missing',
  'description_too_long',
  'already_reported',
  'not_found',
  'rate_limited',
] as const;
type Known = (typeof KNOWN)[number];

function isKnown(code: string): code is Known {
  return (KNOWN as readonly string[]).includes(code);
}

/**
 * Reports a message and its attachment to the moderation (F-73 point 11):
 * the fan of the conversation or the page's team. The moderation sees only
 * this message.
 */
export function MessageReport({
  creatorId,
  messageId,
  subject,
  csrfToken,
  onClose,
}: {
  creatorId: string;
  messageId: string;
  /** How the reporter knows the message: who wrote it, and when. */
  subject: string;
  csrfToken: string;
  onClose: () => void;
}) {
  const t = useTranslations('moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const formId = useId();

  const text = (code: string) => (isKnown(code) ? t(`errors.${code}`) : general(code));

  async function send(event: FormEvent) {
    event.preventDefault();
    const [problem] = reportProblems({ kind: 'report', description });
    if (problem !== undefined) {
      setError(text(problem));
      return;
    }
    setBusy(true);
    const result = await callApi(inboxPaths.report(creatorId, messageId), {
      method: 'POST',
      body: { description },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) setSent(true);
    else setError(text(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title.message')}
      lede={t('lede')}
      closeLabel={common('close')}
      actions={
        sent ? (
          <Button variant="black" onClick={onClose}>
            {common('close')}
          </Button>
        ) : (
          <>
            <Button variant="line" onClick={onClose}>
              {common('cancel')}
            </Button>
            <Button type="submit" form={formId} variant="black" disabled={busy}>
              {t('send')}
            </Button>
          </>
        )
      }
    >
      <p className={styles.quiet}>{subject}</p>
      {sent ? (
        <p className={styles.text} role="status">
          {t('sent')}
        </p>
      ) : (
        <form id={formId} noValidate onSubmit={(event) => void send(event)}>
          <TextAreaField
            label={t('description')}
            hint={t('descriptionHint')}
            rows={4}
            maxLength={REPORT_TEXT_MAX_LENGTH}
            required
            disabled={busy}
            value={description}
            error={error ?? undefined}
            onChange={(event) => {
              setDescription(event.target.value);
              setError(null);
            }}
          />
        </form>
      )}
    </Dialog>
  );
}
