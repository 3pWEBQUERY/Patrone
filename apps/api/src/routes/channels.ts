import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import type { ApiConfig } from '@aera/config';
import {
  DbRuleViolation,
  isUniqueViolation,
  isUuid,
  markChannelBellRead,
  translateDbError,
  ringForChannelMentions,
  ringForThreadAnswer,
  type Database,
  type TenantDb,
  type TenantModels,
} from '@aera/db';
import {
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_NAME_MAX_LENGTH,
  CHANNEL_REACTIONS,
  CHANNELS_MAX,
  DECISION_MAX_LENGTH,
  FORUM_AUDIENCES,
  FORUM_REPORT_GROUNDS,
  REPORT_TEXT_MAX_LENGTH,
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
  decisionProblem,
  filterHits,
  filterWordsAdded,
  hasNews,
  messageHeld,
  isChannelLocked,
  isChannelReaction,
  messageImagesProblem,
  messageProblem,
  normalizeChannelDescription,
  normalizeChannelName,
  normalizeMessage,
  normalizeModerationText,
  reactionCounts,
  reportDueAt,
  reportTextProblem,
  showsDeleted,
  singleLine,
  TEAM_MENTION,
  type ChannelAccess,
  type ChannelFilter,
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
import type { EmailOutbox } from '../email-outbox.js';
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
 * - Moderation together with the forum (part 7c, F-98 point 4): whoever may
 *   read a channel reports a message to the page's team, against its rules,
 *   or to the moderation of Aera, as illegal. The team works through its
 *   queue: it removes the message with a reason told to its author, or
 *   dismisses the report; who reported is not told to it. The team removes
 *   any message in its channels the same way, reported or not. A message
 *   the moderation of Aera locked is gone for everyone, as a deleted one.
 * - The page's word filter, shared with the forum (part 7c-2, F-98 point
 *   4), holds back a fan's message with a listed word: it shows
 *   «Wird geprüft» to its author and the team only, takes no answer,
 *   reaction or report and rings no bell, until the team releases it.
 *   Declined, it is deleted and its author told why. While it waits it is
 *   not edited, and an edit never brings a listed word into a message
 *   that is shown.
 */

export interface ChannelRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  channelEvents: ChannelEvents;
  storage: Storage;
  jobs: MediaJobs;
  /** Tells an author that the team removed their message (F-98 point 4). */
  emails: EmailOutbox;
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
    /**
     * Who wrote it, for the team only and only on a fan's standing message:
     * the person «Stummschalten» and «Sperren» act on (F-98 point 4).
     */
    person: z.string().nullable(),
  }),
  /** Null once deleted. */
  body: z.string().nullable(),
  createdAt: z.date(),
  editedAt: z.date().nullable(),
  removed: z.boolean(),
  /** Waits for the team's release: shown to its author and the team only (F-98). */
  held: z.boolean(),
  replyCount: z.number().int(),
  lastReplyAt: z.date().nullable(),
  mine: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  /** The team removes it, with a reason told to its author (F-98 point 4). */
  canRemove: z.boolean(),
  /** A signed-in fan reports it to the team or the moderation of Aera. */
  canReport: z.boolean(),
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

const reportBody = z.object({
  /** Against the rules of the page, to its team; or illegal, to the moderation of Aera. */
  ground: z.enum(FORUM_REPORT_GROUNDS),
  description: z.string().max(REPORT_TEXT_MAX_LENGTH * 4),
});

const removeBody = z.object({
  /** Told to the author by e-mail (F-98 point 4). */
  reason: z.string().max(DECISION_MAX_LENGTH * 4),
});

const reportParams = creatorParams.extend({ reportId: z.string() });

/** Open reports the team sees at once; the rest after it dealt with these. */
const CHANNEL_REPORTS_PAGE_SIZE = 50;

/** A report in the team's queue: the message it names, as the team sees it now. */
const queuedReport = z.object({
  id: z.string(),
  target: z.object({
    channelId: z.string(),
    channelName: z.string(),
    messageId: z.string(),
    /** The message whose thread it answers; null in the channel. */
    parentId: z.string().nullable(),
    /** The start of its words; null once gone, or for pictures only. */
    excerpt: z.string().nullable(),
    /** How many pictures it shows; 0 once gone. */
    pictures: z.number().int(),
    /** Its author: the display name, or the page's name for the team; null once gone. */
    authorName: z.string().nullable(),
    /** Deleted since, or locked by the moderation of Aera: only dismissing is left. */
    removed: z.boolean(),
  }),
  /** What the person saw. Who reported it is not told to the team. */
  description: z.string(),
  createdAt: z.date(),
});

const reportsView = z.object({
  /** Open reports, oldest first. */
  reports: z.array(queuedReport),
  /** All open reports, also those past this page. */
  total: z.number().int(),
});

/** The card «Moderation» beside the channels; filter and people are the forum's too. */
const moderationView = z.object({
  openReports: z.number().int(),
  /** Messages that wait for the team's release (F-98 point 4). */
  held: z.number().int(),
  /** Blocked on the page or muted now (F-95 point 4), in forum and channels alike. */
  restrained: z.number().int(),
  /** The word filter of forum and channels (F-98 point 4). */
  filter: z.boolean(),
  words: z.array(z.string()),
});

const editedMessage = z.object({ body: z.string().max(MESSAGE_MAX_LENGTH * 4) });

/** What waits the team sees at once; the rest after it dealt with these. */
const CHANNEL_HELD_PAGE_SIZE = 50;

const heldParams = creatorParams.extend({ messageId: z.string() });

/** A message that waits for the team's release, as its author wrote it. */
const heldItem = z.object({
  id: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  /** The message whose thread it answers; null in the channel. */
  parentId: z.string().nullable(),
  /** Its words as written; empty for pictures only. */
  text: z.string(),
  pictures: z.array(
    z.object({
      id: z.string(),
      width: z.number().int().nullable(),
      height: z.number().int().nullable(),
    }),
  ),
  /** Its author's display name; null for a deleted account. */
  authorName: z.string().nullable(),
  /** The words of the filter it holds. */
  words: z.array(z.string()),
  createdAt: z.date(),
});

const heldView = z.object({
  /** Oldest first. */
  items: z.array(heldItem),
  /** All that wait, also those past this page. */
  total: z.number().int(),
});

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
  lockedAt: true,
  heldAt: true,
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
  readonly lockedAt: Date | null;
  readonly heldAt: Date | null;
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

/**
 * Deleted by its author, removed by the team or with the account, or locked
 * by the moderation of Aera (F-98 point 4): its words are shown to nobody.
 */
function gone(row: { readonly removedAt: Date | null; readonly lockedAt: Date | null }): boolean {
  return row.removedAt !== null || row.lockedAt !== null;
}

/** A message whose words are shown: neither deleted nor locked. */
const SHOWN = { removedAt: null, lockedAt: null } as const;

/**
 * The messages this reader sees: what waits for the team (F-98 point 4)
 * only its author and the team.
 */
function seenBy(reader: { readonly team: boolean; readonly userId: string | null }) {
  if (reader.team) return {};
  return reader.userId === null
    ? { heldAt: null }
    : { OR: [{ heldAt: null }, { authorId: reader.userId }] };
}

const EXCERPT_LENGTH = 200;

/** The start of a text, cut at a word where it is long; at most EXCERPT_LENGTH characters. */
function excerptOf(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  if (chars.length <= EXCERPT_LENGTH) return chars.join('');
  const cut = chars.slice(0, EXCERPT_LENGTH - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > EXCERPT_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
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
  const { config, db, limiter, channelEvents, storage, jobs, emails, recheckMs, lifetimeMs, now } =
    deps;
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

  /** The word filter the page's forum and channels share (F-98 point 4). */
  async function filterOf(tenant: TenantDb, creatorId: string): Promise<ChannelFilter> {
    const settings = await tenant.forumSettings.findUnique({
      where: { creatorId },
      select: { filterOn: true, filterWords: true },
    });
    return { on: settings?.filterOn ?? false, words: settings?.filterWords ?? [] };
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
    const standing = rows.filter((row) => !gone(row)).map((row) => row.id);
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
    const removed = gone(row);
    const mine = reader.userId !== null && row.authorId === reader.userId;
    const writes = rights.write.allowed;
    // What waits for the team is read, or deleted by its author, nothing more.
    const held = !removed && row.heldAt !== null;
    const open = !removed && !held;
    return {
      id: row.id,
      channelId: row.channelId,
      parentId: row.parentId,
      author: {
        name: removed ? null : row.asCreator ? page : row.author.displayName,
        person: reader.team && !row.asCreator && !removed ? row.authorId : null,
        creator: row.asCreator,
      },
      body: removed ? null : row.body,
      createdAt: row.createdAt,
      editedAt: removed ? null : row.editedAt,
      removed,
      held,
      replyCount: row.replyCount,
      lastReplyAt: row.lastReplyAt,
      mine,
      canEdit: mine && open && writes,
      canDelete: mine && !removed,
      // The team removes any message with a reason; its own it deletes.
      // What waits it releases or declines in its queue.
      canRemove: reader.team && !mine && open,
      // Whoever reads reports what others wrote; the team removes it itself.
      canReport: reader.userId !== null && !reader.team && !mine && open,
      canReply: row.parentId === null && open && writes,
      reactions: open ? [...reactions] : [],
      canReact: open && writes,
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
      where: { id: messageId, channelId, ...seenBy(reader) },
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

  /**
   * The bell for a message others may now read (F-98): whom it names, and
   * everyone who wrote in its thread.
   */
  async function ringForMessage(
    tx: TenantModels,
    input: {
      creatorId: string;
      channelId: string;
      messageId: string;
      parentId: string | null;
      authorId: string;
      team: readonly string[];
      at: Date;
    },
  ): Promise<void> {
    const { creatorId, channelId, parentId, authorId, team, at } = input;
    const rung = await tx.chatMention.findMany({
      where: { messageId: input.messageId },
      select: { id: true, channelId: true, messageId: true, userId: true, authorId: true },
    });
    await ringForChannelMentions(tx, { creatorId, mentions: rung, team, at });
    if (parentId !== null) {
      await ringForThreadAnswer(tx, { creatorId, channelId, threadId: parentId, authorId, at });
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
          AND: [
            // A deleted message stays as a line only where its thread has answers.
            { OR: [SHOWN, { replyCount: { gt: 0 } }] },
            seenBy(reader),
            ...(cursor === null ? [] : [beyond(cursor, 'lt')]),
          ],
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
      if (gone(head) && !showsDeleted(head)) throw notFound();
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
          ...SHOWN,
          AND: [seenBy(reader), ...(cursor === null ? [] : [beyond(cursor, 'gt')])],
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
        if (gone(parent)) {
          throw conflict('message_parent_deleted', 'The message was deleted');
        }
        if (parent.heldAt !== null) throw conflict('message_held', 'It waits for the team');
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
      // A listed word holds it back for the team's release (F-98 point 4).
      const held = messageHeld(reader.team, await filterOf(reader.tenant, creatorId), body);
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
            heldAt: held ? at : null,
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
        // The bell rings once others may read it: now, or at its release.
        if (!held) {
          await ringForMessage(tx, {
            creatorId,
            channelId,
            messageId: message.id,
            parentId,
            authorId: userId,
            team,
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
      if (found.authorId !== userId || gone(found)) throw notFound();
      // The team reads it as it was written (F-98 point 4).
      if (found.heldAt !== null) throw conflict('message_held', 'It waits for the team');
      // Its pictures stay; beside them the text may go.
      const problem = messageProblem(request.body.body, found.pictures.length);
      if (problem !== null) throw unprocessable(`message_${problem}`, 'Check the message');
      const body = normalizeMessage(request.body.body);
      // What is shown never goes back to waiting: an edit brings in no listed word.
      const added = filterWordsAdded(
        reader.team,
        await filterOf(reader.tenant, creatorId),
        found.body ?? '',
        body,
      );
      if (added.length > 0) {
        throw unprocessable('message_filtered', 'Write it as a new message for the team');
      }
      // Each edit is later than the one before and than the message itself.
      const floor = Math.max(found.createdAt.getTime(), found.editedAt?.getTime() ?? 0) + 1;
      const at = new Date(Math.max(now().getTime(), floor));
      const saved = await reader.tenant.chatMessage.update({
        where: { id: found.id },
        data: { body, editedAt: at },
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

  // ── Moderation (part 7c, F-98 point 4) ─────────────────────────────

  /**
   * Removes a message for the team: its words and pictures go, as when its
   * author deletes it, and every open report on it closes as removed with
   * the team's reason. What to tell its author, null for the team's own.
   */
  async function removeForTeam(
    tenant: TenantDb,
    target: { channelId: string; messageId: string },
    reason: string,
    actor: string,
    at: Date,
  ) {
    return tenant.transaction(async (tx) => {
      const found = await tx.chatMessage.findFirst({
        // What waits the team declines in its queue.
        where: { id: target.messageId, channelId: target.channelId, ...SHOWN, heldAt: null },
        select: {
          id: true,
          parentId: true,
          body: true,
          asCreator: true,
          channel: { select: { name: true } },
          author: { select: { email: true, locale: true, anonymizedAt: true } },
          pictures: { select: { mediaId: true } },
        },
      });
      if (found === null) return null;
      await tx.chatMessage.update({
        where: { id: found.id },
        data: { removedAt: at, body: null },
      });
      const trashed: string[] = [];
      for (const { mediaId } of found.pictures) {
        const moved = await tx.media.updateMany({
          where: { id: mediaId, deletedAt: null },
          data: { deletedAt: at },
        });
        if (moved.count > 0) trashed.push(mediaId);
      }
      const closed = await tx.chatReport.updateMany({
        where: { messageId: found.id, status: 'open' },
        data: { status: 'removed', decision: reason, closedBy: actor, closedAt: at },
      });
      return { found, trashed, closed: closed.count };
    });
  }

  /** After a removal: pictures to their place in the trash, pages told, the author told. */
  async function afterRemoval(
    request: FastifyRequest,
    creatorId: string,
    channelId: string,
    removal: NonNullable<Awaited<ReturnType<typeof removeForTeam>>>,
    reason: string,
  ): Promise<void> {
    const { found, trashed } = removal;
    for (const mediaId of trashed) {
      await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
    }
    await tell(request, { creatorId, channelId, messageId: found.id, parentId: found.parentId });
    // What the team wrote under the page's name needs no e-mail; nor does a
    // deleted account. A failed e-mail does not undo the removal.
    if (found.asCreator || found.author.anonymizedAt !== null) return;
    try {
      const name = await pageName(db.forCreator(creatorId), creatorId);
      if (name === null) return;
      await emails.send({
        kind: 'channel_removed',
        to: found.author.email,
        locale: found.author.locale === 'en' ? 'en' : 'de-CH',
        pageName: name,
        channelName: found.channel.name,
        excerpt: found.body === null || found.body === '' ? null : excerptOf(found.body),
        outcome: 'removed',
        reason,
      });
    } catch (error) {
      request.log.error({ err: error, creatorId, messageId: found.id }, 'author not told');
    }
  }

  /** The team's reason, checked; told to the author. */
  function checkedDecision(text: string): string {
    const problem = decisionProblem(text);
    if (problem !== null) throw unprocessable(problem, 'Give a reason');
    return normalizeModerationText(text);
  }

  app.post(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId/report',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Reports a message to the team, or as illegal to the moderation (F-98, F-49)',
        params: messageParams,
        body: reportBody,
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const { creatorId, channelId, messageId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const rights = await rightsOf(reader, creatorId, channelId);
      require(rights.read);
      const found = await messageOf(reader, channelId, messageId);
      if (gone(found)) throw notFound();
      // The team removes what breaks its rules itself; nobody reports themselves.
      if (reader.team || found.authorId === userId) {
        throw new ApiError(403, 'channel_report_not_allowed', 'You cannot report this');
      }
      const problem = reportTextProblem(request.body.description);
      if (problem !== null) throw unprocessable(problem, 'Check the report');
      await withinLimit(limiter, `report:${userId}`, config.moderation.reportsPerUserPerHour);
      const description = normalizeModerationText(request.body.description);
      const at = now();
      if (request.body.ground === 'illegal') {
        const result = await db.moderation.report({
          target: { type: 'channel_message', creatorId, id: found.id },
          kind: 'report',
          reason: 'illegal',
          reporterUserId: userId,
          description,
          now: at,
          dueAt: reportDueAt('report', at, {
            reportHours: config.moderation.reportDueHours,
            spotCheckHours: config.moderation.spotCheckDueHours,
          }),
        });
        switch (result.status) {
          case 'not_found':
            throw notFound();
          case 'already_open':
            throw conflict('already_reported', 'Your report on this is still open');
          case 'created':
            return reply.code(201).send({ id: result.id });
        }
      }
      try {
        const created = await reader.tenant.chatReport.create({
          data: {
            creatorId,
            channelId,
            messageId: found.id,
            reporterId: userId,
            description,
            createdAt: at,
          },
          select: { id: true },
        });
        return reply.code(201).send({ id: created.id });
      } catch (error) {
        if (isUniqueViolation(error, 'channel_reports_open')) {
          throw conflict('already_reported', 'Your report on this is still open');
        }
        // Deleted or locked meanwhile: the guard finds nothing shown.
        if (translateDbError(error) instanceof DbRuleViolation) throw notFound();
        throw error;
      }
    },
  );

  app.post(
    '/v1/creators/:creatorId/channels/:channelId/messages/:messageId/remove',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The team removes a message, with a reason told to its author (F-98 point 4)',
        params: messageParams,
        body: removeBody,
        response: { 200: z.object({ closed: z.number().int() }) },
      },
    },
    async (request) => {
      const { creatorId, channelId, messageId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(channelId) || !isUuid(messageId)) throw notFound();
      const reason = checkedDecision(request.body.reason);
      const removal = await removeForTeam(
        tenant,
        { channelId, messageId },
        reason,
        viewerOf(request).user.id,
        now(),
      );
      if (removal === null) throw notFound();
      await afterRemoval(request, creatorId, channelId, removal, reason);
      return { closed: removal.closed };
    },
  );

  /** What waits for the team's release: neither deleted nor locked. */
  const HELD = { heldAt: { not: null }, ...SHOWN } as const;

  /** The people kept out of writing now: blocked on the page, or muted (F-95 point 4). */
  async function restrainedCount(tenant: TenantDb, at: Date): Promise<number> {
    const [blocks, mutes] = await Promise.all([
      tenant.inboxBlock.findMany({ select: { userId: true } }),
      tenant.forumMute.findMany({ where: { mutedUntil: { gt: at } }, select: { userId: true } }),
    ]);
    return new Set([...blocks, ...mutes].map((row) => row.userId)).size;
  }

  app.get(
    '/v1/creators/:creatorId/studio/channels/moderation',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The card «Moderation» beside the channels: queues and the shared filter',
        params: creatorParams,
        response: { 200: moderationView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const [openReports, held, restrained, filter] = await Promise.all([
        tenant.chatReport.count({ where: { status: 'open' } }),
        tenant.chatMessage.count({ where: HELD }),
        restrainedCount(tenant, now()),
        filterOf(tenant, creatorId),
      ]);
      return { openReports, held, restrained, filter: filter.on, words: [...filter.words] };
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/channels/reports',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The open reports on channel messages, oldest first (F-98 point 4)',
        params: creatorParams,
        response: { 200: reportsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const [rows, total, name] = await Promise.all([
        tenant.chatReport.findMany({
          where: { status: 'open' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: CHANNEL_REPORTS_PAGE_SIZE,
          select: {
            id: true,
            description: true,
            createdAt: true,
            message: {
              select: {
                id: true,
                channelId: true,
                parentId: true,
                body: true,
                asCreator: true,
                removedAt: true,
                lockedAt: true,
                author: { select: { displayName: true } },
                channel: { select: { name: true } },
                pictures: { select: { mediaId: true } },
              },
            },
          },
        }),
        tenant.chatReport.count({ where: { status: 'open' } }),
        pageName(tenant, creatorId),
      ]);
      return {
        reports: rows.map((row) => {
          const { message } = row;
          // Deleted, or locked by the moderation of Aera: gone for the team too.
          const removed = gone(message);
          return {
            id: row.id,
            target: {
              channelId: message.channelId,
              channelName: message.channel.name,
              messageId: message.id,
              parentId: message.parentId,
              excerpt:
                removed || message.body === null || message.body === ''
                  ? null
                  : excerptOf(message.body),
              pictures: removed ? 0 : message.pictures.length,
              authorName: removed ? null : message.asCreator ? name : message.author.displayName,
              removed,
            },
            description: row.description,
            createdAt: row.createdAt,
          };
        }),
        total,
      };
    },
  );

  /** An open report of the team's queue, by its id. */
  async function openReportOf(tenant: TenantDb, reportId: string) {
    const found = isUuid(reportId)
      ? await tenant.chatReport.findFirst({
          where: { id: reportId, status: 'open' },
          select: { channelId: true, messageId: true },
        })
      : null;
    if (found === null) throw notFound();
    return found;
  }

  app.post(
    '/v1/creators/:creatorId/studio/channels/reports/:reportId/remove',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Removes the message a report names, with a reason told to its author (F-98)',
        params: reportParams,
        body: removeBody,
        response: { 200: z.object({ closed: z.number().int() }) },
      },
    },
    async (request) => {
      const { creatorId, reportId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const reason = checkedDecision(request.body.reason);
      const target = await openReportOf(tenant, reportId);
      const removal = await removeForTeam(tenant, target, reason, viewerOf(request).user.id, now());
      if (removal === null) throw conflict('channel_report_gone', 'It is deleted already');
      await afterRemoval(request, creatorId, target.channelId, removal, reason);
      return { closed: removal.closed };
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/channels/reports/:reportId/dismiss',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Dismisses the reports on the message this one names: it stays (F-98)',
        params: reportParams,
        response: { 200: z.object({ closed: z.number().int() }) },
      },
    },
    async (request) => {
      const { creatorId, reportId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const actor = viewerOf(request).user.id;
      const target = await openReportOf(tenant, reportId);
      // The team decides about the message, not about each report.
      const { count } = await tenant.chatReport.updateMany({
        where: { messageId: target.messageId, status: 'open' },
        data: { status: 'dismissed', decision: null, closedBy: actor, closedAt: now() },
      });
      return { closed: count };
    },
  );

  // ── What waits for the team (part 7c-2, F-98 point 4) ──────────────

  app.get(
    '/v1/creators/:creatorId/studio/channels/held',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'The messages that wait for the team’s release, oldest first (F-98 point 4)',
        params: creatorParams,
        response: { 200: heldView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const [rows, total, filter] = await Promise.all([
        tenant.chatMessage.findMany({
          where: HELD,
          orderBy: [{ heldAt: 'asc' }, { id: 'asc' }],
          take: CHANNEL_HELD_PAGE_SIZE,
          select: {
            ...MESSAGE_SELECT,
            author: { select: { displayName: true, anonymizedAt: true } },
            channel: { select: { name: true } },
          },
        }),
        tenant.chatMessage.count({ where: HELD }),
        filterOf(tenant, creatorId),
      ]);
      return {
        items: rows.map((row) => ({
          id: row.id,
          channelId: row.channelId,
          channelName: row.channel.name,
          parentId: row.parentId,
          text: row.body ?? '',
          pictures: standingPictures(row),
          authorName: row.author.anonymizedAt === null ? row.author.displayName : null,
          words: filterHits([row.body ?? ''], filter.words),
          createdAt: row.createdAt,
        })),
        total,
      };
    },
  );

  /** A message that waits, by id; 404 where none waits, 409 once its author deleted it. */
  async function heldOf(tx: TenantModels, messageId: string) {
    if (!isUuid(messageId)) throw notFound();
    const found = await tx.chatMessage.findFirst({
      where: { id: messageId, heldAt: { not: null } },
      select: {
        id: true,
        channelId: true,
        parentId: true,
        authorId: true,
        body: true,
        removedAt: true,
        lockedAt: true,
        channel: { select: { name: true } },
        author: { select: { email: true, locale: true, anonymizedAt: true } },
        pictures: { select: { mediaId: true } },
      },
    });
    if (found === null) throw notFound();
    if (gone(found)) throw conflict('channel_held_gone', 'It is deleted already');
    return found;
  }

  app.post(
    '/v1/creators/:creatorId/studio/channels/held/:messageId/release',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Releases a message: from now on everyone who reads the channel sees it (F-98)',
        params: heldParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, messageId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const team = await app.access.teamOf(creatorId);
      const at = now();
      const released = await tenant.transaction(async (tx) => {
        const found = await heldOf(tx, messageId);
        await tx.chatMessage.update({ where: { id: found.id }, data: { heldAt: null } });
        // Whom it names, and the thread it answers, hear of it now.
        await ringForMessage(tx, {
          creatorId,
          channelId: found.channelId,
          messageId: found.id,
          parentId: found.parentId,
          authorId: found.authorId,
          team,
          at,
        });
        return found;
      });
      await tell(request, {
        creatorId,
        channelId: released.channelId,
        messageId: released.id,
        parentId: released.parentId,
      });
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/channels/held/:messageId/decline',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Kanäle'],
        summary: 'Declines a message: it is deleted and its author told why (F-98 point 4)',
        params: heldParams,
        body: removeBody,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, messageId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const reason = checkedDecision(request.body.reason);
      const at = now();
      const { found, trashed } = await tenant.transaction(async (tx) => {
        const held = await heldOf(tx, messageId);
        // It stays held, so that it never counts as shown.
        await tx.chatMessage.update({
          where: { id: held.id },
          data: { removedAt: at, body: null },
        });
        const moved: string[] = [];
        for (const { mediaId } of held.pictures) {
          const done = await tx.media.updateMany({
            where: { id: mediaId, deletedAt: null },
            data: { deletedAt: at },
          });
          if (done.count > 0) moved.push(mediaId);
        }
        return { found: held, trashed: moved };
      });
      for (const mediaId of trashed) {
        await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      }
      await tell(request, {
        creatorId,
        channelId: found.channelId,
        messageId: found.id,
        parentId: found.parentId,
      });
      // A deleted account is told nothing; a failed e-mail undoes nothing.
      if (found.author.anonymizedAt === null) {
        try {
          const name = await pageName(tenant, creatorId);
          if (name !== null) {
            await emails.send({
              kind: 'channel_removed',
              to: found.author.email,
              locale: found.author.locale === 'en' ? 'en' : 'de-CH',
              pageName: name,
              channelName: found.channel.name,
              excerpt: found.body === null || found.body === '' ? null : excerptOf(found.body),
              outcome: 'declined',
              reason,
            });
          }
        } catch (error) {
          request.log.error({ err: error, creatorId, messageId: found.id }, 'author not told');
        }
      }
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
    if (gone(found)) throw conflict('message_deleted', 'The message was deleted');
    if (found.heldAt !== null) throw conflict('message_held', 'It waits for the team');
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
