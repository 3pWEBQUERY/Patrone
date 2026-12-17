'use client';

import { PLATFORM_TIME_ZONE, TEMPLATE_NAME_MAX } from '@aera/domain';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  ChipGroup,
  Dialog,
  Icon,
  Spinner,
  SwitchList,
  SwitchRow,
  TextAreaField,
  TextButton,
  TextField,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import type { MediaStatus } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { uploadPostMedia, type UploadProblem } from '../onboarding/upload';
import type { PageEditorView } from '../page/model';
import { OtherCurrencies, PriceInput } from '../page/OfferDialogs';
import offerStyles from '../page/OfferDialogs.module.css';
import {
  fieldOf,
  fileSizeText,
  priceKey,
  priceText,
  ratesOf,
  readSalePrices,
  saleGrid,
  typeAmount,
  typeMainAmount,
  type OfferSettings,
  type PriceFieldProblem,
  type PriceGrid,
  type ProductSlot,
  type SalePriceBody,
} from '../page/offers';
import postStyles from '../page/PostDialog.module.css';
import { fileDownloadPath } from '../page/purchase';
import { useMediaChecks } from '../page/useMediaChecks';
import { useConverted } from '../studio/Income';
import { useMonthYear } from '../studio/Members';
import { memberInitials } from '../studio/model';
import { None } from '../studio/parts';
import studioStyles from '../studio/Studio.module.css';
import { MessageReport } from './MessageReport';
import {
  attachmentPurposeOf,
  bodyShown,
  daysUntil,
  INBOX_FILTERS,
  inboxPaths,
  MESSAGE_TEXT_MAX,
  paidStanding,
  priceFor,
  quickReplies,
  soonestOpenPaid,
  textState,
  withFirstPage,
  withMore,
  withNewest,
  withOlder,
  withSent,
  withTemplate,
  type AttachmentPurpose,
  type AttachmentView,
  type ConversationFanView,
  type InboxFilter,
  type InboxSettingsView,
  type InboxWriters,
  type MessageView,
  type ReplyTemplate,
  type StudioConversationView,
  type StudioInboxView,
  type TeamConversationView,
  type TemplatesView,
} from './model';
import { useInboxLive } from './useInboxLive';
import { useNow } from './useNow';
import styles from './Inbox.module.css';

type OpenInbox = StudioInboxView['open'];

/** The fewest characters of a message, as the domain counts them (MESSAGE_TEXT_MIN). */
const TEXT_MIN = 2;

const WRITERS: readonly InboxWriters[] = ['paid_all', 'members_free', 'members_only'];

/** From this width the list, the conversation and the fan stand side by side. */
const WIDE = '(min-width: 1181px)';

function subscribeWide(change: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
}

/** Whether the three columns fit; false on the server, where no screen is known. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/** «7. Dez., 14:05»: when a message was written. */
function useWhen(): (iso: string) => string {
  const format = useFormatter();
  return useCallback(
    (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }),
    [format],
  );
}

/** The kind of an attachment for the texts (studio.community.kind). */
function kindOf(purpose: AttachmentPurpose): string {
  return purpose === 'file' ? 'other' : purpose;
}

/** The codes of a price the API refuses (offers.ts, checkSalePrices). */
function isPriceCode(code: string): boolean {
  return (
    code.startsWith('price_') ||
    code === 'main_price_missing' ||
    code === 'main_price_converted' ||
    code === 'currency_unknown'
  );
}

/**
 * The paid messages still open, for the task on «Start» while the studio
 * is open (F-73 point 10): read afresh at each change of the inbox.
 */
export function useLiveInboxTask(
  creatorId: string,
  on: boolean,
  onOpen: (open: OpenInbox) => void,
): void {
  const reported = useRef(onOpen);
  useEffect(() => {
    reported.current = onOpen;
  });
  useInboxLive(on ? inboxPaths.teamLive(creatorId) : null, () => {
    void callApi<StudioInboxView>(inboxPaths.studio(creatorId, 'all')).then((result) => {
      if (result.ok) reported.current(result.data.open);
    });
  });
}

export interface StudioInboxProps {
  view: PageEditorView;
  csrfToken: string;
  /** Each read of the list tells the paid messages still open (the task on «Start»). */
  onOpen: (open: OpenInbox) => void;
  /** A conversation to show at once, e.g. from «Nachricht schreiben» in «Mitglieder». */
  initialOpenId?: string | null;
}

/**
 * Studio › Community (template «Mein Bereich», D-1 to D-4, F-73): the
 * conversations with their filters, a conversation with the answer, the
 * settings, the team member's own e-mails and the templates. What the team
 * may read and send is decided by the API.
 */
export function StudioInbox({ view, csrfToken, onOpen, initialOpenId = null }: StudioInboxProps) {
  const t = useTranslations('studio.community');
  const general = useGeneralError();
  const toast = useToast();
  const { creatorId } = view;
  const wide = useWide();
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  /** The newest conversation in the filter, shown on wide screens until one is chosen. */
  const [firstId, setFirstId] = useState<string | null>(null);
  /** Paid messages still open and in time, beside «Postfach». */
  const [openCount, setOpenCount] = useState(0);
  const [listVersion, setListVersion] = useState(0);
  const [conversationVersion, setConversationVersion] = useState(0);
  const [templates, setTemplates] = useState<TemplatesView | null>(null);
  const [settings, setSettings] = useState<InboxSettingsView | null>(null);
  const opened = useRef<string | null>(null);
  /** The conversation just left: its «Öffnen» takes the focus back. */
  const returnTo = useRef<string | null>(null);

  useEffect(() => {
    opened.current = openId;
  }, [openId]);

  useEffect(() => {
    let current = true;
    void Promise.all([
      callApi<TemplatesView>(inboxPaths.templates(creatorId)),
      callApi<InboxSettingsView>(inboxPaths.settings(creatorId)),
    ]).then(([loadedTemplates, loadedSettings]) => {
      if (!current) return;
      if (loadedTemplates.ok) setTemplates(loadedTemplates.data);
      else toast.show(general(loadedTemplates.code));
      if (loadedSettings.ok) setSettings(loadedSettings.data);
      else toast.show(general(loadedSettings.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, toast, general]);

  useInboxLive(inboxPaths.teamLive(creatorId), (change) => {
    setListVersion((count) => count + 1);
    if (change === null || change.conversationId === opened.current) {
      setConversationVersion((count) => count + 1);
    }
  });

  useEffect(() => {
    if (openId !== null || returnTo.current === null) return;
    const id = returnTo.current;
    returnTo.current = null;
    document.querySelector<HTMLElement>(`[data-open-conversation="${id}"]`)?.focus();
  }, [openId]);

  /** The conversation shown: the one chosen, or on wide screens the newest. */
  const shownId = openId ?? (wide ? firstId : null);

  // Images of 16.12.2026 (F-87): the list, the conversation and the fan side
  // by side; on narrower screens the list, then the conversation with the fan
  // below it. The inbox's settings and templates follow underneath.
  return (
    <>
      <div className={styles.inboxHead}>
        <h2>
          {t('inbox')}
          {openCount > 0 && (
            <span className={styles.count}>
              <span aria-hidden="true">{openCount}</span>
              <span className="sr-only">{t('openCount', { count: openCount })}</span>
            </span>
          )}
        </h2>
      </div>
      <div className={styles.inbox}>
        <ConversationList
          creatorId={creatorId}
          version={listVersion}
          hidden={shownId !== null && !wide}
          selected={shownId}
          onOpen={setOpenId}
          onFirst={setFirstId}
          onOpenCount={(open) => {
            setOpenCount(open.count);
            onOpen(open);
          }}
        />
        {shownId !== null && (
          <Conversation
            key={shownId}
            view={view}
            conversationId={shownId}
            csrfToken={csrfToken}
            templates={templates?.templates ?? []}
            settings={settings}
            version={conversationVersion}
            wide={wide}
            focusOnLoad={openId !== null}
            onBack={() => {
              returnTo.current = shownId;
              setOpenId(null);
            }}
            onChanged={() => setListVersion((count) => count + 1)}
          />
        )}
      </div>
      <div className={styles.inboxBelow}>
        {settings !== null && (
          <SettingsCard
            view={view}
            csrfToken={csrfToken}
            settings={settings}
            onSaved={setSettings}
          />
        )}
        {templates !== null && (
          <TemplatesCard
            creatorId={creatorId}
            csrfToken={csrfToken}
            templates={templates}
            onChange={setTemplates}
          />
        )}
      </div>
    </>
  );
}

// ── The conversations ────────────────────────────────────────────────────

interface ListState {
  readonly filter: InboxFilter;
  readonly entries: readonly StudioConversationView[];
  readonly next: string | null;
}

function ConversationList({
  creatorId,
  version,
  hidden,
  selected,
  onOpen,
  onFirst,
  onOpenCount,
}: {
  creatorId: string;
  version: number;
  hidden: boolean;
  /** The conversation shown beside the list. */
  selected: string | null;
  onOpen: (conversationId: string) => void;
  /** The newest conversation of the filter, after each read; null without one. */
  onFirst: (conversationId: string | null) => void;
  onOpenCount: (open: OpenInbox) => void;
}) {
  const t = useTranslations('studio.community');
  const studio = useTranslations('studio');
  const general = useGeneralError();
  const toast = useToast();
  const now = useNow();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [list, setList] = useState<ListState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const last = useRef(0);
  const counted = useRef(onOpenCount);
  const newest = useRef(onFirst);
  /** The first conversation of a page loaded with «Mehr laden», focused once drawn. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    counted.current = onOpenCount;
    newest.current = onFirst;
  });

  useEffect(() => {
    const call = ++last.current;
    void callApi<StudioInboxView>(inboxPaths.studio(creatorId, filter)).then((result) => {
      if (call !== last.current) return;
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setFailed(false);
      counted.current(result.data.open);
      newest.current(result.data.conversations[0]?.id ?? null);
      const first = { entries: result.data.conversations, next: result.data.next };
      setList((current) =>
        current === null || current.filter !== filter
          ? { filter, ...first }
          : { filter, ...withFirstPage(current, first) },
      );
    });
  }, [creatorId, filter, version, attempt]);

  useEffect(() => {
    const id = focusNext.current;
    if (id === null) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`[data-open-conversation="${id}"]`)?.focus();
  }, [list]);

  async function more() {
    if (list === null || list.next === null || loadingMore) return;
    const { filter: shown, next } = list;
    setLoadingMore(true);
    const result = await callApi<StudioInboxView>(inboxPaths.studio(creatorId, shown, next));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    focusNext.current = result.data.conversations[0]?.id ?? null;
    setList((current) =>
      current === null || current.filter !== shown
        ? current
        : {
            filter: shown,
            entries: withMore(current.entries, result.data.conversations),
            next: result.data.next,
          },
    );
  }

  const loading = list !== null && list.filter !== filter;
  let body: ReactNode;
  if (list === null) {
    body = failed ? (
      <p className={studioStyles.none} role="alert">
        <b>{t('loadFailed')}</b>
        <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
          {studio('retry')}
        </Button>
      </p>
    ) : (
      <Spinner label={t('inbox')} />
    );
  } else if (list.entries.length === 0) {
    body =
      list.filter === 'all' ? (
        <None title={t('none')}>{t('noneText')}</None>
      ) : (
        <None title={t('nothing')}>{t('nothingText')}</None>
      );
  } else {
    body = (
      <ul className={[styles.rows, loading && studioStyles.loading].filter(Boolean).join(' ')}>
        {list.entries.map((entry) => (
          <ConversationRow
            key={entry.id}
            entry={entry}
            now={now}
            selected={entry.id === selected}
            onOpen={() => onOpen(entry.id)}
          />
        ))}
      </ul>
    );
  }

  return (
    <div hidden={hidden} className={styles.inboxList}>
      <div className={styles.inboxTools}>
        <ChipGroup<InboxFilter>
          legend={t('filterLegend')}
          hideLegend
          name="studio-inbox"
          value={filter}
          onChange={setFilter}
          options={INBOX_FILTERS.map((value) => ({ value, label: t(`filter.${value}`) }))}
        />
      </div>
      {body}
      {list !== null && list.entries.length > 0 && (
        <p className="sr-only" aria-live="polite">
          {t('count', { count: list.entries.length })}
        </p>
      )}
      {list?.next !== undefined && list.next !== null && (
        <div className={studioStyles.more}>
          <Button variant="line" size="small" loading={loadingMore} onClick={() => void more()}>
            {t('more')}
          </Button>
        </div>
      )}
    </div>
  );
}

function ConversationRow({
  entry,
  now,
  selected,
  onOpen,
}: {
  entry: StudioConversationView;
  now: Date;
  selected: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('studio.community');
  const locale = useLocale();
  const when = useWhen();
  const describedBy = useId();
  // As the member list: the chosen name, else the address (F-46).
  const fan = entry.fanEmail === null ? t('deletedFan') : (entry.fanName ?? entry.fanEmail);
  const open = soonestOpenPaid(entry.openPaid, now);
  const days = open === null ? null : daysUntil(new Date(open.deadlineAt), now);
  let preview: string | null = null;
  if (entry.preview !== null) {
    const shown = bodyShown(entry.preview);
    const text =
      shown.kind === 'text'
        ? shown.text
        : shown.kind === 'locked'
          ? t('locked')
          : t('senderDeleted');
    preview = entry.preview.author === 'creator' ? t('fromYou', { text }) : text;
  }
  // Images of 16.12.2026: initials, name, the latest line and what is open.
  // The button holds the name only, so what it is called matches what it
  // shows; it stretches over the whole row, and the rest describes it.
  const describe = [`${describedBy}-meta`];
  if (preview !== null) describe.push(`${describedBy}-preview`);
  const pills = open !== null || entry.lastAuthor === 'creator';
  if (pills) describe.push(`${describedBy}-pills`);
  return (
    <li
      className={styles.row}
      data-conversation={entry.id}
      data-selected={selected ? 'true' : undefined}
    >
      <span className={studioStyles.initials} aria-hidden="true">
        {memberInitials(fan)}
      </span>
      <span className={styles.rowText}>
        <span className={styles.rowTop}>
          <button
            type="button"
            className={styles.rowButton}
            aria-label={t('openLabel', { fan })}
            aria-describedby={describe.join(' ')}
            aria-current={selected ? 'true' : undefined}
            data-open-conversation={entry.id}
            onClick={onOpen}
          >
            {fan}
          </button>
          <span className={styles.rowMeta} id={`${describedBy}-meta`}>
            {entry.unread && <Badge tone="warn">{t('unread')}</Badge>}
            {entry.blocked && <Badge tone="off">{t('blocked')}</Badge>}
            <time dateTime={entry.lastMessageAt}>{when(entry.lastMessageAt)}</time>
          </span>
        </span>
        {preview !== null && (
          <span className={styles.rowPreview} id={`${describedBy}-preview`}>
            {preview}
          </span>
        )}
        {pills && (
          <span className={styles.pills} id={`${describedBy}-pills`}>
            {open !== null && days !== null ? (
              <>
                <Badge>
                  {t('rowPaid', {
                    price: priceText({ amount: open.amount, currency: open.currency }, locale),
                  })}
                </Badge>
                {days === 0 ? (
                  <Badge tone="warn">{t('rowDueToday')}</Badge>
                ) : (
                  <Badge tone="off">{t('rowDueDays', { days })}</Badge>
                )}
              </>
            ) : (
              <Badge tone="off">{t('answered')}</Badge>
            )}
          </span>
        )}
      </span>
    </li>
  );
}

// ── A conversation ───────────────────────────────────────────────────────

interface ConversationState {
  readonly conversation: TeamConversationView['conversation'];
  readonly canAnswer: boolean;
  readonly fan: ConversationFanView;
  readonly messages: readonly MessageView[];
  readonly before: string | null;
  /** Older pages were loaded: `before` is theirs, not the newest page's. */
  readonly olderLoaded: boolean;
}

function Conversation({
  view,
  conversationId,
  csrfToken,
  templates,
  settings,
  version,
  wide,
  focusOnLoad,
  onBack,
  onChanged,
}: {
  view: PageEditorView;
  conversationId: string;
  csrfToken: string;
  templates: readonly ReplyTemplate[];
  /** The inbox's settings, named beside the fan; null until read. */
  settings: InboxSettingsView | null;
  version: number;
  /** The list stays beside it: no way back is needed. */
  wide: boolean;
  /** Chosen by the person, not shown by itself: the heading takes the focus. */
  focusOnLoad: boolean;
  onBack: () => void;
  /** Something of the conversation changed here: the list reads it again. */
  onChanged: () => void;
}) {
  const t = useTranslations('studio.community');
  const studio = useTranslations('studio');
  const general = useGeneralError();
  const toast = useToast();
  const when = useWhen();
  const now = useNow();
  const { creatorId } = view;
  const [state, setState] = useState<ConversationState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [reporting, setReporting] = useState<MessageView | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const headingId = useId();
  const format = useFormatter();
  const locale = useLocale();
  const members = useTranslations('studio.members');

  useEffect(() => {
    let current = true;
    void callApi<TeamConversationView>(inboxPaths.teamConversation(creatorId, conversationId)).then(
      (result) => {
        if (!current) return;
        if (!result.ok) {
          setFailed(true);
          return;
        }
        setFailed(false);
        const { data } = result;
        setState((shown) => ({
          conversation: data.conversation,
          canAnswer: data.canAnswer,
          fan: data.fan,
          messages: shown === null ? data.messages : withNewest(shown.messages, data.messages),
          before: shown?.olderLoaded === true ? shown.before : data.before,
          olderLoaded: shown?.olderLoaded ?? false,
        }));
        // Whoever opens it has read it; the list loses «Neu».
        void callApi(inboxPaths.teamRead(creatorId, conversationId), {
          method: 'POST',
          csrfToken,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [creatorId, conversationId, csrfToken, version, attempt]);

  // A conversation shown on its own (the newest, on wide screens) keeps the
  // focus where it is; once it is chosen in the list, its heading takes it.
  useEffect(() => {
    if (state === null || !focusOnLoad || focused.current) return;
    focused.current = true;
    heading.current?.focus();
  }, [state, focusOnLoad]);

  async function older() {
    if (state === null || state.before === null || loadingOlder) return;
    setLoadingOlder(true);
    const result = await callApi<TeamConversationView>(
      inboxPaths.teamConversation(creatorId, conversationId, state.before),
    );
    setLoadingOlder(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    setState((shown) =>
      shown === null
        ? shown
        : {
            ...shown,
            messages: withOlder(shown.messages, result.data.messages),
            before: result.data.before,
            olderLoaded: true,
          },
    );
  }

  async function toggleBlock() {
    if (state === null || blocking) return;
    const blocked = state.conversation.blocked;
    setBlocking(true);
    const result = await callApi(inboxPaths.block(creatorId, state.conversation.fanId), {
      method: blocked ? 'DELETE' : 'PUT',
      csrfToken,
    });
    setBlocking(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    setState((shown) =>
      shown === null
        ? shown
        : { ...shown, conversation: { ...shown.conversation, blocked: !blocked } },
    );
    toast.show(blocked ? t('unblockedDone') : t('blockedDone'));
    onChanged();
  }

  const back = (
    <TextButton type="button" onClick={onBack}>
      <Icon name="left" />
      {t('back')}
    </TextButton>
  );

  if (state === null) {
    return (
      <div className={styles.thread}>
        {!wide && <div className={styles.bar}>{back}</div>}
        {failed ? (
          <p className={studioStyles.none} role="alert">
            <b>{t('loadFailed')}</b>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {studio('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('inbox')} />
        )}
      </div>
    );
  }

  const { conversation, fan: about } = state;
  const deleted = conversation.fanEmail === null;
  const fan = deleted ? t('deletedFan') : (conversation.fanName ?? conversation.fanEmail);
  const { member } = about;
  const tier = member === null ? null : (member.tier.name ?? members('tierGone'));
  let memberLine = t('noMember');
  if (member !== null && tier !== null) {
    memberLine =
      member.status === 'ended'
        ? t('formerMember', { tier })
        : t('memberSince', {
            tier,
            date: format.dateTime(new Date(member.since), {
              month: 'long',
              year: 'numeric',
              timeZone: PLATFORM_TIME_ZONE,
            }),
          });
  }
  // Images of 16.12.2026: the soonest open paid message stands above the conversation.
  const due = state.messages
    .flatMap((message) =>
      message.author === 'fan' && message.paid !== null && message.paid.state === 'open'
        ? [message.paid]
        : [],
    )
    .filter((paid) => paidStanding(paid, now).kind === 'due')
    .sort((a, b) => Date.parse(a.deadlineAt) - Date.parse(b.deadlineAt))[0];
  let until: string | null = null;
  if (due !== undefined) {
    const deadline = new Date(due.deadlineAt);
    const days = daysUntil(deadline, now);
    const time = format.dateTime(deadline, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: PLATFORM_TIME_ZONE,
    });
    until =
      days === 0
        ? t('untilToday', { time })
        : days === 1
          ? t('untilTomorrow', { time })
          : t('untilDay', {
              day: format.dateTime(deadline, {
                weekday: 'short',
                day: 'numeric',
                month: 'numeric',
                timeZone: PLATFORM_TIME_ZONE,
              }),
              time,
            });
  }

  return (
    <>
      <section className={styles.thread} aria-labelledby={headingId}>
        <div className={styles.threadHead}>
          {!wide && <div className={styles.bar}>{back}</div>}
          <h2 id={headingId} ref={heading} tabIndex={-1} className={styles.title}>
            {fan}
            {conversation.blocked && (
              <>
                {' '}
                <Badge tone="off">{t('blocked')}</Badge>
              </>
            )}
          </h2>
          {!deleted && <p className={styles.threadSub}>{memberLine}</p>}
        </div>
        {due !== undefined && until !== null && (
          <p className={styles.paidNotice} data-paid-notice>
            {t('paidNotice', {
              price: priceText({ amount: due.amount, currency: due.currency }, locale),
              until,
            })}
          </p>
        )}
        <div className={styles.threadBody}>
          {conversation.blocked && <p className={styles.note}>{t('blockedNote')}</p>}
          {state.before !== null && (
            <div className={styles.older}>
              <Button
                variant="line"
                size="small"
                loading={loadingOlder}
                onClick={() => void older()}
              >
                {t('older')}
              </Button>
            </div>
          )}
          <ol className={styles.list} aria-label={t('with', { fan })}>
            {state.messages.map((message) => (
              <TeamMessage
                key={message.id}
                creatorId={creatorId}
                main={view.currency}
                message={message}
                fan={fan}
                now={now}
                onReport={() => setReporting(message)}
              />
            ))}
          </ol>
        </div>
        <div className={styles.threadAnswer}>
          {deleted ? (
            <p className={styles.note}>{t('fanDeleted')}</p>
          ) : state.canAnswer ? (
            <AnswerForm
              key={conversationId}
              view={view}
              conversationId={conversationId}
              fan={fan}
              csrfToken={csrfToken}
              templates={templates}
              onSent={(message) => {
                setState((shown) =>
                  shown === null
                    ? shown
                    : { ...shown, messages: withSent(shown.messages, message) },
                );
                onChanged();
              }}
            />
          ) : (
            <p className={styles.note}>{t('readOnly')}</p>
          )}
        </div>
      </section>
      <FanColumn
        fan={fan}
        email={!deleted && conversation.fanName !== null ? conversation.fanEmail : null}
        about={about}
        tier={tier}
        settings={settings}
        deleted={deleted}
        blocked={conversation.blocked}
        blocking={blocking}
        onToggleBlock={() => void toggleBlock()}
      />
      {reporting !== null && (
        <MessageReport
          creatorId={creatorId}
          messageId={reporting.id}
          subject={`${fan}, ${when(reporting.createdAt)}`}
          csrfToken={csrfToken}
          onClose={() => setReporting(null)}
        />
      )}
    </>
  );
}

/**
 * The fan beside the conversation (images of 16.12.2026): tier, since when,
 * what they paid, the team's note and the inbox's price and deadline.
 */
function FanColumn({
  fan,
  email,
  about,
  tier,
  settings,
  deleted,
  blocked,
  blocking,
  onToggleBlock,
}: {
  fan: string;
  email: string | null;
  about: ConversationFanView;
  tier: string | null;
  settings: InboxSettingsView | null;
  deleted: boolean;
  blocked: boolean;
  blocking: boolean;
  onToggleBlock: () => void;
}) {
  const t = useTranslations('studio.community');
  const settingsT = useTranslations('studio.community.settings');
  const locale = useLocale();
  const converted = useConverted();
  const sinceMonth = useMonthYear();
  const { member } = about;
  const price =
    settings === null || settings.writers === 'members_only'
      ? null
      : (settings.prices.find((entry) => entry.currency === settings.mainCurrency) ?? null);
  return (
    <aside className={styles.fanColumn} aria-label={t('aboutFan', { fan })}>
      <div className={styles.fanHead}>
        <span className={`${studioStyles.initials} ${styles.fanInitials}`} aria-hidden="true">
          {memberInitials(fan)}
        </span>
        <p className={styles.fanName}>{fan}</p>
        {email !== null && <p className={styles.fanMail}>{email}</p>}
      </div>
      <dl className={studioStyles.memberFacts}>
        {member !== null && tier !== null && (
          <>
            <div>
              <dt>{t('fanTier')}</dt>
              <dd>{tier}</dd>
            </div>
            <div>
              <dt>{t('fanSince')}</dt>
              <dd>{sinceMonth(member.since)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>{t('fanRevenue')}</dt>
          <dd>{converted(about.revenue)}</dd>
        </div>
        <div>
          <dt>{t('fanPurchases')}</dt>
          <dd>{about.purchases}</dd>
        </div>
      </dl>
      {member !== null && (
        <section className={styles.fanSection}>
          <h3>{t('fanNote')}</h3>
          <p className={member.note === null ? styles.quiet : styles.fanNote}>
            {member.note ?? t('fanNoNote')}
          </p>
        </section>
      )}
      {settings !== null && (
        <section className={styles.fanSection}>
          <h3>{t('fanSettings')}</h3>
          <dl className={studioStyles.memberFacts}>
            {price !== null && (
              <div>
                <dt>{t('fanPrice')}</dt>
                <dd>{priceText({ amount: price.amount, currency: price.currency }, locale)}</dd>
              </div>
            )}
            <div>
              <dt>{t('fanDeadline')}</dt>
              <dd>{settingsT('days', { days: settings.deadlineHours / 24 })}</dd>
            </div>
          </dl>
        </section>
      )}
      {!deleted && (
        <div className={styles.fanActions}>
          <TextButton type="button" disabled={blocking} onClick={onToggleBlock}>
            {blocked ? t('unblock') : t('block')}
          </TextButton>
        </div>
      )}
    </aside>
  );
}

function TeamMessage({
  creatorId,
  main,
  message,
  fan,
  now,
  onReport,
}: {
  creatorId: string;
  main: string;
  message: MessageView;
  fan: string;
  now: Date;
  onReport: () => void;
}) {
  const t = useTranslations('studio.community');
  const moderation = useTranslations('moderation');
  const locale = useLocale();
  const when = useWhen();
  const fromFan = message.author === 'fan';
  const shown = bodyShown(message);
  const { paid } = message;
  let standing: ReactNode = null;
  if (paid !== null) {
    const state = paidStanding(paid, now);
    if (state.kind === 'due') {
      standing = (
        <span className={studioStyles.due} data-due>
          {t('due', { hours: state.hours })}
        </span>
      );
    } else if (state.kind === 'answered') {
      standing = <Badge tone="live">{t('answered')}</Badge>;
    } else if (state.kind === 'overdue') {
      standing = <Badge tone="warn">{t('overdue')}</Badge>;
    } else {
      standing = <Badge tone="off">{t(state.kind)}</Badge>;
    }
  }
  return (
    <li className={styles.msg} data-message={message.id} data-author={message.author}>
      <p className={styles.top}>
        <b>{fromFan ? fan : t('answer')}</b>
        {paid !== null && (
          <Badge>
            {t('paid', {
              price: priceText({ amount: paid.amount, currency: paid.currency }, locale),
            })}
          </Badge>
        )}
        {standing}
        <time dateTime={message.createdAt}>{when(message.createdAt)}</time>
      </p>
      {shown.kind === 'text' ? (
        <p className={fromFan ? styles.text : styles.answer}>{shown.text}</p>
      ) : (
        <p className={styles.quiet}>{shown.kind === 'locked' ? t('locked') : t('senderDeleted')}</p>
      )}
      {message.attachment !== null && (
        <AttachmentLine creatorId={creatorId} main={main} attachment={message.attachment} />
      )}
      {fromFan && shown.kind === 'text' && (
        <div className={styles.actions}>
          <TextButton
            type="button"
            aria-haspopup="dialog"
            aria-label={t('reportLabel', { when: when(message.createdAt) })}
            onClick={onReport}
          >
            {moderation('report')}
          </TextButton>
        </div>
      )}
    </li>
  );
}

/** An attachment as the team sees it: kind, size, its price or «frei», and «Öffnen». */
export function AttachmentLine({
  creatorId,
  main,
  attachment,
}: {
  creatorId: string;
  main: string;
  attachment: AttachmentView;
}) {
  const t = useTranslations('studio.community');
  const locale = useLocale();
  const kind = t('kind', { kind: kindOf(attachment.purpose) });
  const price = priceFor(attachment.prices, main, main);
  return (
    <p className={styles.attachment} data-attachment={attachment.id}>
      <Icon name={attachment.purpose === 'image' ? 'picture' : 'file'} />
      <span>
        {kind}, {fileSizeText(attachment.byteSize, locale)} ·{' '}
        {attachment.paid && price !== null ? priceText(price, locale) : t('attachmentFree')}
      </span>
      {attachment.open && attachment.mediaId !== null && (
        <ButtonLink
          variant="line"
          size="small"
          href={fileDownloadPath(creatorId, attachment.mediaId)}
          aria-label={t('attachmentOpenLabel', { kind })}
        >
          {t('attachmentOpen')}
        </ButtonLink>
      )}
    </p>
  );
}

// ── The answer (template .reply-form; F-73 points 4, 6 and 8) ────────────

interface Upload {
  readonly id: string;
  readonly fileName: string;
  readonly byteSize: number;
  readonly purpose: AttachmentPurpose;
  readonly status: MediaStatus;
}

interface AnswerErrors {
  readonly text?: string;
  readonly attachment?: string;
  readonly prices?: Readonly<Record<string, PriceFieldProblem>>;
  readonly problem?: string;
}

function AnswerForm({
  view,
  conversationId,
  fan,
  csrfToken,
  templates,
  onSent,
}: {
  view: PageEditorView;
  conversationId: string;
  fan: string;
  csrfToken: string;
  templates: readonly ReplyTemplate[];
  onSent: (message: MessageView) => void;
}) {
  const t = useTranslations('studio.community');
  const offersT = useTranslations('offers');
  const general = useGeneralError();
  const toast = useToast();
  const format = useFormatter();
  const locale = useLocale();
  const { creatorId } = view;
  const ids = useId();
  const rates = useMemo(() => ratesOf(view.rates), [view.rates]);
  const offerSettings: OfferSettings = useMemo(
    () => ({ main: view.currency, currencies: view.settings.currencies, rates }),
    [view.currency, view.settings.currencies, rates],
  );
  const [text, setText] = useState('');
  const [upload, setUpload] = useState<Upload | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [prices, setPrices] = useState<PriceGrid<ProductSlot>>(() =>
    saleGrid(null, offerSettings, null),
  );
  const [errors, setErrors] = useState<AnswerErrors>({});
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const quick = quickReplies(templates);
  const main = view.currency;

  const sizeOf = (bytes: number) =>
    `${format.number(bytes / (1024 * 1024), { maximumFractionDigits: 0 })} MB`;
  const largest = Math.max(view.settings.pictureMaxBytes, view.settings.fileMaxBytes);

  function insert(template: string) {
    setText((current) => withTemplate(current, template));
    setErrors(({ text: _gone, ...rest }) => rest);
    area.current?.focus();
  }

  function uploadText(problem: UploadProblem, maxBytes: number): string {
    if (problem === 'too_large') return t('errors.uploadTooLarge', { size: sizeOf(maxBytes) });
    if (problem === 'network' || problem === 'unknown') return general(problem);
    return t('errors.uploadRejected');
  }

  async function attach(file: File) {
    const purpose = attachmentPurposeOf(file.type);
    const maxBytes =
      purpose === 'image' ? view.settings.pictureMaxBytes : view.settings.fileMaxBytes;
    setErrors(({ attachment: _gone, ...rest }) => rest);
    setUploading(file.name);
    const result = await uploadPostMedia({ creatorId, purpose, file, maxBytes, csrfToken });
    setUploading(null);
    if (!result.ok) {
      setErrors((current) => ({ ...current, attachment: uploadText(result.problem, maxBytes) }));
      return;
    }
    setUpload({
      id: result.media.id,
      fileName: file.name,
      byteSize: file.size,
      purpose,
      status: result.media.status,
    });
  }

  // The worker checks the upload; a refused one comes off the answer again.
  useMediaChecks(
    creatorId,
    upload !== null && upload.status !== 'ready' && upload.status !== 'rejected' ? [upload.id] : [],
    (id, status) => {
      setUpload((current) => {
        if (current === null || current.id !== id) return current;
        return status === 'rejected' ? null : { ...current, status };
      });
      if (status === 'rejected') {
        setErrors((current) => ({ ...current, attachment: t('errors.uploadRejected') }));
      }
    },
  );

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found: { -readonly [K in keyof AnswerErrors]: AnswerErrors[K] } = {};
    const problem = textState(text).problem;
    if (problem !== null) found.text = t(`errors.text_${problem}`, { max: MESSAGE_TEXT_MAX });
    let attachment: { mediaId: string; prices: SalePriceBody[] } | null = null;
    if (uploading !== null || (upload !== null && upload.status !== 'ready')) {
      found.attachment = t('errors.attachmentChecking');
    } else if (upload !== null) {
      if (paid) {
        const read = readSalePrices(prices, 'fixed', rates);
        if (Object.keys(read.problems).length > 0) found.prices = read.problems;
        else attachment = { mediaId: upload.id, prices: read.prices };
      } else attachment = { mediaId: upload.id, prices: [] };
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      if (found.text !== undefined) area.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<MessageView>(inboxPaths.answer(creatorId, conversationId), {
      method: 'POST',
      csrfToken,
      body: { text, attachment },
    });
    setBusy(false);
    if (!result.ok) {
      const { code } = result;
      if (code === 'text_too_short' || code === 'text_too_long') {
        setErrors({ text: t(`errors.${code}`, { max: MESSAGE_TEXT_MAX }) });
        area.current?.focus();
      } else if (isPriceCode(code)) {
        setErrors({ problem: t('errors.price') });
      } else if (
        code === 'inbox_closed' ||
        code === 'attachment_unavailable' ||
        code === 'attachment_used' ||
        code === 'page_closing' ||
        code === 'page_draft'
      ) {
        setErrors({ problem: t(`errors.${code}`) });
      } else {
        setErrors({ problem: general(code) });
      }
      return;
    }
    onSent(result.data);
    setText('');
    setUpload(null);
    setPaid(false);
    setPrices(saleGrid(null, offerSettings, null));
    toast.show(t('sent'));
    area.current?.focus();
  }

  return (
    <form className={styles.reply} noValidate onSubmit={(event) => void send(event)}>
      <TextAreaField
        ref={area}
        id={`${ids}-text`}
        label={<span className="sr-only">{t('answerTo', { fan })}</span>}
        placeholder={t('placeholder')}
        maxLength={MESSAGE_TEXT_MAX}
        value={text}
        error={errors.text}
        onChange={(event) => {
          setText(event.target.value);
          if (errors.text !== undefined) setErrors(({ text: _gone, ...rest }) => rest);
        }}
      />
      {quick.length > 0 && (
        <fieldset className={styles.chips}>
          <legend>{t('quickReplies')}</legend>
          {quick.map((template) => (
            <Button
              key={template.id}
              type="button"
              variant="line"
              size="small"
              onClick={() => insert(template.text)}
            >
              {template.name}
            </Button>
          ))}
        </fieldset>
      )}
      <div className={styles.tools}>
        {templates.length > 0 && (
          <div className={offerStyles.field}>
            <label className="sr-only" htmlFor={`${ids}-template`}>
              {t('insertTemplate')}
            </label>
            <select
              id={`${ids}-template`}
              className={offerStyles.select}
              value=""
              onChange={(event) => {
                const chosen = templates.find((template) => template.id === event.target.value);
                if (chosen !== undefined) insert(chosen.text);
              }}
            >
              <option value="">{t('insertTemplate')}</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {upload === null && uploading === null && (
          <label className={offerStyles.pick}>
            <input
              className="sr-only"
              type="file"
              aria-describedby={`${ids}-attach-hint`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file !== undefined) void attach(file);
              }}
            />
            {t('attach')}
          </label>
        )}
      </div>
      {upload === null && uploading === null && (
        <p className={offerStyles.hint} id={`${ids}-attach-hint`}>
          {t('attachHint', { size: sizeOf(largest) })}
        </p>
      )}
      {uploading !== null && (
        <p className={offerStyles.uploading} aria-live="polite">
          <Spinner />
          <span>
            {uploading} · {offersT('uploading')}
          </span>
        </p>
      )}
      {upload !== null && (
        <fieldset className={postStyles.fieldset}>
          <legend>{t('attachmentLegend')}</legend>
          <ul className={offerStyles.files}>
            <li>
              <Icon name={upload.purpose === 'image' ? 'picture' : 'file'} />
              <span className={offerStyles.fileName}>
                {upload.fileName}, {fileSizeText(upload.byteSize, locale)}
                {upload.status !== 'ready' && <small> · {offersT('checking')}</small>}
              </span>
              <TextButton
                type="button"
                aria-label={t('attachRemove', { name: upload.fileName })}
                onClick={() => {
                  setUpload(null);
                  setErrors(({ attachment: _gone, prices: _none, ...rest }) => rest);
                }}
              >
                <Icon name="cross" />
              </TextButton>
            </li>
          </ul>
          <div className={postStyles.choices}>
            {[false, true].map((withPrice) => (
              <label key={String(withPrice)} className={postStyles.choice}>
                <input
                  type="radio"
                  name={`${ids}-paid`}
                  checked={paid === withPrice}
                  onChange={() => setPaid(withPrice)}
                />
                <i aria-hidden="true" />
                <b>{withPrice ? t('attachPaid') : t('attachFree')}</b>
                <small>{withPrice ? t('attachPaidText') : t('attachFreeText')}</small>
              </label>
            ))}
          </div>
          {paid && (
            <>
              <PriceInput
                id={`${ids}-${priceKey(main, 'amount')}`}
                label={t('attachmentPrice')}
                code={main}
                field={fieldOf(prices, main, 'amount')}
                problem={errors.prices?.[priceKey(main, 'amount')]}
                onChange={(value) =>
                  setPrices((current) => typeMainAmount(current, 'amount', value, rates))
                }
              />
              <OtherCurrencies view={view} main={main}>
                {(code) => (
                  <PriceInput
                    id={`${ids}-${priceKey(code, 'amount')}`}
                    label={t('attachmentPriceIn', { currency: code })}
                    code={code}
                    field={fieldOf(prices, code, 'amount')}
                    problem={errors.prices?.[priceKey(code, 'amount')]}
                    onChange={(value) =>
                      setPrices((current) => typeAmount(current, code, 'amount', value))
                    }
                  />
                )}
              </OtherCurrencies>
            </>
          )}
        </fieldset>
      )}
      {errors.attachment !== undefined && (
        <p className={styles.problem} role="alert">
          {errors.attachment}
        </p>
      )}
      {errors.problem !== undefined && (
        <p className={styles.problem} role="alert">
          {errors.problem}
        </p>
      )}
      <div>
        <Button type="submit" variant="line" size="small" loading={busy}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}

// ── Settings (F-73 points 1, 3 and 9) ────────────────────────────────────

function SettingsCard({
  view,
  csrfToken,
  settings,
  onSaved,
}: {
  view: PageEditorView;
  csrfToken: string;
  settings: InboxSettingsView;
  onSaved: (settings: InboxSettingsView) => void;
}) {
  const t = useTranslations('studio.community.settings');
  const general = useGeneralError();
  const toast = useToast();
  const ids = useId();
  const rates = useMemo(() => ratesOf(view.rates), [view.rates]);
  const main = settings.mainCurrency;
  const [writers, setWriters] = useState<InboxWriters>(settings.writers);
  const [deadline, setDeadline] = useState(settings.deadlineHours);
  const [prices, setPrices] = useState<PriceGrid<ProductSlot>>(() =>
    saleGrid(
      settings.prices.map((price) => ({ ...price, suggestedAmount: null })),
      { main, currencies: view.settings.currencies, rates },
      null,
    ),
  );
  const [problems, setProblems] = useState<Readonly<Record<string, PriceFieldProblem>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const paidWriting = writers !== 'members_only';

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    let body: readonly SalePriceBody[];
    if (paidWriting) {
      const read = readSalePrices(prices, 'fixed', rates);
      setProblems(read.problems);
      if (Object.keys(read.problems).length > 0) return;
      body = read.prices;
    } else {
      // Members write free: the prices stay as saved, for when that changes.
      body = settings.prices.map((price) => ({ ...price, suggestedAmount: null }));
    }
    setBusy(true);
    const result = await callApi<InboxSettingsView>(inboxPaths.settings(view.creatorId), {
      method: 'PUT',
      csrfToken,
      body: { writers, deadlineHours: deadline, prices: body },
    });
    setBusy(false);
    if (!result.ok) {
      const { code } = result;
      if (code === 'deadline_invalid' || code === 'inbox_closed') setProblem(t(`errors.${code}`));
      else if (isPriceCode(code)) setProblem(t('errors.price'));
      else setProblem(general(code));
      return;
    }
    onSaved(result.data);
    toast.show(t('saved'));
  }

  async function email(kind: 'inbox_paid' | 'inbox_free', on: boolean) {
    setEmailBusy(true);
    const result = await callApi<InboxSettingsView['emails']>(inboxPaths.emails(view.creatorId), {
      method: 'PUT',
      csrfToken,
      body: { kind, email: on },
    });
    setEmailBusy(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    onSaved({ ...settings, emails: result.data });
    toast.announce(t('emailSaved'));
  }

  return (
    <>
      <Card title={t('title')} sub={t('sub')}>
        <form className={styles.settings} noValidate onSubmit={(event) => void save(event)}>
          {!settings.saved && <p className={styles.note}>{t('startValues')}</p>}
          <fieldset className={postStyles.fieldset}>
            <legend>{t('writers')}</legend>
            <div className={postStyles.choices}>
              {WRITERS.map((value) => (
                <label key={value} className={postStyles.choice}>
                  <input
                    type="radio"
                    name={`${ids}-writers`}
                    value={value}
                    checked={writers === value}
                    onChange={() => setWriters(value)}
                  />
                  <i aria-hidden="true" />
                  <b>{t(`writer.${value}`)}</b>
                  <small>{t(`writerText.${value}`)}</small>
                </label>
              ))}
            </div>
          </fieldset>
          {paidWriting && (
            <>
              <PriceInput
                id={`${ids}-${priceKey(main, 'amount')}`}
                label={t('price')}
                code={main}
                field={fieldOf(prices, main, 'amount')}
                problem={problems[priceKey(main, 'amount')]}
                onChange={(value) =>
                  setPrices((current) => typeMainAmount(current, 'amount', value, rates))
                }
              />
              <OtherCurrencies view={view} main={main}>
                {(code) => (
                  <PriceInput
                    id={`${ids}-${priceKey(code, 'amount')}`}
                    label={t('priceIn', { currency: code })}
                    code={code}
                    field={fieldOf(prices, code, 'amount')}
                    problem={problems[priceKey(code, 'amount')]}
                    onChange={(value) =>
                      setPrices((current) => typeAmount(current, code, 'amount', value))
                    }
                  />
                )}
              </OtherCurrencies>
              <div className={offerStyles.field}>
                <label className={offerStyles.label} htmlFor={`${ids}-deadline`}>
                  {t('deadline')}
                </label>
                <select
                  id={`${ids}-deadline`}
                  className={offerStyles.select}
                  value={deadline}
                  aria-describedby={`${ids}-deadline-hint`}
                  onChange={(event) => setDeadline(Number(event.target.value))}
                >
                  {settings.deadlineChoices.map((hours) => (
                    <option key={hours} value={hours}>
                      {t('days', { days: hours / 24 })}
                    </option>
                  ))}
                </select>
                <p className={offerStyles.hint} id={`${ids}-deadline-hint`}>
                  {t('deadlineHint')}
                </p>
              </div>
            </>
          )}
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
          <div>
            <Button type="submit" variant="black" size="small" loading={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Card>
      <Card title={t('emails')} sub={t('emailsSub')}>
        <SwitchList>
          <SwitchRow
            label={t('emailPaid')}
            description={t('emailPaidText')}
            checked={settings.emails.paid}
            disabled={emailBusy}
            onChange={(event) => void email('inbox_paid', event.target.checked)}
          />
          <SwitchRow
            label={t('emailFree')}
            description={t('emailFreeText')}
            checked={settings.emails.free}
            disabled={emailBusy}
            onChange={(event) => void email('inbox_free', event.target.checked)}
          />
        </SwitchList>
      </Card>
    </>
  );
}

// ── Templates and quick replies (F-73 point 8) ───────────────────────────

interface TemplateFields {
  readonly name: string;
  readonly text: string;
  readonly quickSlot: number | null;
}

function TemplatesCard({
  creatorId,
  csrfToken,
  templates,
  onChange,
}: {
  creatorId: string;
  csrfToken: string;
  templates: TemplatesView;
  onChange: (templates: TemplatesView) => void;
}) {
  const t = useTranslations('studio.community.templates');
  const general = useGeneralError();
  const toast = useToast();
  const [editing, setEditing] = useState<ReplyTemplate | 'new' | null>(null);
  const latest = useRef(templates);
  useEffect(() => {
    latest.current = templates;
  });
  const full = templates.templates.length >= templates.max;

  /** A saved template in the list, moving a quick reply slot to it as the server did. */
  function saved(template: ReplyTemplate) {
    const current = latest.current;
    const others = current.templates
      .filter((entry) => entry.id !== template.id)
      .map((entry) =>
        template.quickSlot !== null && entry.quickSlot === template.quickSlot
          ? { ...entry, quickSlot: null }
          : entry,
      );
    const known = current.templates.some((entry) => entry.id === template.id);
    onChange({
      ...current,
      templates: known
        ? current.templates.map((entry) =>
            entry.id === template.id
              ? template
              : (others.find((other) => other.id === entry.id) ?? entry),
          )
        : [...others, template],
    });
  }

  async function remove(template: ReplyTemplate) {
    const result = await callApi(inboxPaths.template(creatorId, template.id), {
      method: 'DELETE',
      csrfToken,
    });
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    const current = latest.current;
    onChange({
      ...current,
      templates: current.templates.filter((entry) => entry.id !== template.id),
    });
    toast.show(t('deleted'), {
      undo: () => {
        void callApi<ReplyTemplate>(inboxPaths.templates(creatorId), {
          method: 'POST',
          csrfToken,
          body: { name: template.name, text: template.text, quickSlot: template.quickSlot },
        }).then((back) => {
          if (back.ok) saved(back.data);
          else toast.show(general(back.code));
        });
      },
    });
  }

  return (
    <Card
      title={t('title')}
      sub={t('sub')}
      action={
        <Button
          variant="line"
          size="small"
          icon="plus"
          onClick={() => {
            if (full) toast.show(t('full', { max: templates.max }));
            else setEditing('new');
          }}
        >
          {t('add')}
        </Button>
      }
    >
      {templates.templates.length === 0 ? (
        <None title={t('none')}>{t('noneText')}</None>
      ) : (
        <>
          <p className={offerStyles.hint}>
            {t('count', { count: templates.templates.length, max: templates.max })}
          </p>
          <ul>
            {templates.templates.map((template) => (
              <li key={template.id} className={styles.template} data-template={template.id}>
                <b>
                  {template.name}
                  {template.quickSlot !== null && (
                    <Badge>{t('quick', { slot: template.quickSlot })}</Badge>
                  )}
                </b>
                <small>{template.text}</small>
                <span>
                  <TextButton
                    type="button"
                    aria-label={t('editLabel', { name: template.name })}
                    onClick={() => setEditing(template)}
                  >
                    {t('edit')}
                  </TextButton>
                  <TextButton
                    type="button"
                    aria-label={t('deleteLabel', { name: template.name })}
                    onClick={() => void remove(template)}
                  >
                    {t('delete')}
                  </TextButton>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing !== null && (
        <TemplateDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          template={editing === 'new' ? null : editing}
          quickRepliesMax={templates.quickRepliesMax}
          max={templates.max}
          onSaved={(template) => {
            saved(template);
            setEditing(null);
            toast.show(t('saved'));
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

type TemplateErrors = Partial<Record<'name' | 'text' | 'problem', string>>;

function TemplateDialog({
  creatorId,
  csrfToken,
  template,
  quickRepliesMax,
  max,
  onSaved,
  onClose,
}: {
  creatorId: string;
  csrfToken: string;
  template: ReplyTemplate | null;
  quickRepliesMax: number;
  max: number;
  onSaved: (template: ReplyTemplate) => void;
  onClose: () => void;
}) {
  const t = useTranslations('studio.community.templates');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const [fields, setFields] = useState<TemplateFields>({
    name: template?.name ?? '',
    text: template?.text ?? '',
    quickSlot: template?.quickSlot ?? null,
  });
  const [errors, setErrors] = useState<TemplateErrors>({});
  const [busy, setBusy] = useState(false);

  const problemText = (code: string): string => {
    switch (code) {
      case 'name_empty':
        return t('errors.name_empty');
      case 'name_too_long':
        return t('errors.name_too_long', { max: TEMPLATE_NAME_MAX });
      case 'text_too_short':
        return t('errors.text_too_short', { min: TEXT_MIN });
      case 'text_too_long':
        return t('errors.text_too_long', { max: MESSAGE_TEXT_MAX });
      default:
        return general(code);
    }
  };

  function check(): TemplateErrors {
    const found: TemplateErrors = {};
    const name = fields.name.trim();
    if (name === '') found.name = problemText('name_empty');
    else if ([...name].length > TEMPLATE_NAME_MAX) found.name = problemText('name_too_long');
    const problem = textState(fields.text).problem;
    if (problem !== null) found.text = problemText(`text_${problem}`);
    return found;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const result = await callApi<ReplyTemplate>(
      template === null
        ? inboxPaths.templates(creatorId)
        : inboxPaths.template(creatorId, template.id),
      { method: template === null ? 'POST' : 'PUT', csrfToken, body: fields },
    );
    setBusy(false);
    if (result.ok) {
      onSaved(result.data);
      return;
    }
    const { code } = result;
    if (code === 'template_name_empty' || code === 'template_name_too_long') {
      setErrors({ name: problemText(code.slice('template_'.length)) });
    } else if (code === 'template_text_too_short' || code === 'template_text_too_long') {
      setErrors({ text: problemText(code.slice('template_'.length)) });
    } else if (code === 'templates_full') {
      setErrors({ problem: t('full', { max }) });
    } else setErrors({ problem: general(code) });
  }

  const slots = Array.from({ length: quickRepliesMax }, (_, index) => index + 1);
  return (
    <Dialog
      open
      onClose={onClose}
      title={template === null ? t('newTitle') : t('editTitle')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={offerStyles.form} noValidate onSubmit={(e) => void save(e)}>
        <TextField
          label={t('name')}
          maxLength={TEMPLATE_NAME_MAX}
          autoComplete="off"
          value={fields.name}
          error={errors.name}
          onChange={(event) => setFields((current) => ({ ...current, name: event.target.value }))}
        />
        <TextAreaField
          label={t('text')}
          rows={5}
          maxLength={MESSAGE_TEXT_MAX}
          value={fields.text}
          error={errors.text}
          onChange={(event) => setFields((current) => ({ ...current, text: event.target.value }))}
        />
        <div className={offerStyles.field}>
          <label className={offerStyles.label} htmlFor={`${formId}-slot`}>
            {t('slot')}
          </label>
          <select
            id={`${formId}-slot`}
            className={offerStyles.select}
            value={fields.quickSlot ?? ''}
            aria-describedby={`${formId}-slot-hint`}
            onChange={(event) =>
              setFields((current) => ({
                ...current,
                quickSlot: event.target.value === '' ? null : Number(event.target.value),
              }))
            }
          >
            <option value="">{t('slotNone')}</option>
            {slots.map((slot) => (
              <option key={slot} value={slot}>
                {t('slotAt', { slot })}
              </option>
            ))}
          </select>
          <p className={offerStyles.hint} id={`${formId}-slot-hint`}>
            {t('slotHint')}
          </p>
        </div>
        {errors.problem !== undefined && (
          <p className={styles.problem} role="alert">
            {errors.problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}
