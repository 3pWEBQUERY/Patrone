'use client';

import {
  Badge,
  Button,
  ButtonLink,
  Card,
  Icon,
  Spinner,
  TextAreaField,
  TextButton,
  ToastProvider,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { addressOfHost, pageUrl } from '../page/host';
import { fileSizeText, priceText } from '../page/offers';
import { Purchasing, usePurchase } from '../page/Purchasing';
import { fileDownloadPath } from '../page/purchase';
import { None } from '../studio/parts';
import studioStyles from '../studio/Studio.module.css';
import { MessageReport } from './MessageReport';
import {
  bodyShown,
  fanInboxHref,
  inboxPaths,
  MESSAGE_TEXT_MAX,
  paidStanding,
  priceFor,
  soonestHours,
  textState,
  withFirstPage,
  withMore,
  withNewest,
  withOlder,
  withSent,
  type AttachmentPurpose,
  type AttachmentView,
  type FanConversationView,
  type InboxTermsView,
  type MessageView,
  type MyConversationView,
  type MyInboxView,
  type UnpaidMessageView,
} from './model';
import { useInboxLive } from './useInboxLive';
import { useNow } from './useNow';
import styles from './Inbox.module.css';

/** The platform's addresses, to link each conversation to its page. */
export interface PagePlatform {
  readonly domain: string;
  readonly webOrigin: string;
}

export interface FanInboxProps {
  initial: MyInboxView;
  csrfToken: string;
  platform: PagePlatform;
  /** The page whose conversation the address names (`?seite=`), opened at once. */
  openCreatorId: string | null;
}

/** «7. Dez., 14:05»: when a message was written. */
function useWhen(): (iso: string) => string {
  const format = useFormatter();
  return useCallback(
    (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }),
    [format],
  );
}

/** The kind of an attachment for the texts (fanArea.inbox.kind). */
function kindOf(purpose: AttachmentPurpose): string {
  return purpose === 'file' ? 'other' : purpose;
}

/** The address shows the conversation open, so a reload or a link lands on it. */
function showInAddress(creatorId: string | null) {
  window.history.replaceState(window.history.state, '', fanInboxHref(creatorId));
}

/**
 * Konto › Postfach (section 24, F-73; F-06: no template, built from the
 * studio's «Community»): the fan's conversations with every page, one open
 * at a time with its messages, the attachments to open or unlock, and
 * writing on. Who may read, write and open is decided by the API.
 */
export function FanInbox(props: FanInboxProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Inbox {...props} />
    </ToastProvider>
  );
}

function Inbox({ initial, csrfToken, platform, openCreatorId }: FanInboxProps) {
  const t = useTranslations('fanArea.inbox');
  const general = useGeneralError();
  const toast = useToast();
  const now = useNow();
  const [list, setList] = useState<{
    readonly entries: readonly MyConversationView[];
    readonly next: string | null;
  }>({ entries: initial.conversations, next: initial.next });
  const [openId, setOpenId] = useState<string | null>(() =>
    initial.conversations.some((entry) => entry.creatorId === openCreatorId) ? openCreatorId : null,
  );
  const [listVersion, setListVersion] = useState(0);
  const [conversationVersion, setConversationVersion] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const opened = useRef<string | null>(openId);
  /** The conversation just left: its «Öffnen» takes the focus back. */
  const returnTo = useRef<string | null>(null);
  /** The first conversation of a page loaded with «Mehr laden», focused once drawn. */
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    opened.current = openId;
  }, [openId]);

  useInboxLive(inboxPaths.myLive, (change) => {
    setListVersion((count) => count + 1);
    if (change === null || change.creatorId === opened.current) {
      setConversationVersion((count) => count + 1);
    }
  });

  useEffect(() => {
    if (listVersion === 0) return;
    let current = true;
    void callApi<MyInboxView>(inboxPaths.mine()).then((result) => {
      if (!current || !result.ok) return;
      const first = { entries: result.data.conversations, next: result.data.next };
      setList((shown) => withFirstPage(shown, first));
    });
    return () => {
      current = false;
    };
  }, [listVersion]);

  useEffect(() => {
    if (openId !== null || returnTo.current === null) return;
    const id = returnTo.current;
    returnTo.current = null;
    document.querySelector<HTMLElement>(`[data-open-conversation="${id}"]`)?.focus();
  }, [openId]);

  useEffect(() => {
    const id = focusNext.current;
    if (id === null) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`[data-open-conversation="${id}"]`)?.focus();
  }, [list]);

  async function more() {
    if (list.next === null || loadingMore) return;
    setLoadingMore(true);
    const result = await callApi<MyInboxView>(inboxPaths.mine(list.next));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    focusNext.current = result.data.conversations[0]?.creatorId ?? null;
    setList((shown) => ({
      entries: withMore(shown.entries, result.data.conversations),
      next: result.data.next,
    }));
  }

  function open(creatorId: string) {
    setOpenId(creatorId);
    showInAddress(creatorId);
  }

  function back() {
    returnTo.current = openId;
    setOpenId(null);
    showInAddress(null);
  }

  const entry = openId === null ? null : list.entries.find((one) => one.creatorId === openId);

  return (
    <Card title={t('list')} sub={t('listSub')}>
      <div hidden={entry !== null && entry !== undefined}>
        {list.entries.length === 0 ? (
          <None title={t('none')}>{t('noneText')}</None>
        ) : (
          <>
            <ul className={styles.list}>
              {list.entries.map((one) => (
                <ConversationRow
                  key={one.id}
                  entry={one}
                  now={now}
                  onOpen={() => open(one.creatorId)}
                />
              ))}
            </ul>
            <p className="sr-only" aria-live="polite">
              {t('count', { count: list.entries.length })}
            </p>
          </>
        )}
        {list.next !== null && (
          <div className={studioStyles.more}>
            <Button variant="line" size="small" loading={loadingMore} onClick={() => void more()}>
              {t('more')}
            </Button>
          </div>
        )}
      </div>
      {entry !== null && entry !== undefined && (
        <Purchasing
          key={entry.creatorId}
          creatorId={entry.creatorId}
          pageName={entry.pageName}
          csrfToken={csrfToken}
          inboxUrl={null}
          onPaid={() => setConversationVersion((count) => count + 1)}
        >
          <Conversation
            entry={entry}
            csrfToken={csrfToken}
            platform={platform}
            version={conversationVersion}
            onBack={back}
            onChanged={() => setListVersion((count) => count + 1)}
          />
        </Purchasing>
      )}
    </Card>
  );
}

function ConversationRow({
  entry,
  now,
  onOpen,
}: {
  entry: MyConversationView;
  now: Date;
  onOpen: () => void;
}) {
  const t = useTranslations('fanArea.inbox');
  const when = useWhen();
  const hours = soonestHours(entry.openDeadlines, now);
  let preview: string | null = null;
  if (entry.preview !== null) {
    const shown = bodyShown(entry.preview);
    const text =
      shown.kind === 'text'
        ? shown.text
        : shown.kind === 'locked'
          ? t('locked')
          : t('senderDeleted');
    preview = entry.preview.author === 'fan' ? t('fromYou', { text }) : text;
  }
  return (
    <li className={styles.msg} data-conversation={entry.id}>
      <p className={styles.top}>
        <b>{entry.pageName}</b>
        {entry.unread && <Badge tone="warn">{t('unread')}</Badge>}
        {hours !== null && (
          <span className={studioStyles.due} data-due>
            {t('due', { hours })}
          </span>
        )}
        <time dateTime={entry.lastMessageAt}>{when(entry.lastMessageAt)}</time>
      </p>
      {preview !== null && <p className={styles.preview}>{preview}</p>}
      <div className={styles.actions}>
        <Button
          variant="line"
          size="small"
          aria-label={t('openLabel', { page: entry.pageName })}
          data-open-conversation={entry.creatorId}
          onClick={onOpen}
        >
          {t('open')}
        </Button>
      </div>
    </li>
  );
}

// ── A conversation ───────────────────────────────────────────────────────

interface ConversationState {
  readonly messages: readonly MessageView[];
  readonly unpaid: readonly UnpaidMessageView[];
  readonly before: string | null;
  /** Older pages were loaded: `before` is theirs, not the newest page's. */
  readonly olderLoaded: boolean;
  /** What writing on costs; null when the API did not say. */
  readonly terms: InboxTermsView | null;
}

function Conversation({
  entry,
  csrfToken,
  platform,
  version,
  onBack,
  onChanged,
}: {
  entry: MyConversationView;
  csrfToken: string;
  platform: PagePlatform;
  version: number;
  onBack: () => void;
  /** Something of the conversation changed here: the list reads it again. */
  onChanged: () => void;
}) {
  const t = useTranslations('fanArea.inbox');
  const general = useGeneralError();
  const toast = useToast();
  const when = useWhen();
  const now = useNow();
  const { creatorId, pageName } = entry;
  const [state, setState] = useState<ConversationState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reporting, setReporting] = useState<MessageView | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const address = addressOfHost(entry.pageHost, platform);

  useEffect(() => {
    let current = true;
    void Promise.all([
      callApi<FanConversationView>(inboxPaths.conversation(creatorId)),
      callApi<InboxTermsView>(inboxPaths.terms(creatorId)),
    ]).then(([result, terms]) => {
      if (!current) return;
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setFailed(false);
      const { data } = result;
      setState((shown) => ({
        messages: shown === null ? data.messages : withNewest(shown.messages, data.messages),
        unpaid: data.unpaid,
        before: shown?.olderLoaded === true ? shown.before : data.before,
        olderLoaded: shown?.olderLoaded ?? false,
        terms: terms.ok ? terms.data : null,
      }));
      // Whoever opens it has read it; the list loses «Neu».
      if (data.conversation !== null) {
        void callApi(inboxPaths.read(creatorId), { method: 'POST', csrfToken });
      }
    });
    return () => {
      current = false;
    };
  }, [creatorId, csrfToken, version, attempt]);

  useEffect(() => {
    if (state === null || focused.current) return;
    focused.current = true;
    heading.current?.focus();
  }, [state]);

  async function older() {
    if (state === null || state.before === null || loadingOlder) return;
    setLoadingOlder(true);
    const result = await callApi<FanConversationView>(
      inboxPaths.conversation(creatorId, state.before),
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

  const bar = (
    <div className={styles.bar}>
      <TextButton type="button" onClick={onBack}>
        <Icon name="left" />
        {t('back')}
      </TextButton>
      {address !== null && (
        <a className={styles.pageLink} href={pageUrl(address, platform)}>
          {t('toPage', { page: pageName })}
        </a>
      )}
    </div>
  );

  if (state === null) {
    return (
      <div>
        {bar}
        {failed ? (
          <p className={studioStyles.none} role="alert">
            <b>{t('loadFailed')}</b>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {t('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('with', { page: pageName })} />
        )}
      </div>
    );
  }

  return (
    <div>
      {bar}
      <h2 ref={heading} tabIndex={-1} className={styles.title}>
        {t('with', { page: pageName })}
      </h2>
      {state.before !== null && (
        <div className={styles.older}>
          <Button variant="line" size="small" loading={loadingOlder} onClick={() => void older()}>
            {t('older')}
          </Button>
        </div>
      )}
      <ol className={styles.list} aria-label={t('with', { page: pageName })}>
        {state.messages.map((message) => (
          <FanMessage
            key={message.id}
            creatorId={creatorId}
            pageName={pageName}
            message={message}
            now={now}
            onReport={() => setReporting(message)}
          />
        ))}
        {state.unpaid.map((unpaid) => (
          <UnpaidMessage key={unpaid.orderId} unpaid={unpaid} pageName={pageName} />
        ))}
      </ol>
      <WriteOn
        creatorId={creatorId}
        pageName={pageName}
        terms={state.terms}
        csrfToken={csrfToken}
        onSent={(message) => {
          setState((shown) =>
            shown === null ? shown : { ...shown, messages: withSent(shown.messages, message) },
          );
          onChanged();
        }}
        onStale={() => setAttempt((count) => count + 1)}
      />
      {reporting !== null && (
        <MessageReport
          creatorId={creatorId}
          messageId={reporting.id}
          subject={`${pageName}, ${when(reporting.createdAt)}`}
          csrfToken={csrfToken}
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  );
}

function FanMessage({
  creatorId,
  pageName,
  message,
  now,
  onReport,
}: {
  creatorId: string;
  pageName: string;
  message: MessageView;
  now: Date;
  onReport: () => void;
}) {
  const t = useTranslations('fanArea.inbox');
  const moderation = useTranslations('moderation');
  const locale = useLocale();
  const when = useWhen();
  const fromPage = message.author === 'creator';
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
        <b>{fromPage ? pageName : t('you')}</b>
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
        <p className={fromPage ? styles.answer : styles.text}>{shown.text}</p>
      ) : (
        <p className={styles.quiet}>{shown.kind === 'locked' ? t('locked') : t('senderDeleted')}</p>
      )}
      {message.attachment !== null && (
        <FanAttachment creatorId={creatorId} attachment={message.attachment} />
      )}
      {fromPage && shown.kind === 'text' && (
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

/**
 * An attachment as the fan sees it (F-73 point 6): kind, size and price,
 * never its content before it is open. «Öffnen» where the server lets the
 * fan open it; else «Freischalten» buys it like a post.
 */
function FanAttachment({
  creatorId,
  attachment,
}: {
  creatorId: string;
  attachment: AttachmentView;
}) {
  const t = useTranslations('fanArea.inbox');
  const locale = useLocale();
  const purchase = usePurchase();
  const kind = t('kind', { kind: kindOf(attachment.purpose) });
  // The attachment's first price is in the page's main currency.
  const price = priceFor(attachment.prices, null, null);
  const priceShown = price === null ? null : priceText(price, locale);
  return (
    <p className={styles.attachment} data-attachment={attachment.id}>
      <Icon name={attachment.purpose === 'image' ? 'picture' : 'file'} />
      <span>
        {kind}, {fileSizeText(attachment.byteSize, locale)}
        {attachment.paid && priceShown !== null && !attachment.open ? ` · ${priceShown}` : ''}
        {!attachment.paid ? ` · ${t('attachmentFree')}` : ''}
      </span>
      {attachment.open && attachment.mediaId !== null ? (
        <ButtonLink
          variant="line"
          size="small"
          href={fileDownloadPath(creatorId, attachment.mediaId)}
          aria-label={t('attachmentOpenLabel', { kind })}
        >
          {t('attachmentOpen')}
        </ButtonLink>
      ) : (
        attachment.paid &&
        price !== null &&
        purchase !== null && (
          <Button
            variant="black"
            size="small"
            aria-haspopup="dialog"
            aria-label={t('unlockLabel', { kind, price: priceShown ?? '' })}
            onClick={() => purchase.buy({ kind: 'attachment', attachmentId: attachment.id, price })}
          >
            {t('unlock')}
          </Button>
        )
      )}
    </p>
  );
}

/** A paid message whose payment is not booked yet: only the fan sees it (F-73 point 2). */
function UnpaidMessage({ unpaid, pageName }: { unpaid: UnpaidMessageView; pageName: string }) {
  const t = useTranslations('fanArea.inbox');
  const locale = useLocale();
  const when = useWhen();
  return (
    <li className={styles.msg} data-unpaid={unpaid.orderId} data-author="fan">
      <p className={styles.top}>
        <b>{t('you')}</b>
        <Badge tone="warn">{t('unpaid')}</Badge>
        <span>{priceText({ amount: unpaid.amount, currency: unpaid.currency }, locale)}</span>
        <time dateTime={unpaid.createdAt}>{when(unpaid.createdAt)}</time>
      </p>
      {unpaid.body !== null && <p className={styles.text}>{unpaid.body}</p>}
      <p className={styles.quiet}>{t('unpaidNote', { page: pageName })}</p>
    </li>
  );
}

// ── Writing on ───────────────────────────────────────────────────────────

/** The answers of the API the form explains itself (page.writing.errors). */
const WRITE_ERRORS = [
  'text_too_short',
  'text_too_long',
  'payment_required',
  'inbox_closed',
] as const;
type WriteError = (typeof WRITE_ERRORS)[number];

function isWriteError(code: string): code is WriteError {
  return (WRITE_ERRORS as readonly string[]).includes(code);
}

/**
 * Writing on in the conversation, as the page offers it (F-73 points 1 and
 * 2): free with a form, paid through the checkout of a message, or a note
 * why not.
 */
function WriteOn({
  creatorId,
  pageName,
  terms,
  csrfToken,
  onSent,
  onStale,
}: {
  creatorId: string;
  pageName: string;
  terms: InboxTermsView | null;
  csrfToken: string;
  onSent: (message: MessageView) => void;
  /** What writing costs changed meanwhile: the conversation reads it again. */
  onStale: () => void;
}) {
  const t = useTranslations('fanArea.inbox');
  const writing = useTranslations('page.writing');
  const general = useGeneralError();
  const toast = useToast();
  const locale = useLocale();
  const purchase = usePurchase();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  if (terms === null || terms.terms === 'closed') {
    return <p className={styles.note}>{writing('closed', { page: pageName })}</p>;
  }

  if (terms.terms === 'paid') {
    const price = priceFor(terms.prices, null, null);
    if (price === null || terms.deadlineHours === null || purchase === null) {
      return <p className={styles.note}>{writing('closed', { page: pageName })}</p>;
    }
    const deadlineHours = terms.deadlineHours;
    return (
      <div className={styles.reply}>
        <p className={styles.writeNote}>
          {t('writePaid', {
            page: pageName,
            price: priceText(price, locale),
            hours: deadlineHours,
          })}
        </p>
        <Button
          variant="black"
          aria-haspopup="dialog"
          onClick={() => purchase.buy({ kind: 'message', price, deadlineHours })}
        >
          {writing('call')}
        </Button>
      </div>
    );
  }

  const errorText = (code: WriteError) =>
    writing(`errors.${code}`, { max: MESSAGE_TEXT_MAX, page: pageName });

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const { problem } = textState(text);
    if (problem !== null) {
      setError(errorText(problem === 'too_short' ? 'text_too_short' : 'text_too_long'));
      field.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const result = await callApi<MessageView>(inboxPaths.write(creatorId), {
      method: 'POST',
      body: { text },
      csrfToken,
    });
    setBusy(false);
    if (!result.ok) {
      if (result.code === 'payment_required' || result.code === 'inbox_closed') {
        toast.show(errorText(result.code));
        onStale();
        return;
      }
      setError(isWriteError(result.code) ? errorText(result.code) : general(result.code));
      field.current?.focus();
      return;
    }
    setText('');
    toast.show(t('sent'));
    onSent(result.data);
  }

  return (
    <form className={styles.reply} onSubmit={(event) => void send(event)} noValidate>
      <TextAreaField
        ref={field}
        label={writing('label')}
        hint={writing('freeHint', { max: MESSAGE_TEXT_MAX })}
        error={error ?? undefined}
        rows={4}
        disabled={busy}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (error !== null) setError(null);
        }}
      />
      <div className={styles.tools}>
        <Button type="submit" variant="black" loading={busy}>
          {writing('send')}
        </Button>
      </div>
    </form>
  );
}
