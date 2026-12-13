import type { PrismaClient } from './generated/prisma/client.js';
import { TenantScopeError } from './errors.js';

/**
 * Creator data is only reachable through a client bound to one creator
 * (CLAUDE.md, rule 4). The binding adds `creator_id = <creator>` to every
 * query on a creator table and refuses queries and writes that name another
 * creator. Tables without creator data (users, audit log, feature flags) are
 * not part of this client at all.
 *
 * Relations between creator tables use composite foreign keys that include
 * `creator_id`, so related rows always belong to the same creator.
 */

/** Model → field that holds the creator id. */
const SCOPE_FIELD = {
  Creator: 'id',
  CreatorMember: 'creatorId',
  Entitlement: 'creatorId',
  LedgerTransaction: 'creatorId',
  LedgerEntry: 'creatorId',
  Media: 'creatorId',
  Page: 'creatorId',
  PageSection: 'creatorId',
  Theme: 'creatorId',
  CreatorOnboarding: 'creatorId',
  GuardianConsent: 'creatorId',
  Tier: 'creatorId',
  Price: 'creatorId',
  TipSettings: 'creatorId',
  Product: 'creatorId',
  ProductFile: 'creatorId',
  LicenseKey: 'creatorId',
  Post: 'creatorId',
  PostAccessRule: 'creatorId',
  PostAccessRuleTier: 'creatorId',
  PostMedia: 'creatorId',
  PollOption: 'creatorId',
  PollVote: 'creatorId',
  PostDefaults: 'creatorId',
  PostDefaultTier: 'creatorId',
  PriceTemplate: 'creatorId',
  PriceTemplateAmount: 'creatorId',
  PostTag: 'creatorId',
  Collection: 'creatorId',
  CollectionPost: 'creatorId',
  PostMailing: 'creatorId',
  PostMailingRecipient: 'creatorId',
  NotificationPref: 'creatorId',
  MemberNote: 'creatorId',
  PlaybackPosition: 'creatorId',
  PayoutAccount: 'creatorId',
  Transfer: 'creatorId',
  Payout: 'creatorId',
  Order: 'creatorId',
  Subscription: 'creatorId',
  SubscriptionPayment: 'creatorId',
  SubscriptionPause: 'creatorId',
  SubscriptionCancellation: 'creatorId',
  MembershipSettings: 'creatorId',
  ProviderPrice: 'creatorId',
  PaymentRecovery: 'creatorId',
  Refund: 'creatorId',
  Dispute: 'creatorId',
  ShareRecovery: 'creatorId',
  TransferOffset: 'creatorId',
  PageClosure: 'creatorId',
  PageClosureMember: 'creatorId',
  AnalyticsDay: 'creatorId',
  AnalyticsProgress: 'creatorId',
  MonthlyStatement: 'creatorId',
  InboxSettings: 'creatorId',
  Conversation: 'creatorId',
  Message: 'creatorId',
  MessageAttachment: 'creatorId',
  ReplyTemplate: 'creatorId',
  InboxBlock: 'creatorId',
  StreamAlertSettings: 'creatorId',
  StreamAlert: 'creatorId',
  FraudWarning: 'creatorId',
} as const satisfies Record<string, string>;

type ScopedModel = keyof typeof SCOPE_FIELD;

/** Delegates on the scoped client, in the client's own spelling. */
export const TENANT_DELEGATES = [
  'creator',
  'creatorMember',
  'entitlement',
  'ledgerTransaction',
  'ledgerEntry',
  'media',
  'page',
  'pageSection',
  'theme',
  'creatorOnboarding',
  'guardianConsent',
  'tier',
  'price',
  'tipSettings',
  'product',
  'productFile',
  'licenseKey',
  'post',
  'postAccessRule',
  'postAccessRuleTier',
  'postMedia',
  'pollOption',
  'pollVote',
  'postDefaults',
  'postDefaultTier',
  'priceTemplate',
  'priceTemplateAmount',
  'postTag',
  'collection',
  'collectionPost',
  'postMailing',
  'postMailingRecipient',
  'notificationPref',
  'memberNote',
  'playbackPosition',
  'payoutAccount',
  'transfer',
  'payout',
  'order',
  'subscription',
  'subscriptionPayment',
  'subscriptionPause',
  'subscriptionCancellation',
  'membershipSettings',
  'providerPrice',
  'paymentRecovery',
  'refund',
  'dispute',
  'shareRecovery',
  'transferOffset',
  'pageClosure',
  'pageClosureMember',
  'analyticsDay',
  'analyticsProgress',
  'monthlyStatement',
  'inboxSettings',
  'conversation',
  'message',
  'messageAttachment',
  'replyTemplate',
  'inboxBlock',
  'streamAlertSettings',
  'streamAlert',
  'fraudWarning',
] as const;

/** Name of the relation field that points to the creator, per model. */
const CREATOR_RELATION: Partial<Record<ScopedModel, string>> = {
  CreatorMember: 'creator',
  Entitlement: 'creator',
  LedgerTransaction: 'creator',
  LedgerEntry: 'transaction',
  Media: 'creator',
  Page: 'creator',
  PageSection: 'page',
  Theme: 'creator',
  CreatorOnboarding: 'creator',
  GuardianConsent: 'creator',
  Tier: 'creator',
  Price: 'creator',
  TipSettings: 'creator',
  Product: 'creator',
  ProductFile: 'creator',
  LicenseKey: 'creator',
  Post: 'creator',
  PostAccessRule: 'creator',
  PostAccessRuleTier: 'creator',
  PostMedia: 'creator',
  PollOption: 'creator',
  PollVote: 'creator',
  PostDefaults: 'creator',
  PostDefaultTier: 'defaults',
  PriceTemplate: 'creator',
  PriceTemplateAmount: 'creator',
  PostTag: 'creator',
  Collection: 'creator',
  CollectionPost: 'creator',
  PostMailing: 'creator',
  PostMailingRecipient: 'creator',
  NotificationPref: 'creator',
  MemberNote: 'creator',
  PlaybackPosition: 'creator',
  PayoutAccount: 'creator',
  Transfer: 'payment',
  Payout: 'creator',
  Order: 'creator',
  Subscription: 'creator',
  SubscriptionPayment: 'creator',
  SubscriptionPause: 'creator',
  SubscriptionCancellation: 'creator',
  MembershipSettings: 'creator',
  ProviderPrice: 'price',
  PaymentRecovery: 'creator',
  Refund: 'payment',
  Dispute: 'payment',
  ShareRecovery: 'payment',
  TransferOffset: 'transfer',
  PageClosure: 'creator',
  PageClosureMember: 'creator',
  AnalyticsDay: 'creator',
  AnalyticsProgress: 'creator',
  MonthlyStatement: 'creator',
  InboxSettings: 'creator',
  Conversation: 'creator',
  Message: 'creator',
  MessageAttachment: 'creator',
  ReplyTemplate: 'creator',
  InboxBlock: 'creator',
  StreamAlertSettings: 'creator',
  StreamAlert: 'creator',
  FraudWarning: 'creator',
};

/**
 * Tables with a trash (src/trash.ts). Their deleted rows stay out of every
 * query that does not name `deletedAt` itself: only the trash view asks for
 * them, with a filter such as `deletedAt: { not: null }`.
 */
export const SOFT_DELETE_MODELS: ReadonlySet<ScopedModel> = new Set([
  'Media',
  'Tier',
  'Product',
  'Post',
  'Collection',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Args = Record<string, unknown>;

function isRecord(value: unknown): value is Args {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Throws if a filter names a creator other than the bound one. */
function assertWhere(where: unknown, field: string, creatorId: string, model: string): void {
  if (!isRecord(where)) return;
  for (const [key, value] of Object.entries(where)) {
    if (key === field && value !== creatorId) {
      throw new TenantScopeError(`${model}: filter on ${field} must equal the bound creator`);
    }
    // Compound unique keys such as creatorId_userId: { creatorId, userId }.
    if (key.includes('_') && isRecord(value) && field in value && value[field] !== creatorId) {
      throw new TenantScopeError(`${model}: ${key}.${field} must equal the bound creator`);
    }
  }
}

function scopeWhere(where: unknown, field: string, creatorId: string, model: ScopedModel): Args {
  assertWhere(where, field, creatorId, model);
  const scoped: Args = { ...(isRecord(where) ? where : {}), [field]: creatorId };
  if (SOFT_DELETE_MODELS.has(model) && !('deletedAt' in scoped)) scoped.deletedAt = null;
  return scoped;
}

/** Checks write data; on create, fills in the creator. */
function scopeData(
  data: unknown,
  model: ScopedModel,
  creatorId: string,
  mode: 'create' | 'update',
): Args {
  if (!isRecord(data)) throw new TenantScopeError(`${model}: data must be an object`);
  const field = SCOPE_FIELD[model];
  const relation = CREATOR_RELATION[model];
  if (relation !== undefined && relation in data) {
    throw new TenantScopeError(`${model}: set ${field} instead of the ${relation} relation`);
  }
  const value = data[field];
  if (value !== undefined && value !== creatorId) {
    throw new TenantScopeError(`${model}: ${field} must equal the bound creator`);
  }
  if (mode === 'create' && model !== 'Creator') return { ...data, [field]: creatorId };
  return data;
}

/** Exported for tests only. */
export function scopeArgs(
  model: ScopedModel,
  operation: string,
  args: Args,
  creatorId: string,
): Args {
  const field = SCOPE_FIELD[model];
  switch (operation) {
    case 'findUnique':
    case 'findUniqueOrThrow':
    case 'findFirst':
    case 'findFirstOrThrow':
    case 'findMany':
    case 'count':
    case 'aggregate':
    case 'groupBy':
    case 'delete':
    case 'deleteMany':
      return { ...args, where: scopeWhere(args.where, field, creatorId, model) };
    case 'update':
    case 'updateMany':
    case 'updateManyAndReturn':
      return {
        ...args,
        where: scopeWhere(args.where, field, creatorId, model),
        data: scopeData(args.data, model, creatorId, 'update'),
      };
    case 'create':
      if (model === 'Creator') {
        throw new TenantScopeError('A creator cannot be created inside a creator context');
      }
      return { ...args, data: scopeData(args.data, model, creatorId, 'create') };
    case 'createMany':
    case 'createManyAndReturn': {
      if (model === 'Creator') {
        throw new TenantScopeError('A creator cannot be created inside a creator context');
      }
      const rows = Array.isArray(args.data) ? args.data : [args.data];
      return { ...args, data: rows.map((row) => scopeData(row, model, creatorId, 'create')) };
    }
    case 'upsert':
      if (model === 'Creator') {
        throw new TenantScopeError('A creator cannot be created inside a creator context');
      }
      return {
        ...args,
        where: scopeWhere(args.where, field, creatorId, model),
        create: scopeData(args.create, model, creatorId, 'create'),
        update: scopeData(args.update, model, creatorId, 'update'),
      };
    default:
      throw new TenantScopeError(`${model}.${operation} is not available in a creator context`);
  }
}

function bind(base: PrismaClient, creatorId: string) {
  return base.$extends({
    name: 'aera-tenant',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!(model in SCOPE_FIELD)) {
            throw new TenantScopeError(`${model} is not available in a creator context`);
          }
          return query(scopeArgs(model as ScopedModel, operation, args as Args, creatorId));
        },
      },
    },
  });
}

type BoundClient = ReturnType<typeof bind>;
type TenantDelegate = (typeof TENANT_DELEGATES)[number];

/** The query methods a bound delegate offers; internals such as `$parent` stay hidden. */
const OPERATIONS = [
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
] as const;
type Operation = (typeof OPERATIONS)[number];

type Restricted<D> = Pick<D, Extract<keyof D, Operation>>;

/** The creator tables, filtered to one creator. */
export type TenantModels = { [K in TenantDelegate]: Restricted<BoundClient[K]> };

export interface TenantDb extends TenantModels {
  readonly creatorId: string;
  /** Runs `work` in one database transaction, still bound to the creator. */
  transaction<T>(work: (tx: TenantModels) => Promise<T>): Promise<T>;
}

/**
 * Copies only the query methods. The delegates of an extended client also
 * carry `$parent`, the unbound client; handing that out would open a way
 * around the binding.
 */
function restrict<D extends object>(delegate: D): Restricted<D> {
  const methods: Record<string, unknown> = {};
  for (const operation of OPERATIONS) {
    const method = (delegate as Record<string, unknown>)[operation];
    if (typeof method === 'function') methods[operation] = method.bind(delegate);
  }
  return Object.freeze(methods) as Restricted<D>;
}

function pickDelegates(client: Pick<BoundClient, TenantDelegate>): TenantModels {
  return {
    creator: restrict(client.creator),
    creatorMember: restrict(client.creatorMember),
    entitlement: restrict(client.entitlement),
    ledgerTransaction: restrict(client.ledgerTransaction),
    ledgerEntry: restrict(client.ledgerEntry),
    media: restrict(client.media),
    page: restrict(client.page),
    pageSection: restrict(client.pageSection),
    theme: restrict(client.theme),
    creatorOnboarding: restrict(client.creatorOnboarding),
    guardianConsent: restrict(client.guardianConsent),
    tier: restrict(client.tier),
    price: restrict(client.price),
    tipSettings: restrict(client.tipSettings),
    product: restrict(client.product),
    productFile: restrict(client.productFile),
    licenseKey: restrict(client.licenseKey),
    post: restrict(client.post),
    postAccessRule: restrict(client.postAccessRule),
    postAccessRuleTier: restrict(client.postAccessRuleTier),
    postMedia: restrict(client.postMedia),
    pollOption: restrict(client.pollOption),
    pollVote: restrict(client.pollVote),
    postDefaults: restrict(client.postDefaults),
    postDefaultTier: restrict(client.postDefaultTier),
    priceTemplate: restrict(client.priceTemplate),
    priceTemplateAmount: restrict(client.priceTemplateAmount),
    postTag: restrict(client.postTag),
    collection: restrict(client.collection),
    collectionPost: restrict(client.collectionPost),
    postMailing: restrict(client.postMailing),
    postMailingRecipient: restrict(client.postMailingRecipient),
    notificationPref: restrict(client.notificationPref),
    memberNote: restrict(client.memberNote),
    playbackPosition: restrict(client.playbackPosition),
    payoutAccount: restrict(client.payoutAccount),
    transfer: restrict(client.transfer),
    payout: restrict(client.payout),
    order: restrict(client.order),
    subscription: restrict(client.subscription),
    subscriptionPayment: restrict(client.subscriptionPayment),
    subscriptionPause: restrict(client.subscriptionPause),
    subscriptionCancellation: restrict(client.subscriptionCancellation),
    membershipSettings: restrict(client.membershipSettings),
    providerPrice: restrict(client.providerPrice),
    paymentRecovery: restrict(client.paymentRecovery),
    refund: restrict(client.refund),
    dispute: restrict(client.dispute),
    shareRecovery: restrict(client.shareRecovery),
    transferOffset: restrict(client.transferOffset),
    pageClosure: restrict(client.pageClosure),
    pageClosureMember: restrict(client.pageClosureMember),
    analyticsDay: restrict(client.analyticsDay),
    analyticsProgress: restrict(client.analyticsProgress),
    monthlyStatement: restrict(client.monthlyStatement),
    inboxSettings: restrict(client.inboxSettings),
    conversation: restrict(client.conversation),
    message: restrict(client.message),
    messageAttachment: restrict(client.messageAttachment),
    replyTemplate: restrict(client.replyTemplate),
    inboxBlock: restrict(client.inboxBlock),
    streamAlertSettings: restrict(client.streamAlertSettings),
    streamAlert: restrict(client.streamAlert),
    fraudWarning: restrict(client.fraudWarning),
  };
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** Binds the client to one creator. Throws for anything but a UUID. */
export function createTenantDb(base: PrismaClient, creatorId: string): TenantDb {
  if (!isUuid(creatorId)) throw new TenantScopeError('A creator context needs a creator id');
  const bound = bind(base, creatorId);
  return Object.freeze({
    creatorId,
    ...pickDelegates(bound),
    transaction: <T>(work: (tx: TenantModels) => Promise<T>) =>
      bound.$transaction((tx) => work(pickDelegates(tx))),
  });
}
