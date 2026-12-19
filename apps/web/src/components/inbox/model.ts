import {
  dayOf,
  hoursLeft,
  INBOX_FILTERS,
  isExpiring,
  MESSAGE_TEXT_MAX,
  messageTextProblem,
  normalizedMessageText,
  PLATFORM_TIME_ZONE,
  type InboxFilter,
  type InboxWriters,
  type MessageAuthor,
  type MessageTextProblem,
  type PaidMessageState,
} from '@aera/domain';
import type { OrderSocket, SocketEvents } from '../page/order-follow';
import type { ConvertedView } from '../studio/income';
import type { MemberView } from '../studio/model';

/**
 * The inbox as the web shows it (section 24, F-73; apps/api/src/routes/inbox.ts
 * and inbox-studio.ts): the views the API answers with, its addresses, and the
 * small rules of showing a conversation. Who may write, what is paid and
 * what an attachment opens is decided by the server; here it is only shown.
 * Dates come as ISO strings.
 */

export { INBOX_FILTERS, MESSAGE_TEXT_MAX };
export type { InboxFilter, InboxWriters, MessageAuthor, PaidMessageState };

/** The fan's inbox: every conversation with every page (Konto › Postfach). */
export const INBOX_ACCOUNT_PATH = '/konto/postfach';

/** The fan's inbox, with the conversation with one page open (`?seite=`). */
export function fanInboxHref(creatorId: string | null): string {
  return creatorId === null
    ? INBOX_ACCOUNT_PATH
    : `${INBOX_ACCOUNT_PATH}?${new URLSearchParams({ seite: creatorId }).toString()}`;
}

export interface AmountView {
  readonly currency: string;
  readonly amount: number;
}

// ── What a fan may write (GET …/inbox/terms) ─────────────────────────────

/**
 * - `free`: the fan writes without paying (a member where members write free).
 * - `paid`: each message is paid first; prices by currency.
 * - `closed`: no writing here (inbox off, a creator under 18, blocked,
 *   members only, the page's own team, or a page going offline).
 */
export type WriteTerms = 'free' | 'paid' | 'closed';

export interface InboxTermsView {
  readonly terms: WriteTerms;
  readonly prices: readonly AmountView[];
  /** Hours the page has to answer a paid message; null unless paid. */
  readonly deadlineHours: number | null;
}

// ── A message ────────────────────────────────────────────────────────────

export type AttachmentPurpose = 'image' | 'video' | 'audio' | 'file';

export interface AttachmentView {
  readonly id: string;
  readonly purpose: AttachmentPurpose;
  readonly byteSize: number;
  readonly paid: boolean;
  /** The prices of a paid attachment, by currency; they never change. */
  readonly prices: readonly AmountView[];
  /** The viewer may open it: the team, the fan of a free one, its buyer. */
  readonly open: boolean;
  /** For …/media/:mediaId/files/original; only when open. */
  readonly mediaId: string | null;
}

export interface PaidView {
  readonly amount: number;
  readonly currency: string;
  readonly state: PaidMessageState;
  readonly paidAt: string;
  readonly deadlineAt: string;
  readonly answeredAt: string | null;
}

export interface MessageView {
  readonly id: string;
  readonly author: MessageAuthor;
  /** Null once the sender's account is deleted, or while the moderation locks it. */
  readonly body: string | null;
  readonly senderDeleted: boolean;
  readonly locked: boolean;
  readonly createdAt: string;
  readonly paid: PaidView | null;
  readonly attachment: AttachmentView | null;
}

/** The last message of a conversation, as a list shows it. */
export interface PreviewView {
  readonly author: MessageAuthor;
  readonly body: string | null;
  readonly createdAt: string;
  readonly paid: boolean;
  readonly locked: boolean;
}

// ── The fan's side ───────────────────────────────────────────────────────

/** A paid message whose payment is still open: its text waits with the order. */
export interface UnpaidMessageView {
  readonly orderId: string;
  readonly body: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly createdAt: string;
}

/** GET /v1/creators/:creatorId/inbox/conversation */
export interface FanConversationView {
  readonly conversation: { readonly id: string; readonly lastMessageAt: string } | null;
  /** Oldest first. */
  readonly messages: readonly MessageView[];
  /** Pass as `before` for the older messages; null at the start. */
  readonly before: string | null;
  readonly unpaid: readonly UnpaidMessageView[];
}

export interface MyConversationView {
  readonly id: string;
  readonly creatorId: string;
  readonly pageName: string;
  readonly pageHost: string;
  readonly lastMessageAt: string;
  readonly lastAuthor: MessageAuthor;
  /** The page wrote since the fan last read it. */
  readonly unread: boolean;
  readonly preview: PreviewView | null;
  /** Deadlines of its open paid messages, soonest first. */
  readonly openDeadlines: readonly string[];
}

/** GET /v1/me/inbox */
export interface MyInboxView {
  readonly conversations: readonly MyConversationView[];
  readonly next: string | null;
}

// ── The team's side ──────────────────────────────────────────────────────

export interface StudioConversationView {
  readonly id: string;
  readonly fanId: string;
  /** Null once the account is deleted. */
  readonly fanEmail: string | null;
  /** The display name the fan chose (F-46), named first as in the member list; null until then. */
  readonly fanName: string | null;
  readonly blocked: boolean;
  readonly lastMessageAt: string;
  readonly lastAuthor: MessageAuthor;
  /** The fan wrote since the team last read it. */
  readonly unread: boolean;
  readonly preview: PreviewView | null;
  readonly hasPaid: boolean;
  readonly openDeadlines: readonly string[];
  /** The open paid messages with their price, soonest deadline first. */
  readonly openPaid: readonly OpenPaidView[];
}

/** An open paid message in the list: «Bezahlt CHF 5.00», «noch 2 Tage». */
export interface OpenPaidView {
  readonly deadlineAt: string;
  readonly amount: number;
  readonly currency: string;
}

/** GET /v1/creators/:creatorId/inbox */
export interface StudioInboxView {
  readonly conversations: readonly StudioConversationView[];
  readonly next: string | null;
  /** Paid messages still open and in time, and the soonest deadline. */
  readonly open: { readonly count: number; readonly nextDeadline: string | null };
}

/** GET /v1/creators/:creatorId/inbox/conversations/:conversationId */
export interface TeamConversationView {
  readonly conversation: {
    readonly id: string;
    readonly fanId: string;
    readonly fanEmail: string | null;
    readonly fanName: string | null;
    readonly blocked: boolean;
    readonly lastMessageAt: string;
  };
  readonly messages: readonly MessageView[];
  readonly before: string | null;
  /** The team may write here now (inbox on, fan not deleted). */
  readonly canAnswer: boolean;
  /** The fan beside the conversation (images of 16.12.2026). */
  readonly fan: ConversationFanView;
}

/** The fan beside a conversation: the membership with the note, and what they paid. */
export interface ConversationFanView {
  /** Null for a fan who never was a member. */
  readonly member: MemberView | null;
  readonly revenue: ConvertedView;
  readonly purchases: number;
  readonly messages: number;
}

/** A price of the page's inbox, as the settings show and take it. */
export interface InboxPriceView extends AmountView {
  /** Converted from the main currency, not set by hand. */
  readonly converted: boolean;
}

/** GET and PUT /v1/creators/:creatorId/inbox/settings */
export interface InboxSettingsView {
  /** The inbox can be switched on here (not under 18). */
  readonly open: boolean;
  readonly on: boolean;
  /** False until the creator saved them: the start values (F-11). */
  readonly saved: boolean;
  readonly writers: InboxWriters;
  readonly deadlineHours: number;
  readonly deadlineChoices: readonly number[];
  readonly prices: readonly InboxPriceView[];
  readonly mainCurrency: string;
  /** The signed-in team member's own e-mails about the inbox. */
  readonly emails: InboxEmails;
}

export interface InboxEmails {
  /** A new paid message and the reminder before its deadline. */
  readonly paid: boolean;
  /** New free messages, at most one e-mail per conversation and interval. */
  readonly free: boolean;
}

export interface ReplyTemplate {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  /** Its place among the quick replies (1 to 3), or null. */
  readonly quickSlot: number | null;
  readonly updatedAt: string;
}

/** GET /v1/creators/:creatorId/inbox/templates */
export interface TemplatesView {
  readonly templates: readonly ReplyTemplate[];
  readonly max: number;
  readonly quickRepliesMax: number;
}

// ── Addresses ────────────────────────────────────────────────────────────

const pageInbox = (creatorId: string) => `/v1/creators/${encodeURIComponent(creatorId)}/inbox`;

function withQuery(path: string, query: Record<string, string | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null) params.set(key, value);
  }
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
}

export const inboxPaths = {
  // The fan's.
  terms: (creatorId: string) => `${pageInbox(creatorId)}/terms`,
  conversation: (creatorId: string, before: string | null = null) =>
    withQuery(`${pageInbox(creatorId)}/conversation`, { before }),
  write: (creatorId: string) => `${pageInbox(creatorId)}/messages`,
  read: (creatorId: string) => `${pageInbox(creatorId)}/read`,
  report: (creatorId: string, messageId: string) =>
    `${pageInbox(creatorId)}/messages/${encodeURIComponent(messageId)}/report`,
  mine: (cursor: string | null = null) => withQuery('/v1/me/inbox', { cursor }),
  myLive: '/v1/me/inbox/live',
  // The team's.
  studio: (creatorId: string, filter: InboxFilter, cursor: string | null = null) =>
    withQuery(pageInbox(creatorId), { filter: filter === 'all' ? null : filter, cursor }),
  teamConversation: (creatorId: string, conversationId: string, before: string | null = null) =>
    withQuery(`${pageInbox(creatorId)}/conversations/${encodeURIComponent(conversationId)}`, {
      before,
    }),
  answer: (creatorId: string, conversationId: string) =>
    `${pageInbox(creatorId)}/conversations/${encodeURIComponent(conversationId)}/messages`,
  teamRead: (creatorId: string, conversationId: string) =>
    `${pageInbox(creatorId)}/conversations/${encodeURIComponent(conversationId)}/read`,
  settings: (creatorId: string) => `${pageInbox(creatorId)}/settings`,
  emails: (creatorId: string) => `${pageInbox(creatorId)}/emails`,
  templates: (creatorId: string) => `${pageInbox(creatorId)}/templates`,
  template: (creatorId: string, templateId: string) =>
    `${pageInbox(creatorId)}/templates/${encodeURIComponent(templateId)}`,
  block: (creatorId: string, fanId: string) =>
    `${pageInbox(creatorId)}/blocks/${encodeURIComponent(fanId)}`,
  teamLive: (creatorId: string) => `${pageInbox(creatorId)}/live`,
} as const;

/** A path of the API on the page's own origin, as a WebSocket address. */
export function liveUrl(pageUrl: string, path: string): string {
  const url = new URL(path, pageUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

// ── Writing ──────────────────────────────────────────────────────────────

/** What a field of a message says: its length as kept, and what is wrong with it. */
export interface TextState {
  readonly length: number;
  readonly problem: MessageTextProblem | null;
}

/** The same rule as the server's: 2 to 1200 characters once trimmed. */
export function textState(text: string): TextState {
  return {
    length: [...normalizedMessageText(text)].length,
    problem: messageTextProblem(text),
  };
}

/** A template put into the answer: at the end of what is written, on a line of its own. */
export function withTemplate(written: string, template: string): string {
  const before = written.replace(/\s+$/, '');
  return before === '' ? template : `${before}\n\n${template}`;
}

/** The quick replies in their order (template: three chips over the answer). */
export function quickReplies(templates: readonly ReplyTemplate[]): readonly ReplyTemplate[] {
  return templates
    .filter((template) => template.quickSlot !== null)
    .sort((a, b) => (a.quickSlot ?? 0) - (b.quickSlot ?? 0));
}

/** The picture types the worker turns into pictures; any other picture goes as a file. */
const PICTURE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * What an upload of an attachment is, by the type the browser reports; the
 * worker checks the real type of the file and refuses one that lies.
 */
export function attachmentPurposeOf(type: string): AttachmentPurpose {
  if (PICTURE_TYPES.includes(type)) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return 'file';
}

/** The price a fan pays in their currency: that one, else the main one, else any. */
export function priceFor(
  prices: readonly AmountView[],
  currency: string | null,
  main: string | null,
): AmountView | null {
  return (
    prices.find((price) => price.currency === currency) ??
    prices.find((price) => price.currency === main) ??
    prices[0] ??
    null
  );
}

// ── Showing a conversation ───────────────────────────────────────────────

/**
 * Where a paid message stands for the eye (template: «Beantwortet»,
 * «Noch N Std.»):
 * - `due`: open, `hours` left (at least 1 while it runs).
 * - `overdue`: open, but the deadline has passed; Aera refunds it shortly.
 * - `answered`, `expired` (refunded for want of an answer), `refunded`.
 */
export type PaidStanding =
  | { readonly kind: 'due'; readonly hours: number; readonly soon: boolean }
  | { readonly kind: 'overdue' }
  | { readonly kind: 'answered' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'refunded' };

export function paidStanding(paid: PaidView, now: Date): PaidStanding {
  if (paid.state !== 'open') return { kind: paid.state };
  const deadline = new Date(paid.deadlineAt);
  const hours = hoursLeft(deadline, now);
  if (hours === 0) return { kind: 'overdue' };
  return { kind: 'due', hours, soon: isExpiring(deadline, now) };
}

/** Hours left on the soonest open deadline of a conversation; null without one. */
export function soonestHours(openDeadlines: readonly string[], now: Date): number | null {
  const times = openDeadlines
    .map((deadline) => new Date(deadline))
    .filter((deadline) => hoursLeft(deadline, now) > 0)
    .sort((a, b) => a.getTime() - b.getTime());
  const first = times[0];
  return first === undefined ? null : hoursLeft(first, now);
}

/** The soonest open paid message still in time; null without one. */
export function soonestOpenPaid(openPaid: readonly OpenPaidView[], now: Date): OpenPaidView | null {
  const running = openPaid.filter((paid) => hoursLeft(new Date(paid.deadlineAt), now) > 0);
  running.sort((a, b) => Date.parse(a.deadlineAt) - Date.parse(b.deadlineAt));
  return running[0] ?? null;
}

/**
 * Calendar days from now to a deadline in Zurich (images of 16.12.2026:
 * «Frist heute», «noch 2 Tage»): 0 on the same day, 1 the next.
 */
export function daysUntil(deadline: Date, now: Date): number {
  const from = dayOf(PLATFORM_TIME_ZONE, now);
  const to = dayOf(PLATFORM_TIME_ZONE, deadline);
  const utc = (day: typeof from) => Date.UTC(day.year, day.month - 1, day.day);
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** What a message shows in place of its text. */
export type BodyShown =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'locked' }
  | { readonly kind: 'deleted' };

export function bodyShown(message: Pick<MessageView, 'body' | 'locked'>): BodyShown {
  if (message.locked) return { kind: 'locked' };
  if (message.body === null) return { kind: 'deleted' };
  return { kind: 'text', text: message.body };
}

/**
 * The newest page of a conversation read again after a change, with the
 * older messages already loaded kept before it. A message on both is the
 * newest page's: it may have changed (an answer, a refund, a lock).
 */
export function withNewest(
  shown: readonly MessageView[],
  newest: readonly MessageView[],
): readonly MessageView[] {
  const first = newest[0];
  if (first === undefined) return [];
  const fresh = new Set(newest.map((message) => message.id));
  const start = Date.parse(first.createdAt);
  const older = shown.filter(
    (message) => !fresh.has(message.id) && Date.parse(message.createdAt) <= start,
  );
  return [...older, ...newest];
}

/** An older page put before the messages shown; one shown twice stays once. */
export function withOlder(
  shown: readonly MessageView[],
  older: readonly MessageView[],
): readonly MessageView[] {
  const known = new Set(shown.map((message) => message.id));
  return [...older.filter((message) => !known.has(message.id)), ...shown];
}

/** A message just sent, at the end; the live update may have brought it already. */
export function withSent(shown: readonly MessageView[], sent: MessageView): readonly MessageView[] {
  return shown.some((message) => message.id === sent.id)
    ? shown.map((message) => (message.id === sent.id ? sent : message))
    : [...shown, sent];
}

/** The next page of a list after the ones shown; one shown twice stays once. */
export function withMore<T extends { readonly id: string }>(
  shown: readonly T[],
  more: readonly T[],
): readonly T[] {
  const known = new Set(shown.map((entry) => entry.id));
  return [...shown, ...more.filter((entry) => !known.has(entry.id))];
}

/** A conversation of a list, newest first (as the API sorts: last message, then id). */
interface Listed {
  readonly id: string;
  readonly lastMessageAt: string;
}

function sortsAfter(entry: Listed, last: Listed): boolean {
  const at = Date.parse(entry.lastMessageAt);
  const lastAt = Date.parse(last.lastMessageAt);
  return at < lastAt || (at === lastAt && entry.id < last.id);
}

/**
 * The first page of a list read again after a change, with the entries of
 * the pages loaded with «Mehr laden» kept after it: those that sort after
 * its last entry. An entry on both is the first page's, which is newer.
 * The cursor stays the one after the entries shown.
 */
export function withFirstPage<T extends Listed>(
  shown: { readonly entries: readonly T[]; readonly next: string | null },
  first: { readonly entries: readonly T[]; readonly next: string | null },
): { readonly entries: readonly T[]; readonly next: string | null } {
  const last = first.entries.at(-1);
  if (first.next === null || last === undefined) return first;
  const fresh = new Set(first.entries.map((entry) => entry.id));
  const older = shown.entries.filter((entry) => !fresh.has(entry.id) && sortsAfter(entry, last));
  if (older.length === 0) return first;
  return { entries: [...first.entries, ...older], next: shown.next };
}

/**
 * The task on «Start» (template: «N bezahlte Nachrichten beantworten»,
 * «Noch N Std.»); null when nothing waits.
 */
export function inboxTask(
  inbox: { readonly open: number; readonly nextDeadline: string | null },
  now: Date,
): { readonly count: number; readonly hours: number | null } | null {
  if (inbox.open <= 0) return null;
  const hours = inbox.nextDeadline === null ? null : hoursLeft(new Date(inbox.nextDeadline), now);
  return { count: inbox.open, hours: hours === 0 ? null : hours };
}

// ── Live ─────────────────────────────────────────────────────────────────

/** A frame of the inbox socket (apps/api/src/inbox-follow.ts). */
export type InboxSocketMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'conversation'; readonly creatorId: string; readonly conversationId: string };

export function inboxSocketMessage(data: unknown): InboxSocketMessage | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const frame = parsed as Record<string, unknown>;
  if (frame.type === 'ready') return { type: 'ready' };
  if (
    frame.type === 'conversation' &&
    typeof frame.creatorId === 'string' &&
    typeof frame.conversationId === 'string'
  ) {
    return {
      type: 'conversation',
      creatorId: frame.creatorId,
      conversationId: frame.conversationId,
    };
  }
  return null;
}

/** The person may no longer hear this inbox: signed out, or left the team. */
export const CLOSE_GONE = 4404;
/** Too many sockets of this person are open. */
export const CLOSE_TOO_MANY = 4429;

/**
 * What changed: one conversation, or anything (`null`) after a time the page
 * could not hear, when all it shows may be stale.
 */
export type InboxChange = {
  readonly creatorId: string;
  readonly conversationId: string;
} | null;

export interface InboxFollowDeps {
  /** Opens the socket; may throw where the browser has none. */
  readonly open: (events: SocketEvents) => OrderSocket;
  readonly onChange: (change: InboxChange) => void;
  /** The person may no longer hear it; nothing more is tried. */
  readonly onGone: () => void;
  /** Waits before opening again after the socket ended early, growing to the last. */
  readonly retryMs: readonly number[];
  /** Without a socket, how often the page reads again on its own. */
  readonly pollMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/**
 * Hears an inbox while the page is open (F-73 point 10). The socket only
 * says which conversation changed; the page reads it afresh through the
 * access check. A socket that ends after its time opens again at once; one
 * that ends early, after a growing wait. Each socket says `ready` once it
 * hears the inbox, and the page reads everything again then: what changed
 * before, even between the page's own first read and the first socket, would
 * be missed otherwise. Without a
 * socket (none in the browser, too many open, or failing at the longest
 * wait), the page reads again on its own.
 */
export function followInbox(deps: InboxFollowDeps): () => void {
  return followLive<Extract<InboxSocketMessage, { type: 'conversation' }>>({
    ...deps,
    parse: inboxSocketMessage,
    onFrame: (frame) =>
      deps.onChange(
        frame === null
          ? null
          : { creatorId: frame.creatorId, conversationId: frame.conversationId },
      ),
  });
}

/** What `followLive` needs: `InboxFollowDeps` for any socket that says `ready` first. */
export interface LiveFollowDeps<Frame> {
  readonly open: (events: SocketEvents) => OrderSocket;
  /** A frame of the socket; `ready` once it hears, null for anything else. */
  readonly parse: (data: unknown) => Frame | { readonly type: 'ready' } | null;
  /** A frame, or `null` when everything may be stale. */
  readonly onFrame: (frame: Frame | null) => void;
  readonly onGone: () => void;
  readonly retryMs: readonly number[];
  readonly pollMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/**
 * Hears a socket of the API that says `ready` once it hears and then what
 * changed (the inbox, F-73 point 10, and the channels, F-98), as
 * `followInbox` describes.
 */
export function followLive<Frame extends { readonly type: string }>(
  deps: LiveFollowDeps<Frame>,
): () => void {
  let stopped = false;
  let socket: OrderSocket | null = null;
  let timer: unknown = null;
  let failures = 0;

  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    socket?.close();
    socket = null;
  }

  function later(run: () => void, ms: number) {
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => {
      timer = null;
      run();
    }, ms);
  }

  function poll() {
    later(() => {
      if (stopped) return;
      deps.onFrame(null);
      poll();
    }, deps.pollMs);
  }

  function connect() {
    if (stopped) return;
    let ready = false;
    try {
      socket = deps.open({
        message: (data) => {
          const frame = deps.parse(data);
          if (frame === null || stopped) return;
          if (frame.type === 'ready') {
            ready = true;
            failures = 0;
            deps.onFrame(null);
            return;
          }
          deps.onFrame(frame as Frame);
        },
        closed: (code) => {
          socket = null;
          if (stopped) return;
          if (code === CLOSE_GONE) {
            stop();
            deps.onGone();
            return;
          }
          if (code === CLOSE_TOO_MANY) {
            poll();
            return;
          }
          if (ready && code === 1000) {
            connect();
            return;
          }
          const wait = deps.retryMs[Math.min(failures, deps.retryMs.length - 1)] ?? deps.pollMs;
          failures += 1;
          later(() => {
            // Failing at the longest wait: read meanwhile, as without a socket.
            if (failures >= deps.retryMs.length) deps.onFrame(null);
            connect();
          }, wait);
        },
      });
    } catch {
      socket = null;
      poll();
    }
  }

  connect();
  return stop;
}

// ── «Von {Seite}»: what pages sent the fan (§31 part 5b, F-93 points 1 and 3) ─

/** A picture or file sent with a broadcast; its id only where the fan may open it. */
export interface BroadcastAttachmentView {
  readonly purpose: 'image' | 'file';
  readonly byteSize: number;
  readonly open: boolean;
  readonly mediaId: string | null;
}

export type PageMessageView =
  | {
      readonly kind: 'broadcast';
      readonly id: string;
      readonly text: string;
      readonly attachment: BroadcastAttachmentView | null;
      readonly at: string;
      readonly read: boolean;
    }
  | {
      readonly kind: 'post';
      readonly id: string;
      /** Null where the fan may no longer read the post. */
      readonly title: string | null;
      /** Where the post is on the page, e.g. /beitraege#beitrag-…. */
      readonly path: string;
      readonly at: string;
      readonly read: boolean;
    };

export interface PageSenderView {
  readonly creatorId: string;
  readonly pageName: string;
  readonly pageHost: string;
  readonly unread: number;
  readonly last: PageMessageView;
}

export interface PageSendersView {
  readonly pages: readonly PageSenderView[];
}

export interface PageMessagesView {
  readonly creatorId: string;
  readonly pageName: string;
  readonly pageHost: string;
  /** Newest first. */
  readonly messages: readonly PageMessageView[];
  readonly next: string | null;
}

export const pageMessagePaths = {
  senders: '/v1/me/page-messages',
  from: (creatorId: string, cursor: string | null = null) =>
    withQuery(`/v1/me/page-messages/${encodeURIComponent(creatorId)}`, { cursor }),
  read: (creatorId: string) => `/v1/me/page-messages/${encodeURIComponent(creatorId)}/read`,
};

/** The fan's inbox with what one page sent open (`?von=`), as the broadcast e-mails link it. */
export function pageMessagesHref(creatorId: string | null): string {
  return creatorId === null
    ? INBOX_ACCOUNT_PATH
    : `${INBOX_ACCOUNT_PATH}?${new URLSearchParams({ von: creatorId }).toString()}`;
}

/** Older messages after those shown, none twice. */
export function withOlderPageMessages(
  shown: readonly PageMessageView[],
  older: readonly PageMessageView[],
): PageMessageView[] {
  const known = new Set(shown.map((message) => `${message.kind}:${message.id}`));
  return [...shown, ...older.filter((message) => !known.has(`${message.kind}:${message.id}`))];
}

/** The list with one page read: nothing of it is new any more. */
export function withPageRead(
  pages: readonly PageSenderView[],
  creatorId: string,
): PageSenderView[] {
  return pages.map((page) =>
    page.creatorId === creatorId
      ? { ...page, unread: 0, last: { ...page.last, read: true } }
      : page,
  );
}
