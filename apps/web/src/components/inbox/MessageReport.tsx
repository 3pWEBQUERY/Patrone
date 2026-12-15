'use client';

import { REPORT_TEXT_MAX_LENGTH, reportProblems, type ReportReason } from '@aera/domain';
import { Button, Dialog, TextAreaField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { ReportReasons } from '../page/Reporting';
import { inboxPaths } from './model';
import styles from './Inbox.module.css';

/** The problems the moderation texts explain (moderation.errors). */
const KNOWN = [
  'reason_missing',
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
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [description, setDescription] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const formId = useId();

  const text = (code: string) => (isKnown(code) ? t(`errors.${code}`) : general(code));

  async function send(event: FormEvent) {
    event.preventDefault();
    const problems = reportProblems({ kind: 'report', reason, description });
    const missingReason = problems.includes('reason_missing');
    const textProblem = problems.find((problem) => problem !== 'reason_missing');
    setReasonError(missingReason ? text('reason_missing') : null);
    setError(textProblem === undefined ? null : text(textProblem));
    if (problems.length > 0) return;
    setBusy(true);
    const result = await callApi(inboxPaths.report(creatorId, messageId), {
      method: 'POST',
      body: { reason, description },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) setSent(true);
    else if (result.code === 'reason_missing') setReasonError(text(result.code));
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
        <form
          id={formId}
          className={styles.reportForm}
          noValidate
          onSubmit={(event) => void send(event)}
        >
          <ReportReasons
            value={reason}
            error={reasonError ?? undefined}
            onChange={(next) => {
              setReason(next);
              setReasonError(null);
            }}
          />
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
