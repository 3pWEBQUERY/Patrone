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
  FaqEntry: 'creatorId',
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
  PostComment: 'creatorId',
  PostHeart: 'creatorId',
  Follow: 'creatorId',
  PostDefaults: 'creatorId',
  PostDefaultTier: 'creatorId',
  PriceTemplate: 'creatorId',
  PriceTemplateAmount: 'creatorId',
  PostTag: 'creatorId',
  Collection: 'creatorId',
  CollectionPost: 'creatorId',
  PostMailing: 'creatorId',
  PostMailingRecipient: 'creatorId',
  Broadcast: 'creatorId',
  BroadcastRecipient: 'creatorId',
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
  SubscriptionGift: 'creatorId',
  SubscriptionCancellation: 'creatorId',
  MembershipSettings: 'creatorId',
  PromoCode: 'creatorId',
  ProviderPrice: 'creatorId',
  PaymentRecovery: 'creatorId',
  Refund: 'creatorId',
  Dispute: 'creatorId',
  ShareRecovery: 'creatorId',
  TransferOffset: 'creatorId',
  PageClosure: 'creatorId',
  PageClosureMember: 'creatorId',
  TierClosure: 'creatorId',
  TierClosureMember: 'creatorId',
  PayoutSetupLink: 'creatorId',
  AnalyticsDay: 'creatorId',
  PostViewDay: 'creatorId',
  ShortLink: 'creatorId',
  ShortLinkClickDay: 'creatorId',
  PageVisitDay: 'creatorId',
  SaleOrigin: 'creatorId',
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
  Forum: 'creatorId',
  ForumTopic: 'creatorId',
  ForumTopicMedia: 'creatorId',
  ForumPollOption: 'creatorId',
  ForumPollVote: 'creatorId',
  ForumReply: 'creatorId',
  ForumTopicVote: 'creatorId',
  ForumReplyVote: 'creatorId',
  ForumSettings: 'creatorId',
  ForumMute: 'creatorId',
  ForumTopicFollow: 'creatorId',
  ForumTopicSave: 'creatorId',
  ForumMention: 'creatorId',
  BellItem: 'creatorId',
  PostNotice: 'creatorId',
  ForumLabel: 'creatorId',
  ForumReport: 'creatorId',
  ChatChannel: 'creatorId',
  ChatMessage: 'creatorId',
  ChatRead: 'creatorId',
  ChatReaction: 'creatorId',
  ChatMention: 'creatorId',
  ChatMessageMedia: 'creatorId',
  ChatReport: 'creatorId',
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
  'faqEntry',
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
  'postComment',
  'postHeart',
  'follow',
  'postDefaults',
  'postDefaultTier',
  'priceTemplate',
  'priceTemplateAmount',
  'postTag',
  'collection',
  'collectionPost',
  'postMailing',
  'postMailingRecipient',
  'broadcast',
  'broadcastRecipient',
  'forum',
  'forumTopic',
  'forumTopicMedia',
  'forumPollOption',
  'forumPollVote',
  'forumReply',
  'forumTopicVote',
  'forumReplyVote',
  'forumSettings',
  'forumMute',
  'forumTopicFollow',
  'forumTopicSave',
  'forumMention',
  'bellItem',
  'postNotice',
  'forumLabel',
  'forumReport',
  'chatChannel',
  'chatMessage',
  'chatRead',
  'chatReaction',
  'chatMention',
  'chatMessageMedia',
  'chatReport',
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
  'subscriptionGift',
  'subscriptionCancellation',
  'membershipSettings',
  'promoCode',
  'providerPrice',
  'paymentRecovery',
  'refund',
  'dispute',
  'shareRecovery',
  'transferOffset',
  'pageClosure',
  'pageClosureMember',
  'tierClosure',
  'tierClosureMember',
  'payoutSetupLink',
  'analyticsDay',
  'postViewDay',
  'shortLink',
  'shortLinkClickDay',
  'pageVisitDay',
  'saleOrigin',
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
  PostComment: 'creator',
  PostHeart: 'creator',
  PostDefaults: 'creator',
  PostDefaultTier: 'defaults',
  PriceTemplate: 'creator',
  PriceTemplateAmount: 'creator',
  PostTag: 'creator',
  Collection: 'creator',
  CollectionPost: 'creator',
  PostMailing: 'creator',
  PostMailingRecipient: 'creator',
  Broadcast: 'creator',
  BroadcastRecipient: 'creator',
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
  SubscriptionGift: 'creator',
  SubscriptionCancellation: 'creator',
  MembershipSettings: 'creator',
  PromoCode: 'creator',
  ProviderPrice: 'price',
  PaymentRecovery: 'creator',
  Refund: 'payment',
  Dispute: 'payment',
  ShareRecovery: 'payment',
  TransferOffset: 'transfer',
  PageClosure: 'creator',
  PageClosureMember: 'creator',
  TierClosure: 'creator',
  TierClosureMember: 'creator',
  PayoutSetupLink: 'creator',
  AnalyticsDay: 'creator',
  PostViewDay: 'creator',
  ShortLink: 'creator',
  ShortLinkClickDay: 'creator',
  PageVisitDay: 'creator',
  SaleOrigin: 'creator',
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
  Forum: 'creator',
  ForumTopic: 'creator',
  ForumTopicMedia: 'creator',
  ForumPollOption: 'creator',
  ForumPollVote: 'creator',
  ForumReply: 'creator',
  ForumTopicVote: 'creator',
  ForumReplyVote: 'creator',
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

/**
 * The creator tables of a bound client. Each delegate is restricted when it
 * is first used and then kept: a request uses a few of the tables, and
 * restricting all of them for every binding cost about a tenth of the API's
 * time under load (section 28, part 4).
 */
function pickDelegates(client: Pick<BoundClient, TenantDelegate>): TenantModels {
  const restricted = new Map<TenantDelegate, unknown>();
  const models = {};
  for (const name of TENANT_DELEGATES) {
    Object.defineProperty(models, name, {
      enumerable: true,
      get: () => {
        let delegate = restricted.get(name);
        if (delegate === undefined) {
          delegate = restrict(client[name]);
          restricted.set(name, delegate);
        }
        return delegate;
      },
    });
  }
  return models as TenantModels;
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** Binds the client to one creator. Throws for anything but a UUID. */
export function createTenantDb(base: PrismaClient, creatorId: string): TenantDb {
  if (!isUuid(creatorId)) throw new TenantScopeError('A creator context needs a creator id');
  const bound = bind(base, creatorId);
  const tenant = pickDelegates(bound);
  Object.defineProperties(tenant, {
    creatorId: { value: creatorId, enumerable: true },
    transaction: {
      value: <T>(work: (tx: TenantModels) => Promise<T>) =>
        bound.$transaction((tx) => work(pickDelegates(tx))),
      enumerable: true,
    },
  });
  return Object.freeze(tenant) as TenantDb;
}
