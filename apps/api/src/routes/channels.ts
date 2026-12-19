import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import type { ApiConfig } from '@aera/config';
import {
  isUuid,
  markChannelBellRead,
  ringForChannelMentions,
  ringForThreadAnswer,
  type Database,
  type TenantDb,
} from '@aera/db';
import {
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_NAME_MAX_LENGTH,
  CHANNEL_REACTIONS,
  CHANNELS_MAX,
  FORUM_AUDIENCES,
  FORUM_MENTIONS_MAX,
  MENTION_QUERY_MAX_LENGTH,
  MENTION_SUGGESTIONS_MAX,
  MESSAGE_IMAGES_MAX,
  MESSAGE_MAX_LENGTH,
  MESSAGES_PAGE_SIZE,
  THREAD_PAGE_SIZE,
  channelAccessProblem,
  channelDescriptionProblem,
  channelNameProblem,
  hasNews,
  isChannelLocked,
  isChannelReaction,
  messageImagesProblem,
  messageProblem,
  normalizeChannelDescription,
  normalizeChannelName,
  normalizeMessage,
  reactionCounts,
  showsDeleted,
  singleLine,
  TEAM_MENTION,
  type ChannelAccess,
  type ChannelReaction,
  type ReactionCount,
  type ForumAudience,
  type Viewer,
} from '@aera/domain';
import { PICTURE_TYPES, maxBytes } from '@aera/media';
import { uploadKey, type Storage } from '@aera/storage';
import { viewerFor, type AccessResult, type ChannelRights } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { isPlatformOrigin, sessionStillActive, viewerOf } from '../auth/session.js';
import { ApiError, TooManyAttemptsError } from '../errors.js';
import type { ChannelChanged, ChannelEvents } from '../channel-events.js';
import { followLive } from '../inbox-follow.js';
import type { MediaJobs } from '../media-jobs.js';
import {
  createMentionHandles,
  mentionHandles,
  mentionsIn,
  nameStartsWith,
  type FoundMention,
} from '../mentions.js';
import { notFound } from '../page-view.js';
import { requireSwitchOn } from '../switches.js';

/**
 * Chat channels (BAUPLAN §31 part 7a, F-98, C-1 to C-3).
 *
 * - The team keeps a page's channels in the studio: their name, a line of
 *   description and who may read and write, as the areas of the forum. A
 *   channel goes only while nobody wrote in it.
 * - Fans read the channels the one access check opens to them; a locked
 *   channel shows its name with a lock and no message (F-98 point 2).
 *   Messages come newest last, a page of MESSAGES_PAGE_SIZE at a time; each
 *   may start a thread of answers, one level deep.
 * - Whoever may write sends a message or answers in a thread, edits their
 *   own («bearbeitet») and deletes it. A deleted message stays as a line
 *   where its thread has answers, and goes otherwise. The page's block and
 *   a mute in its forum hold here too (F-98 point 4).
 * - What a signed-in person read is kept per channel; a channel with news
 *   since shows a dot.
 * - Whoever may write gives a message any of six reactions, each once
 *   (part 7b, F-98 point 3). A message shows how many it got and which are
 *   one's own, never who gave them.
 * - Whoever writes mentions people with «@» as in the forum (part 7b,
 *   F-98): members and followers of the page and whoever wrote in its
 *   channels as a fan, or the team under the page's name. A message keeps
 *   whom it mentions when it is written; an edit changes none of them.
 * - The bell (F-98): a mention rings for whom it names, an answer in a
 *   thread for everyone who wrote in it. Opening the channel, or the
 *   thread, makes them read. No e-mails for channels.
 * - A message shows up to MESSAGE_IMAGES_MAX pictures (part 7b, F-98),
 *   checked as in the forum: whoever may write in the channel uploads them,
 *   the worker checks and scales them, and a message takes only ready ones
 *   its author sent. Its pictures alone may make a message. They are seen
 *   with the channel, through the one access check, and go to the trash
 *   with the message.
 * - A socket tells an open page which message changed, as it happens; the
 *   page reads it again through the access check. Only ids go over it.
 */

export interface ChannelRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  channelEvents: ChannelEvents;
  storage: Storage;
  jobs: MediaJobs;
  /** CHANNEL_RECHECK_MS; tests shorten it. */
  recheckMs: number;
  /** CHANNEL_LIFETIME_MS; tests shorten it. */
  lifetimeMs: number;
  now: () => Date;
}

/** Between two pings and two looks at the session; the heartbeat. */
export const CHANNEL_RECHECK_MS = 30_000;
/** A socket stands this long; the page then opens a new one. */
export const CHANNEL_LIFETIME_MS = 30 * 60_000;
/** Tabs of one person, or one address signed out, on one page at a time. */
export const MAX_CHANNEL_SOCKETS = 10;
/** Too many tabs listen. */
export const CLOSE_TOO_MANY = 4429;

const MINUTE_SECONDS = 60;
const DAY_SECONDS = 24 * 60 * 60;

const creatorParams = z.object({ creatorId: z.string() });
const channelParams = creatorParams.extend({ channelId: z.string() });
const messageParams = channelParams.extend({ messageId: z.string() });
const reactionParams = messageParams.extend({ reaction: z.string() });
const mediaParams = channelParams.extend({ mediaId: z.string() });

const uploadRequest = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(255),
  byteSize: z.number().int().positive(),
});

const uploadView = z.object({
  id: z.string(),
  status: z.enum(['awaiting_upload', 'processing', 'ready', 'rejected']),
});

const uploadResponse = z.object({
  media: uploadView,
  upload: z.object({
    url: z.string(),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.date(),
  }),
});

const gateView = z.object({
  audience: z.enum(FORUM_AUDIENCES),
  /** The paid tiers of the audience «tiers»; empty otherwise. */
  tierIds: z.array(z.string()),
});

const accessView = z.object({ read: gateView, write: gateView });

const studioChannelView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  access: accessView,
  /** Not everyone may read it: shown with a lock. */
  locked: z.boolean(),
  /** Messages and answers written in it, deleted ones too: while any, it stays. */
  messages: z.number().int(),
});

const channelBody = z.object({
  name: z.string().max(CHANNEL_NAME_MAX_LENGTH * 4),
  description: z.string().max(CHANNEL_DESCRIPTION_MAX_LENGTH * 4),
  access: accessView,
});

/** Why a viewer may not do something; null where they may. */
const refusal = z.enum(['sign_in_required', 'no_entitlement']).nullable();

const fanChannelView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  locked: z.boolean(),
  read: refusal,
  write: refusal,
  /** Something new since the person last read it; false signed out or locked. */
  news: z.boolean(),
});

const restraintView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blocked') }),
  z.object({ kind: z.literal('muted'), until: z.date() }),
]);

const channelsView = z.object({
  channels: z.array(fanChannelView),
  me: z.object({
    signedIn: z.boolean(),
    team: z.boolean(),
    /** What keeps this person from writing (F-98 point 4); null for the free. */
    restraint: restraintView.nullable(),
    /** A fan names themselves before writing; null without a name. */
    displayName: z.string().nullable(),
  }),
  limits: z.object({
    messageMaxLength: z.number().int(),
    /** Pictures per message (F-98). */
    imagesMax: z.number().int(),
    /** The largest picture accepted, in bytes. */
    pictureMaxBytes: z.number().int(),
  }),
});

const messageView = z.object({
  id: z.string(),
  channelId: z.string(),
  /** The message whose thread it answers; null in the channel. */
  parentId: z.string().nullable(),
  author: z.object({
    /** The page's name for the team; null once deleted. */
    name: z.string().nullable(),
    creator: z.boolean(),
  }),
  /** Null once deleted. */
  body: z.string().nullable(),
  createdAt: z.date(),
  editedAt: z.date().nullable(),
  removed: z.boolean(),
  replyCount: z.number().int(),
  lastReplyAt: z.date().nullable(),
  mine: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  /** Whoever may write in the channel answers a message that is not deleted. */
  canReply: z.boolean(),
  /** The reactions it got, in the fixed order; none once deleted (F-98 point 3). */
  reactions: z.array(
    z.object({ reaction: z.enum(CHANNEL_REACTIONS), count: z.number().int(), mine: z.boolean() }),
  ),
  /** Whoever may write in the channel reacts to a message that is not deleted. */
  canReact: z.boolean(),
  /** The names its words mention with «@»; none once deleted. */
  mentions: z.array(z.string()),
  /** Its pictures in their order, ready ones only; none once deleted (F-98). */
  pictures: z.array(
    z.object({
      id: z.string(),
      width: z.number().int().nullable(),
      height: z.number().int().nullable(),
    }),
  ),
});

const messagesView = z.object({
  /** Oldest first; the page before them with `before` set to the first one's id. */
  messages: z.array(messageView),
  more: z.boolean(),
});

const threadView = z.object({
  head: messageView,
  /** Oldest first; the next ones with `after` set to the last one's id. */
  replies: z.array(messageView),
  more: z.boolean(),
});

const newMessage = z.object({
  body: z
    .string()
    .max(MESSAGE_MAX_LENGTH * 4)
    .default(''),
  parentId: z.string().nullable().default(null),
  mentions: mentionHandles,
  /** Uploaded pictures, ready, in the order to show them (F-98). */
  mediaIds: z
    .array(z.string())
    .max(MESSAGE_IMAGES_MAX * 2)
    .default([]),
});

const mentionsQuery = z.object({
  /** What follows «@»: the start of a name. */
  q: z.string().max(MENTION_QUERY_MAX_LENGTH * 4),
});

const mentionsView = z.object({
  people: z.array(
    z.object({
      /** What to send back in `mentions`; opens in this page's channels only. */
      handle: z.string(),
      /** The name as «@» puts it into the text. */
      name: z.string(),
      /** The team, under the page's name. */
      team: z.boolean(),
    }),
  ),
});

const editedMessage = z.object({ body: z.string().max(MESSAGE_MAX_LENGTH * 4) });

const MESSAGE_SELECT = {
  id: true,
  channelId: true,
  parentId: true,
  authorId: true,
  asCreator: true,
  body: true,
  replyCount: true,
  lastReplyAt: true,
  editedAt: true,
  removedAt: true,
  createdAt: true,
  author: { select: { displayName: true } },
  pictures: {
    orderBy: { position: 'asc' },
    select: {
      media: { select: { id: true, width: true, height: true, status: true, deletedAt: true } },
    },
  },
} as const;

interface MessageRow {
  readonly id: string;
  readonly channelId: string;
  readonly parentId: string | null;
  readonly authorId: string;
  readonly asCreator: boolean;
  readonly body: string | null;
  readonly replyCount: number;
  readonly lastReplyAt: Date | null;
  readonly editedAt: Date | null;
  readonly removedAt: Date | null;
  readonly createdAt: Date;
  readonly author: { readonly displayName: string | null };
  readonly pictures: readonly {
    readonly media: {
      readonly id: string;
      readonly width: number | null;
      readonly height: number | null;
      readonly status: string;
      readonly deletedAt: Date | null;
    };
  }[];
}

/** The pictures a message shows: ready and not in the trash. */
function standingPictures(row: MessageRow) {
  return row.pictures
    .filter(({ media }) => media.status === 'ready' && media.deletedAt === null)
    .map(({ media }) => ({ id: media.id, width: media.width, height: media.height }));
}

const CHANNEL_SELECT = {
  id: true,
  name: true,
  description: true,
  readAudience: true,
  readTierIds: true,
  writeAudience: true,
  writeTierIds: true,
  lastMessageAt: true,
} as const;

interface ChannelRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly readAudience: ForumAudience;
  readonly readTierIds: string[];
  readonly writeAudience: ForumAudience;
  readonly writeTierIds: string[];
  readonly lastMessageAt: Date | null;
}

function accessOf(row: ChannelRow): z.infer<typeof accessView> & ChannelAccess {
  return {
    read: { audience: row.readAudience, tierIds: row.readTierIds },
    write: { audience: row.writeAudience, tierIds: row.writeTierIds },
  };
}

function refusalOf(result: AccessResult): 'sign_in_required' | 'no_entitlement' | null {
  if (result.allowed) return null;
  return result.reason === 'sign_in_required' ? 'sign_in_required' : 'no_entitlement';
}

/** The messages after (or before) one, by time and then id. */
function beyond(cursor: { createdAt: Date; id: string }, direction: 'lt' | 'gt') {
  return {
    OR: [
      { createdAt: { [direction]: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [direction]: cursor.id } },
    ],
  };
}

export const channelRoutes: FastifyPluginAsyncZod<ChannelRouteDeps> = async (app, deps) => {
  const { config, db, limiter, channelEvents, storage, jobs, recheckMs, lifetimeMs, now } = deps;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
  const open = new Map<string, number>();
  /** Seals the people suggested for «@», each page with its own handles. */
  const mentionBox = createMentionHandles(config.auth.encryptionKey, 'channel-mention');

  /** The creator's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    if (!isUuid(creatorId)) throw notFound();
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  /** Who reads: signed in or not, and whether on the page's team. */
  async function readerOf(request: FastifyRequest, creatorId: string) {
    if (!isUuid(creatorId)) throw notFound();
    const viewer = viewerFor(request.viewer);
    const userId = viewer.kind === 'user' ? viewer.userId : null;
    const team = userId !== null && (await app.access.actsFor(viewer, creatorId)) !== null;
    return { viewer, userId, team, tenant: db.forCreator(creatorId) };
  }

  type Reader = Awaited<ReturnType<typeof readerOf>>;

  function signedIn(reader: Reader): string {
    if (reader.userId === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
    return reader.userId;
  }

  /** The rights of this reader in each of these channels; channels not there are left out. */
  async function rightsIn(
    reader: Reader,
    creatorId: string,
    channelIds: readonly string[],
  ): Promise<Map<string, ChannelRights>> {
    const answers = await app.access.channelRights(reader.viewer, creatorId, channelIds);
    return new Map(
      [...answers].filter(
        ([, rights]) => rights.read.allowed || rights.read.reason !== 'not_found',
      ),
    );
  }

  /** The rights in one channel; 404 where it is not there for this reader. */
  async function rightsOf(reader: Reader, creatorId: string, channelId: string) {
    if (!isUuid(channelId)) throw notFound();
    const rights = (await rightsIn(reader, creatorId, [channelId])).get(channelId);
    if (rights === undefined) throw notFound();
    return rights;
  }

  /** Refuses what the access check refused, as the client should tell it. */
  function require(result: AccessResult): void {
    if (result.allowed) return;
    if (result.reason === 'sign_in_required') {
      throw new ApiError(401, 'unauthenticated', 'Sign in first');
    }
    if (result.reason === 'no_entitlement') {
      throw new ApiError(403, 'no_access', 'No access to this channel');
    }
    throw notFound();
  }

  /** Who may write here: neither kept out (F-98 point 4) nor refused by the channel's rules. */
  function requireWrite(rights: ChannelRights): void {
    const { restraint } = rights;
    if (restraint?.kind === 'blocked') {
      throw new ApiError(403, 'channel_blocked', 'The page has blocked you from writing');
    }
    if (restraint?.kind === 'muted') {
      throw new ApiError(403, 'channel_muted', 'You are muted on this page for now');
    }
    require(rights.write);
  }

  /** A fan is named before writing; the team writes under the page's name. */
  async function writerName(reader: Reader, userId: string): Promise<void> {
    if (reader.team) return;
    if ((await db.accounts.displayNameOf(userId)) === null) {
      throw conflict('display_name_missing', 'Choose a display name first');
    }
  }

  async function pageName(tenant: TenantDb, creatorId: string): Promise<string | null> {
    const page = await tenant.page.findUnique({ where: { creatorId }, select: { name: true } });
    return page?.name ?? null;
  }

  /**
   * The reactions of these messages: how many each got of each, and which
   * the reader gave. Never who else gave them.
   */
  async function reactionsOf(
    reader: Reader,
    messageIds: readonly string[],
  ): Promise<Map<string, ReactionCount[]>> {
    if (messageIds.length === 0) return new Map();
    const ids = [...messageIds];
    const [counted, own] = await Promise.all([
      reader.tenant.chatReaction.groupBy({
        by: ['messageId', 'reaction'],
        where: { messageId: { in: ids } },
        _count: { _all: true },
      }),
      reader.userId === null
        ? Promise.resolve([])
        : reader.tenant.chatReaction.findMany({
            where: { messageId: { in: ids }, userId: reader.userId },
            select: { messageId: true, reaction: true },
          }),
    ]);
    const counts = new Map<string, Map<ChannelReaction, number>>();
    for (const row of counted) {
      const of = counts.get(row.messageId) ?? new Map<ChannelReaction, number>();
      of.set(row.reaction, row._count._all);
      counts.set(row.messageId, of);
    }
    const mine = new Map<string, Set<ChannelReaction>>();
    for (const row of own) {
      const of = mine.get(row.messageId) ?? new Set<ChannelReaction>();
      of.add(row.reaction);
      mine.set(row.messageId, of);
    }
    return new Map(
      ids.map((id) => [id, reactionCounts(counts.get(id) ?? new Map(), mine.get(id) ?? new Set())]),
    );
  }

  /** The views of these messages, with their reactions. */
  async function viewsOf(
    reader: Reader,
    rows: readonly MessageRow[],
    rights: ChannelRights,
    page: string | null,
  ): Promise<z.infer<typeof messageView>[]> {
    const standing = rows.filter((row) => row.removedAt === null).map((row) => row.id);
    const [reactions, mentioned] = await Promise.all([
      reactionsOf(reader, standing),
      mentionNames(reader.tenant, standing),
    ]);
    return rows.map((row) =>
      viewOf(reader, row, rights, page, reactions.get(row.id) ?? [], mentioned.get(row.id) ?? []),
    );
  }

  async function oneViewOf(
    reader: Reader,
    row: MessageRow,
    rights: ChannelRights,
    creatorId: string,
  ): Promise<z.infer<typeof messageView>> {
    const [view] = await viewsOf(reader, [row], rights, await pageName(reader.tenant, creatorId));
    if (view === undefined) throw notFound();
    return view;
  }

  function viewOf(
    reader: Reader,
    row: MessageRow,
    rights: ChannelRights,
    page: string | null,
    reactions: readonly ReactionCount[],
    mentions: readonly string[],
  ): z.infer<typeof messageView> {
    const removed = row.removedAt !== null;
    const mine = reader.userId !== null && row.authorId === reader.userId;
    const writes = rights.write.allowed;
    return {
      id: row.id,
      channelId: row.channelId,
      parentId: row.parentId,
      author: {
        name: removed ? null : row.asCreator ? page : row.author.displayName,
        creator: row.asCreator,
      },
      body: removed ? null : row.body,
      createdAt: row.createdAt,
      editedAt: removed ? null : row.editedAt,
      removed,
      replyCount: row.replyCount,
      lastReplyAt: row.lastReplyAt,
      mine,
      canEdit: mine && !removed && writes,
      canDelete: mine && !removed,
      canReply: row.parentId === null && !removed && writes,
      reactions: removed ? [] : [...reactions],
      canReact: !removed && writes,
      mentions: removed ? [] : [...mentions],
      pictures: removed ? [] : standingPictures(row),
    };
  }

  /** The names these messages mention, by message, in the order written. */
  async function mentionNames(
    tenant: TenantDb,
    messageIds: readonly string[],
  ): Promise<ReadonlyMap<string, string[]>> {
    if (messageIds.length === 0) return new Map();
    const rows = await tenant.chatMention.findMany({
      where: { messageId: { in: [...messageIds] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { messageId: true, label: true },
    });
    const names = new Map<string, string[]>();
    for (const row of rows)
      names.set(row.messageId, [...(names.get(row.messageId) ?? []), row.label]);
    return names;
  }

  /** Whom a text in this page's channels mentions (F-98, as in the forum). */
  function mentionsOf(
    reader: Reader,
    creatorId: string,
    handles: readonly string[],
    text: string,
  ): Promise<FoundMention[]> {
    return mentionsIn({
      creatorId,
      handles,
      text,
      handlesOf: mentionBox,
      team: reader.team,
      pageName: () => pageName(reader.tenant, creatorId),
      people: (ids) =>
        app.access.channelMentionables(reader.viewer, creatorId, { ids }, FORUM_MENTIONS_MAX),
    });
  }

  /** A message of this channel the reader may read; 404 for any other. */
  async function messageOf(reader: Reader, channelId: string, messageId: string) {
    if (!isUuid(messageId)) throw notFound();
    const row = await reader.tenant.chatMessage.findFirst({
      where: { id: messageId, channelId },
      select: MESSAGE_SELECT,
    });
    if (row === null) throw notFound();
    return row;
  }

  /** Tells every open page; a lost word only costs the page a refresh. */
  async function tell(request: FastifyRequest, event: ChannelChanged): Promise<void> {
    try {
      await channelEvents.say(event);
    } catch (error) {
      request.log.warn({ err: error, messageId: event.messageId }, 'channel event not sent');
    }
  }

  /** Marks the channel read by this person up to `at`; never back. */
  async function markRead(
    tenant: TenantDb,
    creatorId: string,
    channelId: string,
    userId: string,
    at: Date,
  ): Promise<void> {
    await tenant.chatRead.upsert({
      where: { channelId_userId: { channelId, userId } },
      create: { creatorId, channelId, userId, readAt: at },
      update: { readAt: at },
    });
  }

  // ── The studio: channels ───────────────────────────────────────────

  async function studioChannels(tenant: TenantDb) {
    const rows = await tenant.chatChannel.findMany({
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { ...CHANNEL_SELECT, _count: { select: { messages: true } } },
    });
    return rows.map((row) => studioView(row, row._count.messages));
  }

  function studioView(row: ChannelRow, messages: number): z.infer<typeof studioChannelView> {
    const access = accessOf(row);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      access,
      locked: isChannelLocked(access),
      messages,
    };
  }

  /** Checks a channel as sent; the tiers a channel already names may stay in the trash. */
  async function checkedChannel(
    tenant: TenantDb,
    body: z.infer<typeof channelBody>,
    kept: string[],
  ) {
    const name = channelNameProblem(body.name);
    if (name !== null) throw unprocessable(`channel_name_${name}`, 'Check the name');
    const description = channelDescriptionProblem(body.description);
    if (description !== null) {
      throw unprocessable(`channel_description_${description}`, 'Check the description');
    }
    const live = await tenant.tier.findMany({ where: { kind: 'paid' }, select: { id: true } });
    const paid = [...new Set([...live.map((tier) => tier.id), ...kept])];
    const problem = channelAccessProblem(body.access, paid);
    if (problem !== null) {
      throw unprocessable(`channel_${problem}`, 'Check who may read and write');
    }
    return {
      name: normalizeChannelName(body.name),
      description: normalizeChannelDescription(body.description),
      readAudience: body.access.read.audience,
      readTierIds: body.access.read.tierIds,
      writeAudience: body.access.write.audience,
      writeTierIds: body.access.write.tierIds,
    };
  }

  app.get(
    '/v1/creators/:creatorId/studio/channels',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The chat channels with who may read and write (C-1, F-98)',
        params: creatorParams,
        response: { 200: z.object({ channels: z.array(studioChannelView) }) },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const tenant = await teamOf(request, request.params.creatorId);
      return { channels: await studioChannels(tenant) };
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/channels',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Adds a channel at the end of the list (C-1)',
        params: creatorParams,
        body: channelBody,
        response: { 201: studioChannelView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const data = await checkedChannel(tenant, request.body, []);
      const created = await tenant.transaction(async (tx) => {
        const rows = await tx.chatChannel.findMany({
          orderBy: { position: 'desc' },
          select: { position: true },
        });
        if (rows.length >= CHANNELS_MAX) {
          throw conflict('channels_full', 'The page has as many channels as it may');
        }
        return tx.chatChannel.create({
          data: { creatorId, position: (rows[0]?.position ?? -1) + 1, ...data },
          select: CHANNEL_SELECT,
        });
      });
      return reply.code(201).send(studioView(created, 0));
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/channels/order',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Puts the channels in this order; every channel once',
        params: creatorParams,
        body: z.object({ channelIds: z.array(z.string()).max(CHANNELS_MAX * 2) }),
        response: { 200: z.object({ channels: z.array(studioChannelView) }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const { channelIds } = request.body;
      await tenant.transaction(async (tx) => {
        const rows = await tx.chatChannel.findMany({ select: { id: true } });
        const have = new Set(rows.map((row) => row.id));
        if (
          channelIds.length !== have.size ||
          new Set(channelIds).size !== channelIds.length ||
          !channelIds.every((id) => have.has(id))
        ) {
          throw unprocessable('channel_order_invalid', 'Name every channel once');
        }
        for (const [position, id] of channelIds.entries()) {
          await tx.chatChannel.update({ where: { id }, data: { position } });
        }
      });
      return { channels: await studioChannels(tenant) };
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/channels/:channelId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Changes a channel: its name, description and who may read and write',
        params: channelParams,
        body: channelBody,
        response: { 200: studioChannelView },
      },
    },
    async (request) => {
      const { creatorId, channelId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(channelId)) throw notFound();
      const found = await tenant.chatChannel.findUnique({
        where: { id: channelId },
        select: CHANNEL_SELECT,
      });
      if (found === null) throw notFound();
      const data = await checkedChannel(tenant, request.body, [
        ...found.readTierIds,
        ...found.writeTierIds,
      ]);
      const saved = await tenant.chatChannel.update({
        where: { id: channelId },
        data,
        select: { ...CHANNEL_SELECT, _count: { select: { messages: true } } },
      });
      return studioView(saved, saved._count.messages);
    },
  );

  app.delete(
    '/v1/creators/:creatorId/studio/channels/:channelId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Deletes a channel nobody wrote in',
        params: channelParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(channelId)) throw notFound();
      await tenant.transaction(async (tx) => {
        const found = await tx.chatChannel.findUnique({
          where: { id: channelId },
          select: { id: true, _count: { select: { messages: true } } },
        });
        if (found === null) throw notFound();
        // Messages, deleted ones too, stay with their channel.
        if (found._count.messages > 0) {
          throw conflict('channel_not_empty', 'Only a channel without messages can be deleted');
        }
        await tx.chatChannel.delete({ where: { id: channelId } });
      });
      return reply.code(204).send(null);
    },
  );

  // ── Fans: channels and messages ────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/channels',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The channels this viewer sees, what they may do in each, and news (C-1)',
        params: creatorParams,
        response: { 200: channelsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const reader = await readerOf(request, creatorId);
      const rows = await reader.tenant.chatChannel.findMany({
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: CHANNEL_SELECT,
      });
      const [rights, reads, displayName] = await Promise.all([
        rightsIn(
          reader,
          creatorId,
          rows.map((row) => row.id),
        ),
        reader.userId === null
          ? Promise.resolve([])
          : reader.tenant.chatRead.findMany({
              where: { userId: reader.userId },
              select: { channelId: true, readAt: true },
            }),
        reader.userId === null ? Promise.resolve(null) : db.accounts.displayNameOf(reader.userId),
      ]);
      const readAt = new Map(reads.map((row) => [row.channelId, row.readAt]));
      const restraint =
        [...rights.values()].find((found) => found.restraint !== null)?.restraint ?? null;
      return {
        channels: rows.flatMap((row) => {
          const found = rights.get(row.id);
          if (found === undefined) return [];
          return [
            {
              id: row.id,
              name: row.name,
              description: row.description,
              locked: isChannelLocked(accessOf(row)),
              read: refusalOf(found.read),
              write: refusalOf(found.write),
              news:
                reader.userId !== null &&
                found.read.allowed &&
                hasNews(row.lastMessageAt, readAt.get(row.id) ?? null),
            },
          ];
        }),
        me: { signedIn: reader.userId !== null, team: reader.team, restraint, displayName },
        limits: {
          messageMaxLength: MESSAGE_MAX_LENGTH,
          imagesMax: MESSAGE_IMAGES_MAX,
          pictureMaxBytes: maxBytes('channel_image', config.media),
        },
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/channels/:channelId/messages',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The newest messages of a channel, or those before one (C-2)',
        params: channelParams,
        querystring: z.object({ before: z.string().optional() }),
        response: { 200: messagesView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, channelId } = request.params;
      const reader = await readerOf(request, creatorId);
      const rights = await rightsOf(reader, creatorId, channelId);
      require(rights.read);
      const { before } = request.query;
      const cursor = before === undefined ? null : await messageOf(reader, channelId, before);
      const rows = await reader.tenant.chatMessage.findMany({
        where: {
          channelId,
          parentId: null,
          // A deleted message stays as a line only where its thread has answers.
          OR: [{ removedAt: null }, { replyCount: { gt: 0 } }],
          ...(cursor === null ? {} : { AND: [beyond(cursor, 'lt')] }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MESSAGES_PAGE_SIZE + 1,
        select: MESSAGE_SELECT,
      });
      const page = await pageName(reader.tenant, creatorId);
      const shown = rows.slice(0, MESSAGES_PAGE_SIZE).reverse();
      return {
        messages: await viewsOf(reader, shown, rights, page),
        more: rows.length > MESSAGES_PAGE_SIZE,
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'One message, as an open page reads it again when told it changed',
        params: messageParams,
        response: { 200: messageView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, channelId, messageId } = request.params;
      const reader = await readerOf(request, creatorId);
      const rights = await rightsOf(reader, creatorId, channelId);
      require(rights.read);
      const row = await messageOf(reader, channelId, messageId);
      return oneViewOf(reader, row, rights, creatorId);
    },
  );

  app.get(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId/thread',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'A message with the answers of its thread, oldest first (C-2, F-98 point 1)',
        params: messageParams,
        querystring: z.object({ after: z.string().optional() }),
        response: { 200: threadView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, channelId, messageId } = request.params;
      const reader = await readerOf(request, creatorId);
      const rights = await rightsOf(reader, creatorId, channelId);
      require(rights.read);
      const head = await messageOf(reader, channelId, messageId);
      if (head.parentId !== null) throw notFound();
      if (head.removedAt !== null && !showsDeleted(head)) throw notFound();
      const { after } = request.query;
      let cursor: { createdAt: Date; id: string } | null = null;
      if (after !== undefined) {
        const found = await messageOf(reader, channelId, after);
        if (found.parentId !== head.id) throw notFound();
        cursor = found;
      }
      const rows = await reader.tenant.chatMessage.findMany({
        where: {
          parentId: head.id,
          removedAt: null,
          ...(cursor === null ? {} : { AND: [beyond(cursor, 'gt')] }),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: THREAD_PAGE_SIZE + 1,
        select: MESSAGE_SELECT,
      });
      const page = await pageName(reader.tenant, creatorId);
      const [headView, ...replies] = await viewsOf(
        reader,
        [head, ...rows.slice(0, THREAD_PAGE_SIZE)],
        rights,
        page,
      );
      if (headView === undefined) throw notFound();
      // What the bell told of this thread is read once it is open.
      if (reader.userId !== null) {
        await markChannelBellRead(reader.tenant, {
          channelId,
          threadId: head.id,
          userId: reader.userId,
          at: now(),
        });
      }
      return { head: headView, replies, more: rows.length > THREAD_PAGE_SIZE };
    },
  );

  app.post(
    '/v1/creators/:creatorId/channels/:channelId/messages',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Writes a message in the channel, or an answer in a thread (C-2)',
        params: channelParams,
        body: newMessage,
        response: { 201: messageView },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const rights = await rightsOf(reader, creatorId, channelId);
      requireWrite(rights);
      await requireSwitchOn(db, 'channels');
      await writerName(reader, userId);
      const { parentId, mediaIds } = request.body;
      const images = messageImagesProblem(mediaIds.length);
      if (images !== null) throw unprocessable(`message_images_${images}`, 'Check the pictures');
      const problem = messageProblem(request.body.body, mediaIds.length);
      if (problem !== null) throw unprocessable(`message_${problem}`, 'Check the message');
      // Only ready pictures this person sent for the channels, each once.
      if (
        new Set(mediaIds).size !== mediaIds.length ||
        !mediaIds.every((id) => isUuid(id)) ||
        (mediaIds.length > 0 &&
          (await reader.tenant.media.count({
            where: {
              id: { in: mediaIds },
              purpose: 'channel_image',
              status: 'ready',
              deletedAt: null,
              uploadedBy: userId,
              chatMessages: { none: {} },
            },
          })) !== mediaIds.length)
      ) {
        throw unprocessable('message_images_unknown', 'Upload the pictures first');
      }
      if (parentId !== null) {
        const parent = await messageOf(reader, channelId, parentId);
        if (parent.parentId !== null) {
          throw unprocessable('message_parent_answer', 'Answer the message the thread starts with');
        }
        if (parent.removedAt !== null) {
          throw conflict('message_parent_deleted', 'The message was deleted');
        }
      }
      // Against floods: so many messages per minute, across the page's channels.
      const counted = await limiter.hit(
        `channel-message:${creatorId}:${userId}`,
        config.channels.messagesPerUserPerMinute,
        MINUTE_SECONDS,
      );
      if (!counted.allowed) throw new TooManyAttemptsError(counted.retryAfterSeconds);
      const body = normalizeMessage(request.body.body);
      const mentions = await mentionsOf(reader, creatorId, request.body.mentions, body);
      const team = await app.access.teamOf(creatorId);
      const at = now();
      const created = await reader.tenant.transaction(async (tx) => {
        const message = await tx.chatMessage.create({
          data: {
            creatorId,
            channelId,
            parentId,
            authorId: userId,
            asCreator: reader.team,
            body,
            createdAt: at,
          },
          select: { id: true },
        });
        await tx.chatMessageMedia.createMany({
          data: mediaIds.map((mediaId, position) => ({
            messageId: message.id,
            mediaId,
            channelId,
            creatorId,
            position,
          })),
        });
        await tx.chatMention.createMany({
          data: mentions.map((mention) => ({
            creatorId,
            channelId,
            messageId: message.id,
            userId: mention.userId,
            authorId: userId,
            label: mention.label,
            createdAt: at,
          })),
        });
        // The bell (F-98): whom it names, and everyone who wrote in the thread.
        const rung = await tx.chatMention.findMany({
          where: { messageId: message.id },
          select: { id: true, channelId: true, messageId: true, userId: true, authorId: true },
        });
        await ringForChannelMentions(tx, { creatorId, mentions: rung, team, at });
        if (parentId !== null) {
          await ringForThreadAnswer(tx, {
            creatorId,
            channelId,
            threadId: parentId,
            authorId: userId,
            at,
          });
        }
        // Whoever writes has read the channel up to their own message.
        await tx.chatRead.upsert({
          where: { channelId_userId: { channelId, userId } },
          create: { creatorId, channelId, userId, readAt: at },
          update: { readAt: at },
        });
        return tx.chatMessage.findUniqueOrThrow({
          where: { id: message.id },
          select: MESSAGE_SELECT,
        });
      });
      await tell(request, { creatorId, channelId, messageId: created.id, parentId });
      return reply.code(201).send(await oneViewOf(reader, created, rights, creatorId));
    },
  );

  app.put(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Edits one’s own message; it shows «bearbeitet»',
        params: messageParams,
        body: editedMessage,
        response: { 200: messageView },
      },
    },
    async (request) => {
      const { creatorId, channelId, messageId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const rights = await rightsOf(reader, creatorId, channelId);
      requireWrite(rights);
      await requireSwitchOn(db, 'channels');
      const found = await messageOf(reader, channelId, messageId);
      if (found.authorId !== userId || found.removedAt !== null) throw notFound();
      // Its pictures stay; beside them the text may go.
      const problem = messageProblem(request.body.body, found.pictures.length);
      if (problem !== null) throw unprocessable(`message_${problem}`, 'Check the message');
      // Each edit is later than the one before and than the message itself.
      const floor = Math.max(found.createdAt.getTime(), found.editedAt?.getTime() ?? 0) + 1;
      const at = new Date(Math.max(now().getTime(), floor));
      const saved = await reader.tenant.chatMessage.update({
        where: { id: found.id },
        data: { body: normalizeMessage(request.body.body), editedAt: at },
        select: MESSAGE_SELECT,
      });
      await tell(request, {
        creatorId,
        channelId,
        messageId: saved.id,
        parentId: saved.parentId,
      });
      return oneViewOf(reader, saved, rights, creatorId);
    },
  );

  app.delete(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Deletes one’s own message; with answers it stays as a line',
        params: messageParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId, messageId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      if (!isUuid(channelId) || !isUuid(messageId)) throw notFound();
      // One's own message can go also once the channel is no longer open to one.
      const found = await reader.tenant.chatMessage.findFirst({
        where: { id: messageId, channelId, authorId: userId, removedAt: null },
        select: { id: true, parentId: true, pictures: { select: { mediaId: true } } },
      });
      if (found === null) throw notFound();
      const at = now();
      const trashed = await reader.tenant.transaction(async (tx) => {
        await tx.chatMessage.update({
          where: { id: found.id },
          data: { removedAt: at, body: null },
        });
        // Its pictures go to the trash with it.
        const gone: string[] = [];
        for (const { mediaId } of found.pictures) {
          const moved = await tx.media.updateMany({
            where: { id: mediaId, deletedAt: null },
            data: { deletedAt: at },
          });
          if (moved.count > 0) gone.push(mediaId);
        }
        return gone;
      });
      for (const mediaId of trashed) {
        await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      }
      await tell(request, { creatorId, channelId, messageId: found.id, parentId: found.parentId });
      return reply.code(204).send(null);
    },
  );

  // ── Reactions (part 7b, F-98 point 3) ──────────────────────────────

  /** Gives or takes back one of the six reactions; the message as it now shows. */
  async function react(request: FastifyRequest, give: boolean) {
    const { creatorId, channelId, messageId, reaction } = request.params as z.infer<
      typeof reactionParams
    >;
    const reader = await readerOf(request, creatorId);
    const userId = signedIn(reader);
    const rights = await rightsOf(reader, creatorId, channelId);
    requireWrite(rights);
    await requireSwitchOn(db, 'channels');
    const found = await messageOf(reader, channelId, messageId);
    if (found.removedAt !== null) throw conflict('message_deleted', 'The message was deleted');
    if (!isChannelReaction(reaction)) {
      throw unprocessable('reaction_unknown', 'Choose one of the six reactions');
    }
    // Against floods of changes: so many per minute, across the page's channels.
    const counted = await limiter.hit(
      `channel-reaction:${creatorId}:${userId}`,
      config.channels.reactionsPerUserPerMinute,
      MINUTE_SECONDS,
    );
    if (!counted.allowed) throw new TooManyAttemptsError(counted.retryAfterSeconds);
    const key = { messageId_userId_reaction: { messageId: found.id, userId, reaction } };
    const had = await reader.tenant.chatReaction.findUnique({
      where: key,
      select: { userId: true },
    });
    if (give && had === null) {
      await reader.tenant.chatReaction.createMany({
        data: [{ messageId: found.id, userId, reaction, channelId, creatorId }],
        skipDuplicates: true,
      });
    } else if (!give && had !== null) {
      await reader.tenant.chatReaction.deleteMany({
        where: { messageId: found.id, userId, reaction },
      });
    }
    if ((had === null) === give) {
      await tell(request, { creatorId, channelId, messageId: found.id, parentId: found.parentId });
    }
    return oneViewOf(reader, found, rights, creatorId);
  }

  app.put(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId/reactions/:reaction',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Gives the message one of the six reactions, once (F-98 point 3)',
        params: reactionParams,
        response: { 200: messageView },
      },
    },
    async (request) => react(request, true),
  );

  app.delete(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId/reactions/:reaction',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Takes one’s reaction back (F-98 point 3)',
        params: reactionParams,
        response: { 200: messageView },
      },
    },
    async (request) => react(request, false),
  );

  app.get(
    '/v1/creators/:creatorId/channels/:channelId/mentions',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Whom the writer may mention with «@» in the channel, by the start of a name',
        params: channelParams,
        querystring: mentionsQuery,
        response: { 200: mentionsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, channelId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      // Only whoever may write there may mention, and so look up whom.
      requireWrite(await rightsOf(reader, creatorId, channelId));
      // Against reading out the page's members a name at a time; shared with the forum.
      await withinLimit(
        limiter,
        `forum-mention:${userId}`,
        config.forum.mentionLookupsPerUserPerHour,
      );
      const typed = singleLine(request.query.q);
      const page = reader.team ? null : await pageName(reader.tenant, creatorId);
      const team =
        page !== null && nameStartsWith(page, typed)
          ? [{ handle: TEAM_MENTION, name: page, team: true }]
          : [];
      // Nothing typed yet: only the team, never a list of the members.
      const people =
        typed === ''
          ? []
          : await app.access.channelMentionables(
              reader.viewer,
              creatorId,
              { prefix: typed },
              MENTION_SUGGESTIONS_MAX - team.length,
            );
      return {
        people: [
          ...team,
          ...people.map((person) => ({
            handle: mentionBox.handleOf(creatorId, person.id),
            name: person.name,
            team: false,
          })),
        ],
      };
    },
  );

  // ── Pictures (part 7b, F-98: up to 4 per message) ──────────────────

  app.post(
    '/v1/creators/:creatorId/channels/:channelId/media',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Starts the upload of a picture for a message: a signed link to the bucket',
        params: channelParams,
        body: uploadRequest,
        response: { 201: uploadResponse },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      // Only who may write in the channel uploads its pictures.
      requireWrite(await rightsOf(reader, creatorId, channelId));
      await requireSwitchOn(db, 'uploads');
      await requireSwitchOn(db, 'channels');
      const { fileName, contentType, byteSize } = request.body;
      if (!(PICTURE_TYPES as readonly string[]).includes(contentType)) {
        throw new ApiError(415, 'wrong_type', 'Pictures must be JPEG, PNG or WebP');
      }
      if (byteSize > maxBytes('channel_image', config.media)) {
        throw new ApiError(413, 'too_large', 'The file is larger than allowed');
      }
      const limit = await limiter.hit(
        `channel-picture:${userId}`,
        config.channels.picturesPerUserPerDay,
        DAY_SECONDS,
      );
      if (!limit.allowed) throw new TooManyAttemptsError(limit.retryAfterSeconds);
      const at = now();
      const ttl = config.media.uploadLinkTtlSeconds;
      const media = await reader.tenant.media.create({
        data: {
          creatorId,
          uploadedBy: userId,
          purpose: 'channel_image',
          fileName,
          declaredType: contentType,
          byteSize: BigInt(byteSize),
          createdAt: at,
          uploadExpiresAt: new Date(at.getTime() + ttl * 1000),
        },
        select: { id: true, status: true },
      });
      const upload = await storage.signUpload({
        key: uploadKey(creatorId, media.id),
        byteSize,
        contentType,
        expiresInSeconds: ttl,
      });
      return reply.code(201).send({ media, upload });
    },
  );

  /** A channel picture this person uploaded to the page; 404 for any other. */
  async function ownPicture(reader: Reader, userId: string, mediaId: string) {
    if (!isUuid(mediaId)) throw notFound();
    const media = await reader.tenant.media.findFirst({
      where: { id: mediaId, purpose: 'channel_image', uploadedBy: userId },
      select: { id: true, status: true },
    });
    if (media === null) throw notFound();
    return media;
  }

  app.post(
    '/v1/creators/:creatorId/channels/:channelId/media/:mediaId/complete',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Says the picture is in the bucket; the worker checks it',
        params: mediaParams,
        response: { 200: uploadView, 202: uploadView },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId, mediaId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      await rightsOf(reader, creatorId, channelId);
      const media = await ownPicture(reader, userId, mediaId);
      switch (media.status) {
        case 'ready':
          return reply.code(200).send(media);
        case 'rejected':
          throw conflict('upload_rejected', 'The file was refused; upload it again');
        case 'awaiting_upload': {
          if ((await storage.stat(uploadKey(creatorId, mediaId))) === null) {
            throw conflict('upload_missing', 'The file has not arrived yet');
          }
          await reader.tenant.media.updateMany({
            where: { id: mediaId, status: 'awaiting_upload' },
            data: { status: 'processing' },
          });
          break;
        }
        case 'processing':
          break;
      }
      await jobs.enqueue({ kind: 'process', creatorId, mediaId });
      return reply.code(202).send(await ownPicture(reader, userId, mediaId));
    },
  );

  app.get(
    '/v1/creators/:creatorId/channels/:channelId/media/:mediaId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Whether the worker has checked the picture',
        params: mediaParams,
        response: { 200: uploadView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, channelId, mediaId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      await rightsOf(reader, creatorId, channelId);
      return ownPicture(reader, userId, mediaId);
    },
  );

  app.put(
    '/v1/creators/:creatorId/channels/:channelId/read',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Marks the channel read up to now; the dot of news goes',
        params: channelParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const rights = await rightsOf(reader, creatorId, channelId);
      require(rights.read);
      const at = now();
      await markRead(reader.tenant, creatorId, channelId, userId, at);
      // And what the bell told of mentions in the channel itself.
      await markChannelBellRead(reader.tenant, { channelId, threadId: null, userId, at });
      return reply.code(204).send(null);
    },
  );

  // ── At once: the socket ────────────────────────────────────────────

  app.route({
    method: 'GET',
    url: '/v1/creators/:creatorId/channels/live',
    config: { auth: 'public', tenancy: { kind: 'creator' } },
    schema: {
      tags: ['Kanäle'],
      summary: 'WebSocket: which message of the page’s channels changed, as it happens',
      params: creatorParams,
    },
    async preHandler(request) {
      if (!request.ws) return;
      const origin = request.headers.origin;
      if (origin === undefined || !isPlatformOrigin(origin, config)) {
        throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
      }
      if (!isUuid(request.params.creatorId)) throw notFound();
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      throw new ApiError(426, 'upgrade_required', 'Open this as a WebSocket');
    },
    wsHandler(socket, request) {
      const { creatorId } = request.params;
      const viewer: Viewer = viewerFor(request.viewer);
      const key =
        viewer.kind === 'user'
          ? `${creatorId}:user:${viewer.userId}`
          : `${creatorId}:ip:${request.ip}`;
      if (!admit(socket, key)) return;
      const followed = followLive<ChannelChanged, LiveMessage>({
        listen: (onChange) => channelEvents.listen(creatorId, onChange),
        messageOf: async (event) => {
          const rights = await app.access.channelRights(viewer, creatorId, [event.channelId]);
          if (rights.get(event.channelId)?.read.allowed !== true) return null;
          return {
            type: 'message',
            channelId: event.channelId,
            messageId: event.messageId,
            parentId: event.parentId,
          };
        },
        ready: { type: 'ready' },
        // Signed out, the rights of each message are looked at anew; signed
        // in, the session must hold too.
        stillOpen: async () =>
          viewer.kind !== 'user' || (await sessionStillActive(db, config, request, now())),
        send: (message) => socket.send(JSON.stringify(message)),
        ping: () => socket.ping(),
        close: (code) => socket.close(code),
        recheckMs,
        lifetimeMs,
        onFailed: (error) =>
          request.log.warn({ err: error }, 'channel socket closed; the page reads afresh'),
      });
      socket.on('close', () => followed.release());
    },
  });

  /** Counts the socket against its person or address; false when there are too many. */
  function admit(socket: WebSocket, key: string): boolean {
    const tabs = (open.get(key) ?? 0) + 1;
    open.set(key, tabs);
    socket.on('close', () => {
      const left = (open.get(key) ?? 1) - 1;
      if (left === 0) open.delete(key);
      else open.set(key, left);
    });
    // The page says nothing; whatever it sends is let go.
    socket.on('message', () => undefined);
    if (tabs > MAX_CHANNEL_SOCKETS) {
      socket.close(CLOSE_TOO_MANY);
      return false;
    }
    return true;
  }
};

/** What an open page hears: ready, then which message changed. */
export type LiveMessage =
  | { readonly type: 'ready' }
  | {
      readonly type: 'message';
      readonly channelId: string;
      readonly messageId: string;
      readonly parentId: string | null;
    };
