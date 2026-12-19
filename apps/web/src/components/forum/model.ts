/**
 * The forum of a page (F-94, PRD FO-1 ff.) as the browser holds it: what
 * the API answered, the paths it asks, and how a new, a deleted or a
 * further branch of answers changes what is shown without asking again.
 *
 * Who may read, start and answer is decided by the one access check on
 * the server (rule 1); the browser only shows what it was handed.
 */

import type {
  BestPeriod,
  ForumAccess,
  ForumAudience,
  ForumTopicList,
  ReplyOrder,
  TopicKind,
  TopicOrder,
} from '@aera/domain';
import { mentionsName } from '@aera/domain';

// ── What the API hands out ─────────────────────────────────────────────

/** Why a viewer may not do something in an area; null where they may. */
export type ForumRefusal = 'sign_in_required' | 'no_entitlement' | null;

export interface FanForum {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Not everyone may read it: shown with a lock. */
  readonly locked: boolean;
  readonly topics: number;
  readonly read: ForumRefusal;
  readonly start: ForumRefusal;
  readonly reply: ForumRefusal;
}

/**
 * What keeps a fan from writing in the forum (F-95 point 4): the page's
 * block, or a mute in the forum until a time. They read on.
 */
export type ForumRestraint =
  { readonly kind: 'blocked' } | { readonly kind: 'muted'; readonly until: string };

export interface ForumMe {
  readonly signedIn: boolean;
  /** Writes under the page's name. */
  readonly team: boolean;
  /** Null for the free and for the team. */
  readonly restraint: ForumRestraint | null;
  /** Chosen before a fan's first topic or answer; null until then. */
  readonly displayName: string | null;
}

export interface ForumLimits {
  readonly titleMaxLength: number;
  readonly bodyMaxLength: number;
  readonly replyMaxLength: number;
  readonly imagesMax: number;
  readonly pollOptionsMax: number;
  readonly pollOptionMaxLength: number;
  readonly pictureMaxBytes: number;
  readonly labelMaxLength: number;
  readonly labelsMax: number;
  readonly rulesMax: number;
  readonly ruleMaxLength: number;
  readonly pinnedMax: number;
  readonly filterWordsMax: number;
  readonly filterWordMaxLength: number;
}

/** A label the team made for topics (FO-7). */
export interface ForumLabel {
  readonly id: string;
  readonly name: string;
}

export interface ForumsView {
  readonly forums: readonly FanForum[];
  readonly labels: readonly ForumLabel[];
  /** The rules of the forum, for every area (F-95). */
  readonly rules: readonly string[];
  readonly me: ForumMe;
  readonly limits: ForumLimits;
  /** For the team only: its queues and switches (F-95). */
  readonly moderation: ForumModeration | null;
}

/** The card «Moderation» of the studio (F-95). */
export interface ForumModeration {
  /** Reports in the team's queue. */
  readonly openReports: number;
  /** Topics and answers waiting for release. */
  readonly held: number;
  /** «Automatischer Filter» and its word list. */
  readonly filter: boolean;
  readonly words: readonly string[];
  /** «Neue Mitglieder: erster Beitrag wird geprüft». */
  readonly firstPostReview: boolean;
  /** Fans blocked or muted now (F-95 point 4). */
  readonly restrained: number;
}

export interface ForumAuthor {
  /** The fan, for the team alone: whom it mutes or blocks; null otherwise. */
  readonly person: string | null;
  /** The display name, or the page's name for the team; null once the account is gone. */
  readonly name: string | null;
  readonly creator: boolean;
  /** The tier a fan holds now, after the name (FO-9). */
  readonly tier: string | null;
}

export type Vote = 1 | -1 | null;

export interface TopicSummary {
  readonly id: string;
  readonly forumId: string;
  readonly kind: TopicKind;
  readonly title: string;
  readonly author: ForumAuthor;
  readonly createdAt: string;
  readonly replyCount: number;
  readonly lastReplyAt: string | null;
  readonly score: number;
  /** The viewer may not read its area: the title and the numbers only (M-13). */
  readonly locked: boolean;
  readonly excerpt: string | null;
  readonly picture: { readonly id: string } | null;
  readonly linkHost: string | null;
  readonly myVote: Vote;
  readonly mine: boolean;
  readonly label: ForumLabel | null;
  /** «Ankündigung», by the team. */
  readonly announcement: boolean;
  /** First in its area. */
  readonly pinned: boolean;
  /** Takes no new answers. */
  readonly closed: boolean;
  /** An answer was chosen: «Beantwortet». */
  readonly answered: boolean;
  /** For the team: an open report names it, «Gemeldet» (F-95). */
  readonly reported: boolean;
  /** «Wird geprüft»: waits for the team; seen by its author and the team alone. */
  readonly held: boolean;
  /** Answers by others since the viewer last opened a topic they follow (F-96). */
  readonly newReplies: number;
}

export interface TopicsView {
  readonly topics: readonly TopicSummary[];
  readonly next: string | null;
}

export interface PollView {
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly votes: number;
  }[];
  readonly total: number;
  readonly myOptionId: string | null;
}

export interface TopicView extends TopicSummary {
  readonly body: string;
  readonly linkUrl: string | null;
  readonly pictures: readonly {
    readonly id: string;
    readonly width: number | null;
    readonly height: number | null;
  }[];
  readonly poll: PollView | null;
  readonly votesUp: number;
  readonly votesDown: number;
  readonly canReply: boolean;
  readonly canVote: boolean;
  readonly canDelete: boolean;
  /** The team: pins, closes, announces and changes the label. */
  readonly canModerate: boolean;
  /** Its author and the team: choose the answer. */
  readonly canChooseAnswer: boolean;
  /** Anyone but its author and the team: «Melden» (F-95). */
  readonly canReport: boolean;
  readonly answerReplyId: string | null;
  readonly forum: { readonly id: string; readonly name: string };
  /** Signed in and may read it: «Folgen» and «Speichern» (F-96). */
  readonly canFollow: boolean;
  readonly following: boolean;
  readonly saved: boolean;
  /** The names its words mention with «@» (F-96 point 4). */
  readonly mentions: readonly string[];
}

/** An answer; the API sends the tree flat, each answer after the one it answers. */
export interface ReplyView {
  readonly id: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly author: ForumAuthor;
  /** Null for a deleted answer that keeps its place for the answers to it. */
  readonly body: string | null;
  readonly createdAt: string;
  readonly score: number;
  readonly replyCount: number;
  readonly myVote: Vote;
  readonly mine: boolean;
  readonly canDelete: boolean;
  /** Anyone but its author and the team: «Melden» (F-95). */
  readonly canReport: boolean;
  /** For the team: an open report names it, «Gemeldet». */
  readonly reported: boolean;
  /** «Wird geprüft»: waits for the team; seen by its author and the team alone. */
  readonly held: boolean;
  /** Answers below that are not shown: «Weitere Antworten» opens them. */
  readonly more: boolean;
  /** The names its words mention with «@» (F-96 point 4); none once deleted. */
  readonly mentions: readonly string[];
}

/** Someone to mention with «@», as the API suggests them (F-96 point 4). */
export interface MentionSuggestion {
  /** What the API takes back in `mentions`. */
  readonly handle: string;
  readonly name: string;
  /** The team, under the page's name. */
  readonly team: boolean;
}

export interface RepliesView {
  readonly replies: readonly ReplyView[];
  readonly next: string | null;
}

/** An area as the team sees it in the studio. */
export interface StudioForum {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly access: ForumAccess;
  readonly locked: boolean;
  readonly topics: number;
}

/** Where a report goes (F-95): the page's team, or the moderation of Aera. */
export type ReportGround = 'rules' | 'illegal';

/** A report in the team's queue; who reported it is not told. */
export interface QueuedReport {
  readonly id: string;
  readonly target: {
    readonly type: 'topic' | 'reply';
    readonly topicId: string;
    readonly replyId: string | null;
    readonly topicTitle: string | null;
    readonly excerpt: string | null;
    readonly authorName: string | null;
    /** Gone since: only dismissing is left. */
    readonly removed: boolean;
  };
  readonly description: string;
  readonly createdAt: string;
}

export interface ReportsView {
  readonly reports: readonly QueuedReport[];
  readonly total: number;
}

/** Why something waits for the team (F-95 points 2 and 3). */
export type HoldReason = 'filter' | 'first_post';

/** What waits for the team's release, whole. */
export interface HeldItem {
  readonly kind: 'topic' | 'reply';
  readonly id: string;
  readonly topicId: string;
  readonly topicTitle: string;
  readonly text: string;
  readonly linkUrl: string | null;
  readonly pollOptions: readonly string[];
  /** The pictures of a picture topic: media ids. */
  readonly pictures: readonly string[];
  readonly authorName: string | null;
  readonly reason: HoldReason;
  /** The words of the list found in it. */
  readonly words: readonly string[];
  readonly createdAt: string;
}

export interface HeldView {
  readonly items: readonly HeldItem[];
  readonly total: number;
}

export interface ModerationSettings {
  readonly filter: boolean;
  readonly words: readonly string[];
  readonly firstPostReview: boolean;
}

/** The word list as typed: one word or a few words per line. */
export function wordsFromText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** A fan the team keeps out of writing, or could (F-95 point 4). */
export interface ForumPerson {
  readonly id: string;
  /** The display name, else the e-mail address. */
  readonly name: string;
  readonly restraint: ForumRestraint | null;
}

export interface ForumPeopleView {
  /** Those blocked or muted now, the newest first. */
  readonly people: readonly ForumPerson[];
  readonly total: number;
}

/** What the team chooses in «Stummschalten»: a mute of so many days, or the page's block. */
export type RestraintChoice = '1' | '7' | '30' | 'blocked';

export const RESTRAINT_CHOICES: readonly RestraintChoice[] = ['1', '7', '30', 'blocked'];

export function restraintBody(
  choice: RestraintChoice,
): { kind: 'blocked' } | { kind: 'muted'; days: 1 | 7 | 30 } {
  return choice === 'blocked'
    ? { kind: 'blocked' }
    : { kind: 'muted', days: Number(choice) as 1 | 7 | 30 };
}

export type MediaStatus = 'awaiting_upload' | 'processing' | 'ready' | 'rejected';

// ── Paths ──────────────────────────────────────────────────────────────

export const forumPaths = {
  studio: (creatorId: string) => `/v1/creators/${creatorId}/studio/forums`,
  studioArea: (creatorId: string, forumId: string) =>
    `/v1/creators/${creatorId}/studio/forums/${forumId}`,
  studioOrder: (creatorId: string) => `/v1/creators/${creatorId}/studio/forums/order`,
  forums: (creatorId: string) => `/v1/creators/${creatorId}/forum`,
  topics: (
    creatorId: string,
    query: {
      forum: string | null;
      label?: string | null;
      order: TopicOrder;
      period: BestPeriod;
      /** The viewer's own list, «Gefolgt» or «Gespeichert»: no area, label or order. */
      list?: ForumTopicList | null;
      /** The words searched for (F-96 point 3); empty for none. */
      q?: string;
      cursor?: string | null;
    },
  ) => {
    const params = new URLSearchParams();
    const q = query.q?.trim() ?? '';
    if (query.list !== undefined && query.list !== null) {
      params.set('list', query.list);
      if (q !== '') params.set('q', q);
      if (query.cursor !== undefined && query.cursor !== null) params.set('cursor', query.cursor);
      return `/v1/creators/${creatorId}/forum/topics?${params.toString()}`;
    }
    if (query.forum !== null) params.set('forum', query.forum);
    if (query.label !== undefined && query.label !== null) params.set('label', query.label);
    params.set('order', query.order);
    if (query.order === 'best') params.set('period', query.period);
    if (q !== '') params.set('q', q);
    if (query.cursor !== undefined && query.cursor !== null) params.set('cursor', query.cursor);
    return `/v1/creators/${creatorId}/forum/topics?${params.toString()}`;
  },
  newTopic: (creatorId: string) => `/v1/creators/${creatorId}/forum/topics`,
  topic: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}`,
  marks: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/marks`,
  follow: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/follow`,
  save: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/save`,
  seen: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/seen`,
  answer: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/answer`,
  labels: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/labels`,
  label: (creatorId: string, labelId: string) =>
    `/v1/creators/${creatorId}/studio/forum/labels/${labelId}`,
  rules: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/rules`,
  topicVote: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/vote`,
  poll: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/poll`,
  replies: (
    creatorId: string,
    topicId: string,
    query: { order: ReplyOrder; parent?: string | null; cursor?: string | null },
  ) => {
    const params = new URLSearchParams({ order: query.order });
    if (query.parent !== undefined && query.parent !== null) params.set('parent', query.parent);
    if (query.cursor !== undefined && query.cursor !== null) params.set('cursor', query.cursor);
    return `/v1/creators/${creatorId}/forum/topics/${topicId}/replies?${params.toString()}`;
  },
  /** Whom to mention where one answers a topic or starts one in an area (F-96 point 4). */
  mentions: (
    creatorId: string,
    where: { readonly topic: string } | { readonly forum: string },
    typed: string,
  ) => {
    const params = new URLSearchParams(
      'topic' in where ? { topic: where.topic } : { forum: where.forum },
    );
    params.set('q', typed);
    return `/v1/creators/${creatorId}/forum/mentions?${params.toString()}`;
  },
  newReply: (creatorId: string, topicId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/replies`,
  reply: (creatorId: string, topicId: string, replyId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/replies/${replyId}`,
  replyVote: (creatorId: string, topicId: string, replyId: string) =>
    `/v1/creators/${creatorId}/forum/topics/${topicId}/replies/${replyId}/vote`,
  report: (creatorId: string, topicId: string, replyId: string | null) =>
    replyId === null
      ? `/v1/creators/${creatorId}/forum/topics/${topicId}/report`
      : `/v1/creators/${creatorId}/forum/topics/${topicId}/replies/${replyId}/report`,
  reports: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/reports`,
  removeReported: (creatorId: string, reportId: string) =>
    `/v1/creators/${creatorId}/studio/forum/reports/${reportId}/remove`,
  dismissReport: (creatorId: string, reportId: string) =>
    `/v1/creators/${creatorId}/studio/forum/reports/${reportId}/dismiss`,
  moderation: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/moderation`,
  held: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/held`,
  releaseHeld: (creatorId: string, kind: 'topic' | 'reply', id: string) =>
    `/v1/creators/${creatorId}/studio/forum/held/${kind}/${id}/release`,
  declineHeld: (creatorId: string, kind: 'topic' | 'reply', id: string) =>
    `/v1/creators/${creatorId}/studio/forum/held/${kind}/${id}/decline`,
  people: (creatorId: string) => `/v1/creators/${creatorId}/studio/forum/people`,
  person: (creatorId: string, userId: string) =>
    `/v1/creators/${creatorId}/studio/forum/people/${userId}`,
  restraint: (creatorId: string, userId: string) =>
    `/v1/creators/${creatorId}/studio/forum/people/${userId}/restraint`,
  media: (creatorId: string) => `/v1/creators/${creatorId}/forum/media`,
  mediaOne: (creatorId: string, mediaId: string) =>
    `/v1/creators/${creatorId}/forum/media/${mediaId}`,
  picture: (creatorId: string, mediaId: string, variant: 'w480' | 'w960' | 'w1600') =>
    `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`,
};

/** The anchor that opens a topic on the page: /forum#thema-<id>. */
export const TOPIC_ANCHOR_PREFIX = 'thema-';

export function topicAnchor(topicId: string): string {
  return `${TOPIC_ANCHOR_PREFIX}${topicId}`;
}

/** The topic a location hash names; null for any other hash. */
export function topicOfHash(hash: string): string | null {
  const value = hash.replace(/^#/, '');
  if (!value.startsWith(TOPIC_ANCHOR_PREFIX)) return null;
  const id = value.slice(TOPIC_ANCHOR_PREFIX.length);
  return /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

// ── Lists that change in the browser ───────────────────────────────────

/** A further page of topics joins the list; what is shown already stays once. */
/** What a topic's list entry takes over from the topic once its marks or answer changed. */
export function summaryPart(
  topic: TopicView,
): Pick<
  TopicSummary,
  | 'label'
  | 'announcement'
  | 'pinned'
  | 'closed'
  | 'answered'
  | 'score'
  | 'myVote'
  | 'replyCount'
  | 'lastReplyAt'
> {
  return {
    label: topic.label,
    announcement: topic.announcement,
    pinned: topic.pinned,
    closed: topic.closed,
    answered: topic.answered,
    score: topic.score,
    myVote: topic.myVote,
    replyCount: topic.replyCount,
    lastReplyAt: topic.lastReplyAt,
  };
}

/**
 * A topic's entry once the viewer opened, followed or saved it: its new
 * answers are read, and what left the viewer's own list shown leaves it.
 */
export function afterOwnMark(
  view: TopicsView,
  list: ForumTopicList | null,
  topicId: string,
  change: { readonly following?: boolean; readonly saved?: boolean; readonly seen?: boolean },
): TopicsView {
  const leaves =
    (list === 'followed' && change.following === false) ||
    (list === 'saved' && change.saved === false);
  return {
    ...view,
    topics: leaves
      ? view.topics.filter((topic) => topic.id !== topicId)
      : view.topics.map((topic) =>
          topic.id === topicId && change.seen === true ? { ...topic, newReplies: 0 } : topic,
        ),
  };
}

export function withTopicsPage(view: TopicsView, page: TopicsView): TopicsView {
  const known = new Set(view.topics.map((topic) => topic.id));
  return {
    next: page.next,
    topics: [...view.topics, ...page.topics.filter((t) => !known.has(t.id))],
  };
}

/** The score and the viewer's vote after voting `value` (0 takes the vote back). */
export function afterVote(
  current: { readonly score: number; readonly myVote: Vote },
  value: 1 | -1 | 0,
): { score: number; myVote: Vote } {
  const before = current.myVote ?? 0;
  return { score: current.score - before + value, myVote: value === 0 ? null : value };
}

/** The vote a click on «up» or «down» sends: the same arrow again takes the vote back. */
export function voteFor(current: Vote, arrow: 1 | -1): 1 | -1 | 0 {
  return current === arrow ? 0 : arrow;
}

export interface ReplyNode {
  readonly reply: ReplyView;
  readonly children: readonly ReplyNode[];
}

/** The flat list as a tree; an answer whose parent is not in the list stands at the top. */
export function replyTree(replies: readonly ReplyView[]): ReplyNode[] {
  const children = new Map<string | null, ReplyView[]>();
  const ids = new Set(replies.map((reply) => reply.id));
  for (const reply of replies) {
    const parent = reply.parentId !== null && ids.has(reply.parentId) ? reply.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(reply);
    children.set(parent, list);
  }
  const build = (parent: string | null): ReplyNode[] =>
    (children.get(parent) ?? []).map((reply) => ({ reply, children: build(reply.id) }));
  return build(null);
}

/** The ids of every answer below `id` in the flat list. */
function descendantsOf(replies: readonly ReplyView[], id: string): Set<string> {
  const below = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const reply of replies) {
      if (reply.parentId !== null && (reply.parentId === id || below.has(reply.parentId))) {
        if (!below.has(reply.id)) {
          below.add(reply.id);
          grew = true;
        }
      }
    }
  }
  return below;
}

/** A further page of answers to the topic joins the list; what is shown stays once. */
export function withRepliesPage(view: RepliesView, page: RepliesView): RepliesView {
  const known = new Set(view.replies.map((reply) => reply.id));
  return {
    next: page.next,
    replies: [...view.replies, ...page.replies.filter((reply) => !known.has(reply.id))],
  };
}

/**
 * «Weitere Antworten» on an answer: what the API sent below it takes the
 * place of what was shown below it, and the answer has nothing more hidden.
 */
export function withBranch(
  view: RepliesView,
  parentId: string,
  branch: readonly ReplyView[],
): RepliesView {
  const below = descendantsOf(view.replies, parentId);
  const replies: ReplyView[] = [];
  for (const reply of view.replies) {
    if (below.has(reply.id)) continue;
    if (reply.id === parentId) {
      replies.push({ ...reply, more: false }, ...branch);
      continue;
    }
    replies.push(reply);
  }
  return { ...view, replies };
}

/**
 * An answer just written: under the answer it answers, after what is
 * shown below it; an answer to the topic goes first, where its writer
 * sees it.
 */
export function withReply(view: RepliesView, reply: ReplyView): RepliesView {
  if (reply.parentId === null) return { ...view, replies: [reply, ...view.replies] };
  const index = view.replies.findIndex((entry) => entry.id === reply.parentId);
  if (index < 0) return { ...view, replies: [reply, ...view.replies] };
  const below = descendantsOf(view.replies, reply.parentId);
  let end = index + 1;
  while (end < view.replies.length && below.has(view.replies[end]?.id ?? '')) end += 1;
  const replies = view.replies.map((entry) =>
    entry.id === reply.parentId ? { ...entry, replyCount: entry.replyCount + 1 } : entry,
  );
  return { ...view, replies: [...replies.slice(0, end), reply, ...replies.slice(end)] };
}

/**
 * An answer deleted: it keeps its place without words while answers are
 * below it, else it goes; a parent without words left with nothing below
 * goes too.
 */
export function withoutReply(view: RepliesView, replyId: string): RepliesView {
  const target = view.replies.find((reply) => reply.id === replyId);
  if (target === undefined) return view;
  let replies = view.replies.map((reply) =>
    reply.id === replyId
      ? {
          ...reply,
          body: null,
          canDelete: false,
          mine: false,
          author: { person: null, name: null, creator: false, tier: null },
        }
      : reply,
  );
  // Prune answers without words that have nothing below them, from the leaves up.
  let pruned = true;
  while (pruned) {
    pruned = false;
    const parents = new Set(replies.map((reply) => reply.parentId));
    const kept = replies.filter(
      (reply) => reply.body !== null || parents.has(reply.id) || reply.more,
    );
    if (kept.length !== replies.length) {
      replies = kept;
      pruned = true;
    }
  }
  if (target.parentId !== null) {
    replies = replies.map((reply) =>
      reply.id === target.parentId
        ? { ...reply, replyCount: Math.max(0, reply.replyCount - 1) }
        : reply,
    );
  }
  return { ...view, replies };
}

// ── Areas in the studio ────────────────────────────────────────────────

/** An area moved one place up or down; the list as it stays when it cannot move. */
export function movedForums<T extends { readonly id: string }>(
  forums: readonly T[],
  id: string,
  delta: -1 | 1,
): T[] {
  const index = forums.findIndex((forum) => forum.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= forums.length) return [...forums];
  const next = [...forums];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) next.splice(target, 0, moved);
  return next;
}

/** The access of an area as the studio's dialog edits it. */
export interface AccessDraft {
  readonly read: { readonly audience: ForumAudience; readonly tierIds: readonly string[] };
  readonly start: { readonly audience: ForumAudience; readonly tierIds: readonly string[] };
  readonly reply: { readonly audience: ForumAudience; readonly tierIds: readonly string[] };
}

/** What the API takes: tiers only for «Einzelne Stufen». */
export function accessBody(draft: AccessDraft): ForumAccess {
  const gate = (value: AccessDraft['read']) => ({
    audience: value.audience,
    tierIds: value.audience === 'tiers' ? [...value.tierIds] : [],
  });
  return { read: gate(draft.read), start: gate(draft.start), reply: gate(draft.reply) };
}

// ── Errors ─────────────────────────────────────────────────────────────

/** The codes of the forum the dialogs explain in their own words. */
export const FORUM_ERRORS = [
  'forum_name_empty',
  'forum_name_too_long',
  'forum_description_too_long',
  'forum_tiers_missing',
  'forum_tier_unknown',
  'forum_tiers_unexpected',
  'forum_wider_than_read',
  'forum_no_paid_tier',
  'forum_not_empty',
  'topic_title_empty',
  'topic_title_too_long',
  'topic_body_empty',
  'topic_body_too_long',
  'topic_images_too_few',
  'topic_images_too_many',
  'topic_images_unknown',
  'topic_link_empty',
  'topic_link_invalid',
  'topic_link_too_long',
  'topic_poll_too_few',
  'topic_poll_too_many',
  'topic_poll_too_long',
  'topic_poll_repeated',
  'topic_poll_invalid',
  'reply_empty',
  'reply_too_long',
  'reply_parent_unknown',
  'reply_too_deep',
  'vote_own',
  'poll_option_unknown',
  'display_name_missing',
  'forum_label_empty',
  'forum_label_too_long',
  'forum_label_taken',
  'forum_labels_full',
  'forum_rules_too_many',
  'forum_rules_too_long',
  'topic_label_unknown',
  'topic_announcement_team_only',
  'topic_pins_full',
  'topic_closed',
  'answer_unknown',
  'forum_report_not_allowed',
  'forum_report_gone',
  'forum_held',
  'forum_held_gone',
  'forum_words_too_many',
  'forum_words_too_long',
  'forum_words_not_a_word',
  'forum_blocked',
  'forum_muted',
  'mention_unknown',
  'mentions_too_many',
] as const;
export type ForumError = (typeof FORUM_ERRORS)[number];

export function isForumError(code: string): code is ForumError {
  return (FORUM_ERRORS as readonly string[]).includes(code);
}

/** A poll's share for one answer, rounded to whole percent; 0 before anyone voted. */
export function pollShare(votes: number, total: number): number {
  return total === 0 ? 0 : Math.round((votes / total) * 100);
}

// ── Mentions with «@» (F-96 point 4) ───────────────────────────────────

/** What is typed after «@» before the caret, and where its «@» stands. */
export interface MentionTyping {
  /** The index of «@». */
  readonly start: number;
  /** What follows it up to the caret. */
  readonly typed: string;
}

const NAME_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Whether the caret stands in a mention being typed: after an «@» that
 * starts a word, on the same line, with no more than a name could hold.
 * Names may hold single spaces («@Anna Mu»), never two in a row.
 */
export function mentionTypingAt(
  text: string,
  caret: number,
  maxLength: number,
): MentionTyping | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('@');
  if (start === -1) return null;
  if (start > 0 && NAME_CHARACTER.test(before[start - 1] ?? '')) return null;
  const typed = before.slice(start + 1);
  if (typed.length > maxLength || typed.includes('\n') || typed.includes('  ')) return null;
  if (typed.startsWith(' ')) return null;
  return { start, typed };
}

/** The text with the mention being typed replaced by «@» and the name, and the caret after it. */
export function withMention(
  text: string,
  typing: MentionTyping,
  caret: number,
  name: string,
): { readonly text: string; readonly caret: number } {
  const inserted = `@${name} `;
  const after = text.slice(caret).replace(/^ /, '');
  return {
    text: `${text.slice(0, typing.start)}${inserted}${after}`,
    caret: typing.start + inserted.length,
  };
}

/** The handles to send: those chosen whose «@» and name are still in the text, once each. */
export function mentionHandles(text: string, chosen: readonly MentionSuggestion[]): string[] {
  return [
    ...new Set(
      chosen.filter((person) => mentionsName(text, person.name)).map((person) => person.handle),
    ),
  ];
}
