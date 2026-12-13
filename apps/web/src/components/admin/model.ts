import {
  DECISION_MAX_LENGTH,
  isCurrencyCode,
  minorUnits,
  money,
  PLATFORM_SWITCHES,
  REFUND_REASON_MAX_LENGTH,
  SYSTEM_MESSAGE_MAX_LENGTH as SYSTEM_MESSAGE_LIMIT,
  toDecimalString,
} from '@aera/domain';
import type { IconName } from '@aera/ui';
import type { PayoutAccountView } from '../page/payouts';

/**
 * The admin area as the web shows it (apps/api/src/routes/admin.ts): the
 * views the API answers with, the areas each platform role reaches, and the
 * small rules of its lists. Who may do what is decided by the server; here
 * it is only shown.
 */

export type PlatformRole = 'admin' | 'moderator';

export type ContentType = 'page' | 'post' | 'product' | 'message';

export interface ContentRef {
  readonly type: ContentType;
  readonly creatorId: string;
  /** For a page, the creator's id. */
  readonly id: string;
}

export type LockRef = ContentRef | { readonly type: 'user'; readonly id: string };

export type ReportKind = 'report' | 'copyright' | 'spot_check';
export type ReportStatus = 'open' | 'locked' | 'dismissed';

/** GET /v1/admin/queue */
export interface QueueItem {
  readonly id: string;
  readonly kind: ReportKind;
  readonly status: ReportStatus;
  readonly target: ContentRef;
  /** The post's title, the product's or the page's name; null once it is gone. */
  readonly targetTitle: string | null;
  readonly creatorSlug: string;
  readonly pageName: string | null;
  readonly description: string | null;
  readonly createdAt: string;
  readonly dueAt: string;
  readonly closedAt: string | null;
  readonly overdue: boolean;
}

export interface QueuePage {
  readonly items: readonly QueueItem[];
  readonly total: number;
}

export interface Person {
  readonly id: string;
  readonly email: string;
}

export interface TargetState {
  readonly exists: boolean;
  readonly deleted: boolean;
  readonly lockedAt: string | null;
  readonly pageLockedAt: string | null;
  readonly ownerLockedAt: string | null;
}

export interface ActionView {
  readonly id: string;
  readonly kind: 'lock' | 'unlock' | 'dismiss';
  readonly target: LockRef;
  readonly reason: string;
  readonly actor: Person;
  readonly reportId: string | null;
  readonly createdAt: string;
}

/** GET /v1/admin/reports/:id */
export interface ReportDetail extends QueueItem {
  readonly reporter: Person | null;
  readonly rightsHolder: string | null;
  readonly work: string | null;
  /** The upload of a spot check. */
  readonly media: {
    readonly id: string;
    readonly purpose: string;
    readonly status: string;
    readonly contentType: string | null;
    readonly fileName: string;
    readonly deleted: boolean;
  } | null;
  readonly targetState: TargetState;
  readonly closedBy: Person | null;
  readonly history: readonly ActionView[];
}

/** POST /v1/admin/locks and /unlocks */
export interface LockResult {
  readonly actionId: string;
  readonly closedReports: number;
  readonly endedSessions: number;
  readonly notified: boolean;
}

export interface ReviewFile {
  readonly id: string;
  readonly purpose: string;
  readonly fileName: string;
  readonly contentType: string | null;
  readonly status: string;
  readonly variants: readonly string[];
}

/** GET /v1/admin/content/:type/:creatorId/:id */
export type ReviewView =
  | {
      readonly type: 'post';
      readonly title: string;
      readonly kind: string;
      readonly status: string;
      readonly publishedAt: string | null;
      readonly freeBody: string;
      readonly lockedBody: string;
      readonly linkUrl: string | null;
      readonly pollOptions: readonly string[];
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      readonly type: 'product';
      readonly name: string;
      readonly description: string;
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      readonly type: 'page';
      readonly name: string;
      readonly tagline: string;
      readonly about: string;
      readonly publishedAt: string | null;
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      readonly type: 'message';
      /** Who wrote it: the fan, or the page's team. */
      readonly author: 'fan' | 'creator';
      /** Null once the sender's account is deleted (F-73 point 12). */
      readonly body: string | null;
      readonly createdAt: string;
      /** Its attachment, if any. */
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    };

/** POST /v1/admin/accounts/lookup */
export interface AccountView {
  readonly id: string;
  readonly email: string;
  readonly locale: string;
  readonly createdAt: string;
  readonly platformRole: PlatformRole | null;
  readonly lockedAt: string | null;
  /** Deleted on the person's request (F-15); the address is a placeholder. */
  readonly deletedAt: string | null;
  readonly factors: { readonly passkeys: number; readonly totp: boolean };
  readonly providers: readonly ('apple' | 'google')[];
  readonly creators: readonly {
    readonly creatorId: string;
    readonly role: string;
    readonly slug: string;
    readonly pageName: string | null;
    readonly publishedAt: string | null;
    readonly lockedAt: string | null;
    /** A-1: the payout account and the holder's identity check at Stripe. */
    readonly payout: {
      readonly account: PayoutAccountView | null;
      /** The own account at 18, while payouts still go to the guardian. */
      readonly candidate: PayoutAccountView | null;
    };
  }[];
  readonly history: readonly ActionView[];
}

export const SWITCHES = PLATFORM_SWITCHES;
export type SwitchKey = (typeof SWITCHES)[number];

/** GET /v1/admin/switches */
export interface SwitchView {
  readonly key: SwitchKey;
  readonly enabled: boolean;
  readonly description: string;
  readonly updatedAt: string;
}

/** GET /v1/admin/system-messages */
export interface SystemMessageView {
  readonly id: string;
  readonly textDe: string;
  readonly textEn: string;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly createdAt: string;
}

/** GET /v1/admin/audit */
export interface AuditEntry {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorUserId: string | null;
  readonly actorService: string | null;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly creatorId: string | null;
  readonly reason: string;
  readonly metadata: unknown;
}

export interface AuditCursor {
  readonly beforeAt: string;
  readonly beforeId: string;
}

export interface AuditPage {
  readonly entries: readonly AuditEntry[];
  readonly next: AuditCursor | null;
}

// ── Payments (section 22) ────────────────────────────────────────────────

/** Minor units of the payment's currency. */
export interface PaymentParts {
  readonly tax: number;
  readonly platformFee: number;
  readonly paymentFee: number;
  readonly creatorShare: number;
}

export interface TransferView {
  readonly id: string;
  readonly kind: 'share' | 'recovery_return';
  readonly amount: number;
  /** What is sent once the creator's debts kept their part; null until fixed. */
  readonly sendAmount: number | null;
  /** What the creator's debts keep of it, as it stands (fixed once sendAmount is). */
  readonly withheld: number;
  readonly status: 'scheduled' | 'sent' | 'failed' | 'settled';
  readonly dueAt: string;
  readonly sentAt: string | null;
  readonly providerTransferId: string | null;
  readonly lastError: string | null;
}

export type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'canceled';

export interface RefundView {
  readonly id: string;
  readonly amount: number;
  readonly status: RefundStatus;
  readonly origin: 'admin' | 'automatic' | 'provider';
  readonly reason: string | null;
  /** The admin who asked for it. */
  readonly requestedBy: Person | null;
  readonly providerRefundId: string | null;
  readonly failureReason: string | null;
  /** Set once booked. */
  readonly full: boolean | null;
  readonly endsAccess: boolean | null;
  readonly parts: PaymentParts | null;
  readonly creditNoteNumber: string | null;
  readonly createdAt: string;
  readonly succeededAt: string | null;
}

export interface DisputeView {
  readonly id: string;
  readonly providerDisputeId: string;
  readonly amount: number;
  readonly reason: string;
  readonly providerStatus: string;
  readonly evidenceDueBy: string | null;
  /** The provider took the money. */
  readonly withdrawn: boolean;
  readonly parts: PaymentParts | null;
  readonly fee: number | null;
  readonly outcome: 'won' | 'lost' | 'closed' | null;
  readonly closedAt: string | null;
  readonly createdAt: string;
}

export interface RecoveryView {
  readonly id: string;
  readonly kind: 'share' | 'dispute_fee';
  readonly amount: number;
  readonly status: 'open' | 'settled' | 'lifted';
  readonly refundId: string | null;
  readonly disputeId: string | null;
  /** Asked back from the sent transfer with a transfer reversal. */
  readonly reverseAmount: number;
  readonly providerReversalId: string | null;
  readonly reversed: boolean;
  readonly reversalError: string | null;
  readonly liftedAt: string | null;
  readonly createdAt: string;
}

export type PaymentKind = 'post' | 'product' | 'tip' | 'message' | 'attachment' | 'membership';

/** One payment with all that followed it (apps/api/src/routes/admin.ts). */
export interface PaymentRecord {
  readonly creatorId: string;
  readonly paymentId: string;
  readonly creator: { readonly slug: string; readonly pageName: string | null };
  readonly kind: PaymentKind;
  /**
   * The post's title, the product's or the tier's name; null once gone, and
   * always for a tip, a paid message or an attachment.
   */
  readonly itemName: string | null;
  /** Who paid; null for a guest without an account. */
  readonly payer: {
    readonly id: string;
    readonly email: string | null;
    readonly deleted: boolean;
  } | null;
  readonly orderId: string | null;
  readonly subscriptionId: string | null;
  readonly period: { readonly start: string; readonly end: string } | null;
  readonly paidAt: string;
  readonly receiptNumber: string | null;
  readonly providerPaymentId: string | null;
  readonly paymentMethod: string | null;
  readonly currency: string;
  readonly gross: number;
  readonly parts: PaymentParts;
  /** What can still be refunded. */
  readonly refundable: number;
  /** The provider holds the money of an open dispute: no refund until it is decided. */
  readonly disputeHeld: boolean;
  readonly transfers: readonly TransferView[];
  readonly refunds: readonly RefundView[];
  readonly disputes: readonly DisputeView[];
  readonly recoveries: readonly RecoveryView[];
}

/** POST /v1/admin/payments/lookup: which document the number named. */
export interface FoundPayment extends PaymentRecord {
  readonly document: 'receipt' | 'credit_note';
}

/** POST /v1/admin/creators/:creatorId/payments/:paymentId/refunds */
export interface RefundResult {
  readonly refund: RefundView;
  readonly payment: PaymentRecord;
}

// ── Where each area lives ──────────────────────────────────────────────

export const ADMIN_AREAS = [
  'queue',
  'support',
  'payments',
  'switches',
  'messages',
  'audit',
] as const;
export type AdminArea = (typeof ADMIN_AREAS)[number];

/** The admin area's start; every other area is a path below it. */
export const ADMIN_PATH = '/admin';

const SLUGS: Record<AdminArea, string> = {
  queue: '',
  support: 'support',
  payments: 'zahlungen',
  switches: 'schalter',
  messages: 'systemmeldungen',
  audit: 'protokoll',
};

export const ADMIN_ICONS: Record<AdminArea, IconName> = {
  queue: 'doc',
  support: 'person',
  payments: 'coin',
  switches: 'gear',
  messages: 'talk',
  audit: 'file',
};

/** Moderators moderate; the admin also administers (PRD «Rollen»). */
export function areasFor(role: PlatformRole): readonly AdminArea[] {
  return role === 'admin' ? ADMIN_AREAS : ['queue'];
}

export function adminPath(area: AdminArea): string {
  const slug = SLUGS[area];
  return slug === '' ? ADMIN_PATH : `${ADMIN_PATH}/${slug}`;
}

/** The area of a path below /admin: `[]` is the queue; an unknown or deeper path is null. */
export function adminAreaOfSlugs(slugs: readonly string[]): AdminArea | null {
  if (slugs.length === 0) return 'queue';
  if (slugs.length > 1) return null;
  return ADMIN_AREAS.find((area) => SLUGS[area] !== '' && SLUGS[area] === slugs[0]) ?? null;
}

/** API codes the admin explains in its own words; the rest get the general text. */
export const ADMIN_ERRORS = [
  'reason_missing',
  'reason_too_long',
  'already_locked',
  'not_locked',
  'report_mismatch',
  'report_closed',
  'own_account',
  'staff_only',
  'not_found',
  'text_de_missing',
  'text_de_too_long',
  'text_en_missing',
  'text_en_too_long',
  'ends_before_start',
  'ends_in_past',
  'account_missing',
  'number_missing',
  'refund_reason_too_long',
  'amount_invalid',
  'too_much',
  'disputed',
  'request_key_used',
  'unanswered_in_full',
] as const;
export type AdminError = (typeof ADMIN_ERRORS)[number];

export function isAdminError(code: string): code is AdminError {
  return (ADMIN_ERRORS as readonly string[]).includes(code);
}

// ── Small rules of the lists ─────────────────────────────────────────────

/** Reports per page of the queue. */
export const QUEUE_PAGE_SIZE = 50;
/** Entries per page of the audit log. */
export const AUDIT_PAGE_SIZE = 50;

/** The longest reason the API takes. */
export const REASON_MAX_LENGTH = DECISION_MAX_LENGTH;
/** The longest line of a system message. */
export const SYSTEM_MESSAGE_MAX_LENGTH = SYSTEM_MESSAGE_LIMIT;

export function queuePath(status: 'open' | 'closed', offset: number): string {
  const query = new URLSearchParams({
    status,
    offset: String(offset),
    limit: String(QUEUE_PAGE_SIZE),
  });
  return `/v1/admin/queue?${query.toString()}`;
}

export interface AuditFilter {
  readonly action: string;
  readonly creatorId: string;
  readonly actorUserId: string;
}

export const NO_AUDIT_FILTER: AuditFilter = { action: '', creatorId: '', actorUserId: '' };

/** Only filters the API can read go along; an empty field filters nothing. */
export function auditPath(filter: AuditFilter, cursor: AuditCursor | null): string {
  const query = new URLSearchParams({ limit: String(AUDIT_PAGE_SIZE) });
  const action = filter.action.trim().toLowerCase();
  if (action !== '') query.set('action', action);
  const creatorId = filter.creatorId.trim();
  if (creatorId !== '') query.set('creatorId', creatorId);
  const actorUserId = filter.actorUserId.trim();
  if (actorUserId !== '') query.set('actorUserId', actorUserId);
  if (cursor !== null) {
    query.set('beforeAt', cursor.beforeAt);
    query.set('beforeId', cursor.beforeId);
  }
  return `/v1/admin/audit?${query.toString()}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which field of the audit filter the API would refuse, if any. */
export function auditFilterProblem(filter: AuditFilter): keyof AuditFilter | null {
  const action = filter.action.trim().toLowerCase();
  if (action !== '' && !/^[a-z][a-z0-9_.]{0,99}$/.test(action)) return 'action';
  if (filter.creatorId.trim() !== '' && !UUID.test(filter.creatorId.trim())) return 'creatorId';
  if (filter.actorUserId.trim() !== '' && !UUID.test(filter.actorUserId.trim())) {
    return 'actorUserId';
  }
  return null;
}

/** The query parameter that opens a report in the queue. */
export const REPORT_PARAM = 'meldung';

/** Where a report opens: the queue with the report's id. */
export function reportPath(reportId: string): string {
  return `${ADMIN_PATH}?${REPORT_PARAM}=${encodeURIComponent(reportId)}`;
}

/** The report a query names; anything but one id is none. */
export function reportIdOf(value: string | readonly string[] | undefined): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

export function contentPath(target: ContentRef): string {
  return `/v1/admin/content/${target.type}/${target.creatorId}/${target.id}`;
}

/** Opens an upload of content under review; the API answers with a short-lived link. */
export function reviewMediaPath(creatorId: string, mediaId: string, variant: string): string {
  return `/v1/admin/media/${creatorId}/${mediaId}/${encodeURIComponent(variant)}`;
}

/** The version of an upload the review opens: the original where there is one. */
export function reviewVariant(file: Pick<ReviewFile, 'variants'>): string | null {
  if (file.variants.includes('original')) return 'original';
  return file.variants[0] ?? null;
}

/** Whether the target of a report is locked, by itself or with its page or owner. */
export function isLocked(state: TargetState): boolean {
  return state.lockedAt !== null || state.pageLockedAt !== null || state.ownerLockedAt !== null;
}

export type MessageState = 'shown' | 'planned' | 'ended';

/** Shown from its start until its end. */
export function messageState(message: SystemMessageView, now: Date): MessageState {
  const at = now.getTime();
  if (message.endsAt !== null && Date.parse(message.endsAt) <= at) return 'ended';
  return Date.parse(message.startsAt) <= at ? 'shown' : 'planned';
}

/**
 * The value of a `datetime-local` field as an instant, in the browser's
 * time zone; null for an empty or broken value.
 */
export function fromLocalInput(value: string): string | null {
  if (value.trim() === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

// ── Payments ─────────────────────────────────────────────────────────────

/** The longest receipt or credit note number the API looks for. */
export const DOCUMENT_NUMBER_MAX_LENGTH = 32;
/** The longest reason of a refund; it stays inside Aera, in the log. */
export { REFUND_REASON_MAX_LENGTH };

export type RefundAmountResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly problem: 'amount_invalid' | 'too_much' };

/**
 * Reads a refund as typed: «12», «12.5», «12,50» or «1'234.50», in the
 * payment's currency. More decimals than the currency has are refused, never
 * rounded: what is refunded is exactly what the admin typed.
 */
export function refundAmountOf(text: string, code: string, refundable: number): RefundAmountResult {
  if (!isCurrencyCode(code)) return { ok: false, problem: 'amount_invalid' };
  const plain = text.trim().replace(/[\s'’]/g, '');
  const match = /^(\d+)(?:[.,](\d*))?$/.exec(plain);
  if (match === null) return { ok: false, problem: 'amount_invalid' };
  const [, whole = '0', fraction = ''] = match;
  const digits = minorUnits(code);
  if (fraction.length > digits) return { ok: false, problem: 'amount_invalid' };
  const amount = Number(BigInt(whole + fraction.padEnd(digits, '0')));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { ok: false, problem: 'amount_invalid' };
  }
  if (amount > refundable) return { ok: false, problem: 'too_much' };
  return { ok: true, amount };
}

/** An amount as the refund field shows it: «12.50», without sign or grouping. */
export function refundInput(amount: number, code: string): string {
  return toDecimalString(money(amount, code));
}

/** Why a payment cannot be refunded now; null when it can. */
export function refundBlockOf(
  payment: Pick<PaymentRecord, 'refundable' | 'disputeHeld'>,
): 'disputed' | 'nothing_left' | null {
  if (payment.disputeHeld) return 'disputed';
  return payment.refundable <= 0 ? 'nothing_left' : null;
}

export type PaymentBadge =
  | 'refunded'
  | 'partly_refunded'
  | 'refund_pending'
  | 'dispute_open'
  | 'dispute_won'
  | 'dispute_lost';

/** What the head of a payment says about it, at most one about refunds and one about disputes. */
export function paymentBadgesOf(
  payment: Pick<PaymentRecord, 'gross' | 'refunds' | 'disputes'>,
): readonly PaymentBadge[] {
  const badges: PaymentBadge[] = [];
  const back = payment.refunds
    .filter((refund) => refund.status === 'succeeded')
    .reduce((total, refund) => total + refund.amount, 0);
  if (back >= payment.gross && back > 0) badges.push('refunded');
  else if (back > 0) badges.push('partly_refunded');
  else if (payment.refunds.some((refund) => refund.status === 'pending')) {
    badges.push('refund_pending');
  }
  // The newest dispute speaks; an older one is in the list below.
  const dispute = [...payment.disputes].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  )[0];
  if (dispute !== undefined) {
    if (dispute.outcome === null) badges.push('dispute_open');
    else if (dispute.outcome === 'won') badges.push('dispute_won');
    else if (dispute.outcome === 'lost') badges.push('dispute_lost');
  }
  return badges;
}

/** Newest first, as the lists of a payment show them. */
export function newestFirst<T extends { readonly id: string; readonly createdAt: string }>(
  rows: readonly T[],
): readonly T[] {
  return [...rows].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id),
  );
}

export function refundPath(payment: Pick<PaymentRecord, 'creatorId' | 'paymentId'>): string {
  return `/v1/admin/creators/${encodeURIComponent(payment.creatorId)}/payments/${encodeURIComponent(
    payment.paymentId,
  )}/refunds`;
}

export type RefundConsequence =
  | 'purchase_ends'
  | 'access_stays'
  | 'money_only'
  | 'message_money'
  | 'membership_may_end'
  | 'membership_stays';

/**
 * What the refund will do to access, as the dialog says it (F-67): a full
 * refund ends a purchase, and the membership if it paid the period that runs
 * now; a part, a tip or an older period only move money. A refund is full
 * when it takes all that is still open.
 */
export function refundConsequenceOf(kind: PaymentKind, full: boolean): RefundConsequence {
  if (kind === 'tip') return 'money_only';
  // A paid message opens nothing; unanswered, it goes back whole or not at
  // all (F-73), which the server checks. An attachment is a purchase.
  if (kind === 'message') return 'message_money';
  if (kind === 'membership') return full ? 'membership_may_end' : 'membership_stays';
  return full ? 'purchase_ends' : 'access_stays';
}
