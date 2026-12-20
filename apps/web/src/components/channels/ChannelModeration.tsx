'use client';

import { DECISION_MAX_LENGTH, decisionProblem } from '@aera/domain';
import { Button, Dialog, Switch, TextAreaField, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { forumPaths, type ModerationSettings } from '../forum/model';
import {
  channelPaths,
  type ChannelHeldItem,
  type ChannelHeldView,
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
 * The word filter and its list are the forum's: switched on, what a fan
 * writes with a listed word waits for the team to release or decline it.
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
  csrfToken,
  version,
  onReview,
  onReviewHeld,
  onReviewPeople,
  onEditWords,
  onChanged,
}: {
  creatorId: string;
  csrfToken: string;
  /** Counts up when something changed: the card reads again. */
  version: number;
  onReview: () => void;
  onReviewHeld: () => void;
  /** «Ansehen»: whom the team keeps from writing now. */
  onReviewPeople: () => void;
  /** «Wörter bearbeiten», with the list as it is now. */
  onEditWords: (words: readonly string[]) => void;
  /** The switch was saved: the card follows. */
  onChanged: (text: string) => void;
}) {
  const t = useTranslations('channels.moderation');
  const general = useGeneralError();
  const titleId = useId();
  const [view, setView] = useState<ChannelModerationView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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

  async function change(on: boolean) {
    if (view === null) return;
    const before = view;
    setView({ ...view, filter: on });
    setProblem(null);
    setSaving(true);
    const result = await callApi<ModerationSettings>(forumPaths.moderation(creatorId), {
      method: 'PUT',
      csrfToken,
      body: { filter: on },
    });
    setSaving(false);
    if (!result.ok) {
      setView(before);
      setProblem(general(result.code));
      return;
    }
    onChanged(t(on ? 'filterOn' : 'filterOff'));
  }

  const open = view?.openReports ?? 0;
  const held = view?.held ?? 0;
  const restrained = view?.restrained ?? 0;
  const words = view?.words.length ?? 0;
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
          {held > 0 && (
            <p className={forumStyles.sideRow}>
              <span data-held={held}>{t('held', { count: held })}</span>
              <Button
                variant="line"
                size="small"
                aria-label={t('reviewHeld')}
                onClick={onReviewHeld}
                data-held-review=""
              >
                {t('review')}
              </Button>
            </p>
          )}
          {restrained > 0 && (
            <p className={forumStyles.sideRow}>
              <span data-restrained={restrained}>{t('restrained', { count: restrained })}</span>
              <Button
                variant="line"
                size="small"
                aria-label={t('showRestrained')}
                onClick={onReviewPeople}
                data-restrained-show=""
              >
                {t('show')}
              </Button>
            </p>
          )}
          <div className={forumStyles.moderationSwitch}>
            <label htmlFor={`${titleId}-filter`}>{t('filter')}</label>
            <Switch
              id={`${titleId}-filter`}
              checked={view.filter}
              disabled={saving}
              aria-describedby={`${titleId}-words`}
              onChange={(event) => void change(event.target.checked)}
              data-moderation-filter=""
            />
            <p id={`${titleId}-words`} className={forumStyles.note} data-filter-words={words}>
              {words === 0 ? t('noWords') : t('wordCount', { count: words })} {t('shared')}
            </p>
            <TextButton
              className={forumStyles.addArea}
              onClick={() => onEditWords(view.words)}
              data-words-edit=""
            >
              {t('editWords')}
            </TextButton>
          </div>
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

const HELD_ERRORS = ['reason_missing', 'reason_too_long', 'channel_held_gone'] as const;
type HeldError = (typeof HELD_ERRORS)[number];

function isHeldError(code: string): code is HeldError {
  return (HELD_ERRORS as readonly string[]).includes(code);
}

/** «Nachrichten freigeben»: what the word filter holds back, oldest first. */
export function ChannelHeldQueue({
  creatorId,
  csrfToken,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  onClose: () => void;
  /** Something was decided: the channels and the card follow. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('channels.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [view, setView] = useState<ChannelHeldView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [declining, setDeclining] = useState<ChannelHeldItem | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const result = await callApi<ChannelHeldView>(channelPaths.held(creatorId));
    if (result.ok) {
      setView(result.data);
      setProblem(null);
    } else setProblem(general(result.code));
  }, [creatorId, general]);

  useEffect(() => {
    let current = true;
    void callApi<ChannelHeldView>(channelPaths.held(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general]);

  async function release(item: ChannelHeldItem) {
    const result = await callApi(channelPaths.releaseHeld(creatorId, item.id), {
      method: 'POST',
      csrfToken,
    });
    if (!result.ok) {
      setNote(
        result.code === 'channel_held_gone'
          ? t('errors.channel_held_gone')
          : result.status === 404
            ? t('errors.held_decided')
            : general(result.code),
      );
      onDone('');
      await load();
      return;
    }
    const text = t('released');
    setNote(text);
    onDone(text);
    await load();
  }

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={t('heldTitle')}
        lede={t('heldLede')}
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
        {view === null && problem === null && (
          <p className={forumStyles.note}>{t('heldLoading')}</p>
        )}
        {view !== null && view.items.length === 0 && (
          <p className={forumStyles.note} data-held-empty="">
            {t('heldEmpty')}
          </p>
        )}
        {view !== null && view.items.length > 0 && (
          <ol className={forumStyles.queue}>
            {view.items.map((item) => (
              <li key={item.id}>
                <HeldItem
                  creatorId={creatorId}
                  item={item}
                  onRelease={() => void release(item)}
                  onDecline={() => setDeclining(item)}
                />
              </li>
            ))}
          </ol>
        )}
        {view !== null && view.total > view.items.length && (
          <p className={forumStyles.note}>
            {t('heldMore', { count: view.total - view.items.length })}
          </p>
        )}
        <p className="sr-only" role="status">
          {note}
        </p>
      </Dialog>
      {declining !== null && (
        <HeldDeclineDialog
          csrfToken={csrfToken}
          path={channelPaths.declineHeld(creatorId, declining.id)}
          onClose={() => setDeclining(null)}
          onDone={(text) => {
            setDeclining(null);
            setNote(text);
            onDone(text);
            void load();
          }}
        />
      )}
    </>
  );
}

function HeldItem({
  creatorId,
  item,
  onRelease,
  onDecline,
}: {
  creatorId: string;
  item: ChannelHeldItem;
  onRelease: () => void;
  onDecline: () => void;
}) {
  const t = useTranslations('channels.moderation');
  const messageT = useTranslations('channels.message');
  const format = useFormatter();
  const what = {
    author: item.authorName ?? t('authorGone'),
    channel: item.channelName,
  };
  return (
    <article className={forumStyles.queueItem} data-held-item={item.id}>
      <p className={forumStyles.queueWhat}>
        {item.parentId === null ? t('message', what) : t('answer', what)}
      </p>
      {item.text !== '' && (
        <blockquote className={forumStyles.queueExcerpt}>{item.text}</blockquote>
      )}
      {item.pictures.length > 0 && (
        <p className={forumStyles.heldPictures}>
          {item.pictures.map((picture, index) => (
            <img
              key={picture.id}
              src={channelPaths.picture(creatorId, picture.id, 'w480')}
              width={picture.width ?? undefined}
              height={picture.height ?? undefined}
              alt={messageT('picture', { position: index + 1, count: item.pictures.length })}
              loading="lazy"
            />
          ))}
        </p>
      )}
      <p className={forumStyles.queueReport}>
        <span className={forumStyles.queueLabel}>
          {t('heldAt', {
            date: format.dateTime(new Date(item.createdAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </span>{' '}
        {t('reasonFilter')}
      </p>
      {item.words.length > 0 && (
        <p className={forumStyles.wordHits} aria-label={t('wordsFound')}>
          {item.words.map((word) => (
            <span key={word} className={forumStyles.chipHeld} data-held-word={word}>
              {word}
            </span>
          ))}
        </p>
      )}
      <p className={forumStyles.queueActions}>
        <Button variant="black" size="small" onClick={onRelease} data-held-release="">
          {t('release')}
        </Button>
        <TextButton onClick={onDecline} data-held-decline="">
          {t('decline')}
        </TextButton>
      </p>
    </article>
  );
}

/** «Ablehnen» with the reason its author gets by e-mail. */
function HeldDeclineDialog({
  csrfToken,
  path,
  onClose,
  onDone,
}: {
  csrfToken: string;
  path: string;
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
    isHeldError(code)
      ? t(`errors.${code}`, { max: DECISION_MAX_LENGTH })
      : code === 'not_found'
        ? t('errors.held_decided')
        : general(code);

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = decisionProblem(reason);
    if (problem !== null) {
      setError(text(problem));
      return;
    }
    setBusy(true);
    const result = await callApi(path, { method: 'POST', body: { reason }, csrfToken });
    setBusy(false);
    if (result.ok) onDone(t('declined'));
    else setError(text(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('declineTitle')}
      lede={t('declineLede')}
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
            data-decline-confirm=""
          >
            {t('declineConfirm')}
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
