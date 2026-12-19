'use client';

import {
  BEST_PERIODS,
  FORUM_TOPIC_LISTS,
  linkUrlProblem,
  normalizeReply,
  normalizeTopicTitle,
  pollOptionsProblem,
  REPLY_ORDERS,
  replyDepth,
  SEARCH_MAX_LENGTH,
  replyProblem,
  singleLine,
  TOPIC_KINDS,
  TOPIC_ORDERS,
  topicBodyProblem,
  topicImagesProblem,
  topicTitleProblem,
  type BestPeriod,
  type ForumTopicList,
  type ReplyOrder,
  type TopicKind,
  type TopicOrder,
} from '@aera/domain';
import {
  Badge,
  Button,
  ButtonLink,
  ChipGroup,
  Dialog,
  Icon,
  SwitchRow,
  TextButton,
  TextField,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { PICTURE_TYPES } from '../onboarding/upload';
import { NameDialog } from '../page/Comments';
import { MentionField, MentionParagraphs, Mentioned, type Chosen } from './MentionField';
import { fileSizeText } from '../page/offers';
import { useMediaChecks } from '../page/useMediaChecks';
import { useNow } from '../inbox/useNow';
import {
  afterVote,
  forumPaths,
  afterOwnMark,
  mentionHandles,
  summaryPart,
  isForumError,
  pollShare,
  replyTree,
  topicAnchor,
  topicOfHash,
  voteFor,
  withBranch,
  withoutReply,
  withRepliesPage,
  withReply,
  withTopicsPage,
  type FanForum,
  type ForumLabel,
  type ForumLimits,
  type ForumMe,
  type ForumRestraint,
  type ForumsView,
  type MediaStatus,
  type PollView,
  type RepliesView,
  type ReplyNode,
  type ReplyView,
  type TopicSummary,
  type TopicsView,
  type TopicView,
  type Vote,
} from './model';
import {
  ForumReportDialog,
  RestrainDialog,
  type ForumReportSubject,
  type RestraintSubject,
} from './ForumModeration';
import styles from './Forum.module.css';

/**
 * The forum of a page (F-94, PRD FO-1 to FO-9, M-13), built from the
 * studio's image 7 of 16.12.2026: the areas on the left with their
 * numbers, «Beliebt», «Neu» and «Unbeantwortet» above the topics, each
 * topic with its arrows, score, area, title, author and answers.
 *
 * Part 6b-1 adds the labels with their filter, «Ankündigung», pinned and
 * closed topics, «Beantwortet» with the chosen answer, the rules in
 * «Thema erstellen» and the tier at a fan's name (F-94, F-95).
 *
 * Part 6b-2c: a fan the team muted or blocked reads on and is told so; the
 * team mutes or blocks from a fan's topic or answer (F-95 point 4).
 *
 * The same board stands in the studio («Community», tab «Forum») and in
 * the tab «Forum» of the page. What a viewer reads, starts and answers is
 * decided by the one access check (rule 1): a locked area hands out its
 * titles and numbers only, and nothing of a topic in it.
 */

/** What the board needs from where it stands. */
export interface ForumPlace {
  readonly creatorId: string;
  /** The signed-in viewer's token; null for a visitor without an account. */
  readonly csrfToken: string | null;
  /** Where a visitor signs in; null where everyone is signed in (the studio). */
  readonly signInUrl: string | null;
  /** On the page's host: an open topic has its address (#thema-…). */
  readonly addressed: boolean;
  /** «Mitglied werden» for an area only members read; none in the studio. */
  readonly join?: ReactNode;
}

export interface ForumBoardProps {
  readonly place: ForumPlace;
  /** Shown above the areas' topics in the studio: «Bereich anlegen» and its tools. */
  readonly areaTools?: AreaTools;
  /** Counts up to open «Thema erstellen» from outside (the studio's head). */
  readonly composeSignal?: number;
  /** The board shows its own «Thema erstellen»; the studio has it in its head. */
  readonly ownStart?: boolean;
  /** Counts up when the areas changed elsewhere (the studio's dialog). */
  readonly version?: number;
  /** The studio's column on the right (image 7): cards built from the board's data. */
  readonly aside?: (forums: ForumsView) => ReactNode;
}

/** The studio's tools on the list of areas. */
export interface AreaTools {
  readonly onAdd: () => void;
  readonly onEdit: (forumId: string) => void;
  readonly onMove: (forumId: string, delta: -1 | 1) => void;
}

function useForumError() {
  const t = useTranslations('forum.errors');
  const general = useGeneralError();
  return useCallback(
    (code: string, values: Record<string, string | number> = {}) =>
      isForumError(code) ? t(code, values) : general(code),
    [general, t],
  );
}

export function ForumBoard({
  place,
  areaTools,
  composeSignal = 0,
  ownStart = true,
  version = 0,
  aside,
}: ForumBoardProps) {
  const t = useTranslations('forum');
  const error = useForumError();
  const { creatorId } = place;
  const [forums, setForums] = useState<ForumsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [forumId, setForumId] = useState<string | null>(null);
  // «Gefolgt» or «Gespeichert» in place of an area (F-96).
  const [list, setList] = useState<ForumTopicList | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  // The words searched for, and what is typed before «Suchen» (F-96 point 3).
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const [order, setOrder] = useState<TopicOrder>('popular');
  const [period, setPeriod] = useState<BestPeriod>('all');
  const [topics, setTopics] = useState<TopicsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [note, setNote] = useState('');
  // Counts up when the team kept someone out from a topic: the card follows.
  const [refresh, setRefresh] = useState(0);
  // A signal given before the board was there opens it too.
  const seenSignal = useRef(0);

  // The areas, again whenever the studio changed them.
  useEffect(() => {
    let current = true;
    void callApi<ForumsView>(forumPaths.forums(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setForums(result.data);
        setProblem(null);
        // A label deleted in the studio no longer filters.
        setLabel((now) => (result.data.labels.some((entry) => entry.id === now) ? now : null));
      } else setProblem(error(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, error, version, refresh]);

  // The topics of the area and order chosen.
  useEffect(() => {
    let current = true;
    void callApi<TopicsView>(
      forumPaths.topics(creatorId, {
        forum: forumId,
        label,
        order,
        period,
        list,
        q: query,
        cursor: null,
      }),
    ).then((result) => {
      if (!current) return;
      setLoading(false);
      if (result.ok) {
        setTopics(result.data);
        // What a search found, for those who do not see the list change.
        if (query !== '') {
          const count = result.data.topics.length;
          setNote(
            result.data.next === null
              ? t('search.found', { count })
              : t('search.foundMore', { count }),
          );
        }
      } else setProblem(error(result.code));
    });
    return () => {
      current = false;
      setLoading(true);
    };
  }, [creatorId, forumId, list, label, order, period, query, error, version, t]);

  // On the page's host a topic has its address; «Zurück» in the browser closes it.
  useEffect(() => {
    if (!place.addressed) return;
    const read = () => setOpen(topicOfHash(window.location.hash));
    read();
    window.addEventListener('hashchange', read);
    window.addEventListener('popstate', read);
    return () => {
      window.removeEventListener('hashchange', read);
      window.removeEventListener('popstate', read);
    };
  }, [place.addressed]);

  // «Thema erstellen» in the studio's head.
  useEffect(() => {
    if (composeSignal === seenSignal.current) return;
    seenSignal.current = composeSignal;
    setComposing(true);
  }, [composeSignal]);

  function openTopic(id: string | null) {
    setOpen(id);
    if (!place.addressed) return;
    const hash = id === null ? '' : `#${topicAnchor(id)}`;
    window.history.pushState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${hash}`,
    );
  }

  async function more() {
    if (topics?.next === null || topics === null) return;
    setLoading(true);
    const result = await callApi<TopicsView>(
      forumPaths.topics(creatorId, {
        forum: forumId,
        label,
        order,
        period,
        list,
        q: query,
        cursor: topics.next,
      }),
    );
    setLoading(false);
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setTopics((now) => (now === null ? result.data : withTopicsPage(now, result.data)));
  }

  function voted(id: string, change: { score: number; myVote: Vote }) {
    setTopics((now) =>
      now === null
        ? now
        : {
            ...now,
            topics: now.topics.map((topic) => (topic.id === id ? { ...topic, ...change } : topic)),
          },
    );
  }

  if (forums === null) {
    return problem === null ? (
      <p className={styles.note}>{t('loading')}</p>
    ) : (
      <p className={styles.problem} role="alert">
        {problem}
      </p>
    );
  }

  const names = new Map(forums.forums.map((forum) => [forum.id, forum]));
  const total = forums.forums.reduce((sum, forum) => sum + forum.topics, 0);
  const startable = forums.forums.filter((forum) => forum.start === null);
  const chosen = forumId === null ? null : (names.get(forumId) ?? null);
  const searchId = `${creatorId}-forum-search`;
  const searchLabel =
    chosen === null ? t('search.label') : t('search.labelArea', { name: chosen.name });

  function choose(area: string | null, own: ForumTopicList | null) {
    setForumId(area);
    setList(own);
    openTopic(null);
  }

  return (
    <div
      className={aside === undefined ? styles.board : `${styles.board} ${styles.boardAside}`}
      data-forum-board=""
    >
      <section className={styles.areas} aria-labelledby={`${creatorId}-areas`}>
        <h3 id={`${creatorId}-areas`}>{t('areas')}</h3>
        {forums.forums.length === 0 ? (
          <p className={styles.note}>
            {areaTools === undefined ? t('noAreas') : t('noAreasStudio')}
          </p>
        ) : (
          <ul className={styles.areaList}>
            <li>
              <button
                type="button"
                className={styles.area}
                aria-pressed={forumId === null && list === null}
                onClick={() => choose(null, null)}
              >
                <span>{t('allTopics')}</span>
                <span className={styles.count}>{total}</span>
              </button>
            </li>
            {forums.forums.map((forum, index) => (
              <li key={forum.id} className={styles.areaRow}>
                <button
                  type="button"
                  className={styles.area}
                  aria-pressed={list === null && forumId === forum.id}
                  data-forum-area={forum.name}
                  onClick={() => choose(forum.id, null)}
                >
                  <span>{forum.name}</span>
                  <span className={styles.count}>
                    {forum.locked && (
                      <>
                        <Icon name="lock" />
                        <span className="sr-only">{t('lockedArea')}, </span>
                      </>
                    )}
                    {forum.topics}
                  </span>
                </button>
                {areaTools !== undefined && (
                  <span className={styles.areaTools}>
                    <button
                      type="button"
                      className={styles.tool}
                      disabled={index === 0}
                      aria-label={t('moveUp', { name: forum.name })}
                      onClick={() => areaTools.onMove(forum.id, -1)}
                    >
                      <Icon name="up" />
                    </button>
                    <button
                      type="button"
                      className={styles.tool}
                      disabled={index === forums.forums.length - 1}
                      aria-label={t('moveDown', { name: forum.name })}
                      onClick={() => areaTools.onMove(forum.id, 1)}
                    >
                      <Icon name="down" />
                    </button>
                    <button
                      type="button"
                      className={styles.tool}
                      aria-label={t('editArea', { name: forum.name })}
                      data-forum-edit={forum.name}
                      onClick={() => areaTools.onEdit(forum.id)}
                    >
                      <Icon name="pen" />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {areaTools !== undefined && (
          <TextButton className={styles.addArea} onClick={areaTools.onAdd}>
            <Icon name="plus" />
            {t('addArea')}
          </TextButton>
        )}
        {/* The studio keeps to image 7: the lists are the fan's, on the page. */}
        {areaTools === undefined && forums.me.signedIn && forums.forums.length > 0 && (
          <>
            <h4 id={`${creatorId}-own`} className={styles.ownTitle}>
              {t('lists.title')}
            </h4>
            <ul className={styles.areaList} aria-labelledby={`${creatorId}-own`}>
              {FORUM_TOPIC_LISTS.map((own) => (
                <li key={own}>
                  <button
                    type="button"
                    className={styles.area}
                    aria-pressed={list === own}
                    data-forum-list={own}
                    onClick={() => choose(null, own)}
                  >
                    <span className={styles.ownName}>
                      <Icon name={own === 'saved' ? 'bookmark' : 'talk'} />
                      {t(`lists.${own}`)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <div className={styles.main}>
        {open !== null ? (
          <TopicDetail
            key={open}
            topicId={open}
            place={place}
            me={forums.me}
            limits={forums.limits}
            labels={forums.labels}
            onBack={() => openTopic(null)}
            onChanged={(changed) =>
              setTopics((now) =>
                now === null
                  ? now
                  : {
                      ...now,
                      topics: now.topics.map((topic) =>
                        topic.id === changed.id ? { ...topic, ...summaryPart(changed) } : topic,
                      ),
                    },
              )
            }
            onDeleted={() => {
              setTopics((now) =>
                now === null
                  ? now
                  : { ...now, topics: now.topics.filter((topic) => topic.id !== open) },
              );
              openTopic(null);
              setNote(t('topic.deleted'));
            }}
            onMe={(me) => setForums((now) => (now === null ? now : { ...now, me }))}
            onRestrained={() => setRefresh((now) => now + 1)}
            onOwn={(change) =>
              setTopics((now) => (now === null ? now : afterOwnMark(now, list, open, change)))
            }
          />
        ) : (
          <>
            <form
              role="search"
              className={styles.search}
              aria-label={searchLabel}
              data-forum-search=""
              onSubmit={(event) => {
                event.preventDefault();
                setQuery(typed.trim());
              }}
            >
              <label htmlFor={searchId} className="sr-only">
                {searchLabel}
              </label>
              <span className={styles.searchField}>
                <Icon name="find" />
                <input
                  id={searchId}
                  type="search"
                  className={styles.searchInput}
                  placeholder={t('search.placeholder')}
                  maxLength={SEARCH_MAX_LENGTH}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                />
                {typed !== '' && (
                  <button
                    type="button"
                    className={styles.searchClear}
                    aria-label={t('search.clear')}
                    onClick={() => {
                      setTyped('');
                      setQuery('');
                      document.getElementById(searchId)?.focus();
                    }}
                  >
                    <Icon name="cross" />
                  </button>
                )}
              </span>
              <Button type="submit" variant="line" size="small">
                {t('search.action')}
              </Button>
            </form>
            <div className={styles.tools}>
              {list !== null ? (
                <h3 className={styles.listTitle} data-forum-list-title="">
                  {t(`lists.${list}`)}
                </h3>
              ) : (
                <ChipGroup
                  legend={t('orderLabel')}
                  hideLegend
                  name={`${creatorId}-forum-order`}
                  value={order}
                  onChange={setOrder}
                  options={TOPIC_ORDERS.map((value) => ({ value, label: t(`orders.${value}`) }))}
                />
              )}
              {list === null && order === 'best' && (
                <label className={styles.period}>
                  <span className="sr-only">{t('periodLabel')}</span>
                  <select
                    className={styles.select}
                    value={period}
                    onChange={(event) => {
                      const value = BEST_PERIODS.find((entry) => entry === event.target.value);
                      if (value !== undefined) setPeriod(value);
                    }}
                  >
                    {BEST_PERIODS.map((value) => (
                      <option key={value} value={value}>
                        {t(`periods.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {list === null && forums.labels.length > 0 && (
                <label className={styles.period}>
                  <span className="sr-only">{t('labelFilter')}</span>
                  <select
                    className={styles.select}
                    value={label ?? ''}
                    data-forum-label-filter=""
                    onChange={(event) =>
                      setLabel(event.target.value === '' ? null : event.target.value)
                    }
                  >
                    <option value="">{t('allLabels')}</option>
                    {forums.labels.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {ownStart && startable.length > 0 && (
                <Button
                  size="small"
                  icon="plus"
                  className={styles.startButton}
                  data-forum-start=""
                  onClick={() => setComposing(true)}
                >
                  {t('start')}
                </Button>
              )}
            </div>
            {forums.me.restraint !== null && <RestraintNote restraint={forums.me.restraint} />}
            {chosen !== null && chosen.read !== null && (
              <Refusal refusal={chosen.read} place={place} />
            )}
            {chosen !== null && chosen.description !== '' && (
              <p className={styles.description}>{chosen.description}</p>
            )}
            {topics === null ? (
              <p className={styles.note}>{t('loading')}</p>
            ) : topics.topics.length === 0 ? (
              <p className={styles.note} data-forum-empty="">
                {query !== ''
                  ? chosen === null
                    ? t('search.empty', { query })
                    : t('search.emptyArea', { query, name: chosen.name })
                  : list === 'followed'
                    ? t('lists.emptyFollowed')
                    : list === 'saved'
                      ? t('lists.emptySaved')
                      : startable.length > 0
                        ? t('emptyStart')
                        : t('empty')}
              </p>
            ) : (
              <ol className={styles.topics} aria-busy={loading || undefined}>
                {topics.topics.map((topic) => (
                  <li key={topic.id}>
                    <TopicCard
                      topic={topic}
                      area={names.get(topic.forumId) ?? null}
                      showArea={forumId === null}
                      place={place}
                      me={forums.me}
                      onOpen={() => openTopic(topic.id)}
                      onVoted={(change) => voted(topic.id, change)}
                      onNote={setNote}
                    />
                  </li>
                ))}
              </ol>
            )}
            {topics !== null && topics.next !== null && (
              <TextButton className={styles.more} disabled={loading} onClick={() => void more()}>
                {t('more')}
              </TextButton>
            )}
          </>
        )}
      </div>
      {aside !== undefined && <div className={styles.aside}>{aside(forums)}</div>}
      <p className="sr-only" role="status">
        {note}
      </p>
      {composing && (
        <Composer
          place={place}
          forums={startable}
          preferred={forumId}
          me={forums.me}
          limits={forums.limits}
          labels={forums.labels}
          rules={forums.rules}
          onMe={(me) => setForums((now) => (now === null ? now : { ...now, me }))}
          onClose={() => setComposing(false)}
          onPosted={(topic) => {
            setComposing(false);
            setNote(topic.held ? t('composer.postedHeld') : t('composer.posted'));
            setForums((now) =>
              // What waits for the team does not count yet.
              now === null || topic.held
                ? now
                : {
                    ...now,
                    forums: now.forums.map((forum) =>
                      forum.id === topic.forumId ? { ...forum, topics: forum.topics + 1 } : forum,
                    ),
                  },
            );
            // A new topic is followed, not saved: «Gespeichert» stays as it was.
            setTopics((now) =>
              now === null || list === 'saved' ? now : { ...now, topics: [topic, ...now.topics] },
            );
            openTopic(topic.id);
          }}
        />
      )}
    </div>
  );
}

/** Why an area is closed to the viewer, with the way in. */
function Refusal({
  refusal,
  place,
}: {
  refusal: 'sign_in_required' | 'no_entitlement';
  place: ForumPlace;
}) {
  const t = useTranslations('forum');
  return (
    <p className={styles.refusal} data-forum-refusal={refusal}>
      <Icon name="lock" />
      <span>{t(`refusal.${refusal}`)}</span>
      {refusal === 'sign_in_required' && place.signInUrl !== null && (
        <ButtonLink variant="line" size="small" href={place.signInUrl}>
          {t('signInAction')}
        </ButtonLink>
      )}
      {refusal === 'no_entitlement' && place.join}
    </p>
  );
}

/** Told to a fan the team keeps out of writing (F-95 point 4): they read on. */
function RestraintNote({ restraint }: { restraint: ForumRestraint }) {
  const t = useTranslations('forum.restraint');
  const format = useFormatter();
  return (
    <p className={styles.refusal} data-forum-restraint={restraint.kind}>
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

/** «vor 2 Std.» while it is recent, else the date. */
function When({ at }: { at: string }) {
  const format = useFormatter();
  const now = useNow();
  const date = new Date(at);
  const age = now.getTime() - date.getTime();
  const text =
    age < 7 * 24 * 60 * 60 * 1000
      ? format.relativeTime(date, now)
      : format.dateTime(date, { day: 'numeric', month: 'long', year: 'numeric' });
  return <time dateTime={at}>{text}</time>;
}

/** The author; with `comma`, the comma that follows sticks to the name or the badge. */
function AuthorName({
  author,
  comma = false,
}: {
  author: TopicSummary['author'];
  comma?: boolean;
}) {
  const t = useTranslations('forum');
  const name = author.name ?? t('gone');
  if (!author.creator) {
    // FO-9: «Jonas K., Atelier».
    if (author.tier !== null) {
      return (
        <>
          <b>{name},</b>{' '}
          <span data-forum-tier="">
            {author.tier}
            {comma && ','}
          </span>
        </>
      );
    }
    return (
      <b>
        {name}
        {comma && ','}
      </b>
    );
  }
  return (
    <>
      <b>{name}</b>
      <span>
        <Badge tone="live">{t('creator')}</Badge>
        {comma && ','}
      </span>
    </>
  );
}

/** Announcement, pin, label, answered and closed (FO-7, FO-8), and the area where asked. */
function TopicMarks({
  topic,
  area,
}: {
  topic: Pick<
    TopicSummary,
    | 'announcement'
    | 'pinned'
    | 'label'
    | 'answered'
    | 'closed'
    | 'kind'
    | 'locked'
    | 'reported'
    | 'held'
  >;
  area: string | null;
}) {
  const t = useTranslations('forum');
  return (
    <p className={styles.chips}>
      {topic.announcement ? (
        <span className={styles.chip} data-forum-mark="announcement">
          {topic.pinned && <Icon name="pin" />}
          {t('marks.announcement')}
          {topic.pinned && <span className="sr-only">, {t('marks.pinned')}</span>}
        </span>
      ) : (
        topic.pinned && (
          <span className={styles.chip} data-forum-mark="pinned">
            <Icon name="pin" />
            {t('marks.pinned')}
          </span>
        )
      )}
      {topic.label !== null && (
        <span className={styles.chip} data-forum-label={topic.label.name}>
          {topic.label.name}
        </span>
      )}
      {topic.held && (
        <span className={styles.chipHeld} data-forum-mark="held">
          {t('marks.held')}
        </span>
      )}
      {topic.reported && (
        <span className={styles.chipReported} data-forum-mark="reported">
          {t('marks.reported')}
        </span>
      )}
      {topic.answered && (
        <span className={styles.chipDone} data-forum-mark="answered">
          <Icon name="tick" />
          {t('marks.answered')}
        </span>
      )}
      {topic.closed && (
        <span className={styles.chipQuiet} data-forum-mark="closed">
          <Icon name="lock" />
          {t('marks.closed')}
        </span>
      )}
      {area !== null && <span className={styles.chipQuiet}>{area}</span>}
      {topic.kind !== 'text' && (
        <span className={styles.chipQuiet}>{t(`kinds.${topic.kind}`)}</span>
      )}
      {topic.locked && (
        <span className={styles.chipQuiet}>
          <Icon name="lock" />
          {t('lockedTopic')}
        </span>
      )}
    </p>
  );
}

/** The arrows and the score of a topic or an answer (FO-4). */
function Votes({
  score,
  myVote,
  canVote,
  signInUrl,
  label,
  compact = false,
  onVote,
}: {
  score: number;
  myVote: Vote;
  canVote: boolean;
  /** For a visitor without an account: the arrows lead to signing in. */
  signInUrl: string | null;
  /** What is voted on, for screen readers. */
  label: string;
  compact?: boolean;
  onVote: (value: 1 | -1 | 0) => void;
}) {
  const t = useTranslations('forum');
  const scoreText = (
    <span className={styles.score}>
      <span aria-hidden="true">{score}</span>
      <span className="sr-only">{t('score', { count: score })}</span>
    </span>
  );
  const className = compact ? `${styles.votes} ${styles.votesCompact}` : styles.votes;
  if (!canVote) {
    if (signInUrl === null) return <div className={className}>{scoreText}</div>;
    return (
      <div className={className}>
        <a className={styles.arrow} href={signInUrl} aria-label={`${t('voteSignIn')} ${label}`}>
          <Arrow up />
        </a>
        {scoreText}
        <span className={styles.arrowSpace} aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className={className} role="group" aria-label={label}>
      <button
        type="button"
        className={styles.arrow}
        aria-pressed={myVote === 1}
        aria-label={t('voteUp')}
        data-vote="up"
        onClick={() => onVote(voteFor(myVote, 1))}
      >
        <Arrow up />
      </button>
      {scoreText}
      <button
        type="button"
        className={styles.arrow}
        aria-pressed={myVote === -1}
        aria-label={t('voteDown')}
        data-vote="down"
        onClick={() => onVote(voteFor(myVote, -1))}
      >
        <Arrow />
      </button>
    </div>
  );
}

function Arrow({ up = false }: { up?: boolean }) {
  return (
    <svg viewBox="0 0 16 12" aria-hidden="true" className={styles.arrowShape}>
      <path d={up ? 'M8 1 15 11H1z' : 'M8 11 1 1h14z'} />
    </svg>
  );
}

/** Sends a vote at once and shows it; the API's answer or the old state follows. */
function useVote(
  path: string,
  current: { score: number; myVote: Vote },
  onChange: (change: { score: number; myVote: Vote }) => void,
  onNote: (text: string) => void,
  csrfToken: string | null,
) {
  const error = useForumError();
  const busy = useRef(false);
  return async (value: 1 | -1 | 0) => {
    if (busy.current || csrfToken === null) return;
    busy.current = true;
    const before = current;
    onChange(afterVote(before, value));
    const result = await callApi<{ score: number; myVote: Vote }>(path, {
      method: 'PUT',
      csrfToken,
      body: { value },
    });
    busy.current = false;
    if (!result.ok) {
      onChange(before);
      onNote(error(result.code));
      return;
    }
    onChange(result.data);
  };
}

function TopicCard({
  topic,
  area,
  showArea,
  place,
  me,
  onOpen,
  onVoted,
  onNote,
}: {
  topic: TopicSummary;
  area: FanForum | null;
  /** In «Alle Themen»: the area's name among the marks. */
  showArea: boolean;
  place: ForumPlace;
  me: ForumMe;
  onOpen: () => void;
  onVoted: (change: { score: number; myVote: Vote }) => void;
  onNote: (text: string) => void;
}) {
  const t = useTranslations('forum');
  const may = area !== null && area.reply === null && !topic.locked && !topic.mine && !topic.closed;
  const vote = useVote(
    forumPaths.topicVote(place.creatorId, topic.id),
    topic,
    onVoted,
    onNote,
    place.csrfToken,
  );
  return (
    <article
      className={styles.topic}
      data-topic={topic.title}
      data-locked={topic.locked || undefined}
    >
      <Votes
        score={topic.score}
        myVote={topic.myVote}
        canVote={may && me.signedIn}
        signInUrl={!me.signedIn && !topic.locked ? place.signInUrl : null}
        label={topic.title}
        onVote={(value) => void vote(value)}
      />
      <div className={styles.topicMain}>
        <TopicMarks topic={topic} area={showArea && area !== null ? area.name : null} />
        <h4 className={styles.topicTitle}>
          {topic.locked ? (
            topic.title
          ) : (
            <a
              href={`#${topicAnchor(topic.id)}`}
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                onOpen();
              }}
            >
              {topic.title}
            </a>
          )}
        </h4>
        {topic.excerpt !== null && topic.excerpt !== '' && (
          <p className={styles.excerpt}>{topic.excerpt}</p>
        )}
        <p className={styles.meta}>
          <span className={styles.byline}>
            <AuthorName author={topic.author} comma /> <When at={topic.createdAt} />
          </span>
          <span aria-hidden="true">·</span>
          <span className={styles.byline}>
            <Icon name="talk" />
            {t('replies', { count: topic.replyCount })}
          </span>
          {topic.newReplies > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className={styles.fresh} data-forum-new="">
                {t('lists.newReplies', { count: topic.newReplies })}
              </span>
            </>
          )}
          {topic.linkHost !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className={styles.byline}>
                <Icon name="link" />
                {topic.linkHost}
              </span>
            </>
          )}
        </p>
      </div>
      {topic.picture !== null && (
        <img
          className={styles.thumb}
          src={forumPaths.picture(place.creatorId, topic.picture.id, 'w480')}
          alt=""
          loading="lazy"
        />
      )}
    </article>
  );
}

// ── A topic with its answers ─────────────────────────────────────────

function TopicDetail({
  topicId,
  place,
  me,
  limits,
  labels,
  onBack,
  onDeleted,
  onChanged,
  onMe,
  onRestrained,
  onOwn,
}: {
  topicId: string;
  place: ForumPlace;
  me: ForumMe;
  limits: ForumLimits;
  labels: readonly ForumLabel[];
  onBack: () => void;
  onDeleted: () => void;
  /** The topic changed its marks or answer: the list follows. */
  onChanged: (topic: TopicView) => void;
  onMe: (me: ForumMe) => void;
  /** The team muted, blocked or let write again: its card follows. */
  onRestrained: () => void;
  /** The viewer read, followed or saved it (F-96): the own lists follow. */
  onOwn: (change: { following?: boolean; saved?: boolean; seen?: boolean }) => void;
}) {
  const t = useTranslations('forum');
  const common = useTranslations('common');
  const error = useForumError();
  const { creatorId, csrfToken } = place;
  const [topic, setTopic] = useState<TopicView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [reporting, setReporting] = useState<ForumReportSubject | null>(null);
  const [restraining, setRestraining] = useState<RestraintSubject | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    void callApi<TopicView>(forumPaths.topic(creatorId, topicId)).then((result) => {
      if (!current) return;
      if (result.ok) setTopic(result.data);
      else setProblem(result.code === 'not_found' ? t('topic.gone') : error(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, topicId, error, t]);

  // The topic's title takes the focus once it is there, as a new view does.
  useEffect(() => {
    if (topic !== null) heading.current?.focus();
  }, [topic]);

  // Opened is read: its new answers no longer count (F-96).
  const seen = useRef(false);
  useEffect(() => {
    if (topic === null || !topic.canFollow || csrfToken === null || seen.current) return;
    seen.current = true;
    void callApi(forumPaths.seen(creatorId, topicId), { method: 'POST', csrfToken }).then(
      (result) => {
        if (result.ok) onOwn({ seen: true });
      },
    );
  }, [topic, csrfToken, creatorId, topicId, onOwn]);

  /** «Folgen» and «Nicht mehr folgen». */
  async function follow(following: boolean) {
    if (csrfToken === null) return;
    const result = await callApi<{ following: boolean }>(forumPaths.follow(creatorId, topicId), {
      method: 'PUT',
      csrfToken,
      body: { following },
    });
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setTopic((now) => (now === null ? now : { ...now, following: result.data.following }));
    onOwn({ following: result.data.following });
    setNote(result.data.following ? t('topic.followedDone') : t('topic.unfollowedDone'));
  }

  /** «Speichern» and «Nicht mehr speichern». */
  async function save(saved: boolean) {
    if (csrfToken === null) return;
    const result = await callApi<{ saved: boolean }>(forumPaths.save(creatorId, topicId), {
      method: 'PUT',
      csrfToken,
      body: { saved },
    });
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setTopic((now) => (now === null ? now : { ...now, saved: result.data.saved }));
    onOwn({ saved: result.data.saved });
    setNote(result.data.saved ? t('topic.savedDone') : t('topic.unsavedDone'));
  }

  /** Answering follows the topic, unless the viewer stopped following it: ask how it stands. */
  async function ownAgain() {
    const result = await callApi<TopicView>(forumPaths.topic(creatorId, topicId));
    if (!result.ok) return;
    setTopic((now) =>
      now === null ? now : { ...now, following: result.data.following, saved: result.data.saved },
    );
  }

  const vote = useVote(
    forumPaths.topicVote(creatorId, topicId),
    topic ?? { score: 0, myVote: null },
    (change) => setTopic((now) => (now === null ? now : { ...now, ...change })),
    setNote,
    csrfToken,
  );

  /** Pins, closes, announces or labels it (FO-7, FO-8). */
  async function mark(
    change: Partial<{
      pinned: boolean;
      closed: boolean;
      announcement: boolean;
      labelId: string | null;
    }>,
    done: string,
  ) {
    if (csrfToken === null) return;
    const result = await callApi<TopicView>(forumPaths.marks(creatorId, topicId), {
      method: 'PUT',
      csrfToken,
      body: change,
    });
    if (!result.ok) {
      setNote(error(result.code, { max: limits.pinnedMax }));
      return;
    }
    setTopic(result.data);
    onChanged(result.data);
    setNote(done);
  }

  /** Chooses the answer that answers it, or takes the choice back («Beantwortet»). */
  async function choose(replyId: string | null) {
    if (csrfToken === null) return;
    const result = await callApi<TopicView>(forumPaths.answer(creatorId, topicId), {
      method: 'PUT',
      csrfToken,
      body: { replyId },
    });
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setTopic(result.data);
    onChanged(result.data);
    setNote(replyId === null ? t('reply.unchosenDone') : t('reply.chosenDone'));
  }

  async function remove() {
    if (csrfToken === null) return;
    setDeleting(false);
    const result = await callApi(forumPaths.topic(creatorId, topicId), {
      method: 'DELETE',
      csrfToken,
    });
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    onDeleted();
  }

  const back = (
    <TextButton className={styles.back} onClick={onBack}>
      <Icon name="left" />
      {t('topic.back')}
    </TextButton>
  );
  if (topic === null) {
    return (
      <div className={styles.detail}>
        {back}
        {problem === null ? (
          <p className={styles.note}>{t('topic.loading')}</p>
        ) : (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
      </div>
    );
  }
  return (
    <article className={styles.detail} data-topic-view={topic.title}>
      {back}
      <div className={styles.detailHead}>
        <Votes
          score={topic.score}
          myVote={topic.myVote}
          canVote={topic.canVote}
          signInUrl={me.signedIn ? null : place.signInUrl}
          label={topic.title}
          onVote={(value) => void vote(value)}
        />
        <div className={styles.topicMain}>
          <TopicMarks topic={topic} area={topic.forum.name} />
          <h3 ref={heading} tabIndex={-1} className={styles.detailTitle}>
            {topic.title}
          </h3>
          <p className={styles.meta}>
            <span className={styles.byline}>
              <AuthorName author={topic.author} comma /> <When at={topic.createdAt} />
            </span>
          </p>
        </div>
      </div>
      {topic.canFollow && csrfToken !== null && (
        <div className={styles.ownActions} role="group" aria-label={t('topic.own')}>
          <Button
            size="small"
            variant="line"
            data-forum-follow={topic.following ? 'on' : 'off'}
            onClick={() => void follow(!topic.following)}
          >
            {topic.following ? t('topic.unfollow') : t('topic.follow')}
          </Button>
          <Button
            size="small"
            variant="line"
            icon="bookmark"
            data-forum-save={topic.saved ? 'on' : 'off'}
            onClick={() => void save(!topic.saved)}
          >
            {topic.saved ? t('topic.unsave') : t('topic.save')}
          </Button>
        </div>
      )}
      {topic.body !== '' && <MentionParagraphs text={topic.body} names={topic.mentions} />}
      {topic.linkUrl !== null && (
        <p className={styles.link}>
          <a href={topic.linkUrl} target="_blank" rel="noopener noreferrer nofollow ugc">
            <Icon name="link" />
            {t('topic.openLink', { host: topic.linkHost ?? topic.linkUrl })}
          </a>
        </p>
      )}
      {topic.pictures.length > 0 && (
        <div className={styles.pictures}>
          {topic.pictures.map((picture, index) => (
            <img
              key={picture.id}
              src={forumPaths.picture(creatorId, picture.id, 'w960')}
              srcSet={`${forumPaths.picture(creatorId, picture.id, 'w960')} 960w, ${forumPaths.picture(creatorId, picture.id, 'w1600')} 1600w`}
              sizes="(min-width: 1000px) 720px, 100vw"
              width={picture.width ?? undefined}
              height={picture.height ?? undefined}
              alt={t('topic.picture', { position: index + 1, count: topic.pictures.length })}
              loading="lazy"
            />
          ))}
        </div>
      )}
      {topic.poll !== null && (
        <Poll
          poll={topic.poll}
          canVote={topic.canReply}
          path={forumPaths.poll(creatorId, topicId)}
          csrfToken={csrfToken}
          onPoll={(poll) => setTopic((now) => (now === null ? now : { ...now, poll }))}
          onNote={setNote}
        />
      )}
      {(topic.canModerate || (topic.mine && labels.length > 0 && me.restraint === null)) && (
        <TopicTools
          topic={topic}
          labels={labels}
          onMark={(change, done) => void mark(change, done)}
        />
      )}
      {(topic.canDelete || topic.canReport || topic.author.person !== null) && (
        <p className={styles.detailActions}>
          {topic.canDelete && (
            <TextButton danger onClick={() => setDeleting(true)}>
              {t('topic.delete')}
            </TextButton>
          )}
          {topic.author.person !== null && csrfToken !== null && (
            <TextButton
              aria-haspopup="dialog"
              aria-label={t('restraint.actionLabel', { name: topic.author.name ?? t('gone') })}
              data-forum-restrain="topic"
              onClick={() =>
                setRestraining({
                  userId: topic.author.person ?? '',
                  name: topic.author.name ?? t('gone'),
                })
              }
            >
              {t('restraint.action')}
            </TextButton>
          )}
          {topic.canReport && (
            <TextButton
              aria-haspopup="dialog"
              aria-label={t('report.topicLabel', { title: topic.title })}
              data-forum-report="topic"
              onClick={() => setReporting({ topicId, replyId: null, name: topic.title })}
            >
              {t('report.action')}
            </TextButton>
          )}
        </p>
      )}
      {topic.held && (
        <p className={styles.refusal} data-forum-held="">
          <span>{t('topic.heldNote')}</span>
        </p>
      )}
      {topic.closed && (
        <p className={styles.refusal} data-forum-closed="">
          <Icon name="lock" />
          <span>{t('topic.closedNote')}</span>
        </p>
      )}
      <Replies
        topic={topic}
        place={place}
        me={me}
        limits={limits}
        onChoose={(replyId) => void choose(replyId)}
        onReport={setReporting}
        onRestrain={setRestraining}
        onMe={onMe}
        onCount={(delta, deleted) => {
          if (delta > 0 && !topic.following) void ownAgain();
          const next = { ...topic, replyCount: Math.max(0, topic.replyCount + delta) };
          // The database takes the mark away with the chosen answer.
          if (deleted !== undefined && deleted === topic.answerReplyId) {
            const unmarked = { ...next, answerReplyId: null, answered: false };
            setTopic(unmarked);
            onChanged(unmarked);
            return;
          }
          setTopic(next);
        }}
      />
      <p className="sr-only" role="status">
        {note}
      </p>
      {reporting !== null && (
        <ForumReportDialog
          key={`${reporting.topicId}:${reporting.replyId ?? ''}`}
          creatorId={creatorId}
          csrfToken={csrfToken}
          signInUrl={place.signInUrl}
          subject={reporting}
          onClose={() => setReporting(null)}
        />
      )}
      {restraining !== null && csrfToken !== null && (
        <RestrainDialog
          key={restraining.userId}
          creatorId={creatorId}
          csrfToken={csrfToken}
          subject={restraining}
          onClose={() => setRestraining(null)}
          onDone={(text) => {
            setRestraining(null);
            setNote(text);
            onRestrained();
          }}
        />
      )}
      {deleting && (
        <Dialog
          open
          onClose={() => setDeleting(false)}
          title={t('topic.deleteTitle')}
          lede={t('topic.deleteText')}
          closeLabel={common('close')}
          actions={
            <>
              <Button variant="line" onClick={() => setDeleting(false)}>
                {common('cancel')}
              </Button>
              <Button variant="black" onClick={() => void remove()}>
                {t('topic.deleteConfirm')}
              </Button>
            </>
          }
        />
      )}
    </article>
  );
}

/** What the team, and for the label its author, change on a topic (FO-7, FO-8). */
function TopicTools({
  topic,
  labels,
  onMark,
}: {
  topic: TopicView;
  labels: readonly ForumLabel[];
  onMark: (
    change: Partial<{
      pinned: boolean;
      closed: boolean;
      announcement: boolean;
      labelId: string | null;
    }>,
    done: string,
  ) => void;
}) {
  const t = useTranslations('forum');
  const labelId = useId();
  return (
    <div className={styles.topicTools} role="group" aria-label={t('topic.manage')}>
      {topic.canModerate && (
        <>
          <Button
            variant="line"
            size="small"
            icon="pin"
            data-forum-tool="pin"
            onClick={() =>
              onMark(
                { pinned: !topic.pinned },
                topic.pinned ? t('topic.unpinnedDone') : t('topic.pinnedDone'),
              )
            }
          >
            {topic.pinned ? t('topic.unpin') : t('topic.pin')}
          </Button>
          <Button
            variant="line"
            size="small"
            icon="lock"
            data-forum-tool="close"
            onClick={() =>
              onMark(
                { closed: !topic.closed },
                topic.closed ? t('topic.openedDone') : t('topic.closedDone'),
              )
            }
          >
            {topic.closed ? t('topic.open') : t('topic.close')}
          </Button>
          {topic.author.creator && (
            <Button
              variant="line"
              size="small"
              data-forum-tool="announce"
              onClick={() =>
                onMark(
                  { announcement: !topic.announcement },
                  topic.announcement ? t('topic.unannouncedDone') : t('topic.announcedDone'),
                )
              }
            >
              {topic.announcement ? t('topic.unannounce') : t('topic.announce')}
            </Button>
          )}
        </>
      )}
      {labels.length > 0 && (
        <label className={styles.period} htmlFor={labelId}>
          <span className={styles.toolLabel}>{t('topic.changeLabel')}</span>
          <select
            id={labelId}
            className={styles.select}
            value={topic.label?.id ?? ''}
            data-forum-tool="label"
            onChange={(event) =>
              onMark(
                { labelId: event.target.value === '' ? null : event.target.value },
                t('topic.labelDone'),
              )
            }
          >
            <option value="">{t('composer.noLabel')}</option>
            {labels.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function Poll({
  poll,
  canVote,
  path,
  csrfToken,
  onPoll,
  onNote,
}: {
  poll: PollView;
  canVote: boolean;
  path: string;
  csrfToken: string | null;
  onPoll: (poll: PollView) => void;
  onNote: (text: string) => void;
}) {
  const t = useTranslations('forum.poll');
  const error = useForumError();
  const [busy, setBusy] = useState(false);
  const may = canVote && csrfToken !== null;

  async function choose(optionId: string) {
    if (busy || csrfToken === null || optionId === poll.myOptionId) return;
    setBusy(true);
    const result = await callApi<PollView>(path, { method: 'PUT', csrfToken, body: { optionId } });
    setBusy(false);
    if (!result.ok) {
      onNote(error(result.code));
      return;
    }
    onPoll(result.data);
    onNote(t('voted'));
  }

  return (
    <section className={styles.poll} aria-label={t('legend')} data-forum-poll="">
      <ul>
        {poll.options.map((option) => {
          const share = pollShare(option.votes, poll.total);
          const mine = option.id === poll.myOptionId;
          const inside = (
            <>
              <span className={styles.pollBar} style={{ width: `${share}%` }} aria-hidden="true" />
              <span className={styles.pollLabel}>
                {option.label}
                {mine && <span className={styles.pollMine}>{t('mine')}</span>}
              </span>
              <span className={styles.pollShare}>{t('share', { share })}</span>
            </>
          );
          return (
            <li key={option.id}>
              {may ? (
                <button
                  type="button"
                  className={styles.pollOption}
                  aria-pressed={mine}
                  disabled={busy}
                  onClick={() => void choose(option.id)}
                >
                  {inside}
                </button>
              ) : (
                <div className={styles.pollOption}>{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
      <p className={styles.pollTotal}>{t('total', { count: poll.total })}</p>
    </section>
  );
}

type Sent = { readonly ok: true } | { readonly ok: false; readonly problem: string | null };

/** Asks for the display name before a fan's first topic or answer. */
function useDisplayName(me: ForumMe, onMe: (me: ForumMe) => void) {
  const [naming, setNaming] = useState(false);
  const named = useRef<((done: boolean) => void) | null>(null);
  const ensure = (): Promise<boolean> => {
    if (me.team || me.displayName !== null) return Promise.resolve(true);
    setNaming(true);
    return new Promise((resolve) => {
      named.current = resolve;
    });
  };
  const done = (name: string | null) => {
    setNaming(false);
    if (name !== null) onMe({ ...me, displayName: name });
    named.current?.(name !== null);
    named.current = null;
  };
  return { naming, ensure, done };
}

function Replies({
  topic,
  place,
  me,
  limits,
  onChoose,
  onReport,
  onRestrain,
  onMe,
  onCount,
}: {
  topic: TopicView;
  place: ForumPlace;
  me: ForumMe;
  limits: ForumLimits;
  /** Marks an answer as the one that answers the topic, or takes the mark back. */
  onChoose: (replyId: string | null) => void;
  /** «Melden» on an answer (F-95). */
  onReport: (subject: ForumReportSubject) => void;
  /** «Stummschalten» on a fan's answer, for the team (F-95 point 4). */
  onRestrain: (subject: RestraintSubject) => void;
  onMe: (me: ForumMe) => void;
  /** The number of answers changed; with the id of a deleted one. */
  onCount: (delta: number, deleted?: string) => void;
}) {
  const t = useTranslations('forum.reply');
  const forumT = useTranslations('forum');
  const common = useTranslations('common');
  const error = useForumError();
  const { creatorId, csrfToken } = place;
  const [order, setOrder] = useState<ReplyOrder>('best');
  const [view, setView] = useState<RepliesView | null>(null);
  const [loading, setLoading] = useState(true);
  const [answering, setAnswering] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ReplyView | null>(null);
  const [note, setNote] = useState('');
  const name = useDisplayName(me, onMe);
  const orderId = useId();

  useEffect(() => {
    let current = true;
    void callApi<RepliesView>(forumPaths.replies(creatorId, topic.id, { order })).then((result) => {
      if (!current) return;
      setLoading(false);
      if (result.ok) setView(result.data);
      else setNote(error(result.code));
    });
    return () => {
      current = false;
      setLoading(true);
    };
  }, [creatorId, topic.id, order, error]);

  const text = (code: string) => error(code, { max: limits.replyMaxLength });

  async function more() {
    if (view?.next === null || view === null) return;
    setLoading(true);
    const result = await callApi<RepliesView>(
      forumPaths.replies(creatorId, topic.id, { order, cursor: view.next }),
    );
    setLoading(false);
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setView((now) => (now === null ? result.data : withRepliesPage(now, result.data)));
  }

  async function branch(parentId: string) {
    const result = await callApi<RepliesView>(
      forumPaths.replies(creatorId, topic.id, { order, parent: parentId }),
    );
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setView((now) => (now === null ? now : withBranch(now, parentId, result.data.replies)));
  }

  async function send(body: string, parentId: string | null, chosen: Chosen): Promise<Sent> {
    if (csrfToken === null) return { ok: false, problem: null };
    const wrong = replyProblem(normalizeReply(body));
    if (wrong !== null) return { ok: false, problem: text(`reply_${wrong}`) };
    if (!(await name.ensure())) return { ok: false, problem: null };
    const result = await callApi<ReplyView>(forumPaths.newReply(creatorId, topic.id), {
      method: 'POST',
      csrfToken,
      body: {
        body,
        mentions: mentionHandles(body, chosen),
        ...(parentId === null ? {} : { parentId }),
      },
    });
    if (!result.ok) return { ok: false, problem: text(result.code) };
    setView((now) =>
      now === null ? { replies: [result.data], next: null } : withReply(now, result.data),
    );
    setAnswering(null);
    // What waits for the team does not count yet.
    if (result.data.held) setNote(t('sentHeld'));
    else {
      onCount(1);
      setNote(t('sent'));
    }
    return { ok: true };
  }

  async function remove(reply: ReplyView) {
    if (csrfToken === null) return;
    setDeleting(null);
    const result = await callApi(forumPaths.reply(creatorId, topic.id, reply.id), {
      method: 'DELETE',
      csrfToken,
    });
    if (!result.ok) {
      setNote(error(result.code));
      return;
    }
    setView((now) => (now === null ? now : withoutReply(now, reply.id)));
    onCount(-1, reply.id);
    setNote(t('deleted'));
  }

  function voted(id: string, change: { score: number; myVote: Vote }) {
    setView((now) =>
      now === null
        ? now
        : {
            ...now,
            replies: now.replies.map((reply) =>
              reply.id === id ? { ...reply, ...change } : reply,
            ),
          },
    );
  }

  const renderNodes = (nodes: readonly ReplyNode[]): ReactNode => (
    <ol className={styles.replyList}>
      {nodes.map((node) => (
        <li key={node.reply.id}>
          <Reply
            reply={node.reply}
            topic={topic}
            place={place}
            me={me}
            onAnswer={() => setAnswering(node.reply.id)}
            onChoose={onChoose}
            onReport={() =>
              onReport({
                topicId: topic.id,
                replyId: node.reply.id,
                name: t('reportName', { name: node.reply.author.name ?? forumT('gone') }),
              })
            }
            onRestrain={
              node.reply.author.person === null
                ? null
                : () =>
                    onRestrain({
                      userId: node.reply.author.person ?? '',
                      name: node.reply.author.name ?? forumT('gone'),
                    })
            }
            onDelete={() => setDeleting(node.reply)}
            onVoted={(change) => voted(node.reply.id, change)}
            onBranch={() => void branch(node.reply.id)}
            onNote={setNote}
          />
          {answering === node.reply.id && (
            <ReplyForm
              creatorId={creatorId}
              topicId={topic.id}
              label={t('answerField', { name: node.reply.author.name ?? forumT('gone') })}
              max={limits.replyMaxLength}
              autoFocus
              onSend={(body, chosen) => send(body, node.reply.id, chosen)}
              onCancel={() => setAnswering(null)}
            />
          )}
          {node.children.length > 0 && renderNodes(node.children)}
        </li>
      ))}
    </ol>
  );

  return (
    <section className={styles.replies} aria-labelledby={`${topic.id}-replies`}>
      <div className={styles.repliesHead}>
        <h4 id={`${topic.id}-replies`}>
          {t('title')} <span className={styles.count}>{topic.replyCount}</span>
        </h4>
        <label className={styles.period} htmlFor={orderId}>
          <span className="sr-only">{t('orderLabel')}</span>
          <select
            id={orderId}
            className={styles.select}
            value={order}
            onChange={(event) => {
              const value = REPLY_ORDERS.find((entry) => entry === event.target.value);
              if (value !== undefined) setOrder(value);
            }}
          >
            {REPLY_ORDERS.map((value) => (
              <option key={value} value={value}>
                {t(`orders.${value}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {topic.canReply && csrfToken !== null ? (
        <ReplyForm
          creatorId={creatorId}
          topicId={topic.id}
          label={t('write')}
          max={limits.replyMaxLength}
          onSend={(body, chosen) => send(body, null, chosen)}
        />
      ) : !me.signedIn && place.signInUrl !== null ? (
        <p className={styles.refusal}>
          <span>{t('signIn')}</span>
          <ButtonLink variant="line" size="small" href={place.signInUrl}>
            {forumT('signInAction')}
          </ButtonLink>
        </p>
      ) : me.restraint !== null ? (
        <RestraintNote restraint={me.restraint} />
      ) : (
        !topic.canReply &&
        !topic.closed &&
        !topic.held && <p className={styles.note}>{t('refused')}</p>
      )}
      {view === null ? (
        loading && <p className={styles.note}>{forumT('loading')}</p>
      ) : view.replies.length === 0 ? (
        <p className={styles.note}>{t('empty')}</p>
      ) : (
        renderNodes(replyTree(view.replies))
      )}
      {view !== null && view.next !== null && (
        <TextButton className={styles.more} disabled={loading} onClick={() => void more()}>
          {t('more')}
        </TextButton>
      )}
      <p className="sr-only" role="status">
        {note}
      </p>
      {deleting !== null && (
        <Dialog
          open
          onClose={() => setDeleting(null)}
          title={t('deleteTitle')}
          lede={t('deleteText')}
          closeLabel={common('close')}
          actions={
            <>
              <Button variant="line" onClick={() => setDeleting(null)}>
                {common('cancel')}
              </Button>
              <Button variant="black" onClick={() => void remove(deleting)}>
                {t('deleteConfirm')}
              </Button>
            </>
          }
        />
      )}
      {name.naming && csrfToken !== null && <NameDialog csrfToken={csrfToken} onDone={name.done} />}
    </section>
  );
}

function Reply({
  reply,
  topic,
  place,
  me,
  onAnswer,
  onChoose,
  onReport,
  onRestrain,
  onDelete,
  onVoted,
  onBranch,
  onNote,
}: {
  reply: ReplyView;
  topic: TopicView;
  place: ForumPlace;
  me: ForumMe;
  onAnswer: () => void;
  onChoose: (replyId: string | null) => void;
  onReport: () => void;
  /** For the team, on a fan's answer; null otherwise. */
  onRestrain: (() => void) | null;
  onDelete: () => void;
  onVoted: (change: { score: number; myVote: Vote }) => void;
  onBranch: () => void;
  onNote: (text: string) => void;
}) {
  const t = useTranslations('forum.reply');
  const marks = useTranslations('forum.marks');
  const there = reply.body !== null;
  const vote = useVote(
    forumPaths.replyVote(place.creatorId, topic.id, reply.id),
    reply,
    onVoted,
    onNote,
    place.csrfToken,
  );
  const deeper = replyDepth(reply.depth) !== null;
  const chosen = topic.answerReplyId === reply.id;
  return (
    <article
      className={chosen ? `${styles.reply} ${styles.replyChosen}` : styles.reply}
      data-reply={reply.id}
      data-reply-chosen={chosen || undefined}
    >
      {chosen && (
        <p className={styles.chosen}>
          <Icon name="tick" />
          {t('chosen')}
        </p>
      )}
      <p className={styles.replyHead}>
        <AuthorName author={reply.author} />
        <When at={reply.createdAt} />
        {reply.held && (
          <span className={styles.chipHeld} data-forum-mark="held">
            {marks('held')}
          </span>
        )}
        {reply.reported && (
          <span className={styles.chipReported} data-forum-mark="reported">
            {marks('reported')}
          </span>
        )}
      </p>
      {there ? (
        <p className={styles.replyBody}>
          <Mentioned text={reply.body ?? ''} names={reply.mentions} />
        </p>
      ) : (
        <p className={styles.replyGone}>{t('removed')}</p>
      )}
      <div className={styles.replyActions}>
        {there && (
          <Votes
            compact
            score={reply.score}
            myVote={reply.myVote}
            canVote={topic.canReply && me.signedIn && !reply.mine}
            signInUrl={null}
            label={t('answerField', { name: reply.author.name ?? '' })}
            onVote={(value) => void vote(value)}
          />
        )}
        {there && !reply.held && topic.canReply && place.csrfToken !== null && deeper && (
          <TextButton onClick={onAnswer}>{t('answer')}</TextButton>
        )}
        {there && !reply.held && topic.canChooseAnswer && place.csrfToken !== null && (
          <TextButton data-reply-choose="" onClick={() => onChoose(chosen ? null : reply.id)}>
            {chosen ? t('unchoose') : t('choose')}
          </TextButton>
        )}
        {reply.canDelete && (
          <TextButton danger onClick={onDelete}>
            {t('delete')}
          </TextButton>
        )}
        {there && reply.canReport && (
          <TextButton
            aria-haspopup="dialog"
            aria-label={t('reportLabel', { name: reply.author.name ?? '' })}
            data-forum-report="reply"
            onClick={onReport}
          >
            {t('report')}
          </TextButton>
        )}
        {onRestrain !== null && place.csrfToken !== null && (
          <TextButton
            aria-haspopup="dialog"
            aria-label={t('restrainLabel', { name: reply.author.name ?? '' })}
            data-forum-restrain="reply"
            onClick={onRestrain}
          >
            {t('restrain')}
          </TextButton>
        )}
        {reply.more && (
          <TextButton onClick={onBranch} data-reply-more="">
            {t('belowOpen')}
          </TextButton>
        )}
      </div>
    </article>
  );
}

function ReplyForm({
  creatorId,
  topicId,
  label,
  max,
  autoFocus = false,
  onSend,
  onCancel,
}: {
  creatorId: string;
  topicId: string;
  label: string;
  max: number;
  autoFocus?: boolean;
  onSend: (body: string, chosen: Chosen) => Promise<Sent>;
  onCancel?: () => void;
}) {
  const t = useTranslations('forum.reply');
  const mentionT = useTranslations('forum.mention');
  const common = useTranslations('common');
  const [body, setBody] = useState('');
  const [chosen, setChosen] = useState<Chosen>([]);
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
    const sent = await onSend(body, chosen);
    setBusy(false);
    if (sent.ok) {
      setBody('');
      setChosen([]);
      return;
    }
    setProblem(sent.problem);
    field.current?.focus();
  }

  return (
    <form className={styles.replyForm} noValidate onSubmit={(event) => void submit(event)}>
      <MentionField
        creatorId={creatorId}
        where={{ topic: topicId }}
        fieldRef={field}
        label={label}
        hint={mentionT('hint')}
        rows={3}
        maxLength={max * 2}
        value={body}
        error={problem ?? undefined}
        disabled={busy}
        chosen={chosen}
        onChoose={setChosen}
        onChange={(value) => {
          setBody(value);
          setProblem(null);
        }}
      />
      <div className={styles.formActions}>
        {onCancel !== undefined && (
          <Button variant="line" size="small" onClick={onCancel}>
            {common('cancel')}
          </Button>
        )}
        <Button type="submit" variant="black" size="small" loading={busy}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}

// ── «Thema erstellen» (FO-3) ─────────────────────────────────────────

interface Picture {
  readonly key: string;
  readonly fileName: string;
  /** A local preview while it is checked; the API's file once it is ready. */
  readonly preview: string;
  readonly id: string | null;
  readonly status: MediaStatus | 'uploading';
}

type ComposerField = 'forum' | 'label' | 'title' | 'body' | 'pictures' | 'link' | 'poll';

function Composer({
  place,
  forums,
  preferred,
  me,
  limits,
  labels,
  rules,
  onMe,
  onClose,
  onPosted,
}: {
  place: ForumPlace;
  /** The areas where the viewer may start a topic. */
  forums: readonly FanForum[];
  preferred: string | null;
  me: ForumMe;
  limits: ForumLimits;
  labels: readonly ForumLabel[];
  /** The rules of the forum, shown above the form (F-95). */
  rules: readonly string[];
  onMe: (me: ForumMe) => void;
  onClose: () => void;
  onPosted: (topic: TopicSummary) => void;
}) {
  const t = useTranslations('forum.composer');
  const mentionT = useTranslations('forum.mention');
  const forumT = useTranslations('forum');
  const common = useTranslations('common');
  const locale = useLocale();
  const error = useForumError();
  const formId = useId();
  const ids = (name: string) => `${formId}-${name}`;
  const { creatorId, csrfToken } = place;
  const [chosenForum, setForumId] = useState(
    forums.some((forum) => forum.id === preferred) ? (preferred ?? '') : (forums[0]?.id ?? ''),
  );
  // The areas can arrive after the dialog opened (the studio just added one):
  // what is chosen is always one of them.
  const forumId = forums.some((forum) => forum.id === chosenForum)
    ? chosenForum
    : (forums[0]?.id ?? '');
  const [kind, setKind] = useState<TopicKind>('text');
  const [labelId, setLabelId] = useState('');
  const [announcement, setAnnouncement] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [chosen, setChosen] = useState<Chosen>([]);
  const [link, setLink] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [errors, setErrors] = useState<Partial<Record<ComposerField, string>>>({});
  const [busy, setBusy] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const name = useDisplayName(me, onMe);
  const size = fileSizeText(limits.pictureMaxBytes, locale);

  // Local previews are let go with the dialog.
  const previews = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const url of previews.current) URL.revokeObjectURL(url);
    },
    [],
  );

  useMediaChecks(
    creatorId,
    pictures.flatMap((picture) =>
      picture.id !== null && picture.status === 'processing' ? [picture.id] : [],
    ),
    (id, status) => {
      setPictures((now) =>
        status === 'rejected'
          ? now.filter((picture) => picture.id !== id)
          : now.map((picture) => (picture.id === id ? { ...picture, status } : picture)),
      );
      if (status === 'rejected') {
        setErrors((now) => ({ ...now, pictures: error('upload_rejected') }));
      }
    },
    (id) => forumPaths.mediaOne(creatorId, id),
  );

  async function add(files: FileList | null) {
    if (files === null || csrfToken === null) return;
    setErrors(({ pictures: _gone, ...rest }) => rest);
    for (const file of [...files].slice(0, Math.max(0, limits.imagesMax - pictures.length))) {
      if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) {
        setErrors((now) => ({ ...now, pictures: error('upload_wrong_type') }));
        continue;
      }
      if (file.size > limits.pictureMaxBytes) {
        setErrors((now) => ({ ...now, pictures: error('upload_too_large', { size }) }));
        continue;
      }
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      setPictures((now) => [
        ...now,
        { key, fileName: file.name, preview, id: null, status: 'uploading' },
      ]);
      const uploaded = await uploadForumPicture(creatorId, file, csrfToken);
      if (!uploaded.ok) {
        setPictures((now) => now.filter((picture) => picture.key !== key));
        setErrors((now) => ({
          ...now,
          pictures: error(
            uploaded.code === 'too_large'
              ? 'upload_too_large'
              : uploaded.code === 'wrong_type'
                ? 'upload_wrong_type'
                : uploaded.code,
            { size },
          ),
        }));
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

  function check(): Partial<Record<ComposerField, string>> {
    const found: Partial<Record<ComposerField, string>> = {};
    const titleWrong = topicTitleProblem(normalizeTopicTitle(title));
    if (titleWrong !== null) {
      found.title = error(`topic_title_${titleWrong}`, { max: limits.titleMaxLength });
    }
    const bodyWrong = topicBodyProblem(kind, body);
    if (bodyWrong !== null)
      found.body = error(`topic_body_${bodyWrong}`, { max: limits.bodyMaxLength });
    if (kind === 'image') {
      const imagesWrong = topicImagesProblem(kind, pictures.length);
      if (imagesWrong !== null) {
        found.pictures = error(`topic_images_${imagesWrong}`, { max: limits.imagesMax });
      } else if (pictures.some((picture) => picture.status !== 'ready')) {
        found.pictures = t('waitPictures');
      }
    }
    if (kind === 'link') {
      const linkWrong = linkUrlProblem(link);
      if (linkWrong !== null) found.link = error(`topic_link_${linkWrong}`);
    }
    if (kind === 'poll') {
      const pollWrong = pollOptionsProblem(options.map((option) => singleLine(option)));
      if (pollWrong !== null) {
        found.poll = error(`topic_poll_${pollWrong}`, {
          max: pollWrong === 'too_many' ? limits.pollOptionsMax : limits.pollOptionMaxLength,
        });
      }
    }
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || csrfToken === null) return;
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      document.getElementById(ids(Object.keys(found)[0] ?? 'title'))?.focus();
      return;
    }
    if (!(await name.ensure())) return;
    setBusy(true);
    const result = await callApi<TopicView>(forumPaths.newTopic(creatorId), {
      method: 'POST',
      csrfToken,
      body: {
        forumId,
        kind,
        title,
        body,
        mentions: mentionHandles(body, chosen),
        labelId: labelId === '' ? null : labelId,
        ...(me.team ? { announcement } : {}),
        ...(kind === 'link' ? { linkUrl: link.trim() } : {}),
        ...(kind === 'image'
          ? { mediaIds: pictures.flatMap((picture) => (picture.id === null ? [] : [picture.id])) }
          : {}),
        ...(kind === 'poll' ? { pollOptions: options.map((option) => singleLine(option)) } : {}),
      },
    });
    setBusy(false);
    if (!result.ok) {
      const field: ComposerField = result.code.startsWith('topic_title')
        ? 'title'
        : result.code.startsWith('topic_body') || result.code.startsWith('mention')
          ? 'body'
          : result.code.startsWith('topic_images')
            ? 'pictures'
            : result.code.startsWith('topic_link')
              ? 'link'
              : result.code.startsWith('topic_poll')
                ? 'poll'
                : result.code === 'topic_label_unknown'
                  ? 'label'
                  : 'forum';
      setErrors({
        [field]: error(result.code, {
          max:
            field === 'title'
              ? limits.titleMaxLength
              : field === 'body'
                ? limits.bodyMaxLength
                : field === 'pictures'
                  ? limits.imagesMax
                  : limits.pollOptionMaxLength,
        }),
      });
      return;
    }
    onPosted(result.data);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={titleField}
      actions={
        forums.length === 0 ? (
          <Button variant="line" onClick={onClose}>
            {common('close')}
          </Button>
        ) : (
          <>
            <Button variant="line" onClick={onClose}>
              {common('cancel')}
            </Button>
            <Button type="submit" form={formId} variant="black" loading={busy} data-forum-submit="">
              {t('submit')}
            </Button>
          </>
        )
      }
    >
      {forums.length === 0 ? (
        <p className={styles.note}>{t('noArea')}</p>
      ) : (
        <form
          id={formId}
          className={styles.form}
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          {rules.length > 0 && (
            <section className={styles.rules} aria-labelledby={ids('rules')} data-forum-rules="">
              <h3 id={ids('rules')}>{t('rules')}</h3>
              <ol>
                {rules.map((rule, index) => (
                  <li key={index}>{rule}</li>
                ))}
              </ol>
            </section>
          )}
          <div className={styles.field}>
            <label className={styles.label} htmlFor={ids('forum')}>
              {t('area')}
            </label>
            <select
              id={ids('forum')}
              className={styles.select}
              value={forumId}
              aria-invalid={errors.forum === undefined ? undefined : true}
              aria-describedby={errors.forum === undefined ? undefined : ids('forum-error')}
              onChange={(event) => setForumId(event.target.value)}
            >
              {forums.map((forum) => (
                <option key={forum.id} value={forum.id}>
                  {forum.name}
                </option>
              ))}
            </select>
            {errors.forum !== undefined && (
              <p id={ids('forum-error')} className={styles.error}>
                {errors.forum}
              </p>
            )}
          </div>
          <ChipGroup
            legend={t('kind')}
            name={ids('kind')}
            value={kind}
            onChange={(value) => {
              setKind(value);
              setErrors({});
            }}
            options={TOPIC_KINDS.map((value) => ({ value, label: forumT(`kinds.${value}`) }))}
          />
          {labels.length > 0 && (
            <div id={ids('label')}>
              <ChipGroup
                legend={t('label')}
                name={ids('label-choice')}
                value={labelId}
                onChange={(value) => {
                  setLabelId(value);
                  setErrors(({ label: _gone, ...rest }) => rest);
                }}
                options={[
                  { value: '', label: t('noLabel') },
                  ...labels.map((entry) => ({ value: entry.id, label: entry.name })),
                ]}
              />
              {errors.label !== undefined && <p className={styles.error}>{errors.label}</p>}
            </div>
          )}
          {me.team && (
            <SwitchRow
              label={t('announcement')}
              description={t('announcementHint')}
              checked={announcement}
              data-forum-announcement=""
              onChange={(event) => setAnnouncement(event.target.checked)}
            />
          )}
          <TextField
            ref={titleField}
            id={ids('title')}
            label={t('titleField')}
            maxLength={limits.titleMaxLength * 2}
            value={title}
            error={errors.title}
            onChange={(event) => {
              setTitle(event.target.value);
              setErrors(({ title: _gone, ...rest }) => rest);
            }}
          />
          {kind === 'image' && (
            <div className={styles.field} id={ids('pictures')} tabIndex={-1}>
              <span className={styles.label}>{t('pictures')}</span>
              <p className={styles.hint}>{t('picturesHint', { max: limits.imagesMax, size })}</p>
              {pictures.length > 0 && (
                <ul className={styles.uploads}>
                  {pictures.map((picture) => (
                    <li key={picture.key}>
                      <img src={picture.preview} alt="" />
                      <span className={styles.uploadName}>
                        {picture.status === 'ready'
                          ? picture.fileName
                          : t('checking', { name: picture.fileName })}
                      </span>
                      <button
                        type="button"
                        className={styles.tool}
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
                    data-forum-picture=""
                    onChange={(event) => void add(event.target.files)}
                  />
                  <Button
                    variant="line"
                    size="small"
                    icon="picture"
                    onClick={() => fileInput.current?.click()}
                  >
                    {t('addPicture')}
                  </Button>
                </>
              )}
              {errors.pictures !== undefined && (
                <p className={styles.error} role="alert">
                  {errors.pictures}
                </p>
              )}
            </div>
          )}
          {kind === 'link' && (
            <TextField
              id={ids('link')}
              label={t('link')}
              hint={t('linkHint')}
              type="url"
              inputMode="url"
              autoComplete="url"
              value={link}
              error={errors.link}
              onChange={(event) => {
                setLink(event.target.value);
                setErrors(({ link: _gone, ...rest }) => rest);
              }}
            />
          )}
          {kind === 'poll' && (
            <fieldset className={styles.options} id={ids('poll')} tabIndex={-1}>
              <legend className={styles.label}>{t('options')}</legend>
              {options.map((option, index) => (
                <div key={index} className={styles.option}>
                  <TextField
                    label={t('option', { position: index + 1 })}
                    maxLength={limits.pollOptionMaxLength * 2}
                    value={option}
                    onChange={(event) => {
                      const value = event.target.value;
                      setOptions((now) => now.map((entry, at) => (at === index ? value : entry)));
                      setErrors(({ poll: _gone, ...rest }) => rest);
                    }}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      className={styles.tool}
                      aria-label={t('removeOption', { position: index + 1 })}
                      onClick={() => setOptions((now) => now.filter((_entry, at) => at !== index))}
                    >
                      <Icon name="cross" />
                    </button>
                  )}
                </div>
              ))}
              {options.length < limits.pollOptionsMax && (
                <TextButton onClick={() => setOptions((now) => [...now, ''])}>
                  <Icon name="plus" />
                  {t('addOption')}
                </TextButton>
              )}
              {errors.poll !== undefined && (
                <p className={styles.error} role="alert">
                  {errors.poll}
                </p>
              )}
            </fieldset>
          )}
          <MentionField
            creatorId={creatorId}
            where={{ forum: forumId }}
            id={ids('body')}
            label={kind === 'text' ? t('body') : t('bodyOptional')}
            hint={mentionT('hint')}
            rows={6}
            maxLength={limits.bodyMaxLength * 2}
            value={body}
            error={errors.body}
            chosen={chosen}
            onChoose={setChosen}
            onChange={(value) => {
              setBody(value);
              setErrors(({ body: _gone, ...rest }) => rest);
            }}
          />
        </form>
      )}
      {name.naming && csrfToken !== null && <NameDialog csrfToken={csrfToken} onDone={name.done} />}
    </Dialog>
  );
}

/** The type the browser reports for a picture; the worker reads the real one. */
async function uploadForumPicture(
  creatorId: string,
  file: File,
  csrfToken: string,
): Promise<{ ok: true; id: string; status: MediaStatus } | { ok: false; code: string }> {
  const fileName = [...(file.name.trim() === '' ? 'bild' : file.name.trim())]
    .slice(0, 255)
    .join('');
  const start = await callApi<{
    media: { id: string; status: MediaStatus };
    upload: { url: string; method: 'PUT'; headers: Record<string, string> };
  }>(forumPaths.media(creatorId), {
    method: 'POST',
    csrfToken,
    body: { fileName, contentType: file.type, byteSize: file.size },
  });
  if (!start.ok) return { ok: false, code: start.code };
  try {
    const put = await fetch(start.data.upload.url, {
      method: start.data.upload.method,
      headers: start.data.upload.headers,
      body: file,
    });
    if (!put.ok) return { ok: false, code: 'unknown' };
  } catch {
    return { ok: false, code: 'network' };
  }
  const done = await callApi<{ id: string; status: MediaStatus }>(
    `${forumPaths.mediaOne(creatorId, start.data.media.id)}/complete`,
    { method: 'POST', csrfToken },
  );
  if (!done.ok) return { ok: false, code: done.code };
  return { ok: true, id: done.data.id, status: done.data.status };
}

/** «Aus dem Forum» on «Start» (image 3 of 17.12.2026): the three most popular topics. */
export function ForumTeaser({
  creatorId,
  link,
}: {
  creatorId: string;
  /** «Zum Forum», leading to the tab. */
  link: ReactNode;
}) {
  const t = useTranslations('forum');
  const [topics, setTopics] = useState<readonly TopicSummary[] | null>(null);
  useEffect(() => {
    let current = true;
    void callApi<TopicsView>(
      forumPaths.topics(creatorId, { forum: null, order: 'popular', period: 'all', cursor: null }),
    ).then((result) => {
      if (current && result.ok) setTopics(result.data.topics.slice(0, 3));
    });
    return () => {
      current = false;
    };
  }, [creatorId]);
  return (
    <div className={styles.teaser} data-forum-teaser="">
      {topics !== null && topics.length > 0 ? (
        <ol>
          {topics.map((topic) => (
            <li key={topic.id}>
              <span className={styles.teaserScore}>
                <Icon name="up" />
                <span aria-hidden="true">{topic.score}</span>
                <span className="sr-only">{t('score', { count: topic.score })}</span>
              </span>
              <span>{topic.title}</span>
            </li>
          ))}
        </ol>
      ) : (
        topics !== null && <p className={styles.note}>{t('empty')}</p>
      )}
      {link}
    </div>
  );
}
