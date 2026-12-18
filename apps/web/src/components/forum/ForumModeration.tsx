'use client';

import {
  DECISION_MAX_LENGTH,
  decisionProblem,
  FORUM_REPORT_GROUNDS,
  REPORT_TEXT_MAX_LENGTH,
  reportTextProblem,
} from '@aera/domain';
import { Button, ButtonLink, ChipGroup, Dialog, TextAreaField, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  forumPaths,
  type ForumsView,
  type QueuedReport,
  type ReportGround,
  type ReportsView,
} from './model';
import styles from './Forum.module.css';

/**
 * The moderation of the forum (F-95 point 1): fans report a topic or an
 * answer, either to the page's team, against the rules of the page, or to
 * the moderation of Aera, as illegal. The team works through its queue in
 * the studio: it removes what was reported, with a reason the author gets
 * by e-mail, or dismisses the report. Who reported is not told to the team.
 */

/** What a fan reports: a topic, or an answer in it. */
export interface ForumReportSubject {
  readonly topicId: string;
  readonly replyId: string | null;
  /** How the fan knows it: the topic's title, or who wrote the answer. */
  readonly name: string;
}

const REPORT_ERRORS = [
  'description_missing',
  'description_too_long',
  'already_reported',
  'not_found',
  'rate_limited',
  'forum_report_not_allowed',
] as const;
type ReportError = (typeof REPORT_ERRORS)[number];

function isReportError(code: string): code is ReportError {
  return (REPORT_ERRORS as readonly string[]).includes(code);
}

/** «Melden» on a topic or an answer: the ground, what is wrong, and where it went. */
export function ForumReportDialog({
  creatorId,
  csrfToken,
  signInUrl,
  subject,
  onClose,
}: {
  creatorId: string;
  csrfToken: string | null;
  /** Where a visitor signs in; null where everyone is signed in. */
  signInUrl: string | null;
  subject: ForumReportSubject;
  onClose: () => void;
}) {
  const t = useTranslations('forum.report');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [ground, setGround] = useState<ReportGround | null>(null);
  const [description, setDescription] = useState('');
  const [groundError, setGroundError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<ReportGround | null>(null);
  const formId = useId();
  const reply = subject.replyId !== null;

  const text = (code: string) =>
    isReportError(code) ? t(`errors.${code}`, { max: REPORT_TEXT_MAX_LENGTH }) : general(code);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (csrfToken === null) return;
    const problem = reportTextProblem(description);
    setGroundError(ground === null ? t('groundMissing') : null);
    setError(problem === null ? null : text(problem));
    if (ground === null || problem !== null) return;
    setBusy(true);
    const result = await callApi(forumPaths.report(creatorId, subject.topicId, subject.replyId), {
      method: 'POST',
      body: { ground, description },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) setSent(ground);
    else setError(text(result.code));
  }

  let body: ReactNode;
  let actions: ReactNode;
  if (sent !== null) {
    body = (
      <p className={styles.note} role="status" data-forum-report-sent={sent}>
        {sent === 'rules' ? t('sentRules') : t('sentIllegal')}
      </p>
    );
    actions = (
      <Button variant="black" onClick={onClose}>
        {common('close')}
      </Button>
    );
  } else if (csrfToken === null) {
    body = <p className={styles.note}>{t('signIn')}</p>;
    actions = (
      <>
        <Button variant="line" onClick={onClose}>
          {common('cancel')}
        </Button>
        {signInUrl !== null && (
          <ButtonLink variant="black" href={signInUrl}>
            {t('signInAction')}
          </ButtonLink>
        )}
      </>
    );
  } else {
    body = (
      <form
        id={formId}
        className={styles.reportForm}
        noValidate
        onSubmit={(event) => void send(event)}
      >
        <div>
          <ChipGroup<ReportGround | ''>
            legend={t('ground')}
            options={FORUM_REPORT_GROUNDS.map((value) => ({
              value,
              label: t(`grounds.${value}`),
            }))}
            value={ground ?? ''}
            onChange={(next) => {
              if (next === '') return;
              setGround(next);
              setGroundError(null);
            }}
          />
          {ground !== null && <p className={styles.note}>{t(`goesTo.${ground}`)}</p>}
          {groundError !== null && (
            <p className={styles.problem} role="alert">
              {groundError}
            </p>
          )}
        </div>
        <TextAreaField
          label={t('description')}
          hint={t('descriptionHint')}
          value={description}
          error={error ?? undefined}
          disabled={busy}
          required
          rows={4}
          onChange={(event) => {
            setDescription(event.target.value);
            setError(null);
          }}
        />
      </form>
    );
    actions = (
      <>
        <Button variant="line" onClick={onClose}>
          {common('cancel')}
        </Button>
        <Button type="submit" form={formId} variant="black" disabled={busy}>
          {t('send')}
        </Button>
      </>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={reply ? t('titleReply') : t('titleTopic')}
      lede={t('lede')}
      closeLabel={common('close')}
      actions={actions}
    >
      <p className={styles.reportSubject} data-forum-report-subject="">
        {subject.name}
      </p>
      {body}
    </Dialog>
  );
}

/** «Moderation» on the right of the studio's forum (image 7): the open reports. */
export function ModerationCard({ forums, onReview }: { forums: ForumsView; onReview: () => void }) {
  const t = useTranslations('forum.moderation');
  const titleId = useId();
  const open = forums.moderation?.openReports ?? 0;
  return (
    <section className={styles.sideCard} aria-labelledby={titleId} data-studio-forum-moderation="">
      <h3 id={titleId}>{t('title')}</h3>
      <p className={styles.sideRow}>
        <span data-open-reports={open}>{t('open', { count: open })}</span>
        {open > 0 && (
          <Button variant="line" size="small" onClick={onReview} data-reports-review="">
            {t('review')}
          </Button>
        )}
      </p>
    </section>
  );
}

/** The team's queue: each open report with «Entfernen» and «Verwerfen». */
export function ReportQueue({
  creatorId,
  csrfToken,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  onClose: () => void;
  /** A report was decided: the board and the card follow. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [view, setView] = useState<ReportsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<QueuedReport | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const result = await callApi<ReportsView>(forumPaths.reports(creatorId));
    if (result.ok) {
      setView(result.data);
      setProblem(null);
    } else setProblem(general(result.code));
  }, [creatorId, general]);

  useEffect(() => {
    let current = true;
    void callApi<ReportsView>(forumPaths.reports(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general]);

  async function dismiss(report: QueuedReport) {
    const result = await callApi<{ closed: number }>(
      forumPaths.dismissReport(creatorId, report.id),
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
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        {view === null && problem === null && <p className={styles.note}>{t('loading')}</p>}
        {view !== null && view.reports.length === 0 && (
          <p className={styles.note} data-reports-empty="">
            {t('empty')}
          </p>
        )}
        {view !== null && view.reports.length > 0 && (
          <ol className={styles.queue}>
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
          <p className={styles.note}>
            {t('morePending', { count: view.total - view.reports.length })}
          </p>
        )}
        <p className="sr-only" role="status">
          {note}
        </p>
      </Dialog>
      {removing !== null && (
        <RemoveDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          report={removing}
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
  report: QueuedReport;
  onRemove: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations('forum.moderation');
  const format = useFormatter();
  const { target } = report;
  const title = target.topicTitle ?? t('topicGone');
  const author = target.authorName ?? t('authorGone');
  return (
    <article className={styles.queueItem} data-queued-report={report.id}>
      <p className={styles.queueWhat}>
        {target.type === 'topic' ? t('topic', { title, author }) : t('reply', { title, author })}
      </p>
      {target.excerpt !== null && (
        <blockquote className={styles.queueExcerpt}>{target.excerpt}</blockquote>
      )}
      <p className={styles.queueReport}>
        <span className={styles.queueLabel}>
          {t('reported', {
            date: format.dateTime(new Date(report.createdAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </span>{' '}
        {report.description}
      </p>
      {target.removed && <p className={styles.note}>{t('alreadyGone')}</p>}
      <p className={styles.queueActions}>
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

const REMOVE_ERRORS = ['reason_missing', 'reason_too_long', 'forum_report_gone'] as const;
type RemoveError = (typeof REMOVE_ERRORS)[number];

function isRemoveError(code: string): code is RemoveError {
  return (REMOVE_ERRORS as readonly string[]).includes(code);
}

/** «Entfernen» with the reason the author gets by e-mail. */
function RemoveDialog({
  creatorId,
  csrfToken,
  report,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  report: QueuedReport;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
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
    const result = await callApi<{ closed: number }>(
      forumPaths.removeReported(creatorId, report.id),
      { method: 'POST', body: { reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone(t('removed', { count: result.data.closed }));
    else setError(text(result.code));
  }

  const topic = report.target.type === 'topic';
  return (
    <Dialog
      open
      onClose={onClose}
      title={topic ? t('removeTopicTitle') : t('removeReplyTitle')}
      lede={topic ? t('removeTopicLede') : t('removeReplyLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" disabled={busy}>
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
