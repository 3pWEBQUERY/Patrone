import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  blockFan,
  conversationOfFan,
  DbRuleViolation,
  followWhenWriting,
  isUniqueViolation,
  isUuid,
  liftForumMute,
  markTopicBellRead,
  markTopicSeen,
  muteInForum,
  ringForWriting,
  setFollowing,
  setSaved,
  translateDbError,
  unblockFan,
  type Database,
  type TenantDb,
  type TenantModels,
} from '@aera/db';
import {
  BEST_PERIODS,
  bestSince,
  decisionProblem,
  FORUM_REPORT_GROUNDS,
  FORUM_REPORTS_PAGE_SIZE,
  normalizeModerationText,
  reportDueAt,
  reportTextProblem,
  REPORT_TEXT_MAX_LENGTH,
  DECISION_MAX_LENGTH,
  FORUM_AUDIENCES,
  FORUM_DESCRIPTION_MAX_LENGTH,
  FORUM_LABEL_MAX_LENGTH,
  FORUM_LABELS_MAX,
  FORUM_NAME_MAX_LENGTH,
  FORUM_RULE_MAX_LENGTH,
  FORUM_RULES_MAX,
  FORUM_FILTER_WORD_MAX_LENGTH,
  FORUM_FILTER_WORDS_MAX,
  FORUM_HELD_PAGE_SIZE,
  FORUM_HOLD_REASONS,
  filterHits,
  filterWordsProblem,
  forumHoldReason,
  normalizeFilterWords,
  type ForumHoldReason,
  forumAccessProblem,
  forumDescriptionProblem,
  forumLabelProblem,
  forumNameProblem,
  forumRulesProblem,
  mayChooseAnswer,
  normalizeForumLabel,
  normalizeForumRules,
  PINNED_PER_FORUM_MAX,
  isForumLocked,
  linkUrlProblem,
  normalizeForumDescription,
  normalizeForumName,
  normalizeLinkUrl,
  normalizeReply,
  normalizeTopicBody,
  normalizeTopicTitle,
  POLL_OPTION_MAX_LENGTH,
  POLL_OPTIONS_MAX,
  pollOptionsProblem,
  REPLIES_PAGE_SIZE,
  REPLY_DEPTH_SHOWN,
  REPLY_MAX_LENGTH,
  REPLY_ORDERS,
  replyDepth,
  replyProblem,
  singleLine,
  TOPIC_BODY_MAX_LENGTH,
  TOPIC_IMAGES_MAX,
  TOPIC_KINDS,
  TOPIC_ORDERS,
  FORUM_TOPIC_LISTS,
  TOPIC_TITLE_MAX_LENGTH,
  topicBodyProblem,
  topicImagesProblem,
  topicTitleProblem,
  TOPICS_PAGE_SIZE,
  FORUM_RESTRAINTS_PAGE_SIZE,
  forumMuteUntil,
  forumRestraintOf,
  type ForumAudience,
  type ReplyOrder,
  type TopicKind,
  type TopicOrder,
  SEARCH_MAX_LENGTH,
  searchTerms,
  FORUM_MENTIONS_MAX,
  MENTION_QUERY_MAX_LENGTH,
  MENTION_SUGGESTIONS_MAX,
  mentionsName,
  TEAM_MENTION,
} from '@aera/domain';
import { PICTURE_TYPES, maxBytes } from '@aera/media';
import { uploadKey, type Storage } from '@aera/storage';
import { viewerFor, type AccessResult, type ForumRights } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { createSecretBox } from '../auth/secret-box.js';
import { viewerOf } from '../auth/session.js';
import { ApiError, TooManyAttemptsError } from '../errors.js';
import type { EmailOutbox } from '../email-outbox.js';
import type { InboxEvents } from '../inbox-events.js';
import type { ForumMailJobs } from '../forum-mail-jobs.js';
import type { InboxJobs } from '../inbox-jobs.js';
import { announce } from './inbox.js';
import type { MediaJobs } from '../media-jobs.js';
import { notFound } from '../page-view.js';
import { requireSwitchOn } from '../switches.js';
import { tierNames } from '../studio.js';

/**
 * The forum of a page (§31 part 6a, F-94; PRD FO-1 to FO-6).
 *
 * - The team keeps areas in the studio: name, description, and who may
 *   read, start topics and answer (FO-2). An area is deleted once empty.
 * - Fans read, start topics, answer, vote and vote in polls as the one
 *   access check allows (rule 1). Writing always needs an account; writing
 *   is never open wider than reading.
 * - Whoever may not read an area sees its name and its topics' titles only
 *   (M-13, FO-17): the server sends no words, pictures, links or answers.
 * - A fan writes under the display name of their first comment; the team
 *   under the page's name (FO-9).
 * - Authors delete their own topics and answers. Deleted ones keep their
 *   place without words while answers hang on them.
 * - Pictures of a topic are uploaded by its author first, checked by the
 *   worker, and then named when the topic is created.
 *
 * Part 6b-1 (F-94 point 3, F-95; FO-7 to FO-9):
 * - The team makes labels; whoever starts a topic chooses one, and the team
 *   may change it later. Topics are filtered by label.
 * - The team marks its own topics as «Ankündigung», pins up to 3 topics per
 *   area (first in its list) and closes topics: a closed topic takes no
 *   new answers, votes or poll votes.
 * - Whoever started a topic, and the team, choose the answer that answers
 *   it: «Beantwortet».
 * - The rules of the forum: one list for all areas, shown when starting a
 *   topic.
 * - A fan's name carries the tier they hold now (FO-9).
 *
 * Part 6c-3 (F-96 point 4, FO-11):
 * - Whoever may start a topic in an area or answer a topic mentions people
 *   with «@»: members and followers of the page, whoever wrote in its forum
 *   as a fan, and the team under the page's name. The suggestions name
 *   each person by a handle that only this page's forum opens, never by
 *   their id, so that nobody links people across pages.
 * - Topics and answers keep whom they mention; their views name the
 *   mentions found in their words.
 *
 * Part 6c-4a (F-96 point 2): the bell. A new answer rings for those who
 * follow its topic, a mention for whom it names (the team as one row
 * under the page's name), once the writing is out: held writing rings when
 * the team releases it. Opening a topic marks its rows read.
 *
 * Part 6b-2 (F-95):
 * - Fans report topics and answers: against the rules of the page into the
 *   team's queue, illegal to the moderation of Aera.
 * - What a fan writes waits for the team where the word filter finds a word
 *   of its list in it, or where it is the first thing the person writes in
 *   this forum: «Wird geprüft». Until the team releases it, only its author
 *   and the team see it; nobody answers, votes on or reports it. Declined,
 *   it is deleted and its author told why.
 *
 * Part 6b-2c (F-95 point 4):
 * - The page's block holds in its forum too: the person reads on, but
 *   writes, rates and votes no more. The team blocks from the forum as from
 *   the inbox, and lifts the block in either.
 * - The team mutes a fan in the forum alone for 1, 7 or 30 days. The access
 *   check decides both: the team itself is never kept out.
 */

export interface ForumRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  storage: Storage;
  jobs: MediaJobs;
  emails: EmailOutbox;
  inboxJobs: InboxJobs;
  inboxEvents: InboxEvents;
  forumMails: ForumMailJobs;
  now: () => Date;
}

const DAY_SECONDS = 24 * 60 * 60;

const creatorParams = z.object({ creatorId: z.string() });
const forumParams = creatorParams.extend({ forumId: z.string() });
const labelParams = creatorParams.extend({ labelId: z.string() });
const topicParams = creatorParams.extend({ topicId: z.string() });
const replyParams = topicParams.extend({ replyId: z.string() });
const mediaParams = creatorParams.extend({ mediaId: z.string() });

const gateView = z.object({
  audience: z.enum(FORUM_AUDIENCES),
  /** The paid tiers of the audience «tiers»; empty otherwise. */
  tierIds: z.array(z.string()),
});

const accessView = z.object({ read: gateView, start: gateView, reply: gateView });

const studioForumView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  access: accessView,
  /** Not everyone may read it: shown with a lock. */
  locked: z.boolean(),
  /** Topics not deleted. */
  topics: z.number().int(),
});

const forumBody = z.object({
  name: z.string().max(FORUM_NAME_MAX_LENGTH * 4),
  description: z.string().max(FORUM_DESCRIPTION_MAX_LENGTH * 4),
  access: accessView,
});

/** Why a viewer may not do something; null where they may. */
const refusal = z.enum(['sign_in_required', 'no_entitlement']).nullable();

const fanForumView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  locked: z.boolean(),
  topics: z.number().int(),
  read: refusal,
  start: refusal,
  reply: refusal,
});

const labelView = z.object({ id: z.string(), name: z.string() });

/** Blocked on the whole page, or muted in the forum until a time (F-95 point 4). */
const restraintView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blocked') }),
  z.object({ kind: z.literal('muted'), until: z.date() }),
]);

const personParams = creatorParams.extend({ userId: z.string() });

/** A fan the team keeps out of writing, or could. */
const personView = z.object({
  id: z.string(),
  /** The display name, else the e-mail address; the team must know whom. */
  name: z.string(),
  restraint: restraintView.nullable(),
});

const peopleView = z.object({
  /** Those blocked or muted now, the newest first. */
  people: z.array(personView),
  /** All of them, also past this page. */
  total: z.number().int(),
});

const restraintBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('muted'),
    /** One of FORUM_MUTE_DAYS. */
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
  }),
  z.object({ kind: z.literal('blocked') }),
]);

const forumsView = z.object({
  forums: z.array(fanForumView),
  /** The labels of the forum, in their order (FO-7). */
  labels: z.array(labelView),
  /** The rules of the forum, for every area (F-95). */
  rules: z.array(z.string()),
  /** For the team: its queues and switches (F-95); null for anyone else. */
  moderation: z
    .object({
      /** Reports waiting in the team's queue. */
      openReports: z.number().int(),
      /** Topics and answers waiting for release. */
      held: z.number().int(),
      /** «Automatischer Filter» and its word list. */
      filter: z.boolean(),
      words: z.array(z.string()),
      /** «Neue Mitglieder: erster Beitrag wird geprüft». */
      firstPostReview: z.boolean(),
      /** Fans blocked or muted now (F-95 point 4). */
      restrained: z.number().int(),
    })
    .nullable(),
  me: z.object({
    signedIn: z.boolean(),
    /** Writes under the page's name. */
    team: z.boolean(),
    /** What keeps this person from writing here (F-95 point 4); null for the free. */
    restraint: restraintView.nullable(),
    /** Needed before a fan's first topic or answer; null until chosen. */
    displayName: z.string().nullable(),
  }),
  limits: z.object({
    titleMaxLength: z.number().int(),
    bodyMaxLength: z.number().int(),
    replyMaxLength: z.number().int(),
    imagesMax: z.number().int(),
    pollOptionsMax: z.number().int(),
    pollOptionMaxLength: z.number().int(),
    pictureMaxBytes: z.number().int(),
    labelMaxLength: z.number().int(),
    labelsMax: z.number().int(),
    rulesMax: z.number().int(),
    ruleMaxLength: z.number().int(),
    pinnedMax: z.number().int(),
    filterWordsMax: z.number().int(),
    filterWordMaxLength: z.number().int(),
  }),
});

const author = z.object({
  /**
   * The fan, for the team alone: whom it mutes or blocks (F-95 point 4).
   * Null for anyone else and where the team wrote.
   */
  person: z.string().nullable(),
  /** The display name, or the page's name for the team; null once deleted. */
  name: z.string().nullable(),
  /** Written by the team under the page's name (FO-9). */
  creator: z.boolean(),
  /** The tier a fan holds now, at their name (FO-9); null for the team and for others. */
  tier: z.string().nullable(),
});

const vote = z.union([z.literal(1), z.literal(-1)]).nullable();

const topicSummary = z.object({
  id: z.string(),
  forumId: z.string(),
  kind: z.enum(TOPIC_KINDS),
  title: z.string(),
  author,
  createdAt: z.date(),
  replyCount: z.number().int(),
  lastReplyAt: z.date().nullable(),
  score: z.number().int(),
  /** The area may not be read by this viewer: the title only (M-13). */
  locked: z.boolean(),
  /** The start of the words; null when locked. */
  excerpt: z.string().nullable(),
  /** The first picture of a picture topic; null when locked. */
  picture: z.object({ id: z.string() }).nullable(),
  /** The host a link topic points to; null when locked. */
  linkHost: z.string().nullable(),
  myVote: vote,
  mine: z.boolean(),
  /** The label chosen for it (FO-7). */
  label: labelView.nullable(),
  /** «Ankündigung», by the team (FO-8). */
  announcement: z.boolean(),
  /** Pinned by the team: first in its area (FO-8). */
  pinned: z.boolean(),
  /** Closed by the team: no new answers (FO-8). */
  closed: z.boolean(),
  /** An answer was chosen as the one that answers it: «Beantwortet» (FO-8). */
  answered: z.boolean(),
  /** «Gemeldet»: reports wait in the team's queue (F-95); false for anyone but the team. */
  reported: z.boolean(),
  /** «Wird geprüft»: waits for the team; seen by its author and the team alone (F-95). */
  held: z.boolean(),
  /** Answers since the reader last opened a topic they follow (FO-12); 0 otherwise. */
  newReplies: z.number().int(),
});

const topicsView = z.object({
  topics: z.array(topicSummary),
  /** Pass as `cursor` for the next topics; null at the end. */
  next: z.string().nullable(),
});

const pollView = z.object({
  options: z.array(z.object({ id: z.string(), label: z.string(), votes: z.number().int() })),
  total: z.number().int(),
  myOptionId: z.string().nullable(),
});

const topicView = topicSummary.extend({
  body: z.string(),
  linkUrl: z.string().nullable(),
  pictures: z.array(
    z.object({
      id: z.string(),
      width: z.number().int().nullable(),
      height: z.number().int().nullable(),
    }),
  ),
  poll: pollView.nullable(),
  votesUp: z.number().int(),
  votesDown: z.number().int(),
  canReply: z.boolean(),
  canVote: z.boolean(),
  canDelete: z.boolean(),
  /** The team: pins, closes, makes announcements and changes the label. */
  canModerate: z.boolean(),
  /** Whoever started it, and the team: chooses the answer that answers it. */
  canChooseAnswer: z.boolean(),
  /** Anyone but its author and the team may report it (F-95). */
  canReport: z.boolean(),
  /** The answer chosen; null without one. */
  answerReplyId: z.string().nullable(),
  forum: z.object({ id: z.string(), name: z.string() }),
  /** Signed in and able to read it: «Folgen» and «Speichern» (FO-12). */
  canFollow: z.boolean(),
  following: z.boolean(),
  saved: z.boolean(),
  /** The names its words mention with «@», to show them as mentions (F-96 point 4). */
  mentions: z.array(z.string()),
});

/**
 * An answer. The tree comes flat, each answer after the one it answers
 * (depth first); `parentId` and `depth` place it.
 */
const replyView = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  depth: z.number().int(),
  author,
  /** Null for a deleted answer that keeps its place for the answers to it. */
  body: z.string().nullable(),
  createdAt: z.date(),
  score: z.number().int(),
  replyCount: z.number().int(),
  myVote: vote,
  mine: z.boolean(),
  canDelete: z.boolean(),
  /** Anyone but its author and the team may report it (F-95). */
  canReport: z.boolean(),
  /** «Gemeldet»: reports wait in the team's queue (F-95); false for anyone but the team. */
  reported: z.boolean(),
  /** «Wird geprüft»: waits for the team; seen by its author and the team alone (F-95). */
  held: z.boolean(),
  /** Answers below the shown depth or past those loaded: open them on their own (FO-5). */
  more: z.boolean(),
  /** The names its words mention with «@» (F-96 point 4); none once deleted. */
  mentions: z.array(z.string()),
});

type ReplyView = z.infer<typeof replyView>;

const repliesView = z.object({
  replies: z.array(replyView),
  next: z.string().nullable(),
});

const offsetCursor = z
  .string()
  .regex(/^\d{1,6}$/)
  .optional();

const topicsQuery = z.object({
  forum: z.string().optional(),
  /** Only topics with this label (FO-7). */
  label: z.string().optional(),
  order: z.enum(TOPIC_ORDERS).default('popular'),
  /** For «Beste» (FO-6). */
  period: z.enum(BEST_PERIODS).default('all'),
  /**
   * The reader's own lists (FO-12): «Gefolgt», latest answer first, or
   * «Gespeichert», last saved first. The order and period do not apply.
   */
  list: z.enum(FORUM_TOPIC_LISTS).optional(),
  /**
   * The search (F-96 point 3): topics with every word in their title, text
   * or answers, in the areas the reader may read; a locked area finds nothing.
   */
  q: z.string().max(SEARCH_MAX_LENGTH).optional(),
  cursor: offsetCursor,
});

/**
 * The most topics one search finds, newest first; the order chosen then
 * sorts them. More hits than this would mean a search too broad to read.
 */
const FORUM_SEARCH_HITS_MAX = 1000;

const followBody = z.object({ following: z.boolean() });
const followView = z.object({ following: z.boolean() });
const saveBody = z.object({ saved: z.boolean() });
const saveView = z.object({ saved: z.boolean() });

const repliesQuery = z.object({
  order: z.enum(REPLY_ORDERS).default('best'),
  /** Opens the answers below this one (the continuation link, FO-5). */
  parent: z.string().optional(),
  cursor: offsetCursor,
});

/**
 * Whom a text mentions with «@» (F-96 point 4): handles from the
 * suggestions, `team` for the team. A mention counts where the text holds
 * «@» and the name.
 */
const mentionHandles = z
  .array(z.string().max(200))
  .max(FORUM_MENTIONS_MAX * 2)
  .default([]);

const newTopic = z.object({
  forumId: z.string(),
  kind: z.enum(TOPIC_KINDS),
  /** One of the forum's labels, or none (FO-7). */
  labelId: z.string().nullable().default(null),
  /** «Ankündigung»: for the team only (FO-8). */
  announcement: z.boolean().default(false),
  title: z.string().max(TOPIC_TITLE_MAX_LENGTH * 4),
  body: z
    .string()
    .max(TOPIC_BODY_MAX_LENGTH * 4)
    .default(''),
  linkUrl: z.string().max(8192).optional(),
  mediaIds: z
    .array(z.string())
    .max(TOPIC_IMAGES_MAX * 2)
    .default([]),
  pollOptions: z
    .array(z.string().max(POLL_OPTION_MAX_LENGTH * 4))
    .max(POLL_OPTIONS_MAX * 2)
    .default([]),
  mentions: mentionHandles,
});

const newReply = z.object({
  body: z.string().max(REPLY_MAX_LENGTH * 4),
  /** The answer this answers; none for an answer to the topic. */
  parentId: z.string().optional(),
  mentions: mentionHandles,
});

const mentionsQuery = z
  .object({
    /** What follows «@»: the start of a name. */
    q: z.string().max(MENTION_QUERY_MAX_LENGTH * 4),
    /** The topic answered, or the area a topic is started in. */
    topic: z.string().optional(),
    forum: z.string().optional(),
  })
  .refine((query) => (query.topic === undefined) !== (query.forum === undefined), {
    message: 'Name a topic or an area',
  });

const mentionsView = z.object({
  people: z.array(
    z.object({
      /** What to send back in `mentions`; opens in this page's forum only. */
      handle: z.string(),
      /** The name as «@» puts it into the text. */
      name: z.string(),
      /** The team, under the page's name. */
      team: z.boolean(),
    }),
  ),
});

/** What the team, or for the label also the author, changes on a topic (FO-7, FO-8). */
const marksBody = z
  .object({
    labelId: z.string().nullable().optional(),
    announcement: z.boolean().optional(),
    pinned: z.boolean().optional(),
    closed: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Change at least one mark',
  });

const labelBody = z.object({ name: z.string().max(FORUM_LABEL_MAX_LENGTH * 4) });
const rulesBody = z.object({
  rules: z.array(z.string().max(FORUM_RULE_MAX_LENGTH * 4)).max(FORUM_RULES_MAX * 4),
});

/** A report from the forum (F-95 point 1). */
const reportBody = z.object({
  /** Against the rules of the page, to its team; or illegal, to the moderation of Aera. */
  ground: z.enum(FORUM_REPORT_GROUNDS),
  description: z.string().max(REPORT_TEXT_MAX_LENGTH * 4),
});

const reportParams = creatorParams.extend({ reportId: z.string() });

/** A report in the team's queue: what it names, as the team sees it now. */
const queuedReport = z.object({
  id: z.string(),
  target: z.object({
    type: z.enum(['topic', 'reply']),
    topicId: z.string(),
    replyId: z.string().nullable(),
    /** The topic's title; null once the topic is deleted. */
    topicTitle: z.string().nullable(),
    /** The words reported: the start of the topic or the answer; null once deleted. */
    excerpt: z.string().nullable(),
    /** Its author: the display name, or the page's name for the team; null once deleted. */
    authorName: z.string().nullable(),
    /**
     * Deleted since, by its author or with the account, or locked by the
     * moderation of Aera: only dismissing is left.
     */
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

const removeBody = z.object({
  /** Told to the author by e-mail (F-95 point 1). */
  reason: z.string().max(DECISION_MAX_LENGTH * 4),
});

/** What the team switches and keeps for what waits (F-95 points 2 and 3). */
const moderationBody = z
  .object({
    filter: z.boolean().optional(),
    words: z
      .array(z.string().max(FORUM_FILTER_WORD_MAX_LENGTH * 4))
      .max(FORUM_FILTER_WORDS_MAX * 4)
      .optional(),
    firstPostReview: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Change at least one setting',
  });

const moderationView = z.object({
  filter: z.boolean(),
  words: z.array(z.string()),
  firstPostReview: z.boolean(),
});

const heldParams = creatorParams.extend({
  kind: z.enum(['topic', 'reply']),
  id: z.string(),
});

/** What waits for the team, whole, so that the team can decide on it. */
const heldItem = z.object({
  kind: z.enum(['topic', 'reply']),
  id: z.string(),
  topicId: z.string(),
  /** The topic: its own title, or the title of the topic answered. */
  topicTitle: z.string(),
  /** The text of the topic or the answer; empty for a topic without one. */
  text: z.string(),
  linkUrl: z.string().nullable(),
  pollOptions: z.array(z.string()),
  /** The pictures of a picture topic, for the team to look at: media ids. */
  pictures: z.array(z.string()),
  /** The display name of its author. */
  authorName: z.string().nullable(),
  reason: z.enum(FORUM_HOLD_REASONS),
  /** The words of the list found in it now. */
  words: z.array(z.string()),
  createdAt: z.date(),
});

const heldView = z.object({
  /** What waits, oldest first. */
  items: z.array(heldItem),
  /** All that waits, also past this page. */
  total: z.number().int(),
});

const voteBody = z.object({ value: z.union([z.literal(1), z.literal(-1), z.literal(0)]) });
const voteView = z.object({ score: z.number().int(), myVote: vote });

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

const AREA_SELECT = {
  id: true,
  name: true,
  description: true,
  readAudience: true,
  readTierIds: true,
  startAudience: true,
  startTierIds: true,
  replyAudience: true,
  replyTierIds: true,
  _count: { select: { topics: { where: { removedAt: null, lockedAt: null, heldAt: null } } } },
} as const;

interface AreaRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly readAudience: ForumAudience;
  readonly readTierIds: string[];
  readonly startAudience: ForumAudience;
  readonly startTierIds: string[];
  readonly replyAudience: ForumAudience;
  readonly replyTierIds: string[];
  readonly _count: { readonly topics: number };
}

function accessOf(row: AreaRow): z.infer<typeof accessView> {
  return {
    read: { audience: row.readAudience, tierIds: row.readTierIds },
    start: { audience: row.startAudience, tierIds: row.startTierIds },
    reply: { audience: row.replyAudience, tierIds: row.replyTierIds },
  };
}

const TOPIC_SELECT = {
  id: true,
  forumId: true,
  kind: true,
  title: true,
  body: true,
  linkUrl: true,
  authorId: true,
  asCreator: true,
  createdAt: true,
  replyCount: true,
  lastReplyAt: true,
  score: true,
  votesUp: true,
  votesDown: true,
  announcement: true,
  pinnedAt: true,
  closedAt: true,
  answerReplyId: true,
  heldAt: true,
  label: { select: { id: true, name: true } },
  author: { select: { displayName: true } },
  media: {
    orderBy: { position: 'asc' },
    select: {
      media: { select: { id: true, status: true, deletedAt: true, width: true, height: true } },
    },
  },
} as const;

interface TopicRow {
  readonly id: string;
  readonly forumId: string;
  readonly kind: TopicKind;
  readonly title: string | null;
  readonly body: string | null;
  readonly linkUrl: string | null;
  readonly authorId: string;
  readonly asCreator: boolean;
  readonly createdAt: Date;
  readonly replyCount: number;
  readonly lastReplyAt: Date | null;
  readonly score: number;
  readonly votesUp: number;
  readonly votesDown: number;
  readonly announcement: boolean;
  readonly pinnedAt: Date | null;
  readonly closedAt: Date | null;
  readonly answerReplyId: string | null;
  /** Waits for the team (F-95). */
  readonly heldAt: Date | null;
  readonly label: { readonly id: string; readonly name: string } | null;
  readonly author: { readonly displayName: string | null };
  readonly media: readonly {
    readonly media: {
      readonly id: string;
      readonly status: string;
      readonly deletedAt: Date | null;
      readonly width: number | null;
      readonly height: number | null;
    };
  }[];
}

const REPLY_SELECT = {
  id: true,
  parentId: true,
  depth: true,
  authorId: true,
  asCreator: true,
  body: true,
  createdAt: true,
  score: true,
  replyCount: true,
  lockedAt: true,
  heldAt: true,
  author: { select: { displayName: true } },
} as const;

interface ReplyRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly authorId: string;
  readonly asCreator: boolean;
  readonly body: string | null;
  readonly createdAt: Date;
  readonly score: number;
  readonly replyCount: number;
  /** Locked by the moderation: shown as a deleted answer (F-95). */
  readonly lockedAt: Date | null;
  /** Waits for the team (F-95). */
  readonly heldAt: Date | null;
  readonly author: { readonly displayName: string | null };
}

const EXCERPT_LENGTH = 200;

/** The start of a text, cut at a word where it is long. */
function excerptOf(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  if (chars.length <= EXCERPT_LENGTH) return chars.join('');
  const cut = chars.slice(0, EXCERPT_LENGTH).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > EXCERPT_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function refusalOf(result: AccessResult): 'sign_in_required' | 'no_entitlement' | null {
  if (result.allowed) return null;
  return result.reason === 'sign_in_required' ? 'sign_in_required' : 'no_entitlement';
}

/** Topics in the order chosen (FO-6), the pinned ones first (FO-8). */
function topicOrderBy(order: TopicOrder) {
  const pinned = { pinnedAt: { sort: 'desc' as const, nulls: 'last' as const } };
  switch (order) {
    case 'popular':
      return [pinned, { popularRank: 'desc' as const }, { id: 'desc' as const }];
    case 'new':
    case 'unanswered':
      return [pinned, { createdAt: 'desc' as const }, { id: 'desc' as const }];
    case 'best':
      return [
        pinned,
        { score: 'desc' as const },
        { createdAt: 'desc' as const },
        { id: 'desc' as const },
      ];
    case 'controversial':
      return [
        pinned,
        { controversy: 'desc' as const },
        { createdAt: 'desc' as const },
        { id: 'desc' as const },
      ];
  }
}

/** Answers in the order chosen (FO-6). */
function replyOrderBy(order: ReplyOrder) {
  switch (order) {
    case 'best':
      return [{ score: 'desc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
    case 'new':
      return [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    case 'old':
      return [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
  }
}

/** At most so many answers are loaded per level below the first. */
const REPLIES_PER_LEVEL = 200;

export const forumRoutes: FastifyPluginAsyncZod<ForumRouteDeps> = async (app, deps) => {
  const { config, db, limiter, storage, jobs, emails, forumMails, now } = deps;
  const conflict = (code: string, message: string) => new ApiError(409, code, message);

  /**
   * Hands a topic or an answer that is out for the others to the worker,
   * for the e-mails of its mentions and followers (F-96 point 2). The bell
   * rang already; should the queue be down, only the e-mails are lost.
   */
  async function mailWriting(
    request: FastifyRequest,
    input: Parameters<ForumMailJobs['written']>[0],
  ): Promise<void> {
    try {
      await forumMails.written(input);
    } catch (error) {
      request.log.warn(
        { err: error, topicId: input.topicId, replyId: input.replyId },
        'forum e-mails not queued',
      );
    }
  }
  /** Seals the people suggested for «@», each page with its own handles (F-96 point 4). */
  const mentionBox = createSecretBox(config.auth.encryptionKey, 'forum-mention');
  const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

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

  /** The rights of this reader in each of these areas; areas not there are left out. */
  async function rightsIn(
    reader: Reader,
    creatorId: string,
    forumIds: readonly string[],
  ): Promise<Map<string, ForumRights>> {
    const answers = await app.access.forumRights(reader.viewer, creatorId, forumIds);
    return new Map(
      [...answers].filter(
        ([, rights]) => rights.read.allowed || rights.read.reason !== 'not_found',
      ),
    );
  }

  /** The rights in one area; 404 where it is not there for this reader. */
  async function rightsOf(reader: Reader, creatorId: string, forumId: string) {
    if (!isUuid(forumId)) throw notFound();
    const rights = (await rightsIn(reader, creatorId, [forumId])).get(forumId);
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
      throw new ApiError(403, 'no_access', 'No access to this area');
    }
    throw notFound();
  }

  /**
   * Refuses a fan the team keeps out of writing (F-95 point 4), as the
   * client should tell it; the access check has refused them already.
   */
  function requireFree(rights: ForumRights): void {
    const { restraint } = rights;
    if (restraint === null) return;
    if (restraint.kind === 'blocked') {
      throw new ApiError(403, 'forum_blocked', 'The page has blocked you from writing');
    }
    throw new ApiError(403, 'forum_muted', 'You are muted in this forum for now');
  }

  /** Who may write here: neither kept out nor refused by the area's rules. */
  function requireWrite(rights: ForumRights, which: 'start' | 'reply'): void {
    requireFree(rights);
    require(rights[which]);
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

  /** The tier names fans among these authors hold now, by person (FO-9). */
  async function badgesOf(
    tenant: TenantDb,
    creatorId: string,
    rows: readonly { authorId: string; asCreator: boolean }[],
  ): Promise<ReadonlyMap<string, string>> {
    const fans = rows.filter((row) => !row.asCreator).map((row) => row.authorId);
    if (fans.length === 0) return new Map();
    const held = await db.members.tiersHeld(creatorId, fans, now());
    const names = await tierNames(tenant, [...held.values()]);
    return new Map(
      [...held].flatMap(([userId, tierId]) => {
        const name = names.get(tierId);
        return name === undefined ? [] : [[userId, name] as const];
      }),
    );
  }

  function authorOf(
    reader: Reader,
    row: { authorId: string; asCreator: boolean; author: { displayName: string | null } },
    removed: boolean,
    page: string | null,
    badges: ReadonlyMap<string, string>,
  ) {
    return {
      person: reader.team && !row.asCreator ? row.authorId : null,
      name: removed ? null : row.asCreator ? page : row.author.displayName,
      creator: row.asCreator,
      tier: removed || row.asCreator ? null : (badges.get(row.authorId) ?? null),
    };
  }

  /** The topic as a reader sees it in a list: the title only where the area is locked. */
  function summaryOf(
    row: TopicRow,
    readable: boolean,
    reader: Reader,
    page: string | null,
    myVote: 1 | -1 | null,
    badges: ReadonlyMap<string, string>,
    reported: ReadonlySet<string>,
    fresh: ReadonlyMap<string, number> = new Map(),
  ): z.infer<typeof topicSummary> {
    const picture = row.media.find(
      ({ media }) => media.status === 'ready' && media.deletedAt === null,
    );
    return {
      id: row.id,
      forumId: row.forumId,
      kind: row.kind,
      title: row.title ?? '',
      author: authorOf(reader, row, false, page, badges),
      createdAt: row.createdAt,
      replyCount: row.replyCount,
      lastReplyAt: row.lastReplyAt,
      score: row.score,
      locked: !readable,
      excerpt: readable && row.body !== null && row.body !== '' ? excerptOf(row.body) : null,
      picture: readable && picture !== undefined ? { id: picture.media.id } : null,
      linkHost: readable ? hostOf(row.linkUrl) : null,
      myVote: readable ? myVote : null,
      mine: reader.userId !== null && row.authorId === reader.userId,
      label: row.label,
      announcement: row.announcement,
      pinned: row.pinnedAt !== null,
      closed: row.closedAt !== null,
      answered: row.answerReplyId !== null,
      reported: reported.has(row.id),
      held: row.heldAt !== null,
      newReplies: readable ? (fresh.get(row.id) ?? 0) : 0,
    };
  }

  /**
   * How many answers came into each of these topics since the reader last
   * opened it, for the topics they follow (FO-12): answers of others that
   * are shown, not their own.
   */
  async function newRepliesOf(
    reader: Reader,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    if (reader.userId === null || ids.length === 0) return new Map();
    const follows = await reader.tenant.forumTopicFollow.findMany({
      where: { userId: reader.userId, following: true, topicId: { in: [...ids] } },
      select: { topicId: true, seenAt: true },
    });
    if (follows.length === 0) return new Map();
    const counts = await reader.tenant.forumReply.groupBy({
      by: ['topicId'],
      where: {
        removedAt: null,
        lockedAt: null,
        heldAt: null,
        authorId: { not: reader.userId },
        OR: follows.map((follow) => ({
          topicId: follow.topicId,
          createdAt: { gt: follow.seenAt },
        })),
      },
      _count: { _all: true },
    });
    return new Map(counts.map((count) => [count.topicId, count._count._all]));
  }

  /**
   * What waits for the team in a list: shown to its author alone (F-95).
   * The team finds what others wrote in its own list of what waits.
   */
  function listedFor(reader: Reader) {
    return reader.userId === null
      ? { heldAt: null }
      : { OR: [{ heldAt: null }, { authorId: reader.userId }] };
  }

  /** Nobody answers, votes on, marks or reports what waits for the team. */
  function requireShown(row: { heldAt: Date | null }): void {
    if (row.heldAt !== null) throw conflict('forum_held', 'It waits for the team');
  }

  /**
   * Why what this person writes now waits for the team, if it does (F-95
   * points 2 and 3): a word of the filter in it, or their first post in
   * this forum. What the team writes never waits.
   */
  async function holdFor(
    reader: Reader,
    creatorId: string,
    userId: string,
    texts: readonly string[],
  ): Promise<ForumHoldReason | null> {
    if (reader.team) return null;
    const settings = await reader.tenant.forumSettings.findUnique({
      where: { creatorId },
      select: { filterOn: true, filterWords: true, firstPostReview: true },
    });
    if (settings === null || (!settings.filterOn && !settings.firstPostReview)) return null;
    const shownBefore = settings.firstPostReview
      ? (
          await Promise.all([
            reader.tenant.forumTopic.findFirst({
              where: { authorId: userId, heldAt: null },
              select: { id: true },
            }),
            reader.tenant.forumReply.findFirst({
              where: { authorId: userId, heldAt: null },
              select: { id: true },
            }),
          ])
        ).some((row) => row !== null)
      : true;
    return forumHoldReason({
      team: false,
      filter: settings.filterOn,
      words: settings.filterWords,
      texts,
      firstPostReview: settings.firstPostReview,
      shownBefore,
    });
  }

  /**
   * Which of these topics, or answers with `replies`, wait in the team's
   * queue: for the team only, so that nobody else learns of a report.
   */
  async function reportedAmong(
    reader: Reader,
    ids: readonly string[],
    replies = false,
  ): Promise<ReadonlySet<string>> {
    if (!reader.team || ids.length === 0) return new Set();
    const rows = await reader.tenant.forumReport.findMany({
      where: {
        status: 'open',
        ...(replies ? { replyId: { in: [...ids] } } : { topicId: { in: [...ids] }, replyId: null }),
      },
      select: { topicId: true, replyId: true },
    });
    return new Set(rows.map((row) => (replies ? (row.replyId ?? '') : row.topicId)));
  }

  async function myTopicVotes(tenant: TenantDb, userId: string | null, ids: readonly string[]) {
    if (userId === null || ids.length === 0) return new Map<string, 1 | -1>();
    const rows = await tenant.forumTopicVote.findMany({
      where: { userId, topicId: { in: [...ids] } },
      select: { topicId: true, value: true },
    });
    return new Map(rows.map((row) => [row.topicId, row.value === 1 ? 1 : -1] as const));
  }

  /**
   * A topic that is not deleted, with the reader's rights in its area. One
   * that waits for the team is there for its author and the team alone.
   */
  async function topicOf(reader: Reader, creatorId: string, topicId: string) {
    if (!isUuid(topicId)) throw notFound();
    const topic = await reader.tenant.forumTopic.findFirst({
      where: {
        id: topicId,
        removedAt: null,
        lockedAt: null,
        ...(reader.team ? {} : listedFor(reader)),
      },
      select: TOPIC_SELECT,
    });
    if (topic === null) throw notFound();
    const rights = await rightsOf(reader, creatorId, topic.forumId);
    return { topic, rights };
  }

  async function labelsOf(tenant: TenantDb) {
    return tenant.forumLabel.findMany({
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
  }

  const NO_SETTINGS = {
    rules: [] as string[],
    filterOn: false,
    filterWords: [] as string[],
    firstPostReview: false,
  };

  async function settingsOf(tenant: TenantDb, creatorId: string) {
    const settings = await tenant.forumSettings.findUnique({
      where: { creatorId },
      select: { rules: true, filterOn: true, filterWords: true, firstPostReview: true },
    });
    return settings ?? NO_SETTINGS;
  }

  /** What waits for the team: topics and answers of topics still shown. */
  const HELD_TOPICS = { heldAt: { not: null }, removedAt: null, lockedAt: null } as const;
  const HELD_REPLIES = {
    heldAt: { not: null },
    removedAt: null,
    lockedAt: null,
    topic: { removedAt: null, lockedAt: null },
  } as const;

  async function heldCount(tenant: TenantDb): Promise<number> {
    const [topics, replies] = await Promise.all([
      tenant.forumTopic.count({ where: HELD_TOPICS }),
      tenant.forumReply.count({ where: HELD_REPLIES }),
    ]);
    return topics + replies;
  }

  /**
   * The fans kept out of writing now, by person: blocked on the page or
   * muted in its forum (F-95 point 4). The newest first.
   */
  async function restrainedPeople(tenant: TenantDb, at: Date) {
    const user = { select: { displayName: true, email: true } } as const;
    const [blocks, mutes] = await Promise.all([
      tenant.inboxBlock.findMany({ select: { userId: true, createdAt: true, user } }),
      tenant.forumMute.findMany({
        where: { mutedUntil: { gt: at } },
        select: { userId: true, mutedUntil: true, createdAt: true, user },
      }),
    ]);
    const people = new Map<
      string,
      { name: string; since: Date; blocked: boolean; mutedUntil: Date | null }
    >();
    for (const block of blocks) {
      people.set(block.userId, {
        name: block.user.displayName ?? block.user.email,
        since: block.createdAt,
        blocked: true,
        mutedUntil: null,
      });
    }
    for (const mute of mutes) {
      const known = people.get(mute.userId);
      people.set(mute.userId, {
        name: mute.user.displayName ?? mute.user.email,
        since: known === undefined || mute.createdAt > known.since ? mute.createdAt : known.since,
        blocked: known?.blocked ?? false,
        mutedUntil: mute.mutedUntil,
      });
    }
    return [...people]
      .map(([id, person]) => ({
        id,
        name: person.name,
        since: person.since,
        restraint: forumRestraintOf(person, at),
      }))
      .sort((a, b) => b.since.getTime() - a.since.getTime() || a.id.localeCompare(b.id));
  }

  async function restrainedCount(tenant: TenantDb): Promise<number> {
    return (await restrainedPeople(tenant, now())).length;
  }

  /**
   * A fan of this page's forum, as the team sees them: someone who wrote
   * in it as a fan, or whom the team keeps out already. Anyone else, the
   * team and deleted accounts are not found.
   */
  async function forumPerson(tenant: TenantDb, creatorId: string, userId: string) {
    if (!isUuid(userId)) throw notFound();
    const account = { select: { displayName: true, email: true, anonymizedAt: true } } as const;
    const [wrote, answered, block, mute, team] = await Promise.all([
      tenant.forumTopic.findFirst({
        where: { authorId: userId, asCreator: false },
        select: { author: account },
      }),
      tenant.forumReply.findFirst({
        where: { authorId: userId, asCreator: false },
        select: { author: account },
      }),
      tenant.inboxBlock.findFirst({ where: { userId }, select: { user: account } }),
      tenant.forumMute.findFirst({
        where: { userId },
        select: { mutedUntil: true, user: account },
      }),
      app.access.actsFor({ kind: 'user', userId }, creatorId),
    ]);
    const found = wrote?.author ?? answered?.author ?? block?.user ?? mute?.user ?? null;
    if (found === null || found.anonymizedAt !== null || team !== null) throw notFound();
    return {
      id: userId,
      name: found.displayName ?? found.email,
      restraint: forumRestraintOf(
        { blocked: block !== null, mutedUntil: mute?.mutedUntil ?? null },
        now(),
      ),
    };
  }

  /** Tells an open inbox that the page's block changed, where the fan wrote there. */
  async function blockChanged(
    request: FastifyRequest,
    tenant: TenantDb,
    creatorId: string,
    fanId: string,
  ): Promise<void> {
    const conversation = await conversationOfFan(tenant, fanId);
    if (conversation === null) return;
    await announce(deps, request.log, { creatorId, conversationId: conversation.id, fanId }, null);
  }

  /** A label of this page; a client error where there is none of that id. */
  async function labelOf(tenant: TenantDb, labelId: string): Promise<string> {
    const found = isUuid(labelId)
      ? await tenant.forumLabel.findUnique({ where: { id: labelId }, select: { id: true } })
      : null;
    if (found === null) throw unprocessable('topic_label_unknown', 'Choose one of the labels');
    return found.id;
  }

  // ── Mentions with «@» (F-96 point 4) ───────────────────────────────

  /** A person as the suggestions name them: sealed to this page, never their id. */
  function handleOf(creatorId: string, userId: string): string {
    const plain = Buffer.from(userId.replaceAll('-', ''), 'hex');
    return Buffer.from(mentionBox.seal(plain, creatorId)).toString('base64url');
  }

  /** The person behind a handle of this page; null for anything else. */
  function personOf(creatorId: string, handle: string): string | null {
    try {
      const hex = Buffer.from(
        mentionBox.open(Buffer.from(handle, 'base64url'), creatorId),
      ).toString('hex');
      if (hex.length !== 32) return null;
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    } catch {
      return null;
    }
  }

  /** Whether a name has a word that starts with what was typed, whatever the case. */
  function nameStartsWith(name: string, typed: string): boolean {
    const wanted = typed.toLowerCase();
    return name
      .toLowerCase()
      .split(' ')
      .some((_, index, words) => words.slice(index).join(' ').startsWith(wanted));
  }

  /**
   * Whom a text mentions, of the handles sent: the people the access check
   * still lets this writer mention, and the team under the page's name,
   * each once and only where the text holds «@» and the name. A handle
   * that does not open here is refused; one whose person may no longer be
   * mentioned, or who is not in the text, is left out.
   */
  async function mentionsIn(
    reader: Reader,
    creatorId: string,
    handles: readonly string[],
    text: string,
  ): Promise<{ userId: string | null; label: string }[]> {
    const sent = [...new Set(handles)];
    if (sent.length === 0) return [];
    if (sent.length > FORUM_MENTIONS_MAX) {
      throw unprocessable('mentions_too_many', `Mention at most ${FORUM_MENTIONS_MAX} people`);
    }
    const ids: string[] = [];
    let team = false;
    for (const handle of sent) {
      if (handle === TEAM_MENTION) {
        team = true;
        continue;
      }
      const userId = personOf(creatorId, handle);
      if (userId === null) throw unprocessable('mention_unknown', 'Choose whom to mention');
      ids.push(userId);
    }
    const [people, page] = await Promise.all([
      ids.length === 0
        ? Promise.resolve([])
        : app.access.forumMentionables(reader.viewer, creatorId, { ids }, FORUM_MENTIONS_MAX),
      // The team does not mention itself.
      team && !reader.team ? pageName(reader.tenant, creatorId) : Promise.resolve(null),
    ]);
    const found: { userId: string | null; label: string }[] = [];
    if (page !== null && mentionsName(text, page)) found.push({ userId: null, label: page });
    for (const person of people) {
      if (mentionsName(text, person.name)) found.push({ userId: person.id, label: person.name });
    }
    return found;
  }

  /** The names mentioned in these topics or answers, by id, for their views. */
  async function mentionNames(
    tenant: TenantDb,
    where: { topicId: string; replyId: null } | { replyId: { in: string[] } },
  ): Promise<ReadonlyMap<string, string[]>> {
    const rows = await tenant.forumMention.findMany({
      where,
      orderBy: { id: 'asc' },
      select: { topicId: true, replyId: true, label: true },
    });
    const names = new Map<string, string[]>();
    for (const row of rows) {
      const key = row.replyId ?? row.topicId;
      names.set(key, [...(names.get(key) ?? []), row.label]);
    }
    return names;
  }

  app.get(
    '/v1/creators/:creatorId/forum/mentions',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Whom the writer may mention with «@», by the start of a name (F-96 point 4)',
        params: creatorParams,
        querystring: mentionsQuery,
        response: { 200: mentionsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const { q, topic: topicId, forum: forumId } = request.query;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      // Only whoever may write there may mention, and so look up whom.
      if (topicId !== undefined) {
        const { topic, rights } = await topicOf(reader, creatorId, topicId);
        requireWrite(rights, 'reply');
        requireShown(topic);
        if (topic.closedAt !== null) {
          throw conflict('topic_closed', 'The topic takes no new answers');
        }
      } else {
        requireWrite(await rightsOf(reader, creatorId, forumId ?? ''), 'start');
      }
      // Against reading out the page's members a name at a time.
      await withinLimit(
        limiter,
        `forum-mention:${userId}`,
        config.forum.mentionLookupsPerUserPerHour,
      );
      const typed = singleLine(q);
      const page = reader.team ? null : await pageName(reader.tenant, creatorId);
      const team =
        page !== null && nameStartsWith(page, typed)
          ? [{ handle: TEAM_MENTION, name: page, team: true }]
          : [];
      // Nothing typed yet: only the team, never a list of the members.
      const people =
        typed === ''
          ? []
          : await app.access.forumMentionables(
              reader.viewer,
              creatorId,
              { prefix: typed },
              MENTION_SUGGESTIONS_MAX - team.length,
            );
      return {
        people: [
          ...team,
          ...people.map((person) => ({
            handle: handleOf(creatorId, person.id),
            name: person.name,
            team: false,
          })),
        ],
      };
    },
  );

  // ── The studio: areas ──────────────────────────────────────────────

  async function studioForums(tenant: TenantDb) {
    const rows = await tenant.forum.findMany({
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: AREA_SELECT,
    });
    return rows.map((row) => {
      const access = accessOf(row);
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        access,
        locked: isForumLocked(access),
        topics: row._count.topics,
      };
    });
  }

  /** Checks an area as sent; the tiers an area already names may stay in the trash. */
  async function checkedArea(tenant: TenantDb, body: z.infer<typeof forumBody>, kept: string[]) {
    const name = forumNameProblem(body.name);
    if (name !== null) throw unprocessable(`forum_name_${name}`, 'Check the name');
    const description = forumDescriptionProblem(body.description);
    if (description !== null) {
      throw unprocessable(`forum_description_${description}`, 'Check the description');
    }
    const live = await tenant.tier.findMany({ where: { kind: 'paid' }, select: { id: true } });
    const paid = [...new Set([...live.map((tier) => tier.id), ...kept])];
    const problem = forumAccessProblem(body.access, paid);
    if (problem !== null) throw unprocessable(`forum_${problem}`, 'Check who may read and write');
    return {
      name: normalizeForumName(body.name),
      description: normalizeForumDescription(body.description),
      readAudience: body.access.read.audience,
      readTierIds: body.access.read.tierIds,
      startAudience: body.access.start.audience,
      startTierIds: body.access.start.tierIds,
      replyAudience: body.access.reply.audience,
      replyTierIds: body.access.reply.tierIds,
    };
  }

  app.get(
    '/v1/creators/:creatorId/studio/forums',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The areas of the forum with who may read and write (FO-1, FO-2)',
        params: creatorParams,
        response: { 200: z.object({ forums: z.array(studioForumView) }) },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const tenant = await teamOf(request, request.params.creatorId);
      return { forums: await studioForums(tenant) };
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/forums',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Adds an area at the end of the list (FO-1)',
        params: creatorParams,
        body: forumBody,
        response: { 201: studioForumView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const data = await checkedArea(tenant, request.body, []);
      const created = await tenant.transaction(async (tx) => {
        const last = await tx.forum.findFirst({
          orderBy: { position: 'desc' },
          select: { position: true },
        });
        return tx.forum.create({
          data: { creatorId, position: (last?.position ?? -1) + 1, ...data },
          select: AREA_SELECT,
        });
      });
      const access = accessOf(created);
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        description: created.description,
        access,
        locked: isForumLocked(access),
        topics: 0,
      });
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/forums/:forumId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Changes an area: its name, description and who may read and write (FO-2)',
        params: forumParams,
        body: forumBody,
        response: { 200: studioForumView },
      },
    },
    async (request) => {
      const { creatorId, forumId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(forumId)) throw notFound();
      const found = await tenant.forum.findUnique({ where: { id: forumId }, select: AREA_SELECT });
      if (found === null) throw notFound();
      const kept = [...found.readTierIds, ...found.startTierIds, ...found.replyTierIds];
      const data = await checkedArea(tenant, request.body, kept);
      const saved = await tenant.forum.update({
        where: { id: forumId },
        data,
        select: AREA_SELECT,
      });
      const access = accessOf(saved);
      return {
        id: saved.id,
        name: saved.name,
        description: saved.description,
        access,
        locked: isForumLocked(access),
        topics: saved._count.topics,
      };
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/forums/order',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Puts the areas in this order; every area once',
        params: creatorParams,
        body: z.object({ forumIds: z.array(z.string()).max(1000) }),
        response: { 200: z.object({ forums: z.array(studioForumView) }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const { forumIds } = request.body;
      await tenant.transaction(async (tx) => {
        const rows = await tx.forum.findMany({ select: { id: true } });
        const have = new Set(rows.map((row) => row.id));
        if (
          forumIds.length !== have.size ||
          new Set(forumIds).size !== forumIds.length ||
          !forumIds.every((id) => have.has(id))
        ) {
          throw unprocessable('forum_order_invalid', 'Name every area once');
        }
        for (const [position, id] of forumIds.entries()) {
          await tx.forum.update({ where: { id }, data: { position } });
        }
      });
      return { forums: await studioForums(tenant) };
    },
  );

  app.delete(
    '/v1/creators/:creatorId/studio/forums/:forumId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Deletes an area without topics',
        params: forumParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, forumId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(forumId)) throw notFound();
      const found = await tenant.forum.findUnique({
        where: { id: forumId },
        select: { id: true, _count: { select: { topics: true } } },
      });
      if (found === null) throw notFound();
      // Topics, deleted ones too, keep their votes and answers: the area stays.
      if (found._count.topics > 0) {
        throw conflict('forum_not_empty', 'Only an area without topics can be deleted');
      }
      await tenant.forum.delete({ where: { id: forumId } });
      return reply.code(204).send(null);
    },
  );

  // ── The studio: labels and rules (FO-7, F-94 point 3, F-95) ────────

  app.post(
    '/v1/creators/:creatorId/studio/forum/labels',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Adds a label at the end of the list (FO-7)',
        params: creatorParams,
        body: labelBody,
        response: { 201: labelView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const created = await tenant.transaction(async (tx) => {
        const labels = await tx.forumLabel.findMany({
          orderBy: { position: 'desc' },
          select: { name: true, position: true },
        });
        if (labels.length >= FORUM_LABELS_MAX) {
          throw conflict('forum_labels_full', 'The forum has as many labels as it may');
        }
        const problem = forumLabelProblem(
          request.body.name,
          labels.map((label) => label.name),
        );
        if (problem !== null) throw unprocessable(`forum_label_${problem}`, 'Check the label');
        return tx.forumLabel.create({
          data: {
            creatorId,
            name: normalizeForumLabel(request.body.name),
            position: (labels[0]?.position ?? -1) + 1,
          },
          select: { id: true, name: true },
        });
      });
      return reply.code(201).send(created);
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/forum/labels/:labelId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Renames a label; its topics keep it',
        params: labelParams,
        body: labelBody,
        response: { 200: labelView },
      },
    },
    async (request) => {
      const { creatorId, labelId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(labelId)) throw notFound();
      return tenant.transaction(async (tx) => {
        const labels = await tx.forumLabel.findMany({ select: { id: true, name: true } });
        if (!labels.some((label) => label.id === labelId)) throw notFound();
        const problem = forumLabelProblem(
          request.body.name,
          labels.filter((label) => label.id !== labelId).map((label) => label.name),
        );
        if (problem !== null) throw unprocessable(`forum_label_${problem}`, 'Check the label');
        return tx.forumLabel.update({
          where: { id: labelId },
          data: { name: normalizeForumLabel(request.body.name) },
          select: { id: true, name: true },
        });
      });
    },
  );

  app.delete(
    '/v1/creators/:creatorId/studio/forum/labels/:labelId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Deletes a label; its topics keep going without one',
        params: labelParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, labelId } = request.params;
      const tenant = await teamOf(request, creatorId);
      if (!isUuid(labelId)) throw notFound();
      await tenant.transaction(async (tx) => {
        const found = await tx.forumLabel.findUnique({
          where: { id: labelId },
          select: { id: true },
        });
        if (found === null) throw notFound();
        await tx.forumTopic.updateMany({ where: { labelId }, data: { labelId: null } });
        await tx.forumLabel.delete({ where: { id: labelId } });
      });
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/forum/rules',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Sets the rules of the forum, for all areas (F-95)',
        params: creatorParams,
        body: rulesBody,
        response: { 200: z.object({ rules: z.array(z.string()) }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const problem = forumRulesProblem(request.body.rules);
      if (problem !== null) throw unprocessable(`forum_rules_${problem}`, 'Check the rules');
      const rules = normalizeForumRules(request.body.rules);
      const saved = await tenant.forumSettings.upsert({
        where: { creatorId },
        create: { creatorId, rules },
        update: { rules },
        select: { rules: true },
      });
      return { rules: saved.rules };
    },
  );

  // ── Fans: areas and topics ─────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/forum',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The areas this viewer sees, and what they may do in each (FO-2, M-13)',
        params: creatorParams,
        response: { 200: forumsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const reader = await readerOf(request, creatorId);
      const rows = await reader.tenant.forum.findMany({
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: AREA_SELECT,
      });
      const [rights, displayName] = await Promise.all([
        rightsIn(
          reader,
          creatorId,
          rows.map((row) => row.id),
        ),
        reader.userId === null ? Promise.resolve(null) : db.accounts.displayNameOf(reader.userId),
      ]);
      // Labels and rules belong to a forum this reader finds: with no area
      // there for them (a draft page, a forum switched off), they get none.
      const shown = reader.team || rights.size > 0;
      const [labels, settings, openReports, held, restrained] = shown
        ? await Promise.all([
            labelsOf(reader.tenant),
            settingsOf(reader.tenant, creatorId),
            reader.team ? reader.tenant.forumReport.count({ where: { status: 'open' } }) : null,
            reader.team ? heldCount(reader.tenant) : 0,
            reader.team ? restrainedCount(reader.tenant) : 0,
          ])
        : [[], NO_SETTINGS, null, 0, 0];
      const restraint =
        [...rights.values()].find((found) => found.restraint !== null)?.restraint ?? null;
      return {
        forums: rows.flatMap((row) => {
          const found = rights.get(row.id);
          if (found === undefined) return [];
          return [
            {
              id: row.id,
              name: row.name,
              description: row.description,
              locked: isForumLocked(accessOf(row)),
              topics: row._count.topics,
              read: refusalOf(found.read),
              start: refusalOf(found.start),
              reply: refusalOf(found.reply),
            },
          ];
        }),
        labels,
        rules: settings.rules,
        moderation:
          openReports === null
            ? null
            : {
                openReports,
                held,
                filter: settings.filterOn,
                words: settings.filterWords,
                firstPostReview: settings.firstPostReview,
                restrained,
              },
        me: { signedIn: reader.userId !== null, team: reader.team, restraint, displayName },
        limits: {
          titleMaxLength: TOPIC_TITLE_MAX_LENGTH,
          bodyMaxLength: TOPIC_BODY_MAX_LENGTH,
          replyMaxLength: REPLY_MAX_LENGTH,
          imagesMax: TOPIC_IMAGES_MAX,
          pollOptionsMax: POLL_OPTIONS_MAX,
          pollOptionMaxLength: POLL_OPTION_MAX_LENGTH,
          pictureMaxBytes: maxBytes('forum_image', config.media),
          labelMaxLength: FORUM_LABEL_MAX_LENGTH,
          labelsMax: FORUM_LABELS_MAX,
          rulesMax: FORUM_RULES_MAX,
          ruleMaxLength: FORUM_RULE_MAX_LENGTH,
          pinnedMax: PINNED_PER_FORUM_MAX,
          filterWordsMax: FORUM_FILTER_WORDS_MAX,
          filterWordMaxLength: FORUM_FILTER_WORD_MAX_LENGTH,
        },
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/forum/topics',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Topics of one area or of all, in the order chosen (FO-6)',
        params: creatorParams,
        querystring: topicsQuery,
        response: { 200: topicsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const { forum, label, order, period, list, q, cursor } = request.query;
      if (forum !== undefined && !isUuid(forum)) throw notFound();
      if (label !== undefined && !isUuid(label)) throw notFound();
      const reader = await readerOf(request, creatorId);
      const ids =
        forum === undefined
          ? (await reader.tenant.forum.findMany({ select: { id: true } })).map((row) => row.id)
          : [forum];
      const rights = await rightsIn(reader, creatorId, ids);
      if (forum !== undefined && !rights.has(forum)) throw notFound();
      const offset = cursor === undefined ? 0 : Number(cursor);
      // The reader's own lists hold only what they may read.
      const readable = [...rights].filter(([, right]) => right.read.allowed).map(([id]) => id);
      // A search looks only where the reader may read: the hits, and nothing else.
      const terms = q === undefined ? [] : searchTerms(q);
      const hits =
        terms.length === 0
          ? null
          : await db.forumSearch.topics({
              creatorId,
              forumIds: readable,
              terms,
              readerId: reader.userId,
              limit: FORUM_SEARCH_HITS_MAX,
            });
      const shown = {
        removedAt: null,
        lockedAt: null,
        ...listedFor(reader),
        ...(label === undefined ? {} : { labelId: label }),
        ...(hits === null ? {} : { id: { in: hits } }),
      };
      let rows: TopicRow[];
      if (list !== undefined) {
        const userId = reader.userId;
        if (userId === null) return { topics: [], next: null };
        const where = { ...shown, forumId: { in: readable } };
        rows =
          list === 'followed'
            ? await reader.tenant.forumTopic.findMany({
                where: { ...where, follows: { some: { userId, following: true } } },
                orderBy: [
                  { lastReplyAt: { sort: 'desc', nulls: 'last' } },
                  { createdAt: 'desc' },
                  { id: 'desc' },
                ],
                skip: offset,
                take: TOPICS_PAGE_SIZE + 1,
                select: TOPIC_SELECT,
              })
            : (
                await reader.tenant.forumTopicSave.findMany({
                  where: { userId, topic: where },
                  orderBy: [{ savedAt: 'desc' }, { topicId: 'desc' }],
                  skip: offset,
                  take: TOPICS_PAGE_SIZE + 1,
                  select: { topic: { select: TOPIC_SELECT } },
                })
              ).map((save) => save.topic);
      } else {
        const since = order === 'best' ? bestSince(now(), period) : null;
        rows = await reader.tenant.forumTopic.findMany({
          where: {
            ...shown,
            forumId: { in: hits === null ? [...rights.keys()] : readable },
            ...(order === 'unanswered' ? { replyCount: 0 } : {}),
            ...(since === null ? {} : { createdAt: { gte: since } }),
          },
          orderBy: topicOrderBy(order),
          skip: offset,
          take: TOPICS_PAGE_SIZE + 1,
          select: TOPIC_SELECT,
        });
      }
      const page = rows.slice(0, TOPICS_PAGE_SIZE);
      const pageIds = page.map((row) => row.id);
      const [name, votes, badges, reported, fresh] = await Promise.all([
        pageName(reader.tenant, creatorId),
        myTopicVotes(reader.tenant, reader.userId, pageIds),
        badgesOf(reader.tenant, creatorId, page),
        reportedAmong(reader, pageIds),
        newRepliesOf(reader, pageIds),
      ]);
      return {
        topics: page.map((row) =>
          summaryOf(
            row,
            rights.get(row.forumId)?.read.allowed === true,
            reader,
            name,
            votes.get(row.id) ?? null,
            badges,
            reported,
            fresh,
          ),
        ),
        next: rows.length > TOPICS_PAGE_SIZE ? String(offset + TOPICS_PAGE_SIZE) : null,
      };
    },
  );

  async function topicViewOf(
    reader: Reader,
    creatorId: string,
    topic: TopicRow,
    rights: ForumRights,
  ): Promise<z.infer<typeof topicView>> {
    const [name, votes, area, options, counts, mine, badges, reported, follow, save, mentioned] =
      await Promise.all([
        pageName(reader.tenant, creatorId),
        myTopicVotes(reader.tenant, reader.userId, [topic.id]),
        reader.tenant.forum.findUniqueOrThrow({
          where: { id: topic.forumId },
          select: { id: true, name: true },
        }),
        topic.kind === 'poll'
          ? reader.tenant.forumPollOption.findMany({
              where: { topicId: topic.id },
              orderBy: { position: 'asc' },
              select: { id: true, label: true },
            })
          : Promise.resolve([]),
        topic.kind === 'poll'
          ? reader.tenant.forumPollVote.groupBy({
              by: ['optionId'],
              where: { topicId: topic.id },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        topic.kind === 'poll' && reader.userId !== null
          ? reader.tenant.forumPollVote.findUnique({
              where: { topicId_userId: { topicId: topic.id, userId: reader.userId } },
              select: { optionId: true },
            })
          : Promise.resolve(null),
        badgesOf(reader.tenant, creatorId, [topic]),
        reportedAmong(reader, [topic.id]),
        reader.userId === null
          ? Promise.resolve(null)
          : reader.tenant.forumTopicFollow.findUnique({
              where: { topicId_userId: { topicId: topic.id, userId: reader.userId } },
              select: { following: true },
            }),
        reader.userId === null
          ? Promise.resolve(null)
          : reader.tenant.forumTopicSave.findUnique({
              where: { topicId_userId: { topicId: topic.id, userId: reader.userId } },
              select: { savedAt: true },
            }),
        mentionNames(reader.tenant, { topicId: topic.id, replyId: null }),
      ]);
    const tally = new Map(counts.map((count) => [count.optionId, count._count._all]));
    const own = reader.userId !== null && topic.authorId === reader.userId;
    // What waits for the team takes nothing until released.
    const shown = topic.heldAt === null;
    return {
      ...summaryOf(topic, true, reader, name, votes.get(topic.id) ?? null, badges, reported),
      body: topic.body ?? '',
      linkUrl: topic.linkUrl,
      pictures: topic.media
        .filter(({ media }) => media.status === 'ready' && media.deletedAt === null)
        .map(({ media }) => ({ id: media.id, width: media.width, height: media.height })),
      poll:
        topic.kind === 'poll'
          ? {
              options: options.map((option) => ({
                id: option.id,
                label: option.label,
                votes: tally.get(option.id) ?? 0,
              })),
              total: [...tally.values()].reduce((sum, count) => sum + count, 0),
              myOptionId: mine?.optionId ?? null,
            }
          : null,
      votesUp: topic.votesUp,
      votesDown: topic.votesDown,
      canReply: shown && rights.reply.allowed && topic.closedAt === null,
      canVote: shown && rights.reply.allowed && !own && topic.closedAt === null,
      canDelete: own,
      canModerate: shown && reader.team,
      canChooseAnswer:
        shown &&
        (reader.team || rights.restraint === null) &&
        mayChooseAnswer({ team: reader.team, isAuthor: own }),
      canReport: shown && !own && !reader.team,
      answerReplyId: topic.answerReplyId,
      forum: area,
      canFollow: reader.userId !== null && rights.read.allowed,
      following: follow?.following === true,
      saved: save !== null,
      mentions: mentioned.get(topic.id) ?? [],
    };
  }

  app.get(
    '/v1/creators/:creatorId/forum/topics/:topicId',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'A topic with its words, pictures and poll, for whoever may read its area',
        params: topicParams,
        response: { 200: topicView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      require(rights.read);
      return topicViewOf(reader, creatorId, topic, rights);
    },
  );

  /**
   * A topic the reader may follow or save (FO-12): signed in and able to
   * read it. One that waits for the team is its author's alone.
   */
  async function markable(request: FastifyRequest, creatorId: string, topicId: string) {
    const reader = await readerOf(request, creatorId);
    const userId = signedIn(reader);
    const { rights } = await topicOf(reader, creatorId, topicId);
    require(rights.read);
    return { reader, userId };
  }

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/follow',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: '«Folgen» or «Nicht mehr folgen» (FO-12, F-96 point 1)',
        params: topicParams,
        body: followBody,
        response: { 200: followView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const { reader, userId } = await markable(request, creatorId, topicId);
      const { following } = request.body;
      await setFollowing(reader.tenant, { creatorId, topicId, userId, at: now(), following });
      return { following };
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/save',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: '«Speichern» or taking it off the list «Gespeichert» (FO-12, F-96 point 1)',
        params: topicParams,
        body: saveBody,
        response: { 200: saveView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const { reader, userId } = await markable(request, creatorId, topicId);
      const { saved } = request.body;
      await setSaved(reader.tenant, { creatorId, topicId, userId, at: now(), saved });
      return { saved };
    },
  );

  app.post(
    '/v1/creators/:creatorId/forum/topics/:topicId/seen',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The reader opened the topic: its answers are no longer new to them (FO-12)',
        params: topicParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId } = request.params;
      const { reader, userId } = await markable(request, creatorId, topicId);
      const at = now();
      await markTopicSeen(reader.tenant, { topicId, userId, at });
      await markTopicBellRead(reader.tenant, { topicId, userId, at });
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/creators/:creatorId/forum/topics',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Starts a topic: text, pictures, a link or a poll (FO-3)',
        params: creatorParams,
        body: newTopic,
        response: { 201: topicView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const body = request.body;
      const rights = await rightsOf(reader, creatorId, body.forumId);
      requireWrite(rights, 'start');
      await requireSwitchOn(db, 'forum');
      await writerName(reader, userId);

      const titleProblem = topicTitleProblem(body.title);
      if (titleProblem !== null) {
        throw unprocessable(`topic_title_${titleProblem}`, 'Check the title');
      }
      const bodyProblem = topicBodyProblem(body.kind, body.body);
      if (bodyProblem !== null) throw unprocessable(`topic_body_${bodyProblem}`, 'Check the text');
      if (body.kind !== 'image' && body.mediaIds.length > 0) {
        throw unprocessable('topic_images_unexpected', 'Only a picture topic has pictures');
      }
      if (body.kind !== 'link' && body.linkUrl !== undefined) {
        throw unprocessable('topic_link_unexpected', 'Only a link topic has a link');
      }
      if (body.kind !== 'poll' && body.pollOptions.length > 0) {
        throw unprocessable('topic_poll_unexpected', 'Only a poll topic has answers');
      }
      if (body.announcement && !reader.team) {
        throw new ApiError(
          403,
          'topic_announcement_team_only',
          'Only the team makes announcements',
        );
      }
      const labelId = body.labelId === null ? null : await labelOf(reader.tenant, body.labelId);
      const images = topicImagesProblem(body.kind, body.mediaIds.length);
      if (images !== null) throw unprocessable(`topic_images_${images}`, 'Check the pictures');
      if (body.kind === 'link') {
        const link = linkUrlProblem(body.linkUrl ?? '');
        if (link !== null) throw unprocessable(`topic_link_${link}`, 'Check the link');
      }
      const options = body.pollOptions.map((option) => singleLine(option));
      if (body.kind === 'poll') {
        const poll = pollOptionsProblem(options);
        if (poll !== null) throw unprocessable(`topic_poll_${poll}`, 'Check the answers');
      }
      const mediaIds = body.mediaIds;
      if (
        new Set(mediaIds).size !== mediaIds.length ||
        !mediaIds.every((id) => isUuid(id)) ||
        (mediaIds.length > 0 &&
          (await reader.tenant.media.count({
            where: {
              id: { in: mediaIds },
              purpose: 'forum_image',
              status: 'ready',
              uploadedBy: userId,
              forumTopics: { none: {} },
            },
          })) !== mediaIds.length)
      ) {
        throw unprocessable('topic_images_unknown', 'Upload the pictures first');
      }
      // Against floods of topics from one account.
      await withinLimit(limiter, `forum-topic:${userId}`, config.forum.topicsPerUserPerHour);
      const title = normalizeTopicTitle(body.title);
      const text = normalizeTopicBody(body.body);
      const linkUrl = body.kind === 'link' ? normalizeLinkUrl(body.linkUrl ?? '') : null;
      const at = now();
      const hold = await holdFor(reader, creatorId, userId, [
        title,
        text,
        linkUrl ?? '',
        ...(body.kind === 'poll' ? options : []),
      ]);
      const mentions = await mentionsIn(reader, creatorId, body.mentions, text);
      const team = await app.access.teamOf(creatorId);
      const created = await reader.tenant.transaction(async (tx) => {
        const topic = await tx.forumTopic.create({
          data: {
            creatorId,
            forumId: body.forumId,
            authorId: userId,
            asCreator: reader.team,
            kind: body.kind,
            title,
            body: text,
            linkUrl,
            labelId,
            announcement: body.announcement,
            createdAt: at,
            heldAt: hold === null ? null : at,
            heldReason: hold,
          },
          select: { id: true },
        });
        for (const [position, mediaId] of mediaIds.entries()) {
          await tx.forumTopicMedia.create({
            data: { creatorId, topicId: topic.id, mediaId, position },
          });
        }
        if (body.kind === 'poll') {
          for (const [position, label] of options.entries()) {
            await tx.forumPollOption.create({
              data: { creatorId, topicId: topic.id, position, label },
            });
          }
        }
        await tx.forumMention.createMany({
          data: mentions.map((mention) => ({
            creatorId,
            topicId: topic.id,
            userId: mention.userId,
            authorId: userId,
            label: mention.label,
            createdAt: at,
          })),
        });
        // Who starts a topic follows it (FO-12, F-96 point 1).
        await followWhenWriting(tx, { creatorId, topicId: topic.id, userId, at });
        // Held topics ring once the team releases them (F-96 point 2).
        if (hold === null) {
          await ringForWriting(tx, {
            creatorId,
            topicId: topic.id,
            replyId: null,
            authorId: userId,
            team,
            at,
          });
        }
        return topic;
      });
      if (hold === null) {
        await mailWriting(request, { creatorId, topicId: created.id, replyId: null, at });
      }
      const topic = await reader.tenant.forumTopic.findUniqueOrThrow({
        where: { id: created.id },
        select: TOPIC_SELECT,
      });
      return reply.code(201).send(await topicViewOf(reader, creatorId, topic, rights));
    },
  );

  app.delete(
    '/v1/creators/:creatorId/forum/topics/:topicId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Deletes one’s own topic; its answers stay hidden with it',
        params: topicParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      if (!isUuid(topicId)) throw notFound();
      // One's own topic can go also once the area is no longer open to one.
      const found = await reader.tenant.forumTopic.findFirst({
        where: { id: topicId, authorId: userId, removedAt: null },
        select: { id: true, media: { select: { mediaId: true } } },
      });
      if (found === null) throw notFound();
      const at = now();
      await reader.tenant.forumTopic.update({
        where: { id: found.id },
        data: { removedAt: at, title: null, body: null, linkUrl: null },
      });
      // Its pictures go to the trash with it.
      for (const { mediaId } of found.media) {
        const trashed = await reader.tenant.media.updateMany({
          where: { id: mediaId },
          data: { deletedAt: at },
        });
        if (trashed.count > 0) await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      }
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/marks',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary:
          'Changes the label (author or team), pins, closes or announces (team) (FO-7, FO-8)',
        params: topicParams,
        body: marksBody,
        response: { 200: topicView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      require(rights.read);
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      const { labelId, announcement, pinned, closed } = request.body;
      const own = topic.authorId === userId;
      if (
        !reader.team &&
        (announcement !== undefined || pinned !== undefined || closed !== undefined)
      ) {
        throw new ApiError(403, 'topic_team_only', 'Only the team pins, closes and announces');
      }
      if (labelId !== undefined && !reader.team) requireFree(rights);
      if (labelId !== undefined && !reader.team && !own) {
        throw new ApiError(
          403,
          'topic_label_not_yours',
          'Only its author and the team label a topic',
        );
      }
      if (announcement === true && !topic.asCreator) {
        throw unprocessable(
          'topic_announcement_team_only',
          'Only topics of the team are announcements',
        );
      }
      const label =
        labelId === undefined || labelId === null ? labelId : await labelOf(reader.tenant, labelId);
      const at = now();
      await reader.tenant.transaction(async (tx) => {
        if (pinned === true && topic.pinnedAt === null) {
          const count = await tx.forumTopic.count({
            where: { forumId: topic.forumId, pinnedAt: { not: null }, removedAt: null },
          });
          if (count >= PINNED_PER_FORUM_MAX) {
            throw conflict('topic_pins_full', 'The area has as many pinned topics as it may');
          }
        }
        await tx.forumTopic.update({
          where: { id: topic.id },
          data: {
            ...(label === undefined ? {} : { labelId: label }),
            ...(announcement === undefined ? {} : { announcement }),
            ...(pinned === undefined ? {} : { pinnedAt: pinned ? (topic.pinnedAt ?? at) : null }),
            ...(closed === undefined ? {} : { closedAt: closed ? (topic.closedAt ?? at) : null }),
          },
        });
      });
      const saved = await reader.tenant.forumTopic.findUniqueOrThrow({
        where: { id: topic.id },
        select: TOPIC_SELECT,
      });
      return topicViewOf(reader, creatorId, saved, rights);
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/answer',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Chooses the answer that answers the topic, or takes the choice back (FO-8)',
        params: topicParams,
        body: z.object({ replyId: z.string().nullable() }),
        response: { 200: topicView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      require(rights.read);
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      if (!reader.team) requireFree(rights);
      if (!mayChooseAnswer({ team: reader.team, isAuthor: topic.authorId === userId })) {
        throw new ApiError(
          403,
          'answer_not_yours',
          'Only its author and the team choose the answer',
        );
      }
      const { replyId } = request.body;
      if (replyId !== null) {
        const found = isUuid(replyId)
          ? await reader.tenant.forumReply.findFirst({
              where: {
                id: replyId,
                topicId: topic.id,
                removedAt: null,
                lockedAt: null,
                heldAt: null,
              },
              select: { id: true },
            })
          : null;
        if (found === null) throw unprocessable('answer_unknown', 'Choose an answer of this topic');
      }
      await reader.tenant.forumTopic.update({
        where: { id: topic.id },
        data: { answerReplyId: replyId },
      });
      const saved = await reader.tenant.forumTopic.findUniqueOrThrow({
        where: { id: topic.id },
        select: TOPIC_SELECT,
      });
      return topicViewOf(reader, creatorId, saved, rights);
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/vote',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Votes a topic up or down, or takes the vote back (FO-4)',
        params: topicParams,
        body: voteBody,
        response: { 200: voteView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      requireWrite(rights, 'reply');
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      if (topic.closedAt !== null) throw conflict('topic_closed', 'The topic is closed');
      if (topic.authorId === userId) throw unprocessable('vote_own', 'Not on one’s own topic');
      const { value } = request.body;
      if (value === 0) {
        await reader.tenant.forumTopicVote.deleteMany({ where: { topicId, userId } });
      } else {
        await reader.tenant.forumTopicVote.upsert({
          where: { topicId_userId: { topicId, userId } },
          create: { creatorId, topicId, userId, value },
          update: { value },
        });
      }
      const saved = await reader.tenant.forumTopic.findUniqueOrThrow({
        where: { id: topicId },
        select: { score: true },
      });
      return { score: saved.score, myVote: value === 0 ? null : value };
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/poll',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Votes in the poll of a topic, or changes the vote (FO-3)',
        params: topicParams,
        body: z.object({ optionId: z.string() }),
        response: { 200: pollView },
      },
    },
    async (request) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      requireWrite(rights, 'reply');
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      if (topic.closedAt !== null) throw conflict('topic_closed', 'The topic is closed');
      const { optionId } = request.body;
      const option =
        topic.kind === 'poll' && isUuid(optionId)
          ? await reader.tenant.forumPollOption.findFirst({
              where: { id: optionId, topicId },
              select: { id: true },
            })
          : null;
      if (option === null)
        throw unprocessable('poll_option_unknown', 'Choose an answer of the poll');
      await reader.tenant.forumPollVote.upsert({
        where: { topicId_userId: { topicId, userId } },
        create: { creatorId, topicId, userId, optionId },
        update: { optionId },
      });
      const view = await topicViewOf(reader, creatorId, topic, rights);
      if (view.poll === null) throw notFound();
      return view.poll;
    },
  );

  // ── Answers (FO-5) ─────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/forum/topics/:topicId/replies',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The answers of a topic, as a tree a few levels deep (FO-5, FO-6)',
        params: topicParams,
        querystring: repliesQuery,
        response: { 200: repliesView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, topicId } = request.params;
      const { order, parent, cursor } = request.query;
      const reader = await readerOf(request, creatorId);
      const { rights } = await topicOf(reader, creatorId, topicId);
      require(rights.read);
      const { tenant } = reader;
      let parentId: string | null = null;
      if (parent !== undefined) {
        const found = isUuid(parent)
          ? await tenant.forumReply.findFirst({
              where: { id: parent, topicId },
              select: { id: true },
            })
          : null;
        if (found === null) throw notFound();
        parentId = found.id;
      }
      const offset = cursor === undefined ? 0 : Number(cursor);
      const orderBy = replyOrderBy(order);
      const shownHere = listedFor(reader);
      const first = await tenant.forumReply.findMany({
        where: { topicId, parentId, ...shownHere },
        orderBy,
        skip: offset,
        take: REPLIES_PAGE_SIZE + 1,
        select: REPLY_SELECT,
      });
      const levels: ReplyRow[][] = [first.slice(0, REPLIES_PAGE_SIZE)];
      // Further levels down to the depth shown; deeper ones open on their own.
      for (let level = 1; level < REPLY_DEPTH_SHOWN; level += 1) {
        const above = levels[level - 1] ?? [];
        if (above.length === 0) break;
        const ids = above.filter((row) => row.replyCount > 0 || row.body === null);
        if (ids.length === 0) break;
        levels.push(
          await tenant.forumReply.findMany({
            where: { topicId, parentId: { in: ids.map((row) => row.id) }, ...shownHere },
            orderBy,
            take: REPLIES_PER_LEVEL,
            select: REPLY_SELECT,
          }),
        );
      }
      const all = levels.flat();
      const [name, votes, badges, reported, mentioned] = await Promise.all([
        pageName(tenant, creatorId),
        reader.userId === null || all.length === 0
          ? Promise.resolve([])
          : tenant.forumReplyVote.findMany({
              where: { userId: reader.userId, replyId: { in: all.map((row) => row.id) } },
              select: { replyId: true, value: true },
            }),
        badgesOf(tenant, creatorId, all),
        reportedAmong(
          reader,
          all.map((row) => row.id),
          true,
        ),
        all.length === 0
          ? Promise.resolve(new Map<string, string[]>())
          : mentionNames(tenant, { replyId: { in: all.map((row) => row.id) } }),
      ]);
      const myVotes = new Map(votes.map((row) => [row.replyId, row.value === 1 ? 1 : -1] as const));
      const lastLevel = levels.length - 1;
      const build = (rows: readonly ReplyRow[], level: number): ReplyView[] =>
        rows.flatMap((row) => {
          const below = levels[level + 1] ?? [];
          const children =
            level < lastLevel
              ? build(
                  below.filter((child) => child.parentId === row.id),
                  level + 1,
                )
              : [];
          // A locked answer keeps its place like a deleted one, without its words.
          const removed = row.body === null || row.lockedAt !== null;
          const direct = children.filter((child) => child.parentId === row.id);
          // What waits for the team is not counted yet.
          const unshown =
            row.replyCount > direct.filter((child) => child.body !== null && !child.held).length;
          // A deleted answer shows only while answers to it are there.
          if (removed && children.length === 0 && !unshown) return [];
          const mine = reader.userId !== null && row.authorId === reader.userId;
          const held = row.heldAt !== null;
          return [
            {
              id: row.id,
              parentId: row.parentId,
              depth: row.depth,
              author: authorOf(reader, row, removed, name, badges),
              body: removed ? null : row.body,
              createdAt: row.createdAt,
              score: row.score,
              replyCount: row.replyCount,
              myVote: myVotes.get(row.id) ?? null,
              mine,
              canDelete: mine && !removed,
              canReport: !mine && !removed && !held && !reader.team,
              reported: !removed && reported.has(row.id),
              held,
              more: unshown,
              mentions: removed ? [] : (mentioned.get(row.id) ?? []),
            },
            ...children,
          ];
        });
      return {
        replies: build(levels[0] ?? [], 0),
        next: first.length > REPLIES_PAGE_SIZE ? String(offset + REPLIES_PAGE_SIZE) : null,
      };
    },
  );

  app.post(
    '/v1/creators/:creatorId/forum/topics/:topicId/replies',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Answers a topic or another answer (FO-5)',
        params: topicParams,
        body: newReply,
        response: { 201: replyView },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      requireWrite(rights, 'reply');
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      if (topic.closedAt !== null) throw conflict('topic_closed', 'The topic takes no new answers');
      await writerName(reader, userId);
      const problem = replyProblem(request.body.body);
      if (problem !== null) throw unprocessable(`reply_${problem}`, 'Check the answer');
      const { tenant } = reader;
      let depth = replyDepth(null);
      const { parentId } = request.body;
      if (parentId !== undefined) {
        const parent = isUuid(parentId)
          ? await tenant.forumReply.findFirst({
              where: { id: parentId, topicId, removedAt: null, lockedAt: null, heldAt: null },
              select: { depth: true },
            })
          : null;
        if (parent === null) throw unprocessable('reply_parent_unknown', 'Answer an answer here');
        depth = replyDepth(parent.depth);
      }
      if (depth === null) throw unprocessable('reply_too_deep', 'Answer higher up');
      await withinLimit(limiter, `forum-reply:${userId}`, config.forum.repliesPerUserPerHour);
      const text = normalizeReply(request.body.body);
      const at = now();
      const hold = await holdFor(reader, creatorId, userId, [text]);
      const mentions = await mentionsIn(reader, creatorId, request.body.mentions, text);
      const team = await app.access.teamOf(creatorId);
      const row = await tenant.transaction(async (tx) => {
        const created = await tx.forumReply.create({
          data: {
            creatorId,
            topicId,
            authorId: userId,
            asCreator: reader.team,
            depth,
            body: text,
            createdAt: at,
            heldAt: hold === null ? null : at,
            heldReason: hold,
            ...(parentId === undefined ? {} : { parentId }),
          },
          select: REPLY_SELECT,
        });
        await tx.forumMention.createMany({
          data: mentions.map((mention) => ({
            creatorId,
            topicId,
            replyId: created.id,
            userId: mention.userId,
            authorId: userId,
            label: mention.label,
            createdAt: at,
          })),
        });
        // Who answers follows the topic, unless they once chose not to (F-96 point 1).
        await followWhenWriting(tx, { creatorId, topicId, userId, at });
        // Held answers ring once the team releases them (F-96 point 2).
        if (hold === null) {
          await ringForWriting(tx, {
            creatorId,
            topicId,
            replyId: created.id,
            authorId: userId,
            team,
            at,
          });
        }
        return created;
      });
      if (hold === null) {
        await mailWriting(request, { creatorId, topicId, replyId: row.id, at });
      }
      const [name, badges] = await Promise.all([
        pageName(tenant, creatorId),
        badgesOf(tenant, creatorId, [row]),
      ]);
      return reply.code(201).send({
        id: row.id,
        parentId: row.parentId,
        depth: row.depth,
        author: authorOf(reader, row, false, name, badges),
        body: row.body,
        createdAt: row.createdAt,
        score: row.score,
        replyCount: 0,
        myVote: null,
        mine: true,
        canDelete: true,
        canReport: false,
        reported: false,
        held: row.heldAt !== null,
        more: false,
        mentions: mentions.map((mention) => mention.label),
      });
    },
  );

  app.delete(
    '/v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Deletes one’s own answer; answers to it keep their place',
        params: replyParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId, replyId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      if (!isUuid(topicId) || !isUuid(replyId)) throw notFound();
      const found = await reader.tenant.forumReply.findFirst({
        where: { id: replyId, topicId, authorId: userId, removedAt: null },
        select: { id: true },
      });
      if (found === null) throw notFound();
      await reader.tenant.forumReply.update({
        where: { id: found.id },
        data: { removedAt: now(), body: null },
      });
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId/vote',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Votes an answer up or down, or takes the vote back (FO-4)',
        params: replyParams,
        body: voteBody,
        response: { 200: voteView },
      },
    },
    async (request) => {
      const { creatorId, topicId, replyId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const { topic, rights } = await topicOf(reader, creatorId, topicId);
      requireWrite(rights, 'reply');
      requireShown(topic);
      await requireSwitchOn(db, 'forum');
      if (topic.closedAt !== null) throw conflict('topic_closed', 'The topic is closed');
      const { tenant } = reader;
      const found = isUuid(replyId)
        ? await tenant.forumReply.findFirst({
            where: { id: replyId, topicId, removedAt: null, lockedAt: null, heldAt: null },
            select: { id: true, authorId: true },
          })
        : null;
      if (found === null) throw notFound();
      if (found.authorId === userId) throw unprocessable('vote_own', 'Not on one’s own answer');
      const { value } = request.body;
      if (value === 0) {
        await tenant.forumReplyVote.deleteMany({ where: { replyId, userId } });
      } else {
        await tenant.forumReplyVote.upsert({
          where: { replyId_userId: { replyId, userId } },
          create: { creatorId, replyId, userId, value },
          update: { value },
        });
      }
      const saved = await tenant.forumReply.findUniqueOrThrow({
        where: { id: replyId },
        select: { score: true },
      });
      return { score: saved.score, myVote: value === 0 ? null : value };
    },
  );

  // ── Reports (F-95 point 1) ─────────────────────────────────────────

  /**
   * Files a report on a topic or one of its answers: against the rules of
   * the page into the team's queue, illegal to the moderation of Aera
   * (F-49). Whoever may read the area may report what is in it.
   */
  async function fileReport(
    request: FastifyRequest,
    creatorId: string,
    topicId: string,
    replyId: string | null,
    body: z.infer<typeof reportBody>,
  ): Promise<{ id: string }> {
    const reader = await readerOf(request, creatorId);
    const userId = signedIn(reader);
    const { topic, rights } = await topicOf(reader, creatorId, topicId);
    require(rights.read);
    let authorId = topic.authorId;
    if (replyId !== null) {
      const found = isUuid(replyId)
        ? await reader.tenant.forumReply.findFirst({
            where: {
              id: replyId,
              topicId: topic.id,
              removedAt: null,
              lockedAt: null,
              heldAt: null,
            },
            select: { authorId: true },
          })
        : null;
      if (found === null) throw notFound();
      authorId = found.authorId;
    }
    // The team removes what breaks its rules itself; nobody reports themselves.
    if (reader.team || authorId === userId) {
      throw new ApiError(403, 'forum_report_not_allowed', 'You cannot report this');
    }
    requireShown(topic);
    const problem = reportTextProblem(body.description);
    if (problem !== null) throw unprocessable(problem, 'Check the report');
    await withinLimit(limiter, `report:${userId}`, config.moderation.reportsPerUserPerHour);
    const description = normalizeModerationText(body.description);
    const at = now();
    if (body.ground === 'illegal') {
      const result = await db.moderation.report({
        target:
          replyId === null
            ? { type: 'forum_topic', creatorId, id: topic.id }
            : { type: 'forum_reply', creatorId, id: replyId },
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
          return { id: result.id };
      }
    }
    try {
      const created = await reader.tenant.forumReport.create({
        data: {
          creatorId,
          topicId: topic.id,
          replyId,
          reporterId: userId,
          description,
          createdAt: at,
        },
        select: { id: true },
      });
      return { id: created.id };
    } catch (error) {
      if (
        isUniqueViolation(error, 'forum_reports_open_topic') ||
        isUniqueViolation(error, 'forum_reports_open_reply')
      ) {
        throw conflict('already_reported', 'Your report on this is still open');
      }
      // Deleted meanwhile: the guard finds nothing shown.
      if (translateDbError(error) instanceof DbRuleViolation) throw notFound();
      throw error;
    }
  }

  app.post(
    '/v1/creators/:creatorId/forum/topics/:topicId/report',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Reports a topic to the team, or as illegal to the moderation (F-95, F-49)',
        params: topicParams,
        body: reportBody,
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId } = request.params;
      return reply
        .code(201)
        .send(await fileReport(request, creatorId, topicId, null, request.body));
    },
  );

  app.post(
    '/v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId/report',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Reports an answer to the team, or as illegal to the moderation (F-95, F-49)',
        params: replyParams,
        body: reportBody,
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const { creatorId, topicId, replyId } = request.params;
      return reply
        .code(201)
        .send(await fileReport(request, creatorId, topicId, replyId, request.body));
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/forum/reports',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The open reports in the team’s queue, oldest first (F-95)',
        params: creatorParams,
        response: { 200: reportsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const [rows, total, name] = await Promise.all([
        tenant.forumReport.findMany({
          where: { status: 'open' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: FORUM_REPORTS_PAGE_SIZE,
          select: {
            id: true,
            description: true,
            createdAt: true,
            topic: {
              select: {
                id: true,
                title: true,
                body: true,
                linkUrl: true,
                asCreator: true,
                removedAt: true,
                lockedAt: true,
                author: { select: { displayName: true } },
              },
            },
            reply: {
              select: {
                id: true,
                body: true,
                asCreator: true,
                removedAt: true,
                lockedAt: true,
                author: { select: { displayName: true } },
              },
            },
          },
        }),
        tenant.forumReport.count({ where: { status: 'open' } }),
        pageName(tenant, creatorId),
      ]);
      return {
        reports: rows.map((row) => {
          const words = row.reply ?? row.topic;
          // Deleted, or locked by the moderation of Aera: gone for the team too.
          const removed =
            words.removedAt !== null ||
            words.lockedAt !== null ||
            row.topic.removedAt !== null ||
            row.topic.lockedAt !== null;
          const text = row.reply === null ? (row.topic.body ?? row.topic.linkUrl) : row.reply.body;
          return {
            id: row.id,
            target: {
              type: row.reply === null ? ('topic' as const) : ('reply' as const),
              topicId: row.topic.id,
              replyId: row.reply?.id ?? null,
              topicTitle: row.topic.lockedAt === null ? row.topic.title : null,
              excerpt: removed || text === null || text === '' ? null : excerptOf(text),
              authorName: removed ? null : words.asCreator ? name : words.author.displayName,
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

  /**
   * Closes every open report on the content of this one at once: the team
   * decides about the content, not about each report.
   */
  async function closeReports(
    tx: TenantModels,
    target: { topicId: string; replyId: string | null },
    data: {
      status: 'removed' | 'dismissed';
      decision: string | null;
      closedBy: string;
      closedAt: Date;
    },
  ): Promise<number> {
    const { count } = await tx.forumReport.updateMany({
      where: { status: 'open', topicId: target.topicId, replyId: target.replyId },
      data,
    });
    return count;
  }

  /** An open report of the team's queue, by its id. */
  async function openReportOf(tenant: TenantModels, reportId: string) {
    const found = isUuid(reportId)
      ? await tenant.forumReport.findFirst({
          where: { id: reportId, status: 'open' },
          select: { topicId: true, replyId: true },
        })
      : null;
    if (found === null) throw notFound();
    return found;
  }

  app.post(
    '/v1/creators/:creatorId/studio/forum/reports/:reportId/remove',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Removes what a report names, with a reason told to its author (F-95)',
        params: reportParams,
        body: removeBody,
        response: { 200: z.object({ closed: z.number().int() }) },
      },
    },
    async (request) => {
      const { creatorId, reportId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const actor = viewerOf(request).user.id;
      const problem = decisionProblem(request.body.reason);
      if (problem !== null) throw unprocessable(problem, 'Give a reason');
      const reason = normalizeModerationText(request.body.reason);
      const at = now();
      const done = await tenant.transaction(async (tx) => {
        const target = await openReportOf(tx, reportId);
        const author = { select: { email: true, locale: true, anonymizedAt: true } } as const;
        let told: { name: string; type: 'topic' | 'reply'; asCreator: boolean } & {
          author: { email: string; locale: string | null; anonymizedAt: Date | null };
        };
        let pictures: string[] = [];
        if (target.replyId === null) {
          const topic = await tx.forumTopic.findFirst({
            where: { id: target.topicId, removedAt: null },
            select: {
              title: true,
              asCreator: true,
              author,
              media: { select: { mediaId: true } },
            },
          });
          if (topic === null) throw conflict('forum_report_gone', 'It is deleted already');
          await tx.forumTopic.update({
            where: { id: target.topicId },
            data: { removedAt: at, title: null, body: null, linkUrl: null, pinnedAt: null },
          });
          pictures = topic.media.map((row) => row.mediaId);
          for (const mediaId of pictures) {
            await tx.media.updateMany({ where: { id: mediaId }, data: { deletedAt: at } });
          }
          told = { ...topic, name: topic.title ?? '', type: 'topic' };
        } else {
          const answer = await tx.forumReply.findFirst({
            where: { id: target.replyId, removedAt: null },
            select: { body: true, asCreator: true, author },
          });
          if (answer === null) throw conflict('forum_report_gone', 'It is deleted already');
          await tx.forumReply.update({
            where: { id: target.replyId },
            data: { removedAt: at, body: null },
          });
          told = { ...answer, name: excerptOf(answer.body ?? ''), type: 'reply' };
        }
        const closed = await closeReports(tx, target, {
          status: 'removed',
          decision: reason,
          closedBy: actor,
          closedAt: at,
        });
        return { told, pictures, closed };
      });
      for (const mediaId of done.pictures) {
        await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      }
      // What the team wrote under the page's name needs no e-mail; nor does
      // a deleted account. A failed e-mail does not undo the removal.
      const { told } = done;
      if (!told.asCreator && told.author.anonymizedAt === null && told.name !== '') {
        try {
          await emails.send({
            kind: 'forum_removed',
            to: told.author.email,
            locale: told.author.locale === 'en' ? 'en' : 'de-CH',
            pageName: (await pageName(tenant, creatorId)) ?? '',
            concerns: { type: told.type, name: told.name },
            outcome: 'removed',
            reason,
          });
        } catch (error) {
          request.log.error({ err: error, creatorId, reportId }, 'author not told');
        }
      }
      return { closed: done.closed };
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/forum/reports/:reportId/dismiss',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Dismisses the reports on what this one names: it stays (F-95)',
        params: reportParams,
        response: { 200: z.object({ closed: z.number().int() }) },
      },
    },
    async (request) => {
      const { creatorId, reportId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const actor = viewerOf(request).user.id;
      const closed = await tenant.transaction(async (tx) =>
        closeReports(tx, await openReportOf(tx, reportId), {
          status: 'dismissed',
          decision: null,
          closedBy: actor,
          closedAt: now(),
        }),
      );
      return { closed };
    },
  );

  // ── What waits for the team (F-95 points 2 and 3) ──────────────────

  app.put(
    '/v1/creators/:creatorId/studio/forum/moderation',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary:
          'Switches the word filter and the review of first posts, and keeps the words (F-95)',
        params: creatorParams,
        body: moderationBody,
        response: { 200: moderationView },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const { filter, words, firstPostReview } = request.body;
      if (words !== undefined) {
        const problem = filterWordsProblem(words);
        if (problem !== null) throw unprocessable(`forum_words_${problem}`, 'Check the words');
      }
      const data = {
        ...(filter === undefined ? {} : { filterOn: filter }),
        ...(words === undefined ? {} : { filterWords: normalizeFilterWords(words) }),
        ...(firstPostReview === undefined ? {} : { firstPostReview }),
      };
      const saved = await tenant.forumSettings.upsert({
        where: { creatorId },
        create: { creatorId, ...data },
        update: data,
        select: { filterOn: true, filterWords: true, firstPostReview: true },
      });
      return {
        filter: saved.filterOn,
        words: saved.filterWords,
        firstPostReview: saved.firstPostReview,
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/forum/held',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'What waits for the team’s release, oldest first (F-95)',
        params: creatorParams,
        response: { 200: heldView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const order = [{ heldAt: 'asc' as const }, { id: 'asc' as const }];
      const author = { select: { displayName: true } } as const;
      const [topics, replies, total, settings] = await Promise.all([
        tenant.forumTopic.findMany({
          where: HELD_TOPICS,
          orderBy: order,
          take: FORUM_HELD_PAGE_SIZE,
          select: {
            id: true,
            title: true,
            body: true,
            linkUrl: true,
            heldAt: true,
            heldReason: true,
            createdAt: true,
            author,
            options: { orderBy: { position: 'asc' }, select: { label: true } },
            media: {
              orderBy: { position: 'asc' },
              select: { media: { select: { id: true, status: true, deletedAt: true } } },
            },
          },
        }),
        tenant.forumReply.findMany({
          where: HELD_REPLIES,
          orderBy: order,
          take: FORUM_HELD_PAGE_SIZE,
          select: {
            id: true,
            body: true,
            heldAt: true,
            heldReason: true,
            createdAt: true,
            author,
            topic: { select: { id: true, title: true } },
          },
        }),
        heldCount(tenant),
        settingsOf(tenant, creatorId),
      ]);
      const words = (texts: readonly string[]) => filterHits(texts, settings.filterWords);
      const items = [
        ...topics.map((row) => {
          const pollOptions = row.options.map((option) => option.label);
          return {
            sort: row.heldAt,
            item: {
              kind: 'topic' as const,
              id: row.id,
              topicId: row.id,
              topicTitle: row.title ?? '',
              text: row.body ?? '',
              linkUrl: row.linkUrl,
              pollOptions,
              pictures: row.media
                .filter(({ media }) => media.status === 'ready' && media.deletedAt === null)
                .map(({ media }) => media.id),
              authorName: row.author.displayName,
              reason: row.heldReason ?? ('filter' as const),
              words: words([row.title ?? '', row.body ?? '', row.linkUrl ?? '', ...pollOptions]),
              createdAt: row.createdAt,
            },
          };
        }),
        ...replies.map((row) => ({
          sort: row.heldAt,
          item: {
            kind: 'reply' as const,
            id: row.id,
            topicId: row.topic.id,
            topicTitle: row.topic.title ?? '',
            text: row.body ?? '',
            linkUrl: null,
            pollOptions: [],
            pictures: [],
            authorName: row.author.displayName,
            reason: row.heldReason ?? ('filter' as const),
            words: words([row.body ?? '']),
            createdAt: row.createdAt,
          },
        })),
      ]
        .sort(
          (a, b) =>
            (a.sort?.getTime() ?? 0) - (b.sort?.getTime() ?? 0) ||
            a.item.id.localeCompare(b.item.id),
        )
        .slice(0, FORUM_HELD_PAGE_SIZE)
        .map((entry) => entry.item);
      return { items, total };
    },
  );

  /** What waits for the team, by kind and id: 404 where nothing waits. */
  async function heldOf(tx: TenantModels, kind: 'topic' | 'reply', id: string) {
    if (!isUuid(id)) throw notFound();
    const author = { select: { email: true, locale: true, anonymizedAt: true } } as const;
    if (kind === 'topic') {
      const topic = await tx.forumTopic.findFirst({
        where: { id, heldAt: { not: null } },
        select: {
          id: true,
          authorId: true,
          title: true,
          removedAt: true,
          lockedAt: true,
          author,
          media: { select: { mediaId: true } },
        },
      });
      if (topic === null) throw notFound();
      // Deleted by its author meanwhile: nothing is left to decide.
      if (topic.removedAt !== null || topic.lockedAt !== null) {
        throw conflict('forum_held_gone', 'It is deleted already');
      }
      return {
        kind,
        id: topic.id,
        authorId: topic.authorId,
        name: topic.title ?? '',
        author: topic.author,
        pictures: topic.media.map((row) => row.mediaId),
      };
    }
    const answer = await tx.forumReply.findFirst({
      where: { id, heldAt: { not: null } },
      select: {
        id: true,
        authorId: true,
        body: true,
        removedAt: true,
        lockedAt: true,
        author,
        topic: { select: { removedAt: true, lockedAt: true } },
      },
    });
    if (answer === null) throw notFound();
    if (
      answer.removedAt !== null ||
      answer.lockedAt !== null ||
      answer.topic.removedAt !== null ||
      answer.topic.lockedAt !== null
    ) {
      throw conflict('forum_held_gone', 'It is deleted already');
    }
    return {
      kind,
      id: answer.id,
      authorId: answer.authorId,
      name: excerptOf(answer.body ?? ''),
      author: answer.author,
      pictures: [] as string[],
    };
  }

  app.post(
    '/v1/creators/:creatorId/studio/forum/held/:kind/:id/release',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Releases what waits: from now on everyone who may read sees it (F-95)',
        params: heldParams,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, kind, id } = request.params;
      const tenant = await teamOf(request, creatorId);
      const team = await app.access.teamOf(creatorId);
      const at = now();
      const released = await tenant.transaction(async (tx) => {
        const held = await heldOf(tx, kind, id);
        const data = { heldAt: null, heldReason: null };
        if (held.kind === 'topic') {
          await tx.forumTopic.update({ where: { id: held.id }, data });
          await ringForWriting(tx, {
            creatorId,
            topicId: held.id,
            replyId: null,
            authorId: held.authorId,
            team,
            at,
          });
          return { topicId: held.id, replyId: null };
        } else {
          const answer = await tx.forumReply.update({
            where: { id: held.id },
            data,
            select: { topicId: true },
          });
          await ringForWriting(tx, {
            creatorId,
            topicId: answer.topicId,
            replyId: held.id,
            authorId: held.authorId,
            team,
            at,
          });
          return { topicId: answer.topicId, replyId: held.id };
        }
      });
      await mailWriting(request, { creatorId, ...released, at });
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/creators/:creatorId/studio/forum/held/:kind/:id/decline',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Declines what waits: it is deleted and its author told why (F-95)',
        params: heldParams,
        body: removeBody,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { creatorId, kind, id } = request.params;
      const tenant = await teamOf(request, creatorId);
      const problem = decisionProblem(request.body.reason);
      if (problem !== null) throw unprocessable(problem, 'Give a reason');
      const reason = normalizeModerationText(request.body.reason);
      const at = now();
      const held = await tenant.transaction(async (tx) => {
        const found = await heldOf(tx, kind, id);
        // It stays held, so that it never counts as shown (F-95 point 3).
        if (found.kind === 'topic') {
          await tx.forumTopic.update({
            where: { id: found.id },
            data: { removedAt: at, title: null, body: null, linkUrl: null },
          });
          for (const mediaId of found.pictures) {
            await tx.media.updateMany({ where: { id: mediaId }, data: { deletedAt: at } });
          }
        } else {
          await tx.forumReply.update({
            where: { id: found.id },
            data: { removedAt: at, body: null },
          });
        }
        return found;
      });
      for (const mediaId of held.pictures) {
        await jobs.enqueue({ kind: 'relocate', creatorId, mediaId });
      }
      // A deleted account is told nothing; a failed e-mail undoes nothing.
      if (held.author.anonymizedAt === null && held.name !== '') {
        try {
          await emails.send({
            kind: 'forum_removed',
            to: held.author.email,
            locale: held.author.locale === 'en' ? 'en' : 'de-CH',
            pageName: (await pageName(tenant, creatorId)) ?? '',
            concerns: { type: held.kind, name: held.name },
            outcome: 'declined',
            reason,
          });
        } catch (error) {
          request.log.error({ err: error, creatorId, kind, id }, 'author not told');
        }
      }
      return reply.code(204).send(null);
    },
  );

  // ── Pictures of a topic ────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/studio/forum/people',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'The fans blocked or muted now, for the team (F-95 point 4)',
        params: creatorParams,
        response: { 200: peopleView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const tenant = await teamOf(request, request.params.creatorId);
      const people = await restrainedPeople(tenant, now());
      return {
        people: people
          .slice(0, FORUM_RESTRAINTS_PAGE_SIZE)
          .map(({ id, name, restraint }) => ({ id, name, restraint })),
        total: people.length,
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/forum/people/:userId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'A fan of the forum and what keeps them from writing, for the team',
        params: personParams,
        response: { 200: personView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, userId } = request.params;
      const tenant = await teamOf(request, creatorId);
      return forumPerson(tenant, creatorId, userId);
    },
  );

  app.put(
    '/v1/creators/:creatorId/studio/forum/people/:userId/restraint',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary:
          'Mutes a fan in the forum for 1, 7 or 30 days, or blocks them on the page (F-95 point 4)',
        params: personParams,
        body: restraintBody,
        response: { 200: personView },
      },
    },
    async (request) => {
      const { creatorId, userId } = request.params;
      const tenant = await teamOf(request, creatorId);
      const actor = viewerOf(request).user.id;
      await forumPerson(tenant, creatorId, userId);
      await requireSwitchOn(db, 'forum');
      const at = now();
      const body = request.body;
      if (body.kind === 'blocked') {
        // The page's block, as the inbox sets it: it holds there too.
        if (await blockFan(tenant, { userId, blockedBy: actor, at })) {
          await blockChanged(request, tenant, creatorId, userId);
        }
      } else {
        try {
          await muteInForum(tenant, {
            userId,
            mutedBy: actor,
            until: forumMuteUntil(at, body.days),
            at,
          });
        } catch (error) {
          if (error instanceof DbRuleViolation) throw notFound();
          throw error;
        }
      }
      return forumPerson(tenant, creatorId, userId);
    },
  );

  app.delete(
    '/v1/creators/:creatorId/studio/forum/people/:userId/restraint',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: "Lets a fan write again: lifts the mute and the page's block",
        params: personParams,
        response: { 200: personView },
      },
    },
    async (request) => {
      const { creatorId, userId } = request.params;
      const tenant = await teamOf(request, creatorId);
      await forumPerson(tenant, creatorId, userId);
      await liftForumMute(tenant, userId);
      if (await unblockFan(tenant, userId)) {
        await blockChanged(request, tenant, creatorId, userId);
      }
      return forumPerson(tenant, creatorId, userId);
    },
  );

  app.post(
    '/v1/creators/:creatorId/forum/media',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Starts the upload of a picture for a topic: a signed link to the bucket',
        params: creatorParams,
        body: uploadRequest,
        response: { 201: uploadResponse },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
      const areas = await reader.tenant.forum.findMany({ select: { id: true } });
      const rights = await rightsIn(
        reader,
        creatorId,
        areas.map((area) => area.id),
      );
      // Only who may start a topic somewhere here uploads its pictures.
      if (![...rights.values()].some((right) => right.start.allowed)) {
        const kept = [...rights.values()].find((right) => right.restraint !== null);
        if (kept !== undefined) requireFree(kept);
        throw new ApiError(403, 'no_access', 'You may not start a topic here');
      }
      await requireSwitchOn(db, 'uploads');
      await requireSwitchOn(db, 'forum');
      const { fileName, contentType, byteSize } = request.body;
      if (!(PICTURE_TYPES as readonly string[]).includes(contentType)) {
        throw new ApiError(415, 'wrong_type', 'Pictures must be JPEG, PNG or WebP');
      }
      if (byteSize > maxBytes('forum_image', config.media)) {
        throw new ApiError(413, 'too_large', 'The file is larger than allowed');
      }
      const limit = await limiter.hit(
        `forum-picture:${userId}`,
        config.forum.picturesPerUserPerDay,
        DAY_SECONDS,
      );
      if (!limit.allowed) throw new TooManyAttemptsError(limit.retryAfterSeconds);
      const at = now();
      const ttl = config.media.uploadLinkTtlSeconds;
      const media = await reader.tenant.media.create({
        data: {
          creatorId,
          uploadedBy: userId,
          purpose: 'forum_image',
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

  /** A picture this person uploaded for a topic. */
  async function ownPicture(reader: Reader, userId: string, mediaId: string) {
    if (!isUuid(mediaId)) throw notFound();
    const media = await reader.tenant.media.findFirst({
      where: { id: mediaId, purpose: 'forum_image', uploadedBy: userId },
      select: { id: true, status: true },
    });
    if (media === null) throw notFound();
    return media;
  }

  app.post(
    '/v1/creators/:creatorId/forum/media/:mediaId/complete',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Says the picture is in the bucket; the worker checks it',
        params: mediaParams,
        response: { 200: uploadView, 202: uploadView },
      },
    },
    async (request, reply) => {
      const { creatorId, mediaId } = request.params;
      const reader = await readerOf(request, creatorId);
      const userId = signedIn(reader);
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
    '/v1/creators/:creatorId/forum/media/:mediaId',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Forum'],
        summary: 'Whether the worker has checked the picture',
        params: mediaParams,
        response: { 200: uploadView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, mediaId } = request.params;
      const reader = await readerOf(request, creatorId);
      return ownPicture(reader, signedIn(reader), mediaId);
    },
  );
};
