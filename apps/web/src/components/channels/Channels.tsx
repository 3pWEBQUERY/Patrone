'use client';

import {
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_NAME_MAX_LENGTH,
  CHANNELS_MAX,
  messageProblem,
  normalizeMessage,
  CHANNEL_REACTIONS,
  REACTION_EMOJI,
  type ChannelReaction,
} from '@aera/domain';
import { Badge, Button, ButtonLink, Dialog, Icon, TextButton } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { Mentioned, useMentions, type Chosen } from '../forum/MentionField';
import { mentionHandles } from '../forum/model';
import { NameDialog } from '../page/Comments';
import { fileSizeText } from '../page/offers';
import { useMediaChecks } from '../page/useMediaChecks';
import { PICTURE_TYPES } from '../onboarding/upload';
import { uploadPicture } from '../forum/upload-picture';
import type { MediaStatus } from '../forum/model';
import {
  withChannelMessage,
  channelOfHash,
  channelPaths,
  isChannelError,
  shownChannel,
  withMessage,
  withNews,
  withOlder,
  withoutMessage,
  type ChannelFrame,
  type ChannelLimits,
  type ChannelMe,
  type ChannelRestraint,
  type ChannelsView,
  type ChatMessageView,
  type FanChannel,
  type MessagesView,
  type ThreadView,
} from './model';
import { useChannelsLive } from './useChannelsLive';
import { RestrainDialog } from '../forum/ForumModeration';
import { ChannelRemoveDialog } from './ChannelModeration';
import { ReportDialog } from '../forum/ForumModeration';
import styles from './Channels.module.css';

/** Where the channels are shown: on the page for a fan, or in the studio. */
export interface ChannelPlace {
  readonly creatorId: string;
  /** Null signed out. */
  readonly csrfToken: string | null;
  /** Where «Anmelden» leads; null without one. */
  readonly signInUrl: string | null;
  /** «Mitglied werden» beside a lock, where the page has tiers. */
  readonly join?: ReactNode;
  /**
   * The team removed a message or kept its author from writing: in the
   * studio, the card «Moderation» reads again and says what was done.
   */
  readonly onModerated?: (text: string) => void;
}

/** The studio's tools on the list of channels. */
export interface ChannelTools {
  readonly onAdd: () => void;
  readonly onEdit: (channelId: string) => void;
  readonly onMove: (channelId: string, delta: -1 | 1) => void;
  /** What stands below the list of channels: the card «Moderation». */
  readonly side?: ReactNode;
}

function useChannelError() {
  const t = useTranslations('channels.errors');
  const general = useGeneralError();
  return useCallback(
    (
      code: string,
      limits: {
        readonly messageMaxLength?: number;
        readonly imagesMax?: number;
        /** The largest picture, as text. */
        readonly size?: string;
      } = {},
    ) => {
      if (!isChannelError(code)) return general(code);
      const max = code.startsWith('channel_name')
        ? CHANNEL_NAME_MAX_LENGTH
        : code.startsWith('channel_description')
          ? CHANNEL_DESCRIPTION_MAX_LENGTH
          : code === 'channels_full'
            ? CHANNELS_MAX
            : code === 'message_images_too_many'
              ? (limits.imagesMax ?? 0)
              : (limits.messageMaxLength ?? 0);
      return t(code, { max, size: limits.size ?? '' });
    },
    [general, t],
  );
}

/**
 * The channels (F-98): the list on the left with a lock on those the viewer
 * may not read and a dot where something is new, the chosen channel's
 * messages with the newest at the bottom, and a thread in a column beside
 * them (on a phone, in place of the channel). New messages arrive at once
 * over the page's socket.
 */
export function ChannelBoard({
  place,
  tools,
  version = 0,
}: {
  place: ChannelPlace;
  tools?: ChannelTools;
  /** Counts up when the studio changed the channels: the list is read again. */
  version?: number;
}) {
  const t = useTranslations('channels');
  const error = useChannelError();
  const { creatorId, csrfToken } = place;
  const [view, setView] = useState<ChannelsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessagesView | null>(null);
  const [threadOf, setThreadOf] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadView | null>(null);
  const [note, setNote] = useState('');
  // Counts up when everything may be stale (the socket was away).
  const [stale, setStale] = useState(0);
  const channelId = view === null ? null : shownChannel(view.channels, wanted);
  const channel = view?.channels.find((entry) => entry.id === channelId) ?? null;
  const readable = channel !== null && channel.read === null;

  useEffect(() => {
    let current = true;
    void callApi<ChannelsView>(channelPaths.channels(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setView(result.data);
        setProblem(null);
      } else setProblem(error(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, error, version, stale]);

  const markRead = useCallback(
    (id: string) => {
      if (csrfToken === null) return;
      setView((now) =>
        now === null ? now : { ...now, channels: withNews(now.channels, id, false) },
      );
      void callApi(channelPaths.read(creatorId, id), { method: 'PUT', csrfToken });
    },
    [creatorId, csrfToken],
  );

  // The chosen channel's newest messages, again whenever it changes.
  useEffect(() => {
    if (channelId === null || !readable) return;
    let current = true;
    void callApi<MessagesView>(channelPaths.messages(creatorId, channelId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setMessages(result.data);
        markRead(channelId);
      } else setProblem(error(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, channelId, readable, error, markRead, stale]);

  // The open thread, again when everything may be stale.
  useEffect(() => {
    if (channelId === null || threadOf === null) return;
    let current = true;
    void callApi<ThreadView>(channelPaths.thread(creatorId, channelId, threadOf)).then((result) => {
      if (!current) return;
      if (result.ok) setThread(result.data);
      else if (result.status === 404) {
        setThreadOf(null);
        setThread(null);
        setNote(t('thread.gone'));
      } else setProblem(error(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, channelId, threadOf, error, t, stale]);

  /** Reads one message afresh and puts it where it belongs, or takes it away. */
  const refresh = useCallback(
    async (id: string, messageId: string, parentId: string | null) => {
      const read = (wanted: string) =>
        callApi<ChatMessageView>(channelPaths.message(creatorId, id, wanted)).then((result) =>
          result.ok ? result.data : result.status === 404 ? null : undefined,
        );
      /** A message in the channel: there, in its new state, or gone. */
      const placeHead = (headId: string, found: ChatMessageView | null) => {
        setMessages((now) =>
          now === null
            ? now
            : {
                ...now,
                messages:
                  found === null
                    ? withoutMessage(now.messages, headId)
                    : withChannelMessage(now.messages, found),
              },
        );
        setThread((now) =>
          now === null || now.head.id !== headId
            ? now
            : found === null
              ? null
              : { ...now, head: found },
        );
        if (found === null) setThreadOf((now) => (now === headId ? null : now));
      };
      const found = await read(messageId);
      if (found === undefined) return;
      if (parentId === null) {
        placeHead(messageId, found);
        return;
      }
      setThread((now) => {
        if (now === null || now.head.id !== parentId) return now;
        const replies =
          found === null || found.removed
            ? withoutMessage(now.replies, messageId)
            : withMessage(now.replies, found);
        return { ...now, replies };
      });
      // The message the thread answers counts its answers anew.
      const head = await read(parentId);
      if (head !== undefined) placeHead(parentId, head);
    },
    [creatorId],
  );

  const onFrame = useCallback(
    (frame: ChannelFrame | null) => {
      if (frame === null) {
        setStale((now) => now + 1);
        return;
      }
      if (frame.channelId !== channelId) {
        setView((now) =>
          now === null ? now : { ...now, channels: withNews(now.channels, frame.channelId, true) },
        );
        return;
      }
      void refresh(frame.channelId, frame.messageId, frame.parentId).then(() => {
        if (document.visibilityState === 'visible') markRead(frame.channelId);
      });
    },
    [channelId, markRead, refresh],
  );
  useChannelsLive(creatorId, view !== null, onFrame);

  // A link from the bell names the channel, and the thread, in the hash (F-98).
  const shown = useRef({ channelId, threadOf });
  useEffect(() => {
    shown.current = { channelId, threadOf };
  }, [channelId, threadOf]);
  useEffect(() => {
    const read = () => {
      const found = channelOfHash(window.location.hash);
      if (found === null) return;
      if (found.channelId !== shown.current.channelId) {
        setWanted(found.channelId);
        setMessages(null);
      }
      if (found.threadId !== shown.current.threadOf) {
        setThread(null);
        setThreadOf(found.threadId);
      }
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  /** Chosen by hand: the bell's hash goes, so its link opens the place again next time. */
  function leaveHash() {
    if (channelOfHash(window.location.hash) === null) return;
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`,
    );
  }

  function choose(id: string) {
    if (id === channelId) return;
    leaveHash();
    setWanted(id);
    setMessages(null);
    setThreadOf(null);
    setThread(null);
  }

  function openThread(messageId: string | null) {
    leaveHash();
    setThread(null);
    setThreadOf(messageId);
  }

  if (view === null) {
    return (
      <p className={styles.note} role={problem === null ? undefined : 'alert'}>
        {problem ?? t('loading')}
      </p>
    );
  }

  return (
    <div
      className={styles.board}
      data-channels-board=""
      data-thread={threadOf === null ? undefined : ''}
    >
      <div className={styles.side}>
        <section className={styles.list} aria-labelledby={`${creatorId}-channels`}>
          <h3 id={`${creatorId}-channels`}>{t('list')}</h3>
          {view.channels.length === 0 ? (
            <p className={styles.note}>{tools === undefined ? t('none') : t('noneStudio')}</p>
          ) : (
            <ul className={styles.channels}>
              {view.channels.map((entry, index) => (
                <li key={entry.id} className={styles.channelRow}>
                  <button
                    type="button"
                    className={styles.channel}
                    aria-pressed={entry.id === channelId}
                    data-channel={entry.name}
                    onClick={() => choose(entry.id)}
                  >
                    <span className={styles.hash} aria-hidden="true">
                      #
                    </span>
                    <span className={styles.channelName}>{entry.name}</span>
                    {entry.read !== null && (
                      <>
                        <Icon name="lock" />
                        <span className="sr-only">, {t('locked')}</span>
                      </>
                    )}
                    {entry.news && entry.id !== channelId && (
                      <>
                        <span className={styles.dot} aria-hidden="true" data-channel-news="" />
                        <span className="sr-only">, {t('news')}</span>
                      </>
                    )}
                  </button>
                  {tools !== undefined && (
                    <span className={styles.tools}>
                      <button
                        type="button"
                        className={styles.tool}
                        disabled={index === 0}
                        aria-label={t('moveUp', { name: entry.name })}
                        onClick={() => tools.onMove(entry.id, -1)}
                      >
                        <Icon name="up" />
                      </button>
                      <button
                        type="button"
                        className={styles.tool}
                        disabled={index === view.channels.length - 1}
                        aria-label={t('moveDown', { name: entry.name })}
                        onClick={() => tools.onMove(entry.id, 1)}
                      >
                        <Icon name="down" />
                      </button>
                      <button
                        type="button"
                        className={styles.tool}
                        aria-label={t('editChannel', { name: entry.name })}
                        data-channel-edit={entry.name}
                        onClick={() => tools.onEdit(entry.id)}
                      >
                        <Icon name="pen" />
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {tools !== undefined && view.channels.length < CHANNELS_MAX && (
            <TextButton className={styles.add} onClick={tools.onAdd} data-channel-add="">
              <Icon name="plus" />
              {t('addChannel')}
            </TextButton>
          )}
        </section>
        {tools?.side}
      </div>

      {channel !== null && (
        <section className={styles.main} aria-labelledby={`${creatorId}-channel-name`}>
          <header className={styles.head}>
            <h3 id={`${creatorId}-channel-name`}>
              <span aria-hidden="true">#</span>
              {channel.name}
            </h3>
            {channel.description !== '' && (
              <p className={styles.description}>{channel.description}</p>
            )}
          </header>
          {channel.read !== null ? (
            <Refusal refusal={channel.read} place={place} kind="read" />
          ) : (
            <>
              <MessageLog
                key={channel.id}
                channel={channel}
                place={place}
                view={messages}
                onOlder={(older) =>
                  setMessages((now) => (now === null ? older : withOlder(now, older)))
                }
                onChanged={(message) =>
                  setMessages((now) =>
                    now === null ? now : { ...now, messages: withMessage(now.messages, message) },
                  )
                }
                onDeleted={(message) => void refresh(channel.id, message.id, null)}
                onThread={openThread}
                threadOf={threadOf}
                onNote={setNote}
              />
              <Writing
                channel={channel}
                place={place}
                me={view.me}
                limits={view.limits}
                parentId={null}
                label={t('composer.label', { name: channel.name })}
                onMe={(me) => setView((now) => (now === null ? now : { ...now, me }))}
                onSent={(message) => {
                  setMessages((now) =>
                    now === null
                      ? { messages: [message], more: false }
                      : { ...now, messages: withMessage(now.messages, message) },
                  );
                  if (message.held) setNote(t('composer.sentHeld'));
                }}
              />
            </>
          )}
        </section>
      )}

      {channel !== null && threadOf !== null && (
        <section className={styles.thread} aria-labelledby={`${creatorId}-thread`}>
          <header className={styles.threadHead}>
            <h3 id={`${creatorId}-thread`}>{t('thread.title')}</h3>
            <button
              type="button"
              className={styles.tool}
              aria-label={t('thread.close')}
              data-thread-close=""
              onClick={() => openThread(null)}
            >
              <Icon name="cross" />
            </button>
          </header>
          {thread === null ? (
            <p className={styles.note}>{t('loadingMessages')}</p>
          ) : (
            <>
              <ol className={styles.threadList}>
                <MessageItem
                  message={thread.head}
                  place={place}
                  channelId={channel.id}
                  inThread
                  onChanged={(message) => {
                    setThread((now) => (now === null ? now : { ...now, head: message }));
                    setMessages((now) =>
                      now === null ? now : { ...now, messages: withMessage(now.messages, message) },
                    );
                  }}
                  onDeleted={(message) => void refresh(channel.id, message.id, null)}
                  onNote={setNote}
                />
                {thread.replies.map((reply) => (
                  <MessageItem
                    key={reply.id}
                    message={reply}
                    place={place}
                    channelId={channel.id}
                    inThread
                    onChanged={(message) =>
                      setThread((now) =>
                        now === null ? now : { ...now, replies: withMessage(now.replies, message) },
                      )
                    }
                    onDeleted={(message) => void refresh(channel.id, message.id, thread.head.id)}
                    onNote={setNote}
                  />
                ))}
              </ol>
              {thread.replies.length === 0 && <p className={styles.note}>{t('thread.empty')}</p>}
              {thread.more && (
                <Button
                  variant="line"
                  size="small"
                  onClick={() => {
                    const last = thread.replies[thread.replies.length - 1];
                    if (last === undefined) return;
                    void callApi<ThreadView>(
                      channelPaths.thread(creatorId, channel.id, thread.head.id, last.id),
                    ).then((result) => {
                      if (!result.ok) return;
                      setThread((now) =>
                        now === null
                          ? now
                          : {
                              ...now,
                              replies: result.data.replies.reduce(withMessage, [...now.replies]),
                              more: result.data.more,
                            },
                      );
                    });
                  }}
                >
                  {t('thread.more')}
                </Button>
              )}
              {thread.head.canReply && (
                <Writing
                  channel={channel}
                  place={place}
                  me={view.me}
                  limits={view.limits}
                  parentId={thread.head.id}
                  label={t('composer.threadLabel')}
                  onMe={(me) => setView((now) => (now === null ? now : { ...now, me }))}
                  onSent={(message) => {
                    if (message.held) setNote(t('composer.sentHeld'));
                    setThread((now) =>
                      now === null ? now : { ...now, replies: withMessage(now.replies, message) },
                    );
                    void refresh(channel.id, thread.head.id, null);
                  }}
                />
              )}
            </>
          )}
        </section>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {note}
      </p>
    </div>
  );
}

function Refusal({
  refusal,
  place,
  kind,
}: {
  refusal: 'sign_in_required' | 'no_entitlement';
  place: ChannelPlace;
  kind: 'read' | 'write';
}) {
  const t = useTranslations('channels');
  return (
    <p className={styles.refusal} data-channel-refusal={`${kind}-${refusal}`}>
      <Icon name="lock" />
      <span>{t(kind === 'read' ? `refusal.${refusal}` : `writeRefusal.${refusal}`)}</span>
      {refusal === 'sign_in_required' && place.signInUrl !== null && (
        <ButtonLink variant="line" size="small" href={place.signInUrl}>
          {t('signInAction')}
        </ButtonLink>
      )}
      {refusal === 'no_entitlement' && place.join}
    </p>
  );
}

/** Told to a fan the team keeps out of writing (F-98 point 4, as in the forum). */
function RestraintNote({ restraint }: { restraint: ChannelRestraint }) {
  const t = useTranslations('channels.restraint');
  const format = useFormatter();
  return (
    <p className={styles.refusal} data-channel-restraint={restraint.kind}>
      <Icon name="lock" />
      <span>
        {restraint.kind === 'blocked'
          ? t('blocked')
          : t('muted', {
              date: format.dateTime(new Date(restraint.until), {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
      </span>
    </p>
  );
}

/** How far from the bottom the log still counts as read to the end. */
const NEAR_BOTTOM = 80;

/**
 * The channel's messages, the newest at the bottom (F-98 point 1). The log
 * keeps to the bottom while the reader is there; older messages load above
 * without moving what is read.
 */
function MessageLog({
  channel,
  place,
  view,
  onOlder,
  onChanged,
  onDeleted,
  onThread,
  threadOf,
  onNote,
}: {
  channel: FanChannel;
  place: ChannelPlace;
  view: MessagesView | null;
  onOlder: (older: MessagesView) => void;
  onChanged: (message: ChatMessageView) => void;
  onDeleted: (message: ChatMessageView) => void;
  onThread: (messageId: string) => void;
  threadOf: string | null;
  onNote: (text: string) => void;
}) {
  const t = useTranslations('channels');
  const log = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  // Height before older messages were put above: the view stays where it was.
  const heightBefore = useRef<number | null>(null);
  const [loading, setLoading] = useState(false);
  const count = view?.messages.length ?? 0;
  const last = view?.messages[count - 1]?.id ?? null;

  useLayoutEffect(() => {
    const element = log.current;
    if (element === null) return;
    if (heightBefore.current !== null) {
      element.scrollTop += element.scrollHeight - heightBefore.current;
      heightBefore.current = null;
      return;
    }
    if (atBottom.current) element.scrollTop = element.scrollHeight;
  }, [count, last]);

  async function older() {
    const first = view?.messages[0];
    if (first === undefined || loading) return;
    setLoading(true);
    const result = await callApi<MessagesView>(
      channelPaths.messages(place.creatorId, channel.id, first.id),
    );
    setLoading(false);
    if (!result.ok) return;
    heightBefore.current = log.current?.scrollHeight ?? null;
    onOlder(result.data);
  }

  if (view === null) return <p className={styles.note}>{t('loadingMessages')}</p>;
  return (
    <div className={styles.logWrap}>
      {view.more && (
        <Button
          variant="line"
          size="small"
          className={styles.older}
          loading={loading}
          onClick={() => void older()}
        >
          {t('older')}
        </Button>
      )}
      {view.messages.length === 0 ? (
        <p className={styles.note}>{channel.write === null ? t('empty') : t('emptyRead')}</p>
      ) : (
        <div
          ref={log}
          className={styles.log}
          role="log"
          aria-label={channel.name}
          // The log scrolls; the keyboard reaches it too.
          tabIndex={0}
          data-channel-log=""
          onScroll={(event) => {
            const element = event.currentTarget;
            atBottom.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM;
          }}
        >
          <ol className={styles.logList}>
            {view.messages.map((message) => (
              <MessageItem
                key={message.id}
                message={message}
                place={place}
                channelId={channel.id}
                threadOpen={threadOf === message.id}
                onThread={() => onThread(message.id)}
                onChanged={onChanged}
                onDeleted={onDeleted}
                onNote={onNote}
              />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** «14:05» today, else the day with the time. */
function When({ at }: { at: string }) {
  const format = useFormatter();
  const date = new Date(at);
  const today = new Date().toDateString() === date.toDateString();
  const text = today
    ? format.dateTime(date, { hour: '2-digit', minute: '2-digit' })
    : format.dateTime(date, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return <time dateTime={at}>{text}</time>;
}

function MessageItem({
  message,
  place,
  channelId,
  inThread = false,
  threadOpen = false,
  onThread,
  onChanged,
  onDeleted,
  onNote,
}: {
  message: ChatMessageView;
  place: ChannelPlace;
  channelId: string;
  inThread?: boolean;
  threadOpen?: boolean;
  onThread?: () => void;
  onChanged: (message: ChatMessageView) => void;
  onDeleted: (message: ChatMessageView) => void;
  onNote: (text: string) => void;
}) {
  const t = useTranslations('channels.message');
  const error = useChannelError();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [restraining, setRestraining] = useState(false);
  const [picking, setPicking] = useState(false);
  const reactRef = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const name = message.author.name ?? t('gone');
  const csrfToken = place.csrfToken;

  async function remove() {
    if (csrfToken === null) return;
    setDeleting(false);
    const result = await callApi(channelPaths.message(place.creatorId, channelId, message.id), {
      method: 'DELETE',
      csrfToken,
    });
    if (!result.ok) {
      setProblem(error(result.code));
      return;
    }
    onNote(t('deleted'));
    onDeleted(message);
  }

  return (
    <li
      className={styles.message}
      data-message={message.removed ? 'removed' : (message.body ?? '')}
      data-own={message.mine ? '' : undefined}
      data-held={message.held ? '' : undefined}
    >
      <div className={styles.messageHead}>
        <b className={styles.author}>{message.removed ? t('gone') : name}</b>
        {message.author.creator && !message.removed && <Badge tone="live">{t('creator')}</Badge>}
        {message.held && (
          <span className={styles.held} data-message-mark="held">
            {t('held')}
          </span>
        )}
        <span className={styles.meta}>
          <When at={message.createdAt} />
          {message.editedAt !== null && !message.removed && (
            <span data-message-edited="">{` · ${t('edited')}`}</span>
          )}
        </span>
      </div>
      {message.removed ? (
        <p className={styles.removed}>{t('removed')}</p>
      ) : editing && csrfToken !== null ? (
        <EditForm
          message={message}
          place={place}
          channelId={channelId}
          onCancel={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            onNote(t('saved'));
            onChanged(saved);
          }}
        />
      ) : (
        (message.body ?? '') !== '' && (
          <p className={styles.body}>
            <Mentioned text={message.body ?? ''} names={message.mentions} />
          </p>
        )
      )}
      {!message.removed && message.pictures.length > 0 && (
        <div
          className={styles.pictures}
          data-count={Math.min(message.pictures.length, 4)}
          data-message-pictures=""
        >
          {message.pictures.map((picture, index) => (
            <img
              key={picture.id}
              src={channelPaths.picture(place.creatorId, picture.id, 'w480')}
              srcSet={`${channelPaths.picture(place.creatorId, picture.id, 'w480')} 480w, ${channelPaths.picture(place.creatorId, picture.id, 'w960')} 960w`}
              sizes="(max-width: 640px) 80vw, 360px"
              width={picture.width ?? undefined}
              height={picture.height ?? undefined}
              loading="lazy"
              alt={t('picture', { position: index + 1, count: message.pictures.length })}
            />
          ))}
        </div>
      )}
      {message.held && (
        <p className={styles.heldNote} data-message-held-note="">
          {message.mine ? t('heldMine') : t('heldTeam')}
        </p>
      )}
      {problem !== null && (
        <p className={styles.error} role="alert">
          {problem}
        </p>
      )}
      {!editing && !message.removed && (
        <Reactions
          message={message}
          place={place}
          channelId={channelId}
          picking={picking}
          onPicked={() => {
            setPicking(false);
            reactRef.current?.focus();
          }}
          onChanged={onChanged}
          onProblem={setProblem}
        />
      )}
      {!editing && (
        <div className={styles.actions}>
          {!inThread && message.replyCount > 0 && (
            <button
              type="button"
              className={styles.replies}
              aria-pressed={threadOpen}
              data-message-replies=""
              onClick={onThread}
            >
              <Icon name="talk" />
              {t('replies', { count: message.replyCount })}
            </button>
          )}
          {!inThread && message.replyCount === 0 && message.canReply && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('replyLabel', { name })}
              data-message-reply=""
              onClick={onThread}
            >
              {t('reply')}
            </button>
          )}
          {message.canReact && csrfToken !== null && !message.removed && (
            <button
              ref={reactRef}
              type="button"
              className={styles.action}
              aria-expanded={picking}
              aria-label={t('reactLabel', { name })}
              data-message-react=""
              onClick={() => setPicking((open) => !open)}
            >
              {t('react')}
            </button>
          )}
          {message.canEdit && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('editLabel')}
              data-message-edit=""
              onClick={() => setEditing(true)}
            >
              {t('edit')}
            </button>
          )}
          {message.canDelete && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('deleteLabel')}
              data-message-delete=""
              onClick={() => setDeleting(true)}
            >
              {t('delete')}
            </button>
          )}
          {message.canReport && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('reportLabel', { name })}
              data-message-report=""
              onClick={() => setReporting(true)}
            >
              {t('report')}
            </button>
          )}
          {message.canRemove && csrfToken !== null && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('removeLabel', { name })}
              data-message-remove=""
              onClick={() => setRemoving(true)}
            >
              {t('remove')}
            </button>
          )}
          {message.author.person !== null && csrfToken !== null && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('restrainLabel', { name })}
              data-message-restrain=""
              onClick={() => setRestraining(true)}
            >
              {t('restrain')}
            </button>
          )}
        </div>
      )}
      {deleting && (
        <DeleteDialog onCancel={() => setDeleting(false)} onConfirm={() => void remove()} />
      )}
      {reporting && (
        <ReportDialog
          csrfToken={csrfToken}
          signInUrl={place.signInUrl}
          path={channelPaths.report(place.creatorId, channelId, message.id)}
          title={t('reportTitle')}
          name={t('reportSubject', { name })}
          onClose={() => setReporting(false)}
        />
      )}
      {removing && csrfToken !== null && (
        <ChannelRemoveDialog
          csrfToken={csrfToken}
          path={channelPaths.remove(place.creatorId, channelId, message.id)}
          author={message.author.creator ? 'creator' : 'fan'}
          onClose={() => setRemoving(false)}
          onDone={(text) => {
            setRemoving(false);
            (place.onModerated ?? onNote)(text);
            onDeleted(message);
          }}
        />
      )}
      {restraining && message.author.person !== null && csrfToken !== null && (
        <RestrainDialog
          creatorId={place.creatorId}
          csrfToken={csrfToken}
          subject={{ userId: message.author.person, name }}
          onClose={() => setRestraining(false)}
          onDone={(text) => {
            setRestraining(false);
            (place.onModerated ?? onNote)(text);
          }}
        />
      )}
    </li>
  );
}

/**
 * The reactions of a message (F-98 point 3): those given, each with its
 * count and pressed where it is the viewer's own, and while picking, the six
 * to choose from. Who reacted is never shown; the API does not say.
 */
function Reactions({
  message,
  place,
  channelId,
  picking,
  onPicked,
  onChanged,
  onProblem,
}: {
  message: ChatMessageView;
  place: ChannelPlace;
  channelId: string;
  picking: boolean;
  onPicked: () => void;
  onChanged: (message: ChatMessageView) => void;
  onProblem: (text: string | null) => void;
}) {
  const t = useTranslations('channels.reactions');
  const error = useChannelError();
  const [busy, setBusy] = useState(false);
  const csrfToken = place.csrfToken;
  const can = message.canReact && csrfToken !== null;
  const mine = new Set(message.reactions.filter((entry) => entry.mine).map((e) => e.reaction));

  async function toggle(reaction: ChannelReaction, give: boolean) {
    if (!can || csrfToken === null || busy) return;
    setBusy(true);
    onProblem(null);
    const result = await callApi<ChatMessageView>(
      channelPaths.reaction(place.creatorId, channelId, message.id, reaction),
      { method: give ? 'PUT' : 'DELETE', csrfToken },
    );
    setBusy(false);
    if (!result.ok) {
      onProblem(error(result.code));
      return;
    }
    onChanged(result.data);
  }

  if (message.reactions.length === 0 && !picking) return null;
  return (
    <div className={styles.reactions}>
      {message.reactions.length > 0 && (
        <ul className={styles.reactionList} aria-label={t('given')} data-message-reactions="">
          {message.reactions.map((entry) => {
            const label = t('count', { name: t(`name.${entry.reaction}`), count: entry.count });
            return (
              <li key={entry.reaction}>
                {can ? (
                  <button
                    type="button"
                    className={styles.reaction}
                    aria-pressed={entry.mine}
                    aria-label={label}
                    disabled={busy}
                    data-reaction={entry.reaction}
                    onClick={() => void toggle(entry.reaction, !entry.mine)}
                  >
                    <span aria-hidden="true">{REACTION_EMOJI[entry.reaction]}</span>
                    <span aria-hidden="true">{entry.count}</span>
                  </button>
                ) : (
                  <span className={styles.reaction} data-reaction={entry.reaction}>
                    <span aria-hidden="true">{REACTION_EMOJI[entry.reaction]}</span>
                    <span aria-hidden="true">{entry.count}</span>
                    <span className="sr-only">{label}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {picking && can && (
        <div
          className={styles.picker}
          role="group"
          aria-label={t('choose')}
          data-reaction-picker=""
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              onPicked();
            }
          }}
        >
          {CHANNEL_REACTIONS.map((reaction, index) => (
            <button
              key={reaction}
              type="button"
              className={styles.pick}
              aria-pressed={mine.has(reaction)}
              aria-label={t(`name.${reaction}`)}
              autoFocus={index === 0}
              disabled={busy}
              data-pick={reaction}
              onClick={() => {
                void toggle(reaction, !mine.has(reaction)).then(onPicked);
              }}
            >
              <span aria-hidden="true">{REACTION_EMOJI[reaction]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DeleteDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const t = useTranslations('channels.message');
  const common = useTranslations('common');
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('deleteTitle')}
      lede={t('deleteText')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onCancel}>
            {common('cancel')}
          </Button>
          <Button variant="black" onClick={onConfirm} data-message-delete-confirm="">
            {t('deleteConfirm')}
          </Button>
        </>
      }
    />
  );
}

function EditForm({
  message,
  place,
  channelId,
  onCancel,
  onSaved,
}: {
  message: ChatMessageView;
  place: ChannelPlace;
  channelId: string;
  onCancel: () => void;
  onSaved: (message: ChatMessageView) => void;
}) {
  const t = useTranslations('channels.message');
  const common = useTranslations('common');
  const error = useChannelError();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(message.body ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    field.current?.focus();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || place.csrfToken === null) return;
    // Beside its pictures, a message may lose its words.
    const wrong = messageProblem(normalizeMessage(text), message.pictures.length);
    if (wrong !== null) {
      setProblem(error(`message_${wrong}`));
      field.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<ChatMessageView>(
      channelPaths.message(place.creatorId, channelId, message.id),
      { method: 'PUT', csrfToken: place.csrfToken, body: { body: text } },
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(error(result.code));
      return;
    }
    onSaved(result.data);
  }

  return (
    <form className={styles.edit} noValidate onSubmit={(event) => void save(event)}>
      <label htmlFor={id} className="sr-only">
        {t('editField')}
      </label>
      <textarea
        ref={field}
        id={id}
        className={styles.field}
        rows={3}
        value={text}
        aria-invalid={problem === null ? undefined : true}
        aria-describedby={problem === null ? undefined : `${id}-error`}
        data-message-edit-field=""
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      {problem !== null && (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {problem}
        </p>
      )}
      <span className={styles.editActions}>
        <Button variant="line" size="small" onClick={onCancel}>
          {common('cancel')}
        </Button>
        <Button type="submit" size="small" variant="black" loading={busy} data-message-save="">
          {t('save')}
        </Button>
      </span>
    </form>
  );
}

/**
 * Below the channel or the thread: the field to write in, or why the
 * viewer may not write there. Enter sends, Shift and Enter starts a line.
 */
/** A picture chosen for the next message, while it is uploaded and checked. */
interface Attached {
  readonly key: string;
  readonly fileName: string;
  /** A local preview; the file itself is seen only through the access check. */
  readonly preview: string;
  readonly id: string | null;
  readonly status: MediaStatus | 'uploading';
}

function Writing({
  channel,
  place,
  me,
  limits,
  parentId,
  label,
  onMe,
  onSent,
}: {
  channel: FanChannel;
  place: ChannelPlace;
  me: ChannelMe;
  limits: ChannelLimits;
  parentId: string | null;
  label: string;
  onMe: (me: ChannelMe) => void;
  onSent: (message: ChatMessageView) => void;
}) {
  const t = useTranslations('channels.composer');
  const error = useChannelError();
  const locale = useLocale();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<Chosen>([]);
  const [pictures, setPictures] = useState<Attached[]>([]);
  const limit = limits.messageMaxLength;
  const size = fileSizeText(limits.pictureMaxBytes, locale);
  const known = { messageMaxLength: limit, imagesMax: limits.imagesMax, size };
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const csrfToken = place.csrfToken;
  const mentions = useMentions({
    creatorId: place.creatorId,
    where: { channel: channel.id },
    value: text,
    onChange: (value) => {
      setText(value);
      setProblem(null);
    },
    chosen,
    onChoose: setChosen,
    field,
    above: true,
  });

  // Local previews are let go with the composer.
  const previews = useRef<string[]>([]);
  const nextKey = useRef(0);
  useEffect(
    () => () => {
      for (const url of previews.current) URL.revokeObjectURL(url);
    },
    [],
  );

  useMediaChecks(
    place.creatorId,
    pictures.flatMap((picture) =>
      picture.id !== null && picture.status === 'processing' ? [picture.id] : [],
    ),
    (mediaId, status) => {
      setPictures((now) =>
        status === 'rejected'
          ? now.filter((picture) => picture.id !== mediaId)
          : now.map((picture) => (picture.id === mediaId ? { ...picture, status } : picture)),
      );
      if (status === 'rejected') setProblem(error('upload_rejected'));
    },
    (mediaId) => channelPaths.mediaOne(place.creatorId, channel.id, mediaId),
  );

  // Muted or blocked first: the access check refuses writing for that, and
  // «Mitglied werden» would not help.
  if (me.restraint !== null && !me.team) return <RestraintNote restraint={me.restraint} />;
  if (channel.write !== null) return <Refusal refusal={channel.write} place={place} kind="write" />;
  if (csrfToken === null) return <Refusal refusal="sign_in_required" place={place} kind="write" />;

  async function add(files: FileList | null) {
    if (files === null || csrfToken === null) return;
    setProblem(null);
    for (const file of [...files].slice(0, Math.max(0, limits.imagesMax - pictures.length))) {
      if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) {
        setProblem(error('upload_wrong_type'));
        continue;
      }
      if (file.size > limits.pictureMaxBytes) {
        setProblem(error('upload_too_large', known));
        continue;
      }
      nextKey.current += 1;
      const key = `${file.name}-${nextKey.current}`;
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      setPictures((now) => [
        ...now,
        { key, fileName: file.name, preview, id: null, status: 'uploading' },
      ]);
      const uploaded = await uploadPicture(
        channelPaths.media(place.creatorId, channel.id),
        file,
        csrfToken,
      );
      if (!uploaded.ok) {
        setPictures((now) => now.filter((picture) => picture.key !== key));
        setProblem(
          error(
            uploaded.code === 'too_large'
              ? 'upload_too_large'
              : uploaded.code === 'wrong_type'
                ? 'upload_wrong_type'
                : uploaded.code,
            known,
          ),
        );
        continue;
      }
      setPictures((now) =>
        now.map((picture) =>
          picture.key === key ? { ...picture, id: uploaded.id, status: uploaded.status } : picture,
        ),
      );
    }
    if (fileInput.current !== null) fileInput.current.value = '';
  }

  async function send(named = me.team || me.displayName !== null) {
    if (busy || csrfToken === null) return;
    const wrong = messageProblem(normalizeMessage(text), pictures.length);
    if (wrong !== null) {
      setProblem(error(`message_${wrong}`, known));
      field.current?.focus();
      return;
    }
    if (pictures.some((picture) => picture.status !== 'ready')) {
      setProblem(t('waitPictures'));
      return;
    }
    // A fan names themselves once before writing (as for comments and the forum).
    if (!named) {
      setNaming(true);
      return;
    }
    setBusy(true);
    const result = await callApi<ChatMessageView>(
      channelPaths.messages(place.creatorId, channel.id),
      {
        method: 'POST',
        csrfToken,
        body: {
          body: text,
          parentId,
          mentions: mentionHandles(text, chosen),
          mediaIds: pictures.flatMap((picture) => (picture.id === null ? [] : [picture.id])),
        },
      },
    );
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'display_name_missing') {
        setNaming(true);
        return;
      }
      setProblem(error(result.code, known));
      return;
    }
    setText('');
    setChosen([]);
    setPictures([]);
    setProblem(null);
    onSent(result.data);
    field.current?.focus();
  }

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // While a name is being chosen, Enter takes it and sends nothing.
    if (mentions.onKeyDown(event)) return;
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };
  const length = normalizeMessage(text).length;

  return (
    <>
      <form
        className={styles.composer}
        noValidate
        data-channel-composer={parentId === null ? 'channel' : 'thread'}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <textarea
          ref={field}
          id={id}
          className={styles.field}
          rows={2}
          placeholder={label}
          value={text}
          aria-invalid={problem === null ? undefined : true}
          aria-describedby={`${id}-count ${id}-hint${problem === null ? '' : ` ${id}-error`}`}
          {...mentions.fieldProps}
          onKeyDown={onKey}
        />
        {mentions.list}
        <span id={`${id}-hint`} className="sr-only">
          {t('mentionHint')}
        </span>
        {pictures.length > 0 && (
          <ul className={styles.uploads} data-channel-uploads="">
            {pictures.map((picture) => (
              <li key={picture.key} data-upload-status={picture.status}>
                <img src={picture.preview} alt="" />
                <span className={styles.uploadName}>
                  {picture.status === 'ready'
                    ? picture.fileName
                    : t('checking', { name: picture.fileName })}
                </span>
                <button
                  type="button"
                  className={styles.uploadRemove}
                  aria-label={t('removePicture', { name: picture.fileName })}
                  onClick={() =>
                    setPictures((now) => now.filter((entry) => entry.key !== picture.key))
                  }
                >
                  <Icon name="cross" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <span className={styles.composerFoot}>
          {pictures.length < limits.imagesMax && (
            <>
              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept={PICTURE_TYPES.join(',')}
                multiple
                tabIndex={-1}
                aria-hidden="true"
                data-channel-picture=""
                onChange={(event) => void add(event.target.files)}
              />
              <button
                type="button"
                className={styles.attach}
                aria-label={t('addPicture')}
                aria-describedby={`${id}-pictures`}
                data-channel-attach=""
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="picture" />
              </button>
              <span id={`${id}-pictures`} className="sr-only">
                {t('picturesHint', { max: limits.imagesMax, size })}
              </span>
            </>
          )}
          <span
            id={`${id}-count`}
            className={length > limit ? `${styles.count} ${styles.over}` : styles.count}
          >
            {t('count', { length, max: limit })}
          </span>
          <Button type="submit" size="small" variant="black" loading={busy} data-channel-send="">
            {t('send')}
          </Button>
        </span>
        {problem !== null && (
          <p id={`${id}-error`} className={styles.error} role="alert">
            {problem}
          </p>
        )}
      </form>
      {/* Outside the composer: a form inside a form would submit both. */}
      {naming && (
        <NameDialog
          csrfToken={csrfToken}
          onDone={(name) => {
            setNaming(false);
            if (name === null) return;
            onMe({ ...me, displayName: name });
            void send(true);
          }}
        />
      )}
    </>
  );
}
