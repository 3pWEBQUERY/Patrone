import type { OrderKind } from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import type { Accounts, SignInRecords } from './accounts.js';
import type { AskedConsent, Onboarding, OwnCreator } from './onboarding.js';
import { isUuid } from './tenant.js';

/**
 * What the platform stores about one person, for their data export (PRD F-7,
 * section 12 «Datenschutz»; F-50). One user's own rows across creators; the
 * sign-in records come from accounts.ts and the creators from onboarding.ts,
 * the only modules that read those tables.
 *
 * Left out on purpose:
 * - entitlements, which only the one access check reads (packages/access);
 *   the export asks it for them;
 * - what a creator's team notes about the person (member notes), whether it
 *   blocked them in the inbox, and which member of the team wrote a
 *   message: the team's own record (F-50; the fan's inbox does not say
 *   either);
 * - the pseudonymous onboarding measurement, which names no one;
 * - who in the moderation did something, and its notes on dismissed
 *   reports: only the reasons the person was sent;
 * - the content behind post and upload ids: the export shows titles only
 *   where the access check still allows them;
 * - an order a guest opened with the person's address, before it was paid:
 *   it belongs to no account yet (F-55), and the address is cleared once the
 *   order ends;
 * - the hash of a guest's purchase key and the payment provider's ids.
 */

export interface PersonalData {
  readonly account: {
    readonly id: string;
    readonly email: string;
    readonly locale: string;
    readonly platformRole: 'admin' | 'moderator' | null;
    /** As a calendar day, `YYYY-MM-DD`. */
    readonly birthDate: string | null;
    readonly measurementConsentVersion: string | null;
    readonly measurementConsentedAt: Date | null;
    /** The name under comments (F-46). */
    readonly displayName: string | null;
    readonly lockedAt: Date | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  };
  readonly signIn: SignInRecords;
  readonly creators: readonly OwnCreator[];
  /** Purchases and tips (E-2, E-3, E-5), paid messages and attachments (D-2, D-3), paid or not. */
  readonly purchases: readonly {
    readonly id: string;
    readonly creatorId: string;
    readonly kind: OrderKind;
    readonly postId: string | null;
    readonly productId: string | null;
    readonly attachmentId: string | null;
    /** Smallest unit of the currency. */
    readonly amount: number;
    readonly currency: string;
    readonly status: 'open' | 'processing' | 'paid' | 'failed' | 'expired';
    readonly paymentMethod: string | null;
    readonly receiptNumber: string | null;
    readonly tipMessage: string | null;
    readonly createdAt: Date;
    readonly paidAt: Date | null;
  }[];
  readonly consents: readonly AskedConsent[];
  /**
   * The person's conversations as a fan (D-1, F-73 point 12), oldest first,
   * each with its messages oldest first. What the moderation locked keeps
   * neither text nor attachment; an attachment comes without its file.
   */
  readonly conversations: readonly {
    readonly id: string;
    readonly creatorId: string;
    readonly createdAt: Date;
    readonly lastMessageAt: Date;
    readonly messages: readonly {
      readonly id: string;
      readonly author: 'fan' | 'creator';
      /** Null once the sender's account is deleted, or while the moderation locks it. */
      readonly body: string | null;
      readonly lockedAt: Date | null;
      readonly createdAt: Date;
      /** A paid message (D-2): its order, deadline and state; null for a free one. */
      readonly paid: {
        readonly orderId: string;
        readonly paidAt: Date;
        readonly deadlineAt: Date;
        readonly state: 'open' | 'answered' | 'expired' | 'refunded';
        readonly answeredAt: Date | null;
      } | null;
      readonly attachment: {
        readonly id: string;
        readonly purpose: string;
        readonly byteSize: number;
        readonly paid: boolean;
      } | null;
    }[];
  }[];
  readonly pollVotes: readonly {
    readonly creatorId: string;
    readonly postId: string;
    readonly optionId: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  }[];
  /** Comments the person wrote (F-46); a deleted one without its text. */
  readonly comments: readonly {
    readonly id: string;
    readonly creatorId: string;
    readonly postId: string;
    readonly parentId: string | null;
    readonly asCreator: boolean;
    readonly body: string | null;
    readonly createdAt: Date;
    readonly removedAt: Date | null;
    readonly lockedAt: Date | null;
  }[];
  /**
   * What the person wrote in forums (F-94), a deleted topic or answer
   * without its words, their votes and their votes in forum polls.
   */
  readonly forum: {
    readonly topics: readonly {
      readonly id: string;
      readonly creatorId: string;
      readonly forumId: string;
      readonly asCreator: boolean;
      readonly kind: string;
      readonly title: string | null;
      readonly body: string | null;
      readonly linkUrl: string | null;
      readonly createdAt: Date;
      readonly removedAt: Date | null;
      /** Set while the moderation of Aera locks it (F-95). */
      readonly lockedAt: Date | null;
      /** Set while it waits for the team, or once the team declined it (F-95). */
      readonly heldAt: Date | null;
      readonly heldReason: string | null;
    }[];
    readonly replies: readonly {
      readonly id: string;
      readonly creatorId: string;
      readonly topicId: string;
      readonly parentId: string | null;
      readonly asCreator: boolean;
      readonly body: string | null;
      readonly createdAt: Date;
      readonly removedAt: Date | null;
      readonly lockedAt: Date | null;
      readonly heldAt: Date | null;
      readonly heldReason: string | null;
    }[];
    readonly votes: readonly {
      readonly creatorId: string;
      readonly topicId: string | null;
      readonly replyId: string | null;
      readonly value: number;
      readonly createdAt: Date;
      readonly updatedAt: Date;
    }[];
    readonly pollVotes: readonly {
      readonly creatorId: string;
      readonly topicId: string;
      readonly optionId: string;
      readonly createdAt: Date;
      readonly updatedAt: Date;
    }[];
  };
  /**
   * What the person wrote in chat channels (F-98), a deleted message without
   * its words, how far they read each channel and the reactions they gave.
   */
  readonly channels: {
    readonly messages: readonly {
      readonly id: string;
      readonly creatorId: string;
      readonly channelId: string;
      readonly parentId: string | null;
      readonly asCreator: boolean;
      readonly body: string | null;
      readonly createdAt: Date;
      readonly editedAt: Date | null;
      readonly removedAt: Date | null;
      /** Set while the moderation of Aera locks it (F-98 point 4). */
      readonly lockedAt: Date | null;
      /** Set while it waits for the team's release (F-98 point 4). */
      readonly heldAt: Date | null;
    }[];
    readonly reads: readonly {
      readonly creatorId: string;
      readonly channelId: string;
      readonly readAt: Date;
    }[];
    readonly reactions: readonly {
      readonly creatorId: string;
      readonly channelId: string;
      readonly messageId: string;
      readonly reaction: string;
      readonly createdAt: Date;
    }[];
  };
  /** Posts the person gave a heart (F-46). */
  readonly hearts: readonly {
    readonly creatorId: string;
    readonly postId: string;
    readonly createdAt: Date;
  }[];
  /** Post e-mails (I-8): the whole post, or what its card shows; read under «Von {Seite}». */
  readonly emails: readonly {
    readonly creatorId: string;
    readonly postId: string;
    readonly whole: boolean;
    readonly mail: boolean;
    readonly createdAt: Date;
    readonly queuedAt: Date | null;
    readonly readAt: Date | null;
  }[];
  /** Broadcasts the person was sent (F-93), with their text. */
  readonly broadcasts: readonly {
    readonly creatorId: string;
    readonly body: string;
    readonly mail: boolean;
    readonly createdAt: Date;
    readonly queuedAt: Date | null;
    readonly readAt: Date | null;
  }[];
  readonly notifications: readonly {
    readonly creatorId: string;
    readonly kind: string;
    readonly email: boolean;
    readonly updatedAt: Date;
  }[];
  /** Reports the person made (A-3, A-5). */
  readonly reports: readonly {
    readonly id: string;
    readonly creatorId: string;
    readonly targetType: string;
    readonly targetId: string;
    readonly kind: string;
    /** The reason the person chose (F-49, point 1); null for copyright. */
    readonly reason: string | null;
    readonly description: string | null;
    readonly rightsHolder: string | null;
    readonly work: string | null;
    readonly status: string;
    readonly createdAt: Date;
    readonly closedAt: Date | null;
  }[];
  /**
   * Locks and unlocks of the account, of content of the person's creators
   * and of the messages they wrote as a fan.
   */
  readonly moderation: readonly {
    readonly kind: 'lock' | 'unlock';
    readonly targetType: string;
    readonly targetId: string;
    readonly creatorId: string | null;
    readonly reason: string;
    readonly createdAt: Date;
    /** The appeal against a lock, once filed (F-49, point 5). */
    readonly appeal: {
      readonly text: string;
      readonly filedAt: Date;
      readonly outcome: 'granted' | 'rejected' | null;
      readonly decidedAt: Date | null;
      readonly decisionReason: string | null;
    } | null;
  }[];
  /** What the audit log holds of the person's own actions. */
  readonly activity: readonly {
    readonly occurredAt: Date;
    readonly action: string;
    readonly targetType: string;
    readonly targetId: string | null;
    readonly creatorId: string | null;
    readonly reason: string;
  }[];
  /** Uploads the person made, without the files (those are in the Studio). */
  readonly uploads: readonly {
    readonly id: string;
    readonly creatorId: string;
    readonly purpose: string;
    readonly status: string;
    readonly rejection: string | null;
    readonly fileName: string;
    readonly declaredType: string;
    readonly byteSize: number;
    readonly contentType: string | null;
    readonly width: number | null;
    readonly height: number | null;
    readonly durationMs: number | null;
    readonly createdAt: Date;
    readonly deletedAt: Date | null;
  }[];
  readonly playback: readonly {
    readonly creatorId: string;
    readonly postId: string;
    readonly mediaId: string;
    readonly positionMs: number;
    readonly updatedAt: Date;
  }[];
  /** The watch list and what the feed learned, with consent (F-29). */
  readonly discover: {
    readonly watchlist: readonly { readonly creatorId: string; readonly createdAt: Date }[];
    readonly signals: readonly {
      readonly kind: 'profile' | 'category';
      readonly creatorId: string | null;
      readonly creatorType: string | null;
      readonly createdAt: Date;
    }[];
  };
  /** The channel the person came through before a purchase, with consent (F-48). */
  readonly origins: readonly {
    readonly creatorId: string;
    readonly orderId: string | null;
    readonly subscriptionId: string | null;
    readonly channel: 'direct' | 'search' | 'named';
    readonly name: string | null;
    readonly createdAt: Date;
  }[];
  readonly exports: readonly {
    readonly id: string;
    readonly status: string;
    readonly locale: string;
    readonly requestedAt: Date;
    readonly finishedAt: Date | null;
    readonly expiresAt: Date | null;
    readonly byteSize: number | null;
  }[];
  /** The address of every creator named above, by id. */
  readonly addresses: ReadonlyMap<string, string>;
}

type ExportedMessage = PersonalData['conversations'][number]['messages'][number];

/** A message as the export holds it: nothing of what the moderation locked. */
function exportedMessage(row: {
  readonly id: string;
  readonly author: 'fan' | 'creator';
  readonly body: string | null;
  readonly lockedAt: Date | null;
  readonly createdAt: Date;
  readonly orderId: string | null;
  readonly paidAt: Date | null;
  readonly deadlineAt: Date | null;
  readonly paidState: 'open' | 'answered' | 'expired' | 'refunded' | null;
  readonly answeredAt: Date | null;
  readonly attachment: {
    readonly id: string;
    readonly paid: boolean;
    readonly media: { readonly purpose: string; readonly byteSize: bigint };
  } | null;
}): ExportedMessage {
  const locked = row.lockedAt !== null;
  return {
    id: row.id,
    author: row.author,
    body: locked ? null : row.body,
    lockedAt: row.lockedAt,
    createdAt: row.createdAt,
    // A paid message holds all of them (check constraint); the types do not know it.
    paid:
      row.orderId === null ||
      row.paidAt === null ||
      row.deadlineAt === null ||
      row.paidState === null
        ? null
        : {
            orderId: row.orderId,
            paidAt: row.paidAt,
            deadlineAt: row.deadlineAt,
            state: row.paidState,
            answeredAt: row.answeredAt,
          },
    attachment:
      row.attachment === null || locked
        ? null
        : {
            id: row.attachment.id,
            purpose: row.attachment.media.purpose,
            byteSize: Number(row.attachment.media.byteSize),
            paid: row.attachment.paid,
          },
  };
}

export interface Privacy {
  /** Null for an account that does not exist. */
  personalDataOf(userId: string): Promise<PersonalData | null>;
}

export function createPrivacy(
  client: PrismaClient,
  accounts: Pick<Accounts, 'signInRecordsOf'>,
  onboarding: Pick<Onboarding, 'ownCreatorsOf'>,
): Privacy {
  return {
    async personalDataOf(userId) {
      if (!isUuid(userId)) return null;
      const user = await client.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          locale: true,
          platformRole: true,
          birthDate: true,
          measurementConsentVersion: true,
          measurementConsentedAt: true,
          displayName: true,
          lockedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      const signIn = await accounts.signInRecordsOf(userId);
      if (user === null || signIn === null) return null;
      const { creators, consents } = await onboarding.ownCreatorsOf(userId);
      const ownCreatorIds = creators.map((creator) => creator.creatorId);
      const oldestFirst = { createdAt: 'asc' } as const;
      // What the person wrote as a fan, for the locks of those messages.
      const sentIds = (
        await client.message.findMany({
          where: { senderId: userId, author: 'fan' },
          select: { id: true },
        })
      ).map((row) => row.id);
      // And the comments they wrote as a fan (F-46).
      const commentIds = (
        await client.postComment.findMany({
          where: { authorId: userId, asCreator: false },
          select: { id: true },
        })
      ).map((row) => row.id);
      // What they wrote in forums as a fan, for its locks (F-95).
      const [writtenTopics, writtenReplies] = await Promise.all([
        client.forumTopic.findMany({
          where: { authorId: userId, asCreator: false },
          select: { id: true },
        }),
        client.forumReply.findMany({
          where: { authorId: userId, asCreator: false },
          select: { id: true },
        }),
      ]);
      const topicIds = writtenTopics.map((row) => row.id);
      const replyIds = writtenReplies.map((row) => row.id);
      // And in channels, for their locks (F-98 point 4).
      const chatIds = (
        await client.chatMessage.findMany({
          where: { authorId: userId, asCreator: false },
          select: { id: true },
        })
      ).map((row) => row.id);

      const [
        purchases,
        conversations,
        pollVotes,
        comments,
        hearts,
        emails,
        broadcasts,
        notifications,
        reports,
        moderation,
        activity,
        uploads,
        playback,
        watchlist,
        signals,
        origins,
        exports,
      ] = await Promise.all([
        client.order.findMany({
          where: { buyerId: userId },
          select: {
            id: true,
            creatorId: true,
            kind: true,
            postId: true,
            productId: true,
            attachmentId: true,
            amount: true,
            currency: true,
            status: true,
            paymentMethod: true,
            receiptNumber: true,
            tipMessage: true,
            createdAt: true,
            paidAt: true,
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.conversation.findMany({
          where: { fanId: userId },
          select: {
            id: true,
            creatorId: true,
            createdAt: true,
            lastMessageAt: true,
            messages: {
              select: {
                id: true,
                author: true,
                body: true,
                lockedAt: true,
                createdAt: true,
                orderId: true,
                paidAt: true,
                deadlineAt: true,
                paidState: true,
                answeredAt: true,
                attachment: {
                  select: {
                    id: true,
                    paid: true,
                    media: { select: { purpose: true, byteSize: true } },
                  },
                },
              },
              orderBy: [oldestFirst, { id: 'asc' }],
            },
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.pollVote.findMany({
          where: { userId },
          select: {
            creatorId: true,
            postId: true,
            optionId: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: [oldestFirst, { postId: 'asc' }],
        }),
        client.postComment.findMany({
          where: { authorId: userId },
          select: {
            id: true,
            creatorId: true,
            postId: true,
            parentId: true,
            asCreator: true,
            body: true,
            createdAt: true,
            removedAt: true,
            lockedAt: true,
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.postHeart.findMany({
          where: { userId },
          select: { creatorId: true, postId: true, createdAt: true },
          orderBy: [oldestFirst, { postId: 'asc' }],
        }),
        client.postMailingRecipient.findMany({
          where: { userId },
          select: {
            creatorId: true,
            whole: true,
            mail: true,
            createdAt: true,
            queuedAt: true,
            readAt: true,
            mailing: { select: { postId: true } },
          },
          orderBy: [oldestFirst, { mailingId: 'asc' }],
        }),
        client.broadcastRecipient.findMany({
          where: { userId },
          select: {
            creatorId: true,
            mail: true,
            createdAt: true,
            queuedAt: true,
            readAt: true,
            broadcast: { select: { body: true } },
          },
          orderBy: [oldestFirst, { broadcastId: 'asc' }],
        }),
        client.notificationPref.findMany({
          where: { userId },
          select: { creatorId: true, kind: true, email: true, updatedAt: true },
          orderBy: [{ updatedAt: 'asc' }, { creatorId: 'asc' }, { kind: 'asc' }],
        }),
        client.report.findMany({
          where: { reporterUserId: userId },
          select: {
            id: true,
            creatorId: true,
            targetType: true,
            targetId: true,
            kind: true,
            reason: true,
            description: true,
            rightsHolder: true,
            work: true,
            status: true,
            createdAt: true,
            closedAt: true,
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.moderationAction.findMany({
          where: {
            kind: { in: ['lock', 'unlock'] },
            OR: [
              { targetType: 'user', targetId: userId },
              ...(ownCreatorIds.length === 0 ? [] : [{ creatorId: { in: ownCreatorIds } }]),
              ...(sentIds.length === 0
                ? []
                : [{ targetType: 'message' as const, targetId: { in: sentIds } }]),
              ...(commentIds.length === 0
                ? []
                : [{ targetType: 'comment' as const, targetId: { in: commentIds } }]),
              ...(topicIds.length === 0
                ? []
                : [{ targetType: 'forum_topic' as const, targetId: { in: topicIds } }]),
              ...(replyIds.length === 0
                ? []
                : [{ targetType: 'forum_reply' as const, targetId: { in: replyIds } }]),
              ...(chatIds.length === 0
                ? []
                : [{ targetType: 'channel_message' as const, targetId: { in: chatIds } }]),
            ],
          },
          select: {
            kind: true,
            targetType: true,
            targetId: true,
            creatorId: true,
            reason: true,
            createdAt: true,
            appeal: {
              select: {
                text: true,
                filedAt: true,
                outcome: true,
                decidedAt: true,
                decisionReason: true,
              },
            },
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.auditLog.findMany({
          where: { actorUserId: userId },
          select: {
            occurredAt: true,
            action: true,
            targetType: true,
            targetId: true,
            creatorId: true,
            reason: true,
          },
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        }),
        client.media.findMany({
          where: { uploadedBy: userId },
          select: {
            id: true,
            creatorId: true,
            purpose: true,
            status: true,
            rejection: true,
            fileName: true,
            declaredType: true,
            byteSize: true,
            contentType: true,
            width: true,
            height: true,
            durationMs: true,
            createdAt: true,
            deletedAt: true,
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.playbackPosition.findMany({
          where: { userId },
          select: {
            creatorId: true,
            postId: true,
            mediaId: true,
            positionMs: true,
            updatedAt: true,
          },
          orderBy: [{ updatedAt: 'asc' }, { mediaId: 'asc' }],
        }),
        client.watchlistEntry.findMany({
          where: { userId },
          select: { creatorId: true, createdAt: true },
          orderBy: [oldestFirst, { creatorId: 'asc' }],
        }),
        client.discoverySignal.findMany({
          where: { userId },
          select: { kind: true, creatorId: true, creatorType: true, createdAt: true },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.saleOrigin.findMany({
          where: { userId },
          select: {
            creatorId: true,
            orderId: true,
            subscriptionId: true,
            channelKind: true,
            channelName: true,
            createdAt: true,
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.dataExport.findMany({
          where: { userId },
          select: {
            id: true,
            status: true,
            locale: true,
            requestedAt: true,
            finishedAt: true,
            expiresAt: true,
            byteSize: true,
          },
          orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        }),
      ]);

      // What they wrote in forums, with their votes (F-94).
      const [forumTopics, forumReplies, topicVotes, replyVotes, forumPollVotes] = await Promise.all(
        [
          client.forumTopic.findMany({
            where: { authorId: userId },
            select: {
              id: true,
              creatorId: true,
              forumId: true,
              asCreator: true,
              kind: true,
              title: true,
              body: true,
              linkUrl: true,
              createdAt: true,
              removedAt: true,
              lockedAt: true,
              heldAt: true,
              heldReason: true,
            },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
          client.forumReply.findMany({
            where: { authorId: userId },
            select: {
              id: true,
              creatorId: true,
              topicId: true,
              parentId: true,
              asCreator: true,
              body: true,
              createdAt: true,
              removedAt: true,
              lockedAt: true,
              heldAt: true,
              heldReason: true,
            },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
          client.forumTopicVote.findMany({
            where: { userId },
            select: {
              creatorId: true,
              topicId: true,
              value: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: [oldestFirst, { topicId: 'asc' }],
          }),
          client.forumReplyVote.findMany({
            where: { userId },
            select: {
              creatorId: true,
              replyId: true,
              value: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: [oldestFirst, { replyId: 'asc' }],
          }),
          client.forumPollVote.findMany({
            where: { userId },
            select: {
              creatorId: true,
              topicId: true,
              optionId: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: [oldestFirst, { topicId: 'asc' }],
          }),
        ],
      );
      // What they wrote in chat channels, how far they read and how they reacted (F-98).
      const [chatMessages, chatReads, chatReactions] = await Promise.all([
        client.chatMessage.findMany({
          where: { authorId: userId },
          select: {
            id: true,
            creatorId: true,
            channelId: true,
            parentId: true,
            asCreator: true,
            body: true,
            createdAt: true,
            editedAt: true,
            removedAt: true,
            lockedAt: true,
            heldAt: true,
            // Which of their uploads (under «uploads») the message shows.
            pictures: { select: { mediaId: true, position: true }, orderBy: { position: 'asc' } },
          },
          orderBy: [oldestFirst, { id: 'asc' }],
        }),
        client.chatRead.findMany({
          where: { userId },
          select: { creatorId: true, channelId: true, readAt: true },
          orderBy: [{ readAt: 'asc' }, { channelId: 'asc' }],
        }),
        client.chatReaction.findMany({
          where: { userId },
          select: {
            creatorId: true,
            channelId: true,
            messageId: true,
            reaction: true,
            createdAt: true,
          },
          orderBy: [oldestFirst, { messageId: 'asc' }, { reaction: 'asc' }],
        }),
      ]);
      const forumVotes = [
        ...topicVotes.map((row) => ({ ...row, replyId: null })),
        ...replyVotes.map((row) => ({ ...row, topicId: null })),
      ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

      const named = new Set<string>([
        ...creators.map((row) => row.creatorId),
        ...consents.map((row) => row.creatorId),
        ...purchases.map((row) => row.creatorId),
        ...conversations.map((row) => row.creatorId),
        ...pollVotes.map((row) => row.creatorId),
        ...comments.map((row) => row.creatorId),
        ...hearts.map((row) => row.creatorId),
        ...forumTopics.map((row) => row.creatorId),
        ...forumReplies.map((row) => row.creatorId),
        ...forumVotes.map((row) => row.creatorId),
        ...forumPollVotes.map((row) => row.creatorId),
        ...chatMessages.map((row) => row.creatorId),
        ...chatReads.map((row) => row.creatorId),
        ...chatReactions.map((row) => row.creatorId),
        ...emails.map((row) => row.creatorId),
        ...broadcasts.map((row) => row.creatorId),
        ...notifications.map((row) => row.creatorId),
        ...reports.map((row) => row.creatorId),
        ...activity.flatMap((row) => (row.creatorId === null ? [] : [row.creatorId])),
        ...uploads.map((row) => row.creatorId),
        ...playback.map((row) => row.creatorId),
        ...watchlist.map((row) => row.creatorId),
        ...signals.flatMap((row) => (row.creatorId === null ? [] : [row.creatorId])),
        ...origins.map((row) => row.creatorId),
      ]);
      const addressRows =
        named.size === 0
          ? []
          : await client.creator.findMany({
              where: { id: { in: [...named] } },
              select: { id: true, slug: true },
            });

      return {
        account: {
          ...user,
          birthDate: user.birthDate === null ? null : user.birthDate.toISOString().slice(0, 10),
        },
        signIn,
        creators,
        consents,
        purchases,
        conversations: conversations.map(({ messages, ...conversation }) => ({
          ...conversation,
          messages: messages.map(exportedMessage),
        })),
        pollVotes,
        comments,
        hearts,
        forum: {
          topics: forumTopics,
          replies: forumReplies,
          votes: forumVotes,
          pollVotes: forumPollVotes,
        },
        channels: { messages: chatMessages, reads: chatReads, reactions: chatReactions },
        emails: emails.map(({ mailing, ...row }) => ({ ...row, postId: mailing.postId })),
        broadcasts: broadcasts.map(({ broadcast, ...row }) => ({ ...row, body: broadcast.body })),
        notifications,
        reports,
        moderation: moderation.map((row) => ({
          ...row,
          // Only locks and unlocks are read above.
          kind: row.kind === 'unlock' ? 'unlock' : 'lock',
          // An appeal the person did not file is only its key: nothing of theirs.
          appeal:
            row.appeal?.text == null || row.appeal.filedAt === null
              ? null
              : {
                  text: row.appeal.text,
                  filedAt: row.appeal.filedAt,
                  outcome: row.appeal.outcome,
                  decidedAt: row.appeal.decidedAt,
                  decisionReason: row.appeal.decisionReason,
                },
        })),
        activity,
        uploads: uploads.map((row) => ({ ...row, byteSize: Number(row.byteSize) })),
        playback,
        discover: { watchlist, signals },
        origins: origins.map(({ channelKind, channelName, ...row }) => ({
          ...row,
          channel: channelKind,
          name: channelName,
        })),
        exports,
        addresses: new Map(addressRows.map((row) => [row.id, row.slug])),
      };
    },
  };
}
