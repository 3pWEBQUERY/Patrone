import {
  DECISION_MAX_LENGTH,
  DEFAULT_PLATFORM_METRICS_PERIOD,
  isCurrencyCode,
  minorUnits,
  money,
  PLATFORM_METRICS_PERIODS,
  PLATFORM_SWITCHES,
  REFUND_REASON_MAX_LENGTH,
  SYSTEM_MESSAGE_MAX_LENGTH as SYSTEM_MESSAGE_LIMIT,
  toDecimalString,
  type AppealOutcome,
  type ReportReason,
} from '@aera/domain';
import type { IconName } from '@aera/ui';
import type { CreatorPlan } from '../page/model';
import type { PayoutAccountView, TransferWait } from '../page/payouts';
import type { ConvertedView } from '../studio/income';

/**
 * The admin area as the web shows it (apps/api/src/routes/admin.ts): the
 * views the API answers with, the areas each platform role reaches, and the
 * small rules of its lists. Who may do what is decided by the server; here
 * it is only shown.
 */

export type PlatformRole = 'admin' | 'moderator';

export type ContentType =
  | 'page'
  | 'post'
  | 'product'
  | 'message'
  | 'comment'
  | 'forum_topic'
  | 'forum_reply'
  | 'channel_message';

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
  /** The reason a person named (F-49, point 1); null for copyright and spot checks. */
  readonly reason: ReportReason | null;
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
    }
  | {
      readonly type: 'comment';
      /** Written by a fan, or by the page's team under its name (F-46). */
      readonly author: 'fan' | 'creator';
      /** Null once deleted, also with the account of its author. */
      readonly body: string | null;
      readonly createdAt: string;
      /** The post it stands under. */
      readonly postId: string;
      readonly postTitle: string;
      /** An answer: the comment it answers. */
      readonly parentId: string | null;
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      /** A topic in the page's forum (F-95). */
      readonly type: 'forum_topic';
      readonly author: 'fan' | 'creator';
      /** Null once deleted, also with the account of its author. */
      readonly title: string | null;
      readonly body: string | null;
      readonly linkUrl: string | null;
      readonly pollOptions: readonly string[];
      readonly createdAt: string;
      /** The area it stands in. */
      readonly forumName: string;
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      /** An answer in the page's forum (F-95). */
      readonly type: 'forum_reply';
      readonly author: 'fan' | 'creator';
      readonly body: string | null;
      readonly createdAt: string;
      readonly topicId: string;
      /** Null once the topic is deleted. */
      readonly topicTitle: string | null;
      readonly parentId: string | null;
      readonly files: readonly ReviewFile[];
      readonly lockedAt: string | null;
    }
  | {
      /** A message in one of the page's channels (F-98). */
      readonly type: 'channel_message';
      readonly author: 'fan' | 'creator';
      /** Null once deleted, also with the account of its author. */
      readonly body: string | null;
      readonly createdAt: string;
      readonly channelName: string;
      /** The message whose thread it answers; null in the channel itself. */
      readonly parentId: string | null;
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
  readonly factors: {
    readonly passkeys: number;
    readonly totp: boolean;
    /** Recovery codes still usable (F-34). */
    readonly recoveryCodesLeft: number;
  };
  readonly providers: readonly ('apple' | 'google')[];
  /** F-37: fixed once a page's payout is set up; support can allow one change. */
  readonly birthDate: {
    /** YYYY-MM-DD as given in the onboarding. */
    readonly date: string | null;
    readonly fixed: boolean;
    readonly unlocked: boolean;
  };
  readonly creators: readonly {
    readonly creatorId: string;
    readonly role: string;
    readonly slug: string;
    readonly pageName: string | null;
    readonly publishedAt: string | null;
    readonly lockedAt: string | null;
    /** The plan (F-12); in stage 1 only an admin sets it. */
    readonly plan: CreatorPlan;
    /** A-1: the payout account and the holder's identity check at Stripe. */
    readonly payout: {
      readonly account: PayoutAccountView | null;
      /** The own account at 18, while payouts still go to the guardian. */
      readonly candidate: PayoutAccountView | null;
    };
    /** Section 27: why the transfers of the page wait, if they do. */
    readonly control: PayoutControlView;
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

// ── Payouts: review, holds, overview and figures (section 27, F-75) ──────

export type TransferWaitReason = TransferWait;

/** An amount in the minor units of its currency. */
export interface MoneyView {
  readonly amount: number;
  readonly currency: string;
}

export interface PayoutHoldView {
  readonly id: string;
  readonly reason: string;
  readonly createdAt: string;
  /** Null once the admin's account is deleted (F-15). */
  readonly heldBy: Person | null;
  readonly releasedAt: string | null;
  readonly releaseReason: string | null;
  readonly releasedBy: Person | null;
}

/** Why the transfers of a page wait (apps/api/src/payout-control.ts). */
export interface PayoutControlView {
  /** When staff released the page; null while its review is open. */
  readonly reviewedAt: string | null;
  /** Every reason the transfers wait now; empty when they may go. */
  readonly waits: readonly TransferWaitReason[];
  readonly pageLocked: boolean;
  readonly ownerLocked: boolean;
  readonly hold: PayoutHoldView | null;
  /** The latest holds, open or released, the latest first. */
  readonly holds: readonly PayoutHoldView[];
  /** The creator's share Aera holds for the page, per currency. */
  readonly held: readonly MoneyView[];
}

/** GET /v1/admin/payout-reviews */
export interface PayoutReviewItem {
  readonly creatorId: string;
  readonly slug: string;
  readonly pageName: string | null;
  readonly firstPaymentAt: string;
  readonly payments: number;
  /** When the first waiting transfer falls due; null while none waits. */
  readonly deadline: string | null;
  readonly overdue: boolean;
}

export interface ListPage<T> {
  readonly items: readonly T[];
  readonly total: number;
}

/** GET /v1/admin/payout-reviews/:creatorId */
export interface PageReview {
  readonly creatorId: string;
  readonly slug: string;
  readonly page: {
    readonly name: string;
    readonly tagline: string;
    readonly about: string;
    readonly publishedAt: string | null;
  } | null;
  readonly lockedAt: string | null;
  readonly posts: readonly {
    readonly id: string;
    readonly title: string;
    readonly kind: string;
    readonly status: string;
    readonly publishedAt: string | null;
    readonly lockedAt: string | null;
  }[];
  readonly products: readonly {
    readonly id: string;
    readonly name: string;
    readonly lockedAt: string | null;
  }[];
  readonly payments: {
    readonly count: number;
    readonly firstAt: string | null;
    readonly paid: readonly MoneyView[];
  };
  readonly deadline: string | null;
  readonly payout: AccountView['creators'][number]['payout'];
  readonly control: PayoutControlView;
}

/** Who was told of a hold or its release by e-mail. */
export interface PayoutNotified {
  readonly owner: boolean;
  readonly guardian: boolean;
}

/** POST /v1/admin/payouts/:creatorId/hold and …/release */
export interface PayoutDecisionResult {
  readonly control: PayoutControlView;
  readonly notified: PayoutNotified;
}

interface PaymentRef {
  readonly creatorId: string;
  readonly slug: string;
  readonly pageName: string | null;
  readonly paymentId: string;
  /** Leads to the payment in «Zahlung finden»; null for a payment without one. */
  readonly receiptNumber: string | null;
}

/** GET /v1/admin/payments/disputes */
export interface DisputeItem extends PaymentRef {
  readonly id: string;
  readonly amount: MoneyView;
  readonly reason: string;
  readonly providerStatus: string;
  readonly evidenceDueBy: string | null;
  readonly outcome: 'won' | 'lost' | 'closed' | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
}

/** GET /v1/admin/payments/refunds */
export interface RefundItem extends PaymentRef {
  readonly id: string;
  readonly amount: MoneyView;
  readonly origin: RefundView['origin'];
  readonly status: RefundStatus;
  readonly requestedAt: string;
  readonly succeededAt: string | null;
}

/** GET /v1/admin/payments/fraud-warnings */
export interface FraudWarningItem extends PaymentRef {
  readonly id: string;
  readonly fraudType: string;
  /** A full refund can still prevent a dispute; Aera does not refund by itself. */
  readonly actionable: boolean;
  readonly warnedAt: string;
  readonly amount: MoneyView;
  readonly refunded: MoneyView;
}

/** GET /v1/admin/payments/held */
export interface HeldItem {
  readonly creatorId: string;
  readonly slug: string;
  readonly pageName: string | null;
  readonly hold: { readonly reason: string; readonly createdAt: string } | null;
  readonly reviewOpen: boolean;
  readonly held: readonly MoneyView[];
}

export const METRICS_PERIODS = PLATFORM_METRICS_PERIODS;
export type MetricsPeriod = (typeof METRICS_PERIODS)[number];
export const DEFAULT_METRICS_PERIOD: MetricsPeriod = DEFAULT_PLATFORM_METRICS_PERIOD;

export interface MetricsFigures {
  readonly volume: number;
  readonly refunded: number;
  readonly disputed: number;
  readonly platformRevenue: number;
}

export type MetricsFigure = keyof MetricsFigures;
/** The figures in the order the area shows them (F-75, point 5). */
export const METRICS_FIGURES: readonly MetricsFigure[] = [
  'volume',
  'refunded',
  'disputed',
  'platformRevenue',
];

/** GET /v1/admin/metrics */
export interface MetricsView {
  readonly period: MetricsPeriod;
  /** Days in Zurich time, both ends included (YYYY-MM-DD). */
  readonly current: { readonly from: string; readonly to: string };
  readonly previous: { readonly from: string; readonly to: string };
  readonly currencies: readonly {
    readonly currency: string;
    readonly current: MetricsFigures;
    readonly previous: MetricsFigures;
  }[];
  /** All currencies in the main currency at the ECB rate of each booking's day (F-70). */
  readonly total: {
    readonly current: Record<MetricsFigure, ConvertedView>;
    readonly previous: Record<MetricsFigure, ConvertedView>;
  };
  readonly activeCreators: { readonly current: number; readonly previous: number };
  readonly publishedPages: number;
}

// ── Where each area lives ──────────────────────────────────────────────

export const ADMIN_AREAS = [
  'queue',
  'support',
  'payments',
  'metrics',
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
  metrics: 'kennzahlen',
  switches: 'schalter',
  messages: 'systemmeldungen',
  audit: 'protokoll',
};

export const ADMIN_ICONS: Record<AdminArea, IconName> = {
  queue: 'doc',
  support: 'person',
  payments: 'coin',
  metrics: 'chart',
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

/**
 * The views of «Zahlungen» (F-75, point 4): one payment by its number, and
 * the overviews across pages. Each is a path of its own, so a reload or a
 * link lands on the same one.
 */
export const PAYMENT_TABS = ['find', 'disputes', 'refunds', 'fraud', 'held'] as const;
export type PaymentTab = (typeof PAYMENT_TABS)[number];

const TAB_SLUGS: Record<PaymentTab, string> = {
  find: '',
  disputes: 'rueckbuchungen',
  refunds: 'erstattungen',
  fraud: 'betrugsverdacht',
  held: 'angehalten',
};

/** The query parameter that fills in the number of «Zahlung finden». */
export const NUMBER_PARAM = 'nummer';

/** Where a view of «Zahlungen» lives; «Zahlung finden» may come with a number to look for. */
export function paymentsPath(tab: PaymentTab, number?: string): string {
  const slug = TAB_SLUGS[tab];
  const path = slug === '' ? adminPath('payments') : `${adminPath('payments')}/${slug}`;
  if (tab !== 'find' || number === undefined) return path;
  return `${path}?${new URLSearchParams({ [NUMBER_PARAM]: number }).toString()}`;
}

/** The view of «Zahlungen» a path names; null for a path that is not one. */
export function paymentTabOfSlugs(slugs: readonly string[]): PaymentTab | null {
  if (slugs[0] !== SLUGS.payments) return null;
  if (slugs.length === 1) return 'find';
  if (slugs.length > 2) return null;
  return PAYMENT_TABS.find((tab) => TAB_SLUGS[tab] !== '' && TAB_SLUGS[tab] === slugs[1]) ?? null;
}

/**
 * The area of a path below /admin: `[]` is the queue; the views of
 * «Zahlungen» are one level deeper. An unknown or deeper path is null.
 */
export function adminAreaOfSlugs(slugs: readonly string[]): AdminArea | null {
  if (slugs.length === 0) return 'queue';
  if (paymentTabOfSlugs(slugs) !== null) return 'payments';
  if (slugs.length > 1) return null;
  return ADMIN_AREAS.find((area) => SLUGS[area] !== '' && SLUGS[area] === slugs[0]) ?? null;
}

/** A number typed into the address as the API would take it; anything else is none. */
export function documentNumberOf(value: string | readonly string[] | undefined): string {
  if (typeof value !== 'string') return '';
  const number = value.trim();
  return number.length > 0 && number.length <= DOCUMENT_NUMBER_MAX_LENGTH ? number : '';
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
  'already_reviewed',
  'already_held',
  'not_held',
  'not_rejected',
  'already_allowed',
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

/** An appeal against a lock (F-49, point 5), as the moderation sees it. */
export interface AppealItem {
  readonly id: string;
  readonly target: LockRef;
  /** The page's name, the post's title, …; null for an account or once gone. */
  readonly targetName: string | null;
  readonly creatorSlug: string | null;
  readonly pageName: string | null;
  readonly lockReason: string;
  readonly lockedAt: string;
  readonly lockedBy: { readonly id: string; readonly email: string };
  /** The lock it answers still holds. */
  readonly lockHolds: boolean;
  readonly text: string;
  readonly filedAt: string;
  readonly outcome: AppealOutcome | null;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly id: string; readonly email: string } | null;
  readonly decisionReason: string | null;
}

export interface AppealPage {
  readonly items: readonly AppealItem[];
  readonly total: number;
}

export function appealsPath(status: 'open' | 'decided', offset: number): string {
  const query = new URLSearchParams({
    status,
    offset: String(offset),
    limit: String(QUEUE_PAGE_SIZE),
  });
  return `/v1/admin/appeals?${query.toString()}`;
}

/**
 * Who may decide an appeal: anyone of the moderation but the person who
 * locked (F-49, point 5). The API checks it again.
 */
export function mayDecideAppeal(appeal: AppealItem, userId: string): boolean {
  return appeal.outcome === null && appeal.lockedBy.id !== userId;
}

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

/** The query parameter that opens the review of a page before its first payout (A-1). */
export const PAYOUT_REVIEW_PARAM = 'auszahlung';

/** Where the review of a page before its first payout opens: the queue with the page's id. */
export function payoutReviewPath(creatorId: string): string {
  return `${ADMIN_PATH}?${PAYOUT_REVIEW_PARAM}=${encodeURIComponent(creatorId)}`;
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

// ── Payouts: the rules of the lists and decisions (section 27) ───────────

/** Rows per page of the overviews and of the payout reviews. */
export const OVERVIEW_PAGE_SIZE = 50;

/** The lists across pages and where the API answers them. */
export type OverviewList =
  'reviews' | 'disputes' | 'fraudDisputes' | 'refunds' | 'fraudWarnings' | 'held';

const OVERVIEW_PATHS: Record<OverviewList, string> = {
  reviews: '/v1/admin/payout-reviews',
  disputes: '/v1/admin/payments/disputes',
  fraudDisputes: '/v1/admin/payments/disputes',
  refunds: '/v1/admin/payments/refunds',
  fraudWarnings: '/v1/admin/payments/fraud-warnings',
  held: '/v1/admin/payments/held',
};

export function overviewPath(list: OverviewList, offset: number): string {
  const query = new URLSearchParams({
    offset: String(offset),
    limit: String(OVERVIEW_PAGE_SIZE),
  });
  // «Betrugsverdacht» shows the disputes the provider names as fraud.
  if (list === 'fraudDisputes') query.set('fraudulent', 'true');
  return `${OVERVIEW_PATHS[list]}?${query.toString()}`;
}

/** Adds the next page to a list; a row that moved while paging shows once. */
export function withMoreOf<T>(
  rows: readonly T[],
  more: readonly T[],
  keyOf: (row: T) => string,
): T[] {
  const seen = new Set(rows.map(keyOf));
  return [...rows, ...more.filter((row) => !seen.has(keyOf(row)))];
}

export function payoutReviewApiPath(creatorId: string): string {
  return `/v1/admin/payout-reviews/${encodeURIComponent(creatorId)}`;
}

/** A page's payout state, as the support view reloads it after a decision. */
export function payoutControlPath(creatorId: string): string {
  return `/v1/admin/payouts/${encodeURIComponent(creatorId)}`;
}

export type PayoutDecision = 'release_review' | 'hold' | 'release_hold';

/**
 * What staff may decide on a page's payouts (F-75, points 1 and 2): the
 * moderation releases a page after its review; only the admin holds and
 * releases payouts. The server checks it again.
 */
export function payoutDecisionsFor(
  role: PlatformRole,
  control: Pick<PayoutControlView, 'reviewedAt' | 'hold'>,
): readonly PayoutDecision[] {
  const decisions: PayoutDecision[] = [];
  if (control.reviewedAt === null) decisions.push('release_review');
  if (role === 'admin') decisions.push(control.hold === null ? 'hold' : 'release_hold');
  return decisions;
}

export function payoutDecisionPath(decision: PayoutDecision, creatorId: string): string {
  const id = encodeURIComponent(creatorId);
  if (decision === 'release_review') return `/v1/admin/payout-reviews/${id}/release`;
  return `/v1/admin/payouts/${id}/${decision === 'hold' ? 'hold' : 'release'}`;
}

/** Who got the e-mail about a hold or its release, as the confirmation says it. */
export function notifiedOf(notified: PayoutNotified): 'both' | 'owner' | 'guardian' | 'none' {
  if (notified.owner && notified.guardian) return 'both';
  if (notified.owner) return 'owner';
  return notified.guardian ? 'guardian' : 'none';
}

export function metricsPath(period: MetricsPeriod): string {
  return `/v1/admin/metrics?${new URLSearchParams({ period }).toString()}`;
}

/** Currencies a sum in the main currency had to leave out, without repeats, in order. */
export function missingCurrencies(sums: readonly Pick<ConvertedView, 'missing'>[]): string[] {
  return [...new Set(sums.flatMap((sum) => sum.missing))].sort();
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
