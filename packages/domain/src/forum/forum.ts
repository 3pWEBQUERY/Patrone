import type { AccessRule } from '../access/decide';
import { singleLine } from '../creator/page';
import { COMMENT_MAX_LENGTH, normalizeComment } from '../posts/comments';
import { POST_TITLE_MAX_LENGTH } from '../posts/posts';

/**
 * The forum of a page (BAUPLAN §31 part 6a, PRD FO-1 to FO-6, M-13; F-94
 * answered 18.12.2026; image 7 of 16.12.2026).
 *
 * A page has any number of areas, «Bereiche» (FO-1). Each says on its own
 * who may read it, who may start a topic in it and who may answer (FO-2):
 * everyone, the followers (every tier, the free one included), the members
 * (every paid tier) or some paid tiers. Starting and answering are never
 * open to more people than reading: whoever may write may also read what
 * they wrote.
 *
 * A topic is a text, pictures, a link or a poll (FO-3; videos wait for the
 * video service, F-22). Answers nest (FO-5), and topics and answers are
 * voted up and down (FO-4). Who may not read an area sees the titles of its
 * topics and nothing more (M-13): the server leaves out every other part.
 *
 * The one access check decides who may read, start and answer; these rules
 * only turn an area's setting into the rules it asks.
 */

const lengthOf = (text: string) => [...text].length;

// ── Areas (FO-1) ──────────────────────────────────────────────────────

export const FORUM_NAME_MAX_LENGTH = 60;
export const FORUM_DESCRIPTION_MAX_LENGTH = 300;

export type ForumNameProblem = 'empty' | 'too_long';

export function normalizeForumName(name: string): string {
  return singleLine(name);
}

export function forumNameProblem(name: string): ForumNameProblem | null {
  const normalized = normalizeForumName(name);
  if (normalized === '') return 'empty';
  return lengthOf(normalized) > FORUM_NAME_MAX_LENGTH ? 'too_long' : null;
}

export function normalizeForumDescription(text: string): string {
  return singleLine(text);
}

export function forumDescriptionProblem(text: string): 'too_long' | null {
  return lengthOf(normalizeForumDescription(text)) > FORUM_DESCRIPTION_MAX_LENGTH
    ? 'too_long'
    : null;
}

// ── Who may read, start and answer (FO-2) ─────────────────────────────

/**
 * From the widest to the narrowest: everyone (to write: everyone signed
 * in), the followers, the members, some paid tiers.
 */
export const FORUM_AUDIENCES = ['public', 'followers', 'members', 'tiers'] as const;
export type ForumAudience = (typeof FORUM_AUDIENCES)[number];

export function isForumAudience(value: string): value is ForumAudience {
  return (FORUM_AUDIENCES as readonly string[]).includes(value);
}

export interface ForumGate {
  readonly audience: ForumAudience;
  /** The paid tiers of `tiers`; empty for the other audiences. */
  readonly tierIds: readonly string[];
}

/** The three things an area opens, each to its own people (FO-2). */
export const FORUM_ACTIONS = ['read', 'start', 'reply'] as const;
export type ForumAction = (typeof FORUM_ACTIONS)[number];

export type ForumAccess = Readonly<Record<ForumAction, ForumGate>>;

export const OPEN_FORUM: ForumAccess = {
  read: { audience: 'public', tierIds: [] },
  start: { audience: 'followers', tierIds: [] },
  reply: { audience: 'followers', tierIds: [] },
};

export type ForumAccessProblem =
  /** «Einzelne Stufen» without a tier, or with one twice. */
  | 'tiers_missing'
  /** A tier that is not a paid tier of the page. */
  | 'tier_unknown'
  /** Tiers given for an audience that takes none. */
  | 'tiers_unexpected'
  /** Starting or answering open to someone who may not read. */
  | 'wider_than_read'
  /** «Mitglieder» or «Einzelne Stufen» on a page without a paid tier. */
  | 'no_paid_tier';

const RANK: Record<ForumAudience, number> = { public: 0, followers: 1, members: 2, tiers: 3 };

/** Whether everyone `inner` lets in is also let in by `outer`. */
export function gateWithin(inner: ForumGate, outer: ForumGate): boolean {
  if (RANK[inner.audience] < RANK[outer.audience]) return false;
  if (outer.audience !== 'tiers') return true;
  const allowed = new Set(outer.tierIds);
  return inner.tierIds.every((id) => allowed.has(id));
}

/** What is wrong with one gate, for the page's paid tiers; also asked by the chat channels. */
export function gateProblem(
  gate: ForumGate,
  paidTierIds: ReadonlySet<string>,
): ForumAccessProblem | null {
  if (gate.audience !== 'tiers') {
    if (gate.tierIds.length > 0) return 'tiers_unexpected';
    if (gate.audience === 'members' && paidTierIds.size === 0) return 'no_paid_tier';
    return null;
  }
  if (gate.tierIds.length === 0 || new Set(gate.tierIds).size !== gate.tierIds.length) {
    return 'tiers_missing';
  }
  if (paidTierIds.size === 0) return 'no_paid_tier';
  return gate.tierIds.every((id) => paidTierIds.has(id)) ? null : 'tier_unknown';
}

export function forumAccessProblem(
  access: ForumAccess,
  paidTierIds: readonly string[],
): ForumAccessProblem | null {
  const paid = new Set(paidTierIds);
  for (const action of FORUM_ACTIONS) {
    const problem = gateProblem(access[action], paid);
    if (problem !== null) return problem;
  }
  if (!gateWithin(access.start, access.read) || !gateWithin(access.reply, access.read)) {
    return 'wider_than_read';
  }
  return null;
}

/**
 * The rules the one access check asks for one action of an area. The
 * members are the holders of the page's paid tiers as they are now: a tier
 * added later counts at once. A page without a paid tier has no members.
 */
export function forumGateRules(gate: ForumGate, paidTierIds: readonly string[]): AccessRule[] {
  switch (gate.audience) {
    case 'public':
      return [{ kind: 'public' }];
    case 'followers':
      return [{ kind: 'followers' }];
    case 'members':
      return paidTierIds.length === 0 ? [] : [{ kind: 'tiers', tierIds: [...paidTierIds] }];
    case 'tiers':
      return gate.tierIds.length === 0 ? [] : [{ kind: 'tiers', tierIds: [...gate.tierIds] }];
  }
}

/** Shown with a lock in the list of areas (image 7: «Nur Atelier»): not everyone may read it. */
export function isForumLocked(access: ForumAccess): boolean {
  return access.read.audience !== 'public';
}

// ── Topics (FO-3) ─────────────────────────────────────────────────────

/** Videos wait for the video service (F-22). */
export const TOPIC_KINDS = ['text', 'image', 'link', 'poll'] as const;
export type TopicKind = (typeof TOPIC_KINDS)[number];

export function isTopicKind(value: string): value is TopicKind {
  return (TOPIC_KINDS as readonly string[]).includes(value);
}

/** As the title of a post. */
export const TOPIC_TITLE_MAX_LENGTH = POST_TITLE_MAX_LENGTH;
/** As the text of a post. */
export const TOPIC_BODY_MAX_LENGTH = 8000;
/** The pictures of a topic of kind `image`, a gallery from two on. */
export const TOPIC_IMAGES_MIN = 1;
export const TOPIC_IMAGES_MAX = 10;

export type TopicTitleProblem = 'empty' | 'too_long';

export function normalizeTopicTitle(title: string): string {
  return singleLine(title);
}

export function topicTitleProblem(title: string): TopicTitleProblem | null {
  const normalized = normalizeTopicTitle(title);
  if (normalized === '') return 'empty';
  return lengthOf(normalized) > TOPIC_TITLE_MAX_LENGTH ? 'too_long' : null;
}

/** The text as stored: as a comment, \n line breaks, trimmed. */
export function normalizeTopicBody(text: string): string {
  return normalizeComment(text);
}

/** A text topic needs a text; the others may say something beside what they show. */
export function topicBodyProblem(kind: TopicKind, text: string): 'empty' | 'too_long' | null {
  const normalized = normalizeTopicBody(text);
  if (kind === 'text' && normalized === '') return 'empty';
  return lengthOf(normalized) > TOPIC_BODY_MAX_LENGTH ? 'too_long' : null;
}

export function topicImagesProblem(kind: TopicKind, count: number): 'too_few' | 'too_many' | null {
  if (kind !== 'image') return count === 0 ? null : 'too_many';
  if (count < TOPIC_IMAGES_MIN) return 'too_few';
  return count > TOPIC_IMAGES_MAX ? 'too_many' : null;
}

// ── Answers (FO-5) ────────────────────────────────────────────────────

/** As a comment under a post. */
export const REPLY_MAX_LENGTH = COMMENT_MAX_LENGTH;

/**
 * How deep answers nest: an answer to the topic has depth 0. Deeper answers
 * are refused; a branch shows this many levels and opens the rest on its
 * own page (FO-5, «Fortsetzungs-Link»).
 */
export const REPLY_DEPTH_MAX = 20;
export const REPLY_DEPTH_SHOWN = 5;

export type ReplyProblem = 'empty' | 'too_long';

export function normalizeReply(text: string): string {
  return normalizeComment(text);
}

export function replyProblem(text: string): ReplyProblem | null {
  const normalized = normalizeReply(text);
  if (normalized === '') return 'empty';
  return lengthOf(normalized) > REPLY_MAX_LENGTH ? 'too_long' : null;
}

/** The depth of an answer to `parentDepth` (null: to the topic), or null when too deep. */
export function replyDepth(parentDepth: number | null): number | null {
  const depth = parentDepth === null ? 0 : parentDepth + 1;
  return depth > REPLY_DEPTH_MAX ? null : depth;
}

// ── Votes (FO-4) ──────────────────────────────────────────────────────

export type VoteValue = 1 | -1;

export function isVoteValue(value: number): value is VoteValue {
  return value === 1 || value === -1;
}

export interface VoteCount {
  readonly up: number;
  readonly down: number;
}

/** The number shown beside the arrows (image 7). */
export function voteScore({ up, down }: VoteCount): number {
  return up - down;
}

// ── Order (FO-6, F-94 point 2) ────────────────────────────────────────

/**
 * The chips of image 7 (Beliebt, Neu, Unbeantwortet) and, from the PRD,
 * «Beste» over a period and «Umstritten».
 */
export const TOPIC_ORDERS = ['popular', 'new', 'unanswered', 'best', 'controversial'] as const;
export type TopicOrder = (typeof TOPIC_ORDERS)[number];

/**
 * A person's own lists of topics in a forum (FO-12, F-96 point 1):
 * «Gefolgt», the topics they follow, and «Gespeichert».
 */
export const FORUM_TOPIC_LISTS = ['followed', 'saved'] as const;
export type ForumTopicList = (typeof FORUM_TOPIC_LISTS)[number];

export function isTopicOrder(value: string): value is TopicOrder {
  return (TOPIC_ORDERS as readonly string[]).includes(value);
}

export const BEST_PERIODS = ['day', 'week', 'month', 'all'] as const;
export type BestPeriod = (typeof BEST_PERIODS)[number];

export function isBestPeriod(value: string): value is BestPeriod {
  return (BEST_PERIODS as readonly string[]).includes(value);
}

const DAY_MS = 86_400_000;
const PERIOD_DAYS: Record<Exclude<BestPeriod, 'all'>, number> = { day: 1, week: 7, month: 30 };

/** «Beste» counts the topics started since this moment; null: all of them. */
export function bestSince(now: Date, period: BestPeriod): Date | null {
  return period === 'all' ? null : new Date(now.getTime() - PERIOD_DAYS[period] * DAY_MS);
}

/**
 * «Beliebt»: the score, weighed by its order of magnitude, plus the age, so
 * that a topic gains as much from ten times the votes as from 12.5 hours of
 * youth. The database orders by the same formula (packages/db/src/forum.ts).
 */
export const POPULAR_HALF_DAY_SECONDS = 45_000;

export function popularRank(count: VoteCount, createdAt: Date): number {
  const score = voteScore(count);
  const order = Math.log10(Math.max(Math.abs(score), 1));
  return Math.sign(score) * order + createdAt.getTime() / 1000 / POPULAR_HALF_DAY_SECONDS;
}

/**
 * «Umstritten»: many votes, split evenly. Zero without votes on both sides.
 * The database orders by the same formula.
 */
export function controversy({ up, down }: VoteCount): number {
  if (up <= 0 || down <= 0) return 0;
  const balance = up > down ? down / up : up / down;
  return (up + down) ** balance;
}

export const REPLY_ORDERS = ['best', 'new', 'old'] as const;
export type ReplyOrder = (typeof REPLY_ORDERS)[number];

export function isReplyOrder(value: string): value is ReplyOrder {
  return (REPLY_ORDERS as readonly string[]).includes(value);
}

/** Topics are listed in pages of this many. */
export const TOPICS_PAGE_SIZE = 20;
/** Answers to a topic or a branch, per page. */
export const REPLIES_PAGE_SIZE = 50;

// ── Labels, marks and rules (part 6b; FO-7, FO-8; F-94, F-95) ─────────

/**
 * The team makes labels such as «Frage» or «Feedback»; whoever starts a
 * topic chooses one of them, or none (F-94 point 3). A label is one line,
 * once per page whatever the case.
 */
export const FORUM_LABEL_MAX_LENGTH = 30;
/** Labels per page: enough for a list of filters that still fits. */
export const FORUM_LABELS_MAX = 20;

export type ForumLabelProblem = 'empty' | 'too_long' | 'taken';

export function normalizeForumLabel(name: string): string {
  return singleLine(name);
}

/** What is wrong with a label's name; `others` are the page's other labels. */
export function forumLabelProblem(
  name: string,
  others: readonly string[],
): ForumLabelProblem | null {
  const normalized = normalizeForumLabel(name);
  if (normalized === '') return 'empty';
  if (lengthOf(normalized) > FORUM_LABEL_MAX_LENGTH) return 'too_long';
  const key = normalized.toLowerCase();
  return others.some((other) => other.toLowerCase() === key) ? 'taken' : null;
}

/** An area pins at most so many topics, first in its list (F-95). */
export const PINNED_PER_FORUM_MAX = 3;

/** The rules of the forum: one card for all areas (F-95, image 7). */
export const FORUM_RULES_MAX = 10;
export const FORUM_RULE_MAX_LENGTH = 200;

export type ForumRulesProblem = 'too_many' | 'too_long';

/** The rules as typed, each on one line; empty ones are left out. */
export function normalizeForumRules(rules: readonly string[]): string[] {
  return rules.map((rule) => singleLine(rule)).filter((rule) => rule !== '');
}

export function forumRulesProblem(rules: readonly string[]): ForumRulesProblem | null {
  const normalized = normalizeForumRules(rules);
  if (normalized.length > FORUM_RULES_MAX) return 'too_many';
  return normalized.some((rule) => lengthOf(rule) > FORUM_RULE_MAX_LENGTH) ? 'too_long' : null;
}

/**
 * Who may mark an answer as the one that answers the topic («Beantwortet»):
 * whoever started the topic, and the team (F-95).
 */
export function mayChooseAnswer(viewer: { team: boolean; isAuthor: boolean }): boolean {
  return viewer.team || viewer.isAuthor;
}

// ── Reports in the forum (F-95 point 1) ────────────────────────────────

/**
 * Why a fan reports a topic or an answer, and so where the report goes:
 * against the rules of the page to its team, illegal to the moderation of
 * Aera (F-49).
 */
export const FORUM_REPORT_GROUNDS = ['rules', 'illegal'] as const;
export type ForumReportGround = (typeof FORUM_REPORT_GROUNDS)[number];

export function isForumReportGround(value: string): value is ForumReportGround {
  return (FORUM_REPORT_GROUNDS as readonly string[]).includes(value);
}

/** A report to the team: open, or closed by removing the content or dismissing it. */
export const FORUM_REPORT_STATUSES = ['open', 'removed', 'dismissed'] as const;
export type ForumReportStatus = (typeof FORUM_REPORT_STATUSES)[number];

/** The team's queue shows so many open reports at once, oldest first. */
export const FORUM_REPORTS_PAGE_SIZE = 50;

// ── Held back for the team (F-95 points 2 and 3) ───────────────────────

/**
 * The word list of the automatic filter: entries the team keeps, each a
 * word or a few words on one line.
 */
export const FORUM_FILTER_WORDS_MAX = 100;
export const FORUM_FILTER_WORD_MAX_LENGTH = 50;

export type ForumFilterWordsProblem = 'too_many' | 'too_long' | 'not_a_word';

/** Letters and digits make a word; everything else parts them. */
const WORD = /[\p{L}\p{N}]+/gu;

/** A text as the filter reads it: whole words, whatever the case, ß as ss. */
function wordsOf(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replaceAll('ß', 'ss').match(WORD) ?? [];
}

/**
 * The list as typed, each entry on one line; empty ones and repeats
 * (whatever the case) are left out, the first kept.
 */
export function normalizeFilterWords(words: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const word of words) {
    const line = singleLine(word);
    if (line === '') continue;
    const key = wordsOf(line).join(' ') || line;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(line);
  }
  return kept;
}

export function filterWordsProblem(words: readonly string[]): ForumFilterWordsProblem | null {
  const normalized = normalizeFilterWords(words);
  if (normalized.length > FORUM_FILTER_WORDS_MAX) return 'too_many';
  if (normalized.some((word) => lengthOf(word) > FORUM_FILTER_WORD_MAX_LENGTH)) return 'too_long';
  // An entry without letters or digits would never be found.
  return normalized.some((word) => wordsOf(word).length === 0) ? 'not_a_word' : null;
}

/**
 * The entries of the list found in these texts: as whole words, whatever
 * the case, an entry of several words as those words one after another.
 * «Werbung» finds «WERBUNG!» but not «Werbungen».
 */
export function filterHits(texts: readonly string[], words: readonly string[]): string[] {
  const read = texts.map((text) => wordsOf(text));
  return words.filter((word) => {
    const wanted = wordsOf(word);
    if (wanted.length === 0) return false;
    return read.some((tokens) => {
      for (let start = 0; start + wanted.length <= tokens.length; start += 1) {
        if (wanted.every((token, index) => tokens[start + index] === token)) return true;
      }
      return false;
    });
  });
}

/**
 * Why a topic or an answer waits for the team before others see it: a word
 * of the filter in it, or the first one its author writes in this forum.
 * What the team writes never waits.
 */
export const FORUM_HOLD_REASONS = ['filter', 'first_post'] as const;
export type ForumHoldReason = (typeof FORUM_HOLD_REASONS)[number];

export interface ForumHoldInput {
  /** Written by the page's team. */
  readonly team: boolean;
  /** «Automatischer Filter» is on. */
  readonly filter: boolean;
  readonly words: readonly string[];
  /** Everything written: title, text, link, answers of a poll. */
  readonly texts: readonly string[];
  /** «Neue Mitglieder: erster Beitrag wird geprüft» is on. */
  readonly firstPostReview: boolean;
  /** Something of the author's was shown in this forum before. */
  readonly shownBefore: boolean;
}

export function forumHoldReason(input: ForumHoldInput): ForumHoldReason | null {
  if (input.team) return null;
  if (input.filter && filterHits(input.texts, input.words).length > 0) return 'filter';
  if (input.firstPostReview && !input.shownBefore) return 'first_post';
  return null;
}

/** The team's list of what waits shows so many at once, oldest first. */
export const FORUM_HELD_PAGE_SIZE = 50;

/**
 * The team keeps a person out of the forum (F-95 point 4): the page's block,
 * which holds in the inbox too, until the team lifts it, or «Stummschalten»,
 * in the forum only, for one of these numbers of days. Either way the person
 * still reads, but writes, votes and chooses nothing.
 */
export const FORUM_MUTE_DAYS = [1, 7, 30] as const;
export type ForumMuteDays = (typeof FORUM_MUTE_DAYS)[number];

export function isForumMuteDays(days: number): days is ForumMuteDays {
  return (FORUM_MUTE_DAYS as readonly number[]).includes(days);
}

/** The end of a mute set now: so many whole days of 24 hours later. */
export function forumMuteUntil(now: Date, days: ForumMuteDays): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

export type ForumRestraint =
  { readonly kind: 'blocked' } | { readonly kind: 'muted'; readonly until: Date };

/**
 * What keeps a person from writing in the forum now: the block first, as it
 * has no end; a mute only until its end. Null for the free.
 */
export function forumRestraintOf(
  input: { readonly blocked: boolean; readonly mutedUntil: Date | null },
  now: Date,
): ForumRestraint | null {
  if (input.blocked) return { kind: 'blocked' };
  if (input.mutedUntil !== null && input.mutedUntil.getTime() > now.getTime()) {
    return { kind: 'muted', until: input.mutedUntil };
  }
  return null;
}

/** The team's list of whom it keeps out shows so many at once. */
export const FORUM_RESTRAINTS_PAGE_SIZE = 100;

// ── Mentions with «@» (FO-11, F-96 point 4) ────────────────────────────

/** Mentions in one topic or answer: enough to name a few, not to call everyone. */
export const FORUM_MENTIONS_MAX = 10;
/** Suggestions shown at once while typing after «@». */
export const MENTION_SUGGESTIONS_MAX = 8;
/** What is looked for after «@»: the start of a name, at most a name long. */
export const MENTION_QUERY_MAX_LENGTH = 60;
/** The handle that names the team, under the page's name (FO-9). */
export const TEAM_MENTION = 'team';

const NAME_CHARACTER = /[\p{L}\p{N}]/u;

function startsAWord(text: string, index: number): boolean {
  return index === 0 || !NAME_CHARACTER.test(text[index - 1] ?? '');
}

function endsAWord(text: string, index: number): boolean {
  return index >= text.length || !NAME_CHARACTER.test(text[index] ?? '');
}

/**
 * Where a text names this name with «@» before it, as a whole: «@Anna» in
 * «Hallo @Anna!» but not in «@Annalena» or «mail@Anna». The index of each
 * «@».
 */
function mentionsAt(text: string, name: string): number[] {
  if (name === '') return [];
  const wanted = `@${name}`;
  const found: number[] = [];
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
    if (startsAWord(text, at) && endsAWord(text, at + wanted.length)) found.push(at);
  }
  return found;
}

/** Whether a text names this name with «@», as a whole. */
export function mentionsName(text: string, name: string): boolean {
  return mentionsAt(text, name).length > 0;
}

export interface TextPart {
  readonly text: string;
  /** «@» and one of the names mentioned. */
  readonly mention: boolean;
}

/**
 * A text in parts, the mentions of these names apart, to show them as
 * mentions. Where names overlap, the longest wins: «@Anna Muster» before
 * «@Anna».
 */
export function mentionParts(text: string, names: readonly string[]): TextPart[] {
  const spans: { start: number; end: number }[] = [];
  const longestFirst = [...new Set(names)].sort((a, b) => b.length - a.length);
  for (const name of longestFirst) {
    for (const start of mentionsAt(text, name)) {
      const end = start + name.length + 1;
      if (spans.every((span) => end <= span.start || start >= span.end)) {
        spans.push({ start, end });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const parts: TextPart[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.start > at) parts.push({ text: text.slice(at, span.start), mention: false });
    parts.push({ text: text.slice(span.start, span.end), mention: true });
    at = span.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mention: false });
  return parts;
}
