import { DELETED_PAGE_NAME, deletedEmail } from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { forgetSignIn } from './accounts.js';
import { writeAudit } from './audit.js';
import { endEntitlementsOf } from './fans.js';
import { ownedCreatorIds, stopConsentRequests } from './onboarding.js';
import { lockPage, unpublishPage } from './pages.js';
import { isUuid } from './tenant.js';

/**
 * Deleting an account (PRD F-7, section 12 «Datenschutz»; F-15, F-54).
 *
 * In one transaction:
 * - the address becomes the placeholder `<id>@deleted.invalid`; birth date,
 *   measurement consent and staff role go (check constraint on users);
 * - sessions, passkeys, the authenticator app, Apple and Google and the
 *   sign-in links go (accounts.ts);
 * - what the person still holds ends (fans.ts); the rows stay;
 * - their settings, saved spots, watch list and the notes of a team about
 *   them go (what the feed learned from them goes with the consent, by a
 *   trigger on users),
 *   and so do the messages of their tips and an address they typed for a
 *   purchase as a guest that is still open (section 19);
 *   a finished export expires at once (the cron job removes the file);
 * - open consent links stop (onboarding.ts); given consents stay; so do
 *   open links for the guardian's payout setup (F-53, F-54 point 4);
 * - each page they own goes offline, its name, texts and pictures go, and
 *   its posts, tiers, products, collections and files go to the trash,
 *   from where the cron job removes them after the retention period.
 *
 * What stays, with the pseudonymous id: the ledger, orders, entitlements, the
 * creator row with its address (F-54 point 3), reports, the records of the
 * moderation and the audit log. Nothing here writes to the ledger.
 *
 * Money still on its way to the person's pages (a transfer due or one that
 * failed) or an export still being written stops the deletion (F-54 point
 * 1); both are checked again inside the transaction. What the payout
 * accounts still hold at Stripe the caller asks Stripe first. Running paid
 * memberships of the person's pages are a matter of the access check, also
 * asked first (F-13).
 *
 * What the deletion leaves to the payments worker (`leftovers`): the
 * person's own memberships that still renew at Stripe end there at once,
 * without a refund (F-54 point 2), and their pages' payout accounts are
 * closed at Stripe (F-54 point 1). Both follow from the deleted account
 * alone, so a run that stops is taken up by the next.
 */

export type DatabaseBlocker = 'payout_pending' | 'export_running';

/** A payout account of the person's pages that Stripe has not closed. */
export interface OpenPayoutAccount {
  readonly creatorId: string;
  readonly accountId: string;
  readonly providerAccountId: string;
}

/** What a deletion leaves for the payments worker to do at Stripe (F-54). */
export interface DeletionLeftovers {
  /** Memberships of deleted accounts that the provider may still renew. */
  readonly memberships: readonly { readonly creatorId: string; readonly subscriptionId: string }[];
  /** Payout accounts of deleted accounts' pages, not closed at the provider. */
  readonly accounts: readonly OpenPayoutAccount[];
}

export interface DeletionRequest {
  readonly userId: string;
  readonly at: Date;
  readonly requestId?: string;
}

export type DeletionResult =
  | { readonly status: 'deleted'; readonly creatorIds: readonly string[] }
  /** No such account, or it is deleted already. */
  | { readonly status: 'not_found' }
  | { readonly status: 'refused'; readonly blockers: readonly DatabaseBlocker[] };

export interface AccountDeletion {
  /** What the database knows that stops a deletion; null for no such account. */
  blockersOf(userId: string): Promise<DatabaseBlocker[] | null>;
  deleteAccount(request: DeletionRequest): Promise<DeletionResult>;
  /**
   * How many memberships the person pays for that still renew: the
   * deletion ends them at once, without a refund (F-54 point 2).
   */
  runningMembershipsOf(userId: string): Promise<number>;
  /** The payout accounts of the person's pages that are not closed (F-54 point 1). */
  openPayoutAccountsOf(userId: string): Promise<OpenPayoutAccount[]>;
  /** What deleted accounts still leave to do at the provider, oldest first, `limit` of each. */
  leftovers(limit: number): Promise<DeletionLeftovers>;
}

/** Everything a deletion touched, for the audit log. */
interface Removed {
  readonly signIn: Record<string, number>;
  readonly entitlementsEnded: number;
  readonly consentLinksStopped: number;
  /** Open links for the guardian's payout setup (F-53). */
  readonly payoutLinksStopped: number;
  readonly notes: number;
  readonly settings: number;
  readonly spots: number;
  readonly watchlist: number;
  readonly tipMessages: number;
  /** Texts of inbox messages the person wrote, sent or waiting for payment (F-73 point 12). */
  readonly messageTexts: number;
  /**
   * Comments the person wrote as a fan: their text goes, the answers keep
   * their place (F-46).
   */
  readonly comments: number;
  readonly hearts: number;
  /**
   * Topics and answers the person wrote in forums as a fan: their words go,
   * the answers to them keep their place; their votes go, and the pictures
   * they sent to a topic go to the trash (F-94).
   */
  readonly forumTopics: number;
  readonly forumReplies: number;
  readonly forumVotes: number;
  readonly forumPictures: number;
  readonly inboxBlocks: number;
  /** Mutes in the forums of pages (F-95): kept out of nothing any more. */
  readonly forumMutes: number;
  readonly forumTopicFollows: number;
  /** Mentions of the person, and those in what they wrote, gone with its words. */
  readonly forumMentions: number;
  /** What the bell told the person, and others of mentions that went (F-96). */
  readonly bellItems: number;
  readonly forumTopicSaves: number;
  /**
   * Messages the person wrote in channels as a fan: their text goes, the
   * answers of their threads keep their place (F-98); what they last read goes.
   */
  readonly chatMessages: number;
  /** Pictures they sent to channels, now in the trash (F-98). */
  readonly chatPictures: number;
  readonly chatReads: number;
  /** The reactions the person gave; the counts go down by them. */
  readonly chatReactions: number;
  readonly chatMentions: number;
  readonly guestAddresses: number;
  readonly exportsExpired: number;
  readonly trashed: Record<'posts' | 'tiers' | 'products' | 'collections' | 'media', number>;
}

async function blockersIn(
  tx: Prisma.TransactionClient,
  userId: string,
  creatorIds: readonly string[],
): Promise<DatabaseBlocker[]> {
  const [owedTransfers, pendingExports] = await Promise.all([
    creatorIds.length === 0
      ? Promise.resolve(0)
      : // A failed transfer is money Aera still owes: support sends it (section 23).
        tx.transfer.count({
          where: { creatorId: { in: [...creatorIds] }, status: { in: ['scheduled', 'failed'] } },
        }),
    tx.dataExport.count({ where: { userId, status: { in: ['queued', 'running'] } } }),
  ]);
  const blockers: DatabaseBlocker[] = [];
  if (owedTransfers > 0) blockers.push('payout_pending');
  if (pendingExports > 0) blockers.push('export_running');
  return blockers;
}

/** Takes a deleted person's pages offline and puts their content in the trash. */
async function clearCreators(
  tx: Prisma.TransactionClient,
  userId: string,
  creatorIds: readonly string[],
  request: DeletionRequest,
): Promise<Removed['trashed']> {
  const { at } = request;
  if (creatorIds.length === 0) {
    return { posts: 0, tiers: 0, products: 0, collections: 0, media: 0 };
  }
  for (const creatorId of creatorIds) {
    // Publishing takes the same lock, so a page cannot go live meanwhile.
    await lockPage(tx, creatorId);
    await unpublishPage(tx, creatorId, {
      at,
      actor: { kind: 'user', userId },
      reason: 'Konto gelöscht (F-15)',
      ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
    });
    await tx.page.updateMany({
      where: { creatorId },
      data: {
        name: DELETED_PAGE_NAME,
        tagline: '',
        about: '',
        glassText: '',
        seoTitle: '',
        seoDescription: '',
        avatarId: null,
        coverId: null,
        logoId: null,
      },
    });
    // The questions of the FAQ are the creator's own words, like «Über mich» (F-05).
    await tx.faqEntry.deleteMany({ where: { creatorId } });
  }
  const ids = [...creatorIds];
  const live = { creatorId: { in: ids }, deletedAt: null };
  const trash = { deletedAt: at };
  const posts = await tx.post.updateMany({ where: live, data: trash });
  const collections = await tx.collection.updateMany({ where: live, data: trash });
  const products = await tx.product.updateMany({ where: live, data: trash });
  const tiers = await tx.tier.updateMany({ where: live, data: trash });
  const media = await tx.media.updateMany({ where: live, data: trash });
  return {
    posts: posts.count,
    tiers: tiers.count,
    products: products.count,
    collections: collections.count,
    media: media.count,
  };
}

export function createAccountDeletion(client: PrismaClient): AccountDeletion {
  return {
    async blockersOf(userId) {
      if (!isUuid(userId)) return null;
      return client.$transaction(async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { anonymizedAt: true },
        });
        if (user === null || user.anonymizedAt !== null) return null;
        return blockersIn(tx, userId, await ownedCreatorIds(tx, userId));
      });
    },

    async deleteAccount(request) {
      const { userId, at } = request;
      if (!isUuid(userId)) return { status: 'not_found' };
      return client.$transaction(
        async (tx): Promise<DeletionResult> => {
          const user = await tx.user.findUnique({
            where: { id: userId },
            select: { email: true, anonymizedAt: true },
          });
          if (user === null || user.anonymizedAt !== null) return { status: 'not_found' };

          const creatorIds = await ownedCreatorIds(tx, userId);
          const blockers = await blockersIn(tx, userId, creatorIds);
          if (blockers.length > 0) return { status: 'refused', blockers };

          // The first write locks the row: a second deletion of the same
          // account waits here and then finds it deleted.
          const { count } = await tx.user.updateMany({
            where: { id: userId, anonymizedAt: null },
            data: {
              email: deletedEmail(userId),
              birthDate: null,
              birthDateUnlockedAt: null,
              measurementConsentVersion: null,
              measurementConsentedAt: null,
              platformRole: null,
              displayName: null,
              anonymizedAt: at,
            },
          });
          if (count === 0) return { status: 'not_found' };
          const signIn = await forgetSignIn(tx, { id: userId, email: user.email });
          // Their follows end with the account (F-41), the entitlements below.
          const following = await tx.follow.findMany({
            where: { userId, endedAt: null },
            select: { id: true, startedAt: true },
          });
          for (const follow of following) {
            // An end lies after the start, also for a follow of this very moment.
            const end = new Date(Math.max(at.getTime(), follow.startedAt.getTime() + 1));
            await tx.follow.update({
              where: { id: follow.id },
              data: { endedAt: end, endedBy: 'account' },
            });
          }
          const entitlementsEnded = await endEntitlementsOf(tx, userId, at);
          const consentLinksStopped = await stopConsentRequests(tx, userId, at);
          const payoutLinks =
            creatorIds.length === 0
              ? { count: 0 }
              : await tx.payoutSetupLink.updateMany({
                  where: { creatorId: { in: creatorIds }, replacedAt: null },
                  data: { replacedAt: at },
                });
          const notes = await tx.memberNote.deleteMany({
            where: {
              OR: [
                { userId },
                { updatedByUserId: userId },
                ...(creatorIds.length === 0 ? [] : [{ creatorId: { in: creatorIds } }]),
              ],
            },
          });
          const settings = await tx.notificationPref.deleteMany({ where: { userId } });
          const spots = await tx.playbackPosition.deleteMany({ where: { userId } });
          const watchlist = await tx.watchlistEntry.deleteMany({ where: { userId } });
          const tipMessages = await tx.order.updateMany({
            where: { buyerId: userId, tipMessage: { not: null } },
            data: { tipMessage: null },
          });
          // The trigger messages_guard lets a text go once the account is anonymised (above).
          const sentTexts = await tx.message.updateMany({
            where: { senderId: userId, body: { not: null } },
            data: { body: null },
          });
          const waitingTexts = await tx.order.updateMany({
            where: { buyerId: userId, messageBody: { not: null } },
            data: { messageBody: null },
          });
          // What the team wrote under the page's name stays the page's.
          const comments = await tx.postComment.updateMany({
            where: { authorId: userId, asCreator: false, removedAt: null },
            data: { body: null, removedAt: at, pinnedAt: null },
          });
          const hearts = await tx.postHeart.deleteMany({ where: { userId } });
          const forumTopics = await tx.forumTopic.updateMany({
            where: { authorId: userId, asCreator: false, removedAt: null },
            data: { removedAt: at, title: null, body: null, linkUrl: null },
          });
          const forumReplies = await tx.forumReply.updateMany({
            where: { authorId: userId, asCreator: false, removedAt: null },
            data: { removedAt: at, body: null },
          });
          const topicVotes = await tx.forumTopicVote.deleteMany({ where: { userId } });
          const replyVotes = await tx.forumReplyVote.deleteMany({ where: { userId } });
          // What they sent to forums, used or not; what the team showed under
          // the page's name stays the page's.
          const forumPictures = await tx.media.updateMany({
            where: {
              uploadedBy: userId,
              purpose: 'forum_image',
              deletedAt: null,
              NOT: { forumTopics: { some: { topic: { asCreator: true } } } },
            },
            data: { deletedAt: at },
          });
          const inboxBlocks = await tx.inboxBlock.deleteMany({ where: { userId } });
          const forumMutes = await tx.forumMute.deleteMany({ where: { userId } });
          const forumTopicFollows = await tx.forumTopicFollow.deleteMany({ where: { userId } });
          const forumTopicSaves = await tx.forumTopicSave.deleteMany({ where: { userId } });
          // Mentions of them, and those in what they wrote as a fan, whose
          // words are gone; what the team wrote stays the page's. The bell
          // forgets them first, and everything it told this person.
          const goneMentions = {
            OR: [
              { userId },
              { authorId: userId, replyId: null, topic: { asCreator: false } },
              { authorId: userId, reply: { asCreator: false } },
            ],
          };
          // In channels the same (F-98): mentions of them, and those in
          // what they wrote as a fan.
          const goneChatMentions = {
            OR: [{ userId }, { authorId: userId, message: { asCreator: false } }],
          };
          const bellItems = await tx.bellItem.deleteMany({
            where: {
              OR: [{ userId }, { mention: goneMentions }, { channelMention: goneChatMentions }],
            },
          });
          const forumMentions = await tx.forumMention.deleteMany({ where: goneMentions });
          const chatMentions = await tx.chatMention.deleteMany({ where: goneChatMentions });
          // What the team wrote under the page's name stays the page's.
          const chatMessages = await tx.chatMessage.updateMany({
            where: { authorId: userId, asCreator: false, removedAt: null },
            data: { removedAt: at, body: null },
          });
          // Their pictures in channels go with their words; what the team
          // showed under the page's name stays the page's.
          const chatPictures = await tx.media.updateMany({
            where: {
              uploadedBy: userId,
              purpose: 'channel_image',
              deletedAt: null,
              NOT: { chatMessages: { some: { message: { asCreator: true } } } },
            },
            data: { deletedAt: at },
          });
          const chatReads = await tx.chatRead.deleteMany({ where: { userId } });
          const chatReactions = await tx.chatReaction.deleteMany({ where: { userId } });
          const guestOrders = await tx.order.updateMany({
            where: { guestEmail: user.email },
            data: { guestEmail: null },
          });
          const guestMemberships = await tx.subscription.updateMany({
            where: { guestEmail: user.email },
            data: { guestEmail: null },
          });
          const exportsExpired = await tx.dataExport.updateMany({
            where: {
              userId,
              status: 'ready',
              OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
            },
            data: { expiresAt: at },
          });
          const trashed = await clearCreators(tx, userId, creatorIds, request);

          const removed: Removed = {
            signIn,
            entitlementsEnded,
            consentLinksStopped,
            payoutLinksStopped: payoutLinks.count,
            notes: notes.count,
            settings: settings.count,
            spots: spots.count,
            watchlist: watchlist.count,
            tipMessages: tipMessages.count,
            messageTexts: sentTexts.count + waitingTexts.count,
            comments: comments.count,
            hearts: hearts.count,
            forumTopics: forumTopics.count,
            forumReplies: forumReplies.count,
            forumVotes: topicVotes.count + replyVotes.count,
            forumPictures: forumPictures.count,
            inboxBlocks: inboxBlocks.count,
            forumMutes: forumMutes.count,
            forumTopicFollows: forumTopicFollows.count,
            forumTopicSaves: forumTopicSaves.count,
            forumMentions: forumMentions.count,
            bellItems: bellItems.count,
            chatMessages: chatMessages.count,
            chatPictures: chatPictures.count,
            chatReads: chatReads.count,
            chatReactions: chatReactions.count,
            chatMentions: chatMentions.count,
            guestAddresses: guestOrders.count + guestMemberships.count,
            exportsExpired: exportsExpired.count,
            trashed,
          };
          await writeAudit(tx, {
            actor: { kind: 'user', userId },
            action: 'account.deleted',
            target: { type: 'user', id: userId },
            reason: 'Konto auf Wunsch gelöscht (F-15)',
            ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
            metadata: { creators: creatorIds, ...removed },
          });
          return { status: 'deleted', creatorIds };
        },
        { timeout: 30_000 },
      );
    },

    async runningMembershipsOf(userId) {
      if (!isUuid(userId)) return 0;
      return client.subscription.count({
        where: { userId, status: { in: ['active', 'past_due', 'paused'] } },
      });
    },

    async openPayoutAccountsOf(userId) {
      if (!isUuid(userId)) return [];
      const rows = await client.payoutAccount.findMany({
        where: { closedAt: null, creator: { members: { some: { userId, role: 'owner' } } } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, creatorId: true, providerAccountId: true },
      });
      return rows.map((row) => ({
        creatorId: row.creatorId,
        accountId: row.id,
        providerAccountId: row.providerAccountId,
      }));
    },

    async leftovers(limit) {
      const deleted = { anonymizedAt: { not: null } };
      const [memberships, accounts] = await Promise.all([
        client.subscription.findMany({
          where: {
            user: deleted,
            status: { notIn: ['canceled', 'expired'] },
            providerSubscriptionId: { not: null },
          },
          orderBy: { createdAt: 'asc' },
          take: limit,
          select: { id: true, creatorId: true },
        }),
        client.payoutAccount.findMany({
          where: {
            closedAt: null,
            creator: { members: { some: { role: 'owner', user: deleted } } },
          },
          orderBy: { createdAt: 'asc' },
          take: limit,
          select: { id: true, creatorId: true, providerAccountId: true },
        }),
      ]);
      return {
        memberships: memberships.map((row) => ({
          creatorId: row.creatorId,
          subscriptionId: row.id,
        })),
        accounts: accounts.map((row) => ({
          creatorId: row.creatorId,
          accountId: row.id,
          providerAccountId: row.providerAccountId,
        })),
      };
    },
  };
}
