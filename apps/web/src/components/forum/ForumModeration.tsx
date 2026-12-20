'use client';

import {
  DECISION_MAX_LENGTH,
  decisionProblem,
  filterWordsProblem,
  FORUM_FILTER_WORD_MAX_LENGTH,
  FORUM_FILTER_WORDS_MAX,
  FORUM_REPORT_GROUNDS,
  normalizeFilterWords,
  REPORT_TEXT_MAX_LENGTH,
  reportTextProblem,
} from '@aera/domain';
import { Button, ButtonLink, ChipGroup, Dialog, Switch, TextAreaField, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  forumPaths,
  isForumError,
  RESTRAINT_CHOICES,
  restraintBody,
  wordsFromText,
  type ForumPeopleView,
  type ForumPerson,
  type ForumRestraint,
  type RestraintChoice,
  type ForumsView,
  type HeldItem,
  type HeldView,
  type ModerationSettings,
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
 *
 * What the word filter finds, and the first post of a person where the team
 * asks for it, waits for the team (F-95 points 2 and 3): «Freigeben» shows
 * it to everyone, «Ablehnen» deletes it with a reason the author gets.
 *
 * The team keeps a fan out of writing (F-95 point 4): «Stummschalten» in the
 * forum alone for 1, 7 or 30 days, or the page's block, which holds in the
 * inbox too. The person reads on.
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
  'channel_report_not_allowed',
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
  return (
    <ReportDialog
      csrfToken={csrfToken}
      signInUrl={signInUrl}
      path={forumPaths.report(creatorId, subject.topicId, subject.replyId)}
      title={subject.replyId !== null ? t('titleReply') : t('titleTopic')}
      name={subject.name}
      onClose={onClose}
    />
  );
}

/**
 * «Melden» on anything of the forum or a channel (F-95, F-98 point 4): the
 * ground, what is wrong, and where it went.
 */
export function ReportDialog({
  csrfToken,
  signInUrl,
  path,
  title,
  name,
  onClose,
}: {
  csrfToken: string | null;
  /** Where a visitor signs in; null where everyone is signed in. */
  signInUrl: string | null;
  /** Where the report is sent. */
  path: string;
  title: string;
  /** How the fan knows what they report. */
  name: string;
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
    const result = await callApi(path, {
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
      title={title}
      lede={t('lede')}
      closeLabel={common('close')}
      actions={actions}
    >
      <p className={styles.reportSubject} data-forum-report-subject="">
        {name}
      </p>
      {body}
    </Dialog>
  );
}

/** «Moderation» on the right of the studio's forum (image 7): the queues and switches. */
export function ModerationCard({
  creatorId,
  csrfToken,
  forums,
  onReview,
  onReviewHeld,
  onReviewPeople,
  onEditWords,
  onChanged,
}: {
  creatorId: string;
  csrfToken: string;
  forums: ForumsView;
  onReview: () => void;
  onReviewHeld: () => void;
  onReviewPeople: () => void;
  onEditWords: () => void;
  /** A switch was saved: the board and the card follow. */
  onChanged: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const general = useGeneralError();
  const titleId = useId();
  const moderation = forums.moderation;
  const open = moderation?.openReports ?? 0;
  const held = moderation?.held ?? 0;
  const restrained = moderation?.restrained ?? 0;
  // The switch follows at once and keeps what was saved; the board's next
  // load says the same.
  const [saved, setSaved] = useState<Partial<Record<'filter' | 'firstPostReview', boolean>>>({});
  const switches = {
    filter: saved.filter ?? moderation?.filter ?? false,
    firstPostReview: saved.firstPostReview ?? moderation?.firstPostReview ?? false,
  };
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function change(setting: 'filter' | 'firstPostReview', on: boolean) {
    const before = saved[setting];
    setSaved((now) => ({ ...now, [setting]: on }));
    setProblem(null);
    setSaving(true);
    const result = await callApi<ModerationSettings>(forumPaths.moderation(creatorId), {
      method: 'PUT',
      csrfToken,
      body: { [setting]: on },
    });
    setSaving(false);
    if (!result.ok) {
      setSaved((now) => ({ ...now, [setting]: before }));
      setProblem(general(result.code));
      return;
    }
    onChanged(t(`${setting}${on ? 'On' : 'Off'}`));
  }

  const words = moderation?.words.length ?? 0;
  return (
    <section className={styles.sideCard} aria-labelledby={titleId} data-studio-forum-moderation="">
      <h3 id={titleId}>{t('title')}</h3>
      <div className={styles.moderationRows}>
        <p className={styles.sideRow}>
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
          <p className={styles.sideRow}>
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
          <p className={styles.sideRow}>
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
        <div className={styles.moderationSwitch}>
          <label htmlFor={`${titleId}-filter`}>{t('filter')}</label>
          <Switch
            id={`${titleId}-filter`}
            checked={switches.filter}
            disabled={saving}
            aria-describedby={`${titleId}-words`}
            onChange={(event) => void change('filter', event.target.checked)}
            data-moderation-filter=""
          />
          <p id={`${titleId}-words`} className={styles.note} data-filter-words={words}>
            {words === 0 ? t('noWords') : t('wordCount', { count: words })}
          </p>
          <TextButton className={styles.addArea} onClick={onEditWords} data-words-edit="">
            {t('editWords')}
          </TextButton>
        </div>
        <div className={styles.moderationSwitch}>
          <label htmlFor={`${titleId}-first`}>{t('firstPostReview')}</label>
          <Switch
            id={`${titleId}-first`}
            checked={switches.firstPostReview}
            disabled={saving}
            onChange={(event) => void change('firstPostReview', event.target.checked)}
            data-moderation-first-post=""
          />
        </div>
      </div>
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

const WORDS_ERRORS = ['forum_words_too_many', 'forum_words_too_long', 'forum_words_not_a_word'];

/** «Wörter bearbeiten»: the filter's list, one word or a few words per line. */
export function WordsDialog({
  creatorId,
  csrfToken,
  words,
  lede,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  words: readonly string[];
  /** Says where the list holds back: the forum's text by default. */
  lede?: string;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const errorsT = useTranslations('forum.errors');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const [text, setText] = useState(words.join('\n'));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const problemText = (code: string) =>
    WORDS_ERRORS.includes(code) && isForumError(code)
      ? errorsT(code, {
          max:
            code === 'forum_words_too_many' ? FORUM_FILTER_WORDS_MAX : FORUM_FILTER_WORD_MAX_LENGTH,
        })
      : general(code);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const list = wordsFromText(text);
    const wrong = filterWordsProblem(list);
    if (wrong !== null) {
      setError(problemText(`forum_words_${wrong}`));
      return;
    }
    setBusy(true);
    const result = await callApi<ModerationSettings>(forumPaths.moderation(creatorId), {
      method: 'PUT',
      csrfToken,
      body: { words: normalizeFilterWords(list) },
    });
    setBusy(false);
    if (result.ok) onDone(t('wordsSaved', { count: result.data.words.length }));
    else setError(problemText(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('wordsTitle')}
      lede={lede ?? t('wordsLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy} data-words-save="">
            {t('wordsSave')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void save(event)}>
        <TextAreaField
          label={t('words')}
          hint={t('wordsHint', {
            max: FORUM_FILTER_WORDS_MAX,
            length: FORUM_FILTER_WORD_MAX_LENGTH,
          })}
          value={text}
          error={error ?? undefined}
          disabled={busy}
          rows={8}
          data-words-field=""
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
        />
      </form>
    </Dialog>
  );
}

/** «Beiträge freigeben»: what waits, each with «Freigeben» and «Ablehnen». */
export function HeldQueue({
  creatorId,
  csrfToken,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  onClose: () => void;
  /** Something was decided: the board and the card follow. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const errorsT = useTranslations('forum.errors');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [view, setView] = useState<HeldView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [declining, setDeclining] = useState<HeldItem | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const result = await callApi<HeldView>(forumPaths.held(creatorId));
    if (result.ok) {
      setView(result.data);
      setProblem(null);
    } else setProblem(general(result.code));
  }, [creatorId, general]);

  useEffect(() => {
    let current = true;
    void callApi<HeldView>(forumPaths.held(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general]);

  async function release(item: HeldItem) {
    const result = await callApi(forumPaths.releaseHeld(creatorId, item.kind, item.id), {
      method: 'POST',
      csrfToken,
    });
    if (!result.ok) {
      setNote(
        result.code === 'forum_held_gone' ? errorsT('forum_held_gone') : general(result.code),
      );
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
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        {view === null && problem === null && <p className={styles.note}>{t('heldLoading')}</p>}
        {view !== null && view.items.length === 0 && (
          <p className={styles.note} data-held-empty="">
            {t('heldEmpty')}
          </p>
        )}
        {view !== null && view.items.length > 0 && (
          <ol className={styles.queue}>
            {view.items.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <HeldQueueItem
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
          <p className={styles.note}>{t('heldMore', { count: view.total - view.items.length })}</p>
        )}
        <p className="sr-only" role="status">
          {note}
        </p>
      </Dialog>
      {declining !== null && (
        <DeclineDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          item={declining}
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

function HeldQueueItem({
  creatorId,
  item,
  onRelease,
  onDecline,
}: {
  creatorId: string;
  item: HeldItem;
  onRelease: () => void;
  onDecline: () => void;
}) {
  const t = useTranslations('forum.moderation');
  const forumT = useTranslations('forum');
  const format = useFormatter();
  const title = item.topicTitle;
  const author = item.authorName ?? t('authorGone');
  return (
    <article className={styles.queueItem} data-held-item={item.id} data-held-kind={item.kind}>
      <p className={styles.queueWhat}>
        {item.kind === 'topic' ? t('topic', { title, author }) : t('reply', { title, author })}
      </p>
      {item.text !== '' && <blockquote className={styles.queueExcerpt}>{item.text}</blockquote>}
      {item.linkUrl !== null && (
        <p className={styles.queueReport}>
          <span className={styles.queueLabel}>{t('heldLink')}</span> {item.linkUrl}
        </p>
      )}
      {item.pollOptions.length > 0 && (
        <ul className={styles.queueReport}>
          {item.pollOptions.map((option, index) => (
            <li key={index}>{option}</li>
          ))}
        </ul>
      )}
      {item.pictures.length > 0 && (
        <p className={styles.heldPictures}>
          {item.pictures.map((mediaId, index) => (
            <img
              key={mediaId}
              src={forumPaths.picture(creatorId, mediaId, 'w480')}
              alt={forumT('topic.picture', { position: index + 1, count: item.pictures.length })}
              loading="lazy"
            />
          ))}
        </p>
      )}
      <p className={styles.queueReport}>
        <span className={styles.queueLabel}>
          {t('heldAt', {
            date: format.dateTime(new Date(item.createdAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </span>{' '}
        {item.reason === 'first_post' ? t('reasonFirstPost') : t('reasonFilter')}
      </p>
      {item.words.length > 0 && (
        <p className={styles.wordHits} aria-label={t('wordsFound')}>
          {item.words.map((word) => (
            <span key={word} className={styles.chipHeld} data-held-word={word}>
              {word}
            </span>
          ))}
        </p>
      )}
      <p className={styles.queueActions}>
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

/** «Ablehnen» with the reason the author gets by e-mail. */
function DeclineDialog({
  creatorId,
  csrfToken,
  item,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  item: HeldItem;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const errorsT = useTranslations('forum.errors');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  const text = (code: string) =>
    isRemoveError(code)
      ? t(`errors.${code}`, { max: DECISION_MAX_LENGTH })
      : code === 'forum_held_gone'
        ? errorsT('forum_held_gone')
        : general(code);

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = decisionProblem(reason);
    if (problem !== null) {
      setError(text(problem));
      return;
    }
    setBusy(true);
    const result = await callApi(forumPaths.declineHeld(creatorId, item.kind, item.id), {
      method: 'POST',
      body: { reason },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) onDone(t('declined'));
    else setError(text(result.code));
  }

  const topic = item.kind === 'topic';
  return (
    <Dialog
      open
      onClose={onClose}
      title={topic ? t('declineTopicTitle') : t('declineReplyTitle')}
      lede={t('declineLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" disabled={busy}>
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

/** A fan the team chose from a topic or an answer. */
export interface RestraintSubject {
  readonly userId: string;
  readonly name: string;
}

/** How long a mute holds, or that the page blocks: «bis 25. Dez. 2026, 14:30». */
function useRestraintText() {
  const t = useTranslations('forum.moderation');
  const format = useFormatter();
  return useCallback(
    (restraint: ForumRestraint) =>
      restraint.kind === 'blocked'
        ? t('stateBlocked')
        : t('stateMuted', {
            date: format.dateTime(new Date(restraint.until), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          }),
    [format, t],
  );
}

/**
 * «Stummschalten» on a fan's topic or answer (F-95 point 4): for 1, 7 or
 * 30 days in the forum, or the page's block. Where the person is kept out
 * already, the dialog says how and offers «Aufheben».
 */
export function RestrainDialog({
  creatorId,
  csrfToken,
  subject,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  subject: RestraintSubject;
  onClose: () => void;
  /** Saved: what to announce. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const stateOf = useRestraintText();
  const [person, setPerson] = useState<ForumPerson | null>(null);
  const [choice, setChoice] = useState<RestraintChoice | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  useEffect(() => {
    let current = true;
    void callApi<ForumPerson>(forumPaths.person(creatorId, subject.userId)).then((result) => {
      if (!current) return;
      if (result.ok) setPerson(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general, subject.userId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (choice === null) {
      setChoiceError(t('restrainMissing'));
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<ForumPerson>(forumPaths.restraint(creatorId, subject.userId), {
      method: 'PUT',
      csrfToken,
      body: restraintBody(choice),
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    const saved = result.data.restraint;
    onDone(
      saved === null
        ? t('lifted', { name: subject.name })
        : t('restrainDone', { name: subject.name, state: stateOf(saved) }),
    );
  }

  async function lift() {
    setBusy(true);
    setProblem(null);
    const result = await callApi<ForumPerson>(forumPaths.restraint(creatorId, subject.userId), {
      method: 'DELETE',
      csrfToken,
    });
    setBusy(false);
    if (result.ok) onDone(t('lifted', { name: subject.name }));
    else setProblem(general(result.code));
  }

  const current = person?.restraint ?? null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('restrainTitle', { name: subject.name })}
      lede={t('restrainLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          {current !== null && (
            <Button
              variant="line"
              disabled={busy}
              onClick={() => void lift()}
              data-restraint-lift=""
            >
              {t('lift')}
            </Button>
          )}
          <Button
            type="submit"
            form={formId}
            variant="black"
            disabled={busy || person === null}
            data-restraint-save=""
          >
            {choice === 'blocked' ? t('block') : t('mute')}
          </Button>
        </>
      }
    >
      {person === null && problem === null && <p className={styles.note}>{t('personLoading')}</p>}
      {current !== null && (
        <p className={styles.note} data-restraint-state={current.kind}>
          {stateOf(current)}
        </p>
      )}
      {person !== null && (
        <form
          id={formId}
          className={styles.reportForm}
          noValidate
          onSubmit={(event) => void save(event)}
        >
          <div>
            <ChipGroup<RestraintChoice | ''>
              legend={t('restrainHow')}
              options={RESTRAINT_CHOICES.map((value) => ({
                value,
                label: t(`choices.${value}`),
              }))}
              value={choice ?? ''}
              onChange={(next) => {
                if (next === '') return;
                setChoice(next);
                setChoiceError(null);
              }}
            />
            {choice === 'blocked' && <p className={styles.note}>{t('blockNote')}</p>}
            {choice !== null && choice !== 'blocked' && (
              <p className={styles.note}>{t('muteNote')}</p>
            )}
            {choiceError !== null && (
              <p className={styles.problem} role="alert">
                {choiceError}
              </p>
            )}
          </div>
        </form>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

/** «Stummgeschaltet und gesperrt»: whom the team keeps out now, each with «Aufheben». */
export function RestrainedList({
  creatorId,
  csrfToken,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  onClose: () => void;
  /** Someone may write again: what to announce. */
  onDone: (text: string) => void;
}) {
  const t = useTranslations('forum.moderation');
  const common = useTranslations('common');
  const general = useGeneralError();
  const stateOf = useRestraintText();
  const [view, setView] = useState<ForumPeopleView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    void callApi<ForumPeopleView>(forumPaths.people(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setProblem(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general, version]);

  async function lift(person: ForumPerson) {
    setBusy(person.id);
    setProblem(null);
    const result = await callApi<ForumPerson>(forumPaths.restraint(creatorId, person.id), {
      method: 'DELETE',
      csrfToken,
    });
    setBusy(null);
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    setVersion((now) => now + 1);
    onDone(t('lifted', { name: person.name }));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('restrainedTitle')}
      lede={t('restrainedLede')}
      closeLabel={common('close')}
      actions={
        <Button variant="black" onClick={onClose}>
          {common('close')}
        </Button>
      }
    >
      {view === null ? (
        problem === null && <p className={styles.note}>{t('personLoading')}</p>
      ) : view.people.length === 0 ? (
        <p className={styles.note}>{t('restrainedEmpty')}</p>
      ) : (
        <ul className={styles.queue} data-restrained-list="">
          {view.people.map((person) => (
            <li key={person.id} className={styles.sideRow} data-restrained-person={person.id}>
              <span>
                <strong>{person.name}</strong>
                <br />
                <span className={styles.note}>
                  {person.restraint === null ? '' : stateOf(person.restraint)}
                </span>
              </span>
              <Button
                variant="line"
                size="small"
                disabled={busy !== null}
                aria-label={t('liftFor', { name: person.name })}
                onClick={() => void lift(person)}
              >
                {t('lift')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {view !== null && view.total > view.people.length && (
        <p className={styles.note}>
          {t('restrainedMore', { count: view.total - view.people.length })}
        </p>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}
