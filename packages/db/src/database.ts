import { createPrismaClient, type ClientOptions } from './client.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { writeAudit, type AuditActor, type AuditEntry, type AuditEntryInput } from './audit.js';
import { createAccounts, type Accounts } from './accounts.js';
import { createTenantDb, type TenantDb } from './tenant.js';
import { createOnboarding, type Onboarding } from './onboarding.js';
import { createPages, type Pages } from './pages.js';
import { createExchangeRateStore, type ExchangeRateStore } from './offers.js';
import { createPostSearch, type PostSearchIndex } from './search.js';
import { createForumSearch, type ForumSearchIndex } from './forum-search.js';
import { createMentionables, type Mentionables } from './forum-mentions.js';
import { createBell, type Bell } from './bell.js';
import { createForumMailPages, type ForumMailPages } from './forum-mail.js';
import { createFans, type Fans } from './fans.js';
import {
  createBroadcastAudiences,
  createBroadcasts,
  type BroadcastAudiences,
  type Broadcasts,
} from './broadcasts.js';
import { createMembers, type Members } from './members.js';
import { createMailDirectory, type MailDirectory } from './mailings.js';
import { createModeration, type Moderation } from './moderation.js';
import { createPlayback, type Playback } from './playback.js';
import { createDataExports, type DataExports } from './exports.js';
import { createPrivacy, type Privacy } from './privacy.js';
import { createAccountDeletion, type AccountDeletion } from './deletion.js';
import { createPayments, type Payments } from './payments.js';
import { createOrders, type Orders } from './orders.js';
import { createMemberships, type Memberships } from './subscriptions.js';
import { createRecoveries, type Recoveries } from './recoveries.js';
import { createReversals, type Reversals } from './reversals.js';
import { createIncome, type Income } from './income.js';
import { createPostViews, type PostViews } from './post-views.js';
import { createOrigins, type Origins } from './origins.js';
import { createDiscovery, type Discovery } from './discovery.js';
import { createClosures, type Closures } from './closures.js';
import { createTierClosures, type TierClosures } from './tier-closures.js';
import { createInbox, type Inbox } from './inbox.js';
import { createStreamAlerts, type StreamAlerts } from './stream.js';
import { createPayoutControl, type PayoutControl } from './payout-control.js';
import { createPayoutSetup, type PayoutSetup } from './payout-setup.js';
import { createMonitoring, type Monitoring } from './monitoring.js';

/**
 * Why platform code needs to read or write across creators. Every use is
 * written to the audit log before the work starts, so attempts that fail are
 * recorded too.
 */
export interface PlatformAccess {
  readonly actor: AuditActor;
  /** Dotted code of what is done, e.g. `trash.purge`. */
  readonly action: string;
  readonly target: { readonly type: string; readonly id?: string };
  readonly reason: string;
  readonly creatorId?: string;
  readonly requestId?: string;
  readonly metadata?: AuditEntryInput['metadata'];
}

export interface FeatureFlagChange {
  readonly key: string;
  readonly enabled: boolean;
  readonly description: string;
  readonly actorUserId: string;
  readonly reason: string;
  readonly requestId?: string;
}

export interface FeatureFlagRow {
  readonly key: string;
  readonly enabled: boolean;
  readonly description: string;
  readonly updatedAt: Date;
}

export interface Database {
  /** Creator data of one creator, and nothing else. */
  forCreator(creatorId: string): TenantDb;
  /** Accounts and sign-in; each operation acts for one user. */
  readonly accounts: Accounts;
  /** Opening a creator, the consent link and the onboarding measurement. */
  readonly onboarding: Onboarding;
  /** Finding the creator behind the address of a page. */
  readonly pages: Pages;
  /** Reference rates for converting prices (platform data, F-10). */
  readonly exchangeRates: ExchangeRateStore;
  /** The full-text search over one creator's posts (I-5). */
  readonly search: PostSearchIndex;
  /** The search over a page's forum (F-96 point 3). */
  readonly forumSearch: ForumSearchIndex;
  /** The creators a person is a fan of; for the one access check only. */
  readonly fans: Fans;
  /** The members of a creator for the studio; for the one access check only. */
  readonly members: Members;
  /** Who a broadcast reaches (F-93 point 2); for the one access check only. */
  readonly broadcastAudience: BroadcastAudiences;
  /** Whom a page's forum may mention (F-96 point 4); for the one access check only. */
  readonly mentionables: Mentionables;
  /** The bell of one person, across all pages (F-96 point 2). */
  readonly bell: Bell;
  /** Where a person takes part in a forum, for the choice of its e-mails (F-96). */
  readonly forumMailPages: ForumMailPages;
  /** Broadcasts of the pages and «Von {Seite}» in the fans' inboxes (F-93). */
  readonly broadcasts: Broadcasts;
  /** Where to write to fans about a post (I-8); for the worker. */
  readonly mail: MailDirectory;
  /** Reports, locks, system messages and the audit log (A-2 to A-10). */
  readonly moderation: Moderation;
  /** Where a fan stopped in audio and video, across creators (F-4, F-50). */
  readonly playback: Playback;
  /** A person's exports of their own data (F-7, F-50). */
  readonly exports: DataExports;
  /** What is stored about a person, for their export (F-7, F-50). */
  readonly privacy: Privacy;
  /** Deleting an account (F-7, F-15, F-54). */
  readonly deletion: AccountDeletion;
  /** Provider events, due transfers and the reconciliation (section 18). */
  readonly payments: Payments;
  /** The order behind a checkout session and the receipt numbers (section 19). */
  readonly orders: Orders;
  /** Memberships across creators: lookups, a person's own, receipts, customers, mandates (section 20). */
  readonly memberships: Memberships;
  /** Payment recoveries that are due across creators, for the worker's sweep (section 21). */
  readonly recoveries: Recoveries;
  /** Refunds, disputes and transfer reversals across creators, for provider events and the sweep (section 22). */
  readonly reversals: Reversals;
  /** Income, insights and the daily summary of one creator at a time (section 23, F-70). */
  readonly income: Income;
  /** Views of posts by day, counters only (F-72). */
  readonly postViews: PostViews;
  readonly origins: Origins;
  /** The discovery feed, the watch list and what the feed learns with consent (F-29). */
  readonly discovery: Discovery;
  /** Pages that run out while memberships end (section 20a, F-13): start, withdraw, complete. */
  readonly closures: Closures;
  /** Paid tiers deleted while memberships of them run (F-63): start, withdraw, complete. */
  readonly tierClosures: TierClosures;
  /** A fan's own conversations and the deadlines and reminders due across creators (section 24). */
  readonly inbox: Inbox;
  /** The page behind the link of a browser source for stream alerts (section 25, F-74). */
  readonly streamAlerts: StreamAlerts;
  /** The review before the first payout, holds and why transfers wait (section 27, F-75). */
  readonly payoutControl: PayoutControl;
  /** The payout setup link of a guardian and a new account after a rejection (F-53). */
  readonly payoutSetup: PayoutSetup;
  /** What the alarms measure across creators (numbers only) and the alarms themselves (section 28, F-21). */
  readonly monitoring: Monitoring;
  /**
   * Writes one entry to the audit log, such as an export of members by the
   * creator's team (ST-6); before the work, so that failed attempts count.
   */
  audit(entry: AuditEntryInput): Promise<AuditEntry>;
  /** The one way to query without a creator filter; always audited. */
  withPlatformAccess<T>(access: PlatformAccess, work: (db: PrismaClient) => Promise<T>): Promise<T>;
  /** Platform switches (PRD A-9). */
  readonly featureFlags: {
    /** Unknown keys count as `whenMissing` (off unless given). */
    isEnabled(key: string, whenMissing?: boolean): Promise<boolean>;
    /** These switches as stored, in the order given; unknown keys are left out. */
    list(keys: readonly string[]): Promise<FeatureFlagRow[]>;
    /** Creates or changes a switch and writes the change to the audit log. */
    set(change: FeatureFlagChange): Promise<void>;
  };
  close(): Promise<void>;
}

const FLAG_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

export function createDatabase(databaseUrl: string, options: ClientOptions = {}): Database {
  return databaseFromClient(createPrismaClient(databaseUrl, options));
}

/** Wraps an existing client; used by `createDatabase` and by tests. */
export function databaseFromClient(client: PrismaClient): Database {
  const accounts = createAccounts(client);
  const onboarding = createOnboarding(client);
  return {
    forCreator: (creatorId) => createTenantDb(client, creatorId),
    accounts,
    onboarding,
    pages: createPages(client),
    exchangeRates: createExchangeRateStore(client),
    search: createPostSearch(client),
    forumSearch: createForumSearch(client),
    fans: createFans(client),
    members: createMembers(client),
    broadcastAudience: createBroadcastAudiences(client),
    mentionables: createMentionables(client),
    bell: createBell(client),
    forumMailPages: createForumMailPages(client),
    broadcasts: createBroadcasts(client),
    mail: createMailDirectory(client),
    moderation: createModeration(client),
    playback: createPlayback(client),
    exports: createDataExports(client),
    privacy: createPrivacy(client, accounts, onboarding),
    deletion: createAccountDeletion(client),
    payments: createPayments(client),
    orders: createOrders(client),
    memberships: createMemberships(client),
    recoveries: createRecoveries(client),
    reversals: createReversals(client),
    income: createIncome(client),
    postViews: createPostViews(client),
    origins: createOrigins(client),
    discovery: createDiscovery(client),
    closures: createClosures(client),
    tierClosures: createTierClosures(client),
    inbox: createInbox(client),
    streamAlerts: createStreamAlerts(client),
    payoutControl: createPayoutControl(client),
    payoutSetup: createPayoutSetup(client),
    monitoring: createMonitoring(client),
    audit: (entry) => writeAudit(client, entry),

    async withPlatformAccess(access, work) {
      await writeAudit(client, {
        actor: access.actor,
        action: access.action,
        target: access.target,
        reason: access.reason,
        ...(access.creatorId === undefined ? {} : { creatorId: access.creatorId }),
        ...(access.requestId === undefined ? {} : { requestId: access.requestId }),
        metadata: { ...(isObject(access.metadata) ? access.metadata : {}), unscoped: true },
      });
      return work(client);
    },

    featureFlags: {
      async isEnabled(key, whenMissing = false) {
        const flag = await client.featureFlag.findUnique({
          where: { key },
          select: { enabled: true },
        });
        return flag?.enabled ?? whenMissing;
      },

      async list(keys) {
        const rows = await client.featureFlag.findMany({
          where: { key: { in: [...keys] } },
          select: { key: true, enabled: true, description: true, updatedAt: true },
        });
        const byKey = new Map(rows.map((row) => [row.key, row]));
        return keys.flatMap((key) => {
          const row = byKey.get(key);
          return row === undefined ? [] : [row];
        });
      },

      async set(change) {
        if (!FLAG_KEY.test(change.key))
          throw new RangeError(`Invalid feature flag key: ${change.key}`);
        if (change.description.trim() === '') {
          throw new RangeError('A feature flag needs a description');
        }
        await client.$transaction(async (tx) => {
          const before = await tx.featureFlag.findUnique({ where: { key: change.key } });
          await tx.featureFlag.upsert({
            where: { key: change.key },
            create: {
              key: change.key,
              enabled: change.enabled,
              description: change.description,
              updatedByUserId: change.actorUserId,
            },
            update: {
              enabled: change.enabled,
              description: change.description,
              updatedByUserId: change.actorUserId,
            },
          });
          await writeAudit(tx, {
            actor: { kind: 'user', userId: change.actorUserId },
            action: 'feature_flag.set',
            target: { type: 'feature_flag', id: change.key },
            reason: change.reason,
            ...(change.requestId === undefined ? {} : { requestId: change.requestId }),
            metadata: {
              before: before ? { enabled: before.enabled, description: before.description } : null,
              after: { enabled: change.enabled, description: change.description },
            },
          });
        });
      },
    },

    close: () => client.$disconnect(),
  };
}

function isObject(value: unknown): value is Record<string, AuditEntryInput['metadata']> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
