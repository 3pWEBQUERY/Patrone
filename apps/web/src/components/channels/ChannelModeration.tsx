'use client';

import { DECISION_MAX_LENGTH, decisionProblem } from '@aera/domain';
import { Button, Dialog, TextAreaField, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  channelPaths,
  type ChannelModerationView,
  type ChannelQueuedReport,
  type ChannelReportsView,
} from './model';
import forumStyles from '../forum/Forum.module.css';

/**
 * The moderation of the channels (F-98 point 4), as in the forum and with
 * it: fans report a message to the page's team, against its rules, or to
 * the moderation of Aera, as illegal. The team works through its queue in
 * the studio beside the channels, and removes any message itself, with a
 * reason its author gets by e-mail. Who reported is not told to the team.
 */

const REMOVE_ERRORS = [
  'reason_missing',
  'reason_too_long',
  'channel_report_gone',
  'not_found',
] as const;
type RemoveError = (typeof REMOVE_ERRORS)[number];

function isRemoveError(code: string): code is RemoveError {
  return (REMOVE_ERRORS as readonly string[]).includes(code);
}

/** «Moderation» below the list of channels in the studio. */
export function ChannelModerationCard({
  creatorId,
  version,
  onReview,
}: {
  creatorId: string;
  /** Counts up when something changed: the card reads again. */
  version: number;
  onReview: () => void;
}) {
  const t = useTranslations('channels.moderation');
  const general = useGeneralError();
  const titleId = useId();
  const [view, setView] = useState<ChannelModerationView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<ChannelModerationView>(channelPaths.moderation(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setView(result.data);
        setProblem(null);
      } else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general, version]);

  const open = view?.openReports ?? 0;
  return (
    <section
      className={forumStyles.sideCard}
      aria-labelledby={titleId}
      data-studio-channel-moderation=""
    >
      <h3 id={titleId}>{t('title')}</h3>
      {view !== null && (
        <div className={forumStyles.moderationRows}>
          <p className={forumStyles.sideRow}>
            <span data-open-reports={open}>{t('open', { count: open })}</span>
            {open > 0 && (
              <Button
                variant="line"
                size="small"
                aria-label={t('reviewReports')}
                onClick={onReview}
                data-reports-review=""
              >
                {t('review')}
              </Button>
            )}
          </p>
        </div>
      )}
      {problem !== null && (
        <p className={forumStyles.problem} role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** «Meldungen prüfen»: the open reports, oldest first, each removed or dismissed. */
export function ChannelReportQueue({
  creatorId,
  csrfToken,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  onClose: () => void;
  /** A report was decided: the channels and the card follow. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('channels.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [view, setView] = useState<ChannelReportsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ChannelQueuedReport | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const result = await callApi<ChannelReportsView>(channelPaths.reports(creatorId));
    if (result.ok) {
      setView(result.data);
      setProblem(null);
    } else setProblem(general(result.code));
  }, [creatorId, general]);

  useEffect(() => {
    let current = true;
    void callApi<ChannelReportsView>(channelPaths.reports(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general]);

  async function dismiss(report: ChannelQueuedReport) {
    const result = await callApi<{ closed: number }>(
      channelPaths.dismissReport(creatorId, report.id),
      { method: 'POST', csrfToken },
    );
    if (!result.ok) {
      setNote(general(result.code));
      return;
    }
    const text = t('dismissed');
    setNote(text);
    onDone(text);
    await load();
  }

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={t('queueTitle')}
        lede={t('queueLede')}
        closeLabel={common('close')}
        actions={
          <Button variant="black" onClick={onClose}>
            {common('close')}
          </Button>
        }
      >
        {problem !== null && (
          <p className={forumStyles.problem} role="alert">
            {problem}
          </p>
        )}
        {view === null && problem === null && <p className={forumStyles.note}>{t('loading')}</p>}
        {view !== null && view.reports.length === 0 && (
          <p className={forumStyles.note} data-reports-empty="">
            {t('empty')}
          </p>
        )}
        {view !== null && view.reports.length > 0 && (
          <ol className={forumStyles.queue}>
            {view.reports.map((report) => (
              <li key={report.id}>
                <QueuedReportItem
                  report={report}
                  onRemove={() => setRemoving(report)}
                  onDismiss={() => void dismiss(report)}
                />
              </li>
            ))}
          </ol>
        )}
        {view !== null && view.total > view.reports.length && (
          <p className={forumStyles.note}>
            {t('morePending', { count: view.total - view.reports.length })}
          </p>
        )}
        <p className="sr-only" role="status">
          {note}
        </p>
      </Dialog>
      {removing !== null && (
        <ChannelRemoveDialog
          csrfToken={csrfToken}
          path={channelPaths.removeReported(creatorId, removing.id)}
          author="fan"
          onClose={() => setRemoving(null)}
          onDone={(text) => {
            setRemoving(null);
            setNote(text);
            onDone(text);
            void load();
          }}
        />
      )}
    </>
  );
}

function QueuedReportItem({
  report,
  onRemove,
  onDismiss,
}: {
  report: ChannelQueuedReport;
  onRemove: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations('channels.moderation');
  const format = useFormatter();
  const { target } = report;
  const what = {
    author: target.authorName ?? t('authorGone'),
    channel: target.channelName,
  };
  return (
    <article className={forumStyles.queueItem} data-queued-report={report.id}>
      <p className={forumStyles.queueWhat}>
        {target.parentId === null ? t('message', what) : t('answer', what)}
      </p>
      {target.excerpt !== null && (
        <blockquote className={forumStyles.queueExcerpt}>{target.excerpt}</blockquote>
      )}
      {target.pictures > 0 && (
        <p className={forumStyles.note}>{t('pictures', { count: target.pictures })}</p>
      )}
      <p className={forumStyles.queueReport}>
        <span className={forumStyles.queueLabel}>
          {t('reported', {
            date: format.dateTime(new Date(report.createdAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </span>{' '}
        {report.description}
      </p>
      {target.removed && <p className={forumStyles.note}>{t('alreadyGone')}</p>}
      <p className={forumStyles.queueActions}>
        {!target.removed && (
          <Button variant="black" size="small" onClick={onRemove} data-report-remove="">
            {t('remove')}
          </Button>
        )}
        <TextButton onClick={onDismiss} data-report-dismiss="">
          {t('dismiss')}
        </TextButton>
      </p>
    </article>
  );
}

/**
 * «Entfernen» with the reason its author gets by e-mail: from the queue, or
 * by the team on any message. What the team wrote under the page's name
 * gets no e-mail.
 */
export function ChannelRemoveDialog({
  csrfToken,
  path,
  author,
  onClose,
  onDone,
}: {
  csrfToken: string;
  /** Where the removal is sent. */
  path: string;
  /** Who wrote it: a fan gets the reason, the team does not. */
  author: 'fan' | 'creator';
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const t = useTranslations('channels.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  const text = (code: string) =>
    isRemoveError(code) ? t(`errors.${code}`, { max: DECISION_MAX_LENGTH }) : general(code);

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = decisionProblem(reason);
    if (problem !== null) {
      setError(text(problem));
      return;
    }
    setBusy(true);
    const result = await callApi<{ closed: number }>(path, {
      method: 'POST',
      body: { reason },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) onDone(t('done', { count: result.data.closed }));
    else setError(text(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('removeTitle')}
      lede={t('removeLede', { author })}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="black"
            disabled={busy}
            data-remove-confirm=""
          >
            {t('removeConfirm')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void save(event)}>
        <TextAreaField
          label={t('reason')}
          hint={t('reasonHint')}
          value={reason}
          error={error ?? undefined}
          disabled={busy}
          required
          rows={3}
          onChange={(event) => {
            setReason(event.target.value);
            setError(null);
          }}
        />
      </form>
    </Dialog>
  );
}
