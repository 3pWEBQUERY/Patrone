'use client';

import {
  COMMENT_MAX_LENGTH,
  commentProblem,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  displayNameProblem,
  normalizeComment,
  normalizeDisplayName,
} from '@aera/domain';
import {
  Badge,
  Button,
  ButtonLink,
  Dialog,
  Icon,
  TextAreaField,
  TextButton,
  TextField,
} from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  commentsPath,
  isCommentError,
  withComment,
  withoutComment,
  withPage,
  type CommentAnswer,
  type CommentItem,
  type CommentsView,
} from './comments';
import type { PostFanView } from './model';
import { ReportButton } from './Reporting';
import styles from './Page.module.css';

/**
 * Hearts and comments under a post (F-46, PRD I-7). No template shows
 * them; they are built from the template's parts (F-06): the text buttons
 * and chips of the post card, the fields and dialogs of the page.
 *
 * Who may read a post wholly reads its comments and, signed in, writes
 * them and gives a heart; the API decides (rule 1). Fans write under the
 * display name they choose at their first comment, the team under the
 * page's name, marked «Creator».
 */

interface Place {
  /** The signed-in visitor's token; null for a visitor without an account. */
  readonly csrfToken: string | null;
  readonly signInUrl: string;
}

const CommentsContext = createContext<Place | null>(null);

/**
 * Where the visitor writes on the page's own host: their token and the way
 * to sign in; null in the preview of «Mein Bereich». The forum writes
 * under the same rules (F-94).
 */
export function useWritingPlace(): Place | null {
  return useContext(CommentsContext);
}

/**
 * Lets the page on its own host offer hearts and comments. Without it (the
 * preview in «Mein Bereich») the numbers show and nothing can be done.
 */
export function Commenting({
  csrfToken,
  signInUrl,
  children,
}: {
  csrfToken: string | null;
  signInUrl: string;
  children: ReactNode;
}) {
  const [place] = useState<Place>({ csrfToken, signInUrl });
  return <CommentsContext.Provider value={place}>{children}</CommentsContext.Provider>;
}

/** The foot of a fan's post card: the heart and the way to the comments. */
export function PostFoot({ post, creatorId }: { post: PostFanView; creatorId: string }) {
  const t = useTranslations('comments');
  const place = useContext(CommentsContext);
  const panelId = useId();
  const [count, setCount] = useState(post.comments);
  const [open, setOpen] = useState(false);
  const readable = post.open && place !== null;
  // A closed post shows its number of comments only where the glass lets it, and only some.
  const shownCount = count !== null && (readable || count > 0) ? count : null;
  if (post.hearts === null && shownCount === null) return null;
  return (
    <>
      <div className={styles.postFoot}>
        {post.hearts !== null && (
          <Heart hearts={post.hearts} creatorId={creatorId} postId={post.id} place={place} />
        )}
        {shownCount !== null &&
          (readable ? (
            <button
              type="button"
              className={styles.footButton}
              aria-expanded={open}
              aria-controls={panelId}
              data-comments-toggle=""
              onClick={() => setOpen((now) => !now)}
            >
              <Icon name="talk" />
              {t('count', { count: shownCount })}
            </button>
          ) : (
            <span className={styles.footCount} data-comments-count="">
              <Icon name="talk" />
              {t('countLocked', { count: shownCount })}
            </span>
          ))}
      </div>
      {readable && open && (
        <CommentsPanel
          id={panelId}
          creatorId={creatorId}
          postId={post.id}
          place={place}
          onTotal={setCount}
        />
      )}
    </>
  );
}

function Heart({
  hearts,
  creatorId,
  postId,
  place,
}: {
  hearts: NonNullable<PostFanView['hearts']>;
  creatorId: string;
  postId: string;
  place: Place | null;
}) {
  const t = useTranslations('comments');
  const general = useGeneralError();
  const [shown, setShown] = useState(hearts);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  // Named by what it shows: the number first, then the word (WCAG 2.5.3).
  const inside = (after = '') => (
    <>
      <Icon name="heart" />
      <span>{shown.count}</span>
      <span className="sr-only">
        {' '}
        {t('heart', { count: shown.count })}
        {after}
      </span>
    </>
  );
  if (place === null) {
    return <span className={styles.footCount}>{inside()}</span>;
  }
  const { csrfToken } = place;
  if (csrfToken === null) {
    return (
      <a className={styles.footButton} href={place.signInUrl}>
        {inside(`, ${t('heartSignIn')}`)}
      </a>
    );
  }

  async function toggle(token: string) {
    if (busy) return;
    const before = shown;
    const hearted = !before.mine;
    setBusy(true);
    setNote('');
    setShown({ mine: hearted, count: Math.max(0, before.count + (hearted ? 1 : -1)) });
    const result = await callApi<{ count: number; mine: boolean }>(
      `/v1/creators/${creatorId}/posts/${postId}/heart`,
      { method: 'PUT', csrfToken: token, body: { hearted } },
    );
    setBusy(false);
    if (!result.ok) {
      setShown(before);
      setNote(general(result.code));
      return;
    }
    setShown(result.data);
  }

  return (
    <>
      <button
        type="button"
        className={styles.footButton}
        aria-pressed={shown.mine}
        data-heart=""
        onClick={() => void toggle(csrfToken)}
      >
        {inside()}
      </button>
      <span className="sr-only" role="status">
        {note}
      </span>
    </>
  );
}

type Sent = { readonly ok: true } | { readonly ok: false; readonly problem: string | null };

function CommentsPanel({
  id,
  creatorId,
  postId,
  place,
  onTotal,
}: {
  id: string;
  creatorId: string;
  postId: string;
  place: Place;
  onTotal: (total: number) => void;
}) {
  const t = useTranslations('comments');
  const general = useGeneralError();
  const [view, setView] = useState<CommentsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [answering, setAnswering] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CommentAnswer | CommentItem | null>(null);
  const [naming, setNaming] = useState(false);
  const named = useRef<((done: boolean) => void) | null>(null);
  const path = commentsPath(creatorId, postId);
  const { csrfToken } = place;

  const text = useCallback(
    (code: string) =>
      isCommentError(code) ? t(`errors.${code}`, { max: COMMENT_MAX_LENGTH }) : general(code),
    [general, t],
  );

  const load = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setProblem(null);
      const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      const result = await callApi<CommentsView>(`${path}${query}`);
      setLoading(false);
      if (!result.ok) {
        setProblem(text(result.code));
        return;
      }
      setView((now) =>
        now === null || cursor === null ? result.data : withPage(now, result.data),
      );
    },
    [path, text],
  );

  // The first comments, once the panel opens.
  useEffect(() => {
    let current = true;
    void callApi<CommentsView>(path).then((result) => {
      if (!current) return;
      setLoading(false);
      if (result.ok) setView(result.data);
      else setProblem(text(result.code));
    });
    return () => {
      current = false;
    };
  }, [path, text]);

  // The number on the post card follows the list.
  useEffect(() => {
    if (view !== null) onTotal(view.total);
  }, [view, onTotal]);

  /** Asks for the display name before a fan's first comment. */
  function ensureName(current: CommentsView): Promise<boolean> {
    if (current.me.team || current.me.displayName !== null) return Promise.resolve(true);
    setNaming(true);
    return new Promise((resolve) => {
      named.current = resolve;
    });
  }

  function nameDone(name: string | null) {
    setNaming(false);
    if (name !== null && view !== null) setView({ ...view, me: { ...view.me, displayName: name } });
    named.current?.(name !== null);
    named.current = null;
  }

  async function send(body: string, parentId: string | null): Promise<Sent> {
    if (view === null || csrfToken === null) return { ok: false, problem: null };
    const wrong = commentProblem(normalizeComment(body));
    if (wrong !== null) return { ok: false, problem: text(`comment_${wrong}`) };
    if (!(await ensureName(view))) return { ok: false, problem: null };
    const result = await callApi<CommentItem>(path, {
      method: 'POST',
      csrfToken,
      body: { body, ...(parentId === null ? {} : { parentId }) },
    });
    if (!result.ok) return { ok: false, problem: text(result.code) };
    setView((now) => (now === null ? now : withComment(now, result.data, parentId)));
    setAnswering(null);
    setNote(t('sent'));
    return { ok: true };
  }

  async function remove(comment: CommentAnswer) {
    if (csrfToken === null) return;
    setDeleting(null);
    const result = await callApi(`${path}/${comment.id}`, { method: 'DELETE', csrfToken });
    if (!result.ok) {
      setNote(text(result.code));
      return;
    }
    setView((now) => (now === null ? now : withoutComment(now, comment.id)));
    setNote(t('deleted'));
  }

  async function pin(comment: CommentItem) {
    if (csrfToken === null) return;
    const result = await callApi(`${path}/${comment.id}/pin`, {
      method: 'PUT',
      csrfToken,
      body: { pinned: !comment.pinned },
    });
    if (!result.ok) {
      setNote(text(result.code));
      return;
    }
    // The pinned comment moves to the top: the list is read again.
    await load(null);
    setNote(t(comment.pinned ? 'unpinned' : 'pinnedDone'));
  }

  const signedIn = csrfToken !== null;
  return (
    <section id={id} className={styles.comments} aria-label={t('title')} data-comments={postId}>
      {view === null && loading && <p className={styles.commentNote}>{t('loading')}</p>}
      {problem !== null && (
        <p className={styles.commentProblem} role="alert">
          {problem}
        </p>
      )}
      {view !== null && (
        <>
          {view.comments.length === 0 ? (
            <p className={styles.commentNote}>{t('empty')}</p>
          ) : (
            <ol className={styles.commentList}>
              {view.comments.map((comment) => (
                <li key={comment.id}>
                  <Comment
                    comment={comment}
                    postId={postId}
                    signedIn={signedIn}
                    team={view.me.team}
                    onAnswer={() => setAnswering(comment.id)}
                    onDelete={() => setDeleting(comment)}
                    onPin={() => void pin(comment)}
                  />
                  {comment.answers.length > 0 && (
                    <ol className={styles.answerList}>
                      {comment.answers.map((answer) => (
                        <li key={answer.id}>
                          <Comment
                            comment={answer}
                            postId={postId}
                            signedIn={signedIn}
                            team={view.me.team}
                            onDelete={() => setDeleting(answer)}
                          />
                        </li>
                      ))}
                    </ol>
                  )}
                  {answering === comment.id && (
                    <div className={styles.answerList}>
                      <CommentForm
                        label={t('answerField', { name: comment.author.name ?? t('gone') })}
                        send={t('sendAnswer')}
                        autoFocus
                        onSend={(body) => send(body, comment.id)}
                        onCancel={() => setAnswering(null)}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {view.next !== null && (
            <TextButton
              className={styles.commentMore}
              disabled={loading}
              onClick={() => void load(view.next)}
            >
              {t('more')}
            </TextButton>
          )}
          {signedIn ? (
            <CommentForm label={t('write')} send={t('send')} onSend={(body) => send(body, null)} />
          ) : (
            <p className={styles.commentSignIn}>
              <span>{t('signIn')}</span>
              <ButtonLink variant="line" size="small" href={place.signInUrl}>
                {t('signInAction')}
              </ButtonLink>
            </p>
          )}
        </>
      )}
      <p className="sr-only" role="status">
        {note}
      </p>
      {deleting !== null && (
        <DeleteDialog
          answers={'answers' in deleting && deleting.answers.length > 0}
          onClose={() => setDeleting(null)}
          onDelete={() => void remove(deleting)}
        />
      )}
      {naming && csrfToken !== null && <NameDialog csrfToken={csrfToken} onDone={nameDone} />}
    </section>
  );
}

function Comment({
  comment,
  postId,
  signedIn,
  team,
  onAnswer,
  onDelete,
  onPin,
}: {
  comment: CommentAnswer | CommentItem;
  postId: string;
  signedIn: boolean;
  team: boolean;
  /** Only for a comment, not for an answer: one level of answers. */
  onAnswer?: () => void;
  onDelete: () => void;
  onPin?: () => void;
}) {
  const t = useTranslations('comments');
  const format = useFormatter();
  const pinned = 'pinned' in comment && comment.pinned;
  const there = comment.body !== null;
  const name = comment.author.name ?? t('gone');
  return (
    <article className={styles.comment} data-comment={comment.id}>
      <p className={styles.commentHead}>
        <b>{name}</b>
        {comment.author.creator && <Badge tone="live">{t('creator')}</Badge>}
        {pinned && (
          <span className={styles.pinMark}>
            <Icon name="pin" />
            {t('pinned')}
          </span>
        )}
        <time dateTime={comment.createdAt}>
          {format.dateTime(new Date(comment.createdAt), {
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
      </p>
      {there ? (
        <p className={styles.commentBody}>{comment.body}</p>
      ) : (
        <p className={styles.commentGone}>{t('removed')}</p>
      )}
      {there && (
        <p className={styles.commentActions}>
          {signedIn && onAnswer !== undefined && (
            <TextButton onClick={onAnswer}>{t('answer')}</TextButton>
          )}
          {team && onPin !== undefined && (
            <TextButton onClick={onPin}>{t(pinned ? 'unpin' : 'pin')}</TextButton>
          )}
          {comment.canDelete && (
            <TextButton danger onClick={onDelete}>
              {t('delete')}
            </TextButton>
          )}
          {!comment.mine && !comment.author.creator && (
            <ReportButton
              subject={{
                type: 'comment',
                id: comment.id,
                postId,
                name: t('reportName', { name }),
              }}
            />
          )}
        </p>
      )}
    </article>
  );
}

function CommentForm({
  label,
  send,
  autoFocus = false,
  onSend,
  onCancel,
}: {
  label: string;
  send: string;
  autoFocus?: boolean;
  onSend: (body: string) => Promise<Sent>;
  onCancel?: () => void;
}) {
  const common = useTranslations('common');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const sent = await onSend(body);
    setBusy(false);
    if (sent.ok) {
      setBody('');
      return;
    }
    setProblem(sent.problem);
    field.current?.focus();
  }

  return (
    <form className={styles.commentForm} noValidate onSubmit={(event) => void submit(event)}>
      <TextAreaField
        ref={field}
        label={label}
        rows={3}
        maxLength={COMMENT_MAX_LENGTH * 2}
        value={body}
        error={problem ?? undefined}
        disabled={busy}
        onChange={(event) => {
          setBody(event.target.value);
          setProblem(null);
        }}
      />
      <div className={styles.commentFormActions}>
        {onCancel !== undefined && (
          <Button variant="line" size="small" onClick={onCancel}>
            {common('cancel')}
          </Button>
        )}
        <Button type="submit" variant="black" size="small" loading={busy}>
          {send}
        </Button>
      </div>
    </form>
  );
}

function DeleteDialog({
  answers,
  onClose,
  onDelete,
}: {
  /** The comment has answers, which stay. */
  answers: boolean;
  onClose: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('comments');
  const common = useTranslations('common');
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('deleteTitle')}
      lede={t(answers ? 'deleteTextAnswers' : 'deleteText')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" onClick={onDelete}>
            {t('deleteConfirm')}
          </Button>
        </>
      }
    />
  );
}

/** The display name, asked for at a fan's first comment or forum topic. */
export function NameDialog({
  csrfToken,
  onDone,
}: {
  csrfToken: string;
  /** The name saved, or null when the fan cancelled. */
  onDone: (name: string | null) => void;
}) {
  const t = useTranslations('comments.name');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const limits = { min: DISPLAY_NAME_MIN_LENGTH, max: DISPLAY_NAME_MAX_LENGTH };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const wrong = displayNameProblem(normalizeDisplayName(name));
    if (wrong !== null) {
      setProblem(t(`errors.${wrong}`, limits));
      field.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<{ displayName: string | null }>('/v1/me/profile', {
      method: 'PUT',
      csrfToken,
      body: { displayName: name },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(
        result.code === 'display_name_too_short' || result.code === 'display_name_too_long'
          ? t(
              `errors.${result.code === 'display_name_too_short' ? 'too_short' : 'too_long'}`,
              limits,
            )
          : general(result.code),
      );
      return;
    }
    onDone(result.data.displayName);
  }

  return (
    <Dialog
      open
      onClose={() => onDone(null)}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={field}
      actions={
        <>
          <Button variant="line" onClick={() => onDone(null)}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.nameForm}
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <TextField
          ref={field}
          label={t('field')}
          hint={t('hint', limits)}
          autoComplete="nickname"
          maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
          value={name}
          error={problem ?? undefined}
          onChange={(event) => {
            setName(event.target.value);
            setProblem(null);
          }}
        />
      </form>
    </Dialog>
  );
}
