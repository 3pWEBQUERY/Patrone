import type { AccessRule } from '../access/decide';
import { singleLine } from '../creator/page';

/**
 * Posts and their sales settings (PRD I-1, I-2, I-4, V-1 to V-4, E-3).
 * Limits that the template sets on its fields are taken from it; the others
 * keep stored values in bounds and are named in the report of section 8.
 */

const lengthOf = (text: string) => [...text].length;

// ── Kinds and texts ───────────────────────────────────────────────────

/** I-1: text, picture and gallery, video, audio, file, poll, link. */
export const POST_KINDS = ['text', 'image', 'video', 'audio', 'file', 'poll', 'link'] as const;
export type PostKind = (typeof POST_KINDS)[number];

export function isPostKind(value: string): value is PostKind {
  return (POST_KINDS as readonly string[]).includes(value);
}

/** Template: the title field holds 120 characters, the text 8000. */
export const POST_TITLE_MAX_LENGTH = 120;
export const POST_BODY_MAX_LENGTH = 8000;

export type TitleProblem = 'empty' | 'too_long';

export function postTitleProblem(title: string): TitleProblem | null {
  const trimmed = singleLine(title);
  if (trimmed === '') return 'empty';
  return lengthOf(trimmed) > POST_TITLE_MAX_LENGTH ? 'too_long' : null;
}

/** Price templates (V-6) are found by a short name, one per creator. */
export const PRICE_TEMPLATE_NAME_MAX_LENGTH = 40;

export function priceTemplateNameProblem(name: string): TitleProblem | null {
  const trimmed = singleLine(name);
  if (trimmed === '') return 'empty';
  return lengthOf(trimmed) > PRICE_TEMPLATE_NAME_MAX_LENGTH ? 'too_long' : null;
}

/** A part of the text as stored: line breaks of any system become \n, trimmed at both ends. */
export function normalizeBody(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

/**
 * The text of a post in two parts (V-3): above the paywall mark it is free
 * to read, below it locked. Without a mark, a post that is not public is
 * locked as a whole, as in the template; so a text without a mark is kept
 * as the locked part.
 */
export interface PostBody {
  readonly free: string;
  readonly locked: string;
}

/**
 * Splits the text as typed at the first mark. The mark is the template's
 * «[Ab hier gesperrt]» in German; each language has its own, so it is not
 * stored, only the two parts are.
 */
export function splitBody(text: string, mark: string): PostBody {
  const at = text.indexOf(mark);
  if (at < 0) return { free: '', locked: normalizeBody(text) };
  return {
    free: normalizeBody(text.slice(0, at)),
    // A second mark (F-42 open) is kept as text of the locked part.
    locked: normalizeBody(text.slice(at + mark.length)),
  };
}

/** The text for the editor: the free part, the mark, the locked part. */
export function joinBody(body: PostBody, mark: string): string {
  if (body.free === '') return body.locked;
  if (body.locked === '') return `${body.free}\n\n${mark}`;
  return `${body.free}\n\n${mark}\n\n${body.locked}`;
}

/** Both parts as one text, for a post everyone may read. */
export function wholeBody(body: PostBody): string {
  return [body.free, body.locked].filter((part) => part !== '').join('\n\n');
}

export type BodyProblem = 'empty' | 'too_long';

/** Template: a text post needs a few sentences; the field holds 8000 characters. */
export function postBodyProblem(body: PostBody, kind: PostKind): BodyProblem | null {
  const length = lengthOf(body.free) + lengthOf(body.locked);
  if (length > POST_BODY_MAX_LENGTH) return 'too_long';
  if (kind === 'text' && length === 0) return 'empty';
  return null;
}

// ── Media, polls, links ───────────────────────────────────────────────

/** How many uploaded files a post of each kind holds. */
export const POST_MEDIA_LIMITS: Readonly<
  Record<PostKind, { readonly min: number; readonly max: number }>
> = {
  text: { min: 0, max: 0 },
  image: { min: 1, max: 20 },
  video: { min: 1, max: 1 },
  audio: { min: 1, max: 20 },
  file: { min: 1, max: 20 },
  poll: { min: 0, max: 0 },
  link: { min: 0, max: 0 },
};

/** The upload purpose a post kind takes its files from (packages/media). */
export const POST_MEDIA_PURPOSE = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
} as const satisfies Partial<Record<PostKind, string>>;

export type MediaCountProblem = 'too_few' | 'too_many';

export function postMediaProblem(kind: PostKind, count: number): MediaCountProblem | null {
  const { min, max } = POST_MEDIA_LIMITS[kind];
  if (count < min) return 'too_few';
  return count > max ? 'too_many' : null;
}

/**
 * F-43: a picture's description for screen readers, typed in the post's
 * dialog. Optional; without one the picture is decoration (`alt=""`).
 */
export const IMAGE_DESCRIPTION_MAX_LENGTH = 300;

/** The description as stored: one line, trimmed; null when nothing is left. */
export function normalizeImageDescription(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const line = singleLine(value);
  return line === '' ? null : line;
}

export function imageDescriptionProblem(description: string | null): 'too_long' | null {
  return description !== null && [...description].length > IMAGE_DESCRIPTION_MAX_LENGTH
    ? 'too_long'
    : null;
}

export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 10;
export const POLL_OPTION_MAX_LENGTH = 100;

/** Poll options as typed: one per line, trimmed, empty lines left out. */
export function pollOptionsFromText(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => singleLine(line))
    .filter((line) => line !== '');
}

export type PollProblem = 'too_few' | 'too_many' | 'too_long' | 'repeated' | 'invalid';

export function pollOptionsProblem(options: readonly string[]): PollProblem | null {
  if (options.length < POLL_OPTIONS_MIN) return 'too_few';
  if (options.length > POLL_OPTIONS_MAX) return 'too_many';
  if (options.some((option) => option === '' || option !== singleLine(option))) return 'invalid';
  if (options.some((option) => lengthOf(option) > POLL_OPTION_MAX_LENGTH)) return 'too_long';
  const seen = new Set(options.map((option) => option.toLocaleLowerCase('de-CH')));
  return seen.size === options.length ? null : 'repeated';
}

export const LINK_URL_MAX_LENGTH = 2048;

export type LinkProblem = 'empty' | 'invalid' | 'too_long';

/** A link post points to a web address (http or https), nothing else. */
export function linkUrlProblem(value: string): LinkProblem | null {
  const text = value.trim();
  if (text === '') return 'empty';
  if (text.length > LINK_URL_MAX_LENGTH) return 'too_long';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'invalid';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'invalid';
  if (url.username !== '' || url.password !== '' || url.hostname === '') return 'invalid';
  return null;
}

/** The address as stored: as the URL parser writes it. */
export function normalizeLinkUrl(value: string): string {
  return new URL(value.trim()).href;
}

// ── Who may read (V-1, I-4) ───────────────────────────────────────────

/**
 * Who may read a post. The template offers «Alle», «Mitglieder» and
 * «Einzelkauf», with «Auch einzeln kaufbar» for members; followers and
 * chosen tiers come from V-1 (F-06).
 */
export const POST_AUDIENCES = ['public', 'followers', 'members', 'tiers', 'purchase'] as const;
export type PostAudience = (typeof POST_AUDIENCES)[number];

/** The audience a post opens to later (I-4, «früherer Zugang für höhere Stufen»). */
export const LATER_AUDIENCES = ['public', 'followers', 'members'] as const;
export type LaterAudience = (typeof LATER_AUDIENCES)[number];

export interface PostAccessChoice {
  readonly audience: PostAudience;
  /** For «tiers»: the chosen tiers. */
  readonly tierIds: readonly string[];
  /** «Auch einzeln kaufbar»: for followers, members or tiers. */
  readonly single: boolean;
  /** Opens to a wider audience from a moment on. */
  readonly later: { readonly audience: LaterAudience; readonly from: Date } | null;
}

/** A stored access rule of a post, as post_access_rules holds it. */
export type PostRuleKind = 'public' | 'followers' | 'members' | 'tiers' | 'purchase';

export interface PostRule {
  readonly kind: PostRuleKind;
  readonly tierIds: readonly string[];
  /** From this moment on; null: from the publication. */
  readonly availableFrom: Date | null;
}

const WIDTH: Readonly<Record<PostAudience, number>> = {
  purchase: 0,
  tiers: 1,
  members: 2,
  followers: 3,
  public: 4,
};

/** The audiences a post can open to later: wider than its own, the nearest first. */
export function widerAudiences(audience: PostAudience): LaterAudience[] {
  return LATER_AUDIENCES.filter((later) => WIDTH[later] > WIDTH[audience]).sort(
    (a, b) => WIDTH[a] - WIDTH[b],
  );
}

export type AccessProblem =
  'no_tiers' | 'tiers_not_allowed' | 'single_not_allowed' | 'later_not_wider' | 'later_too_early';

/**
 * Checks a choice against the creator's offers. `paidTierIds` are the tiers
 * that cost something; `freeTier` says whether there is a follower tier.
 */
export function postAccessProblem(
  choice: PostAccessChoice,
  offers: { readonly paidTierIds: readonly string[]; readonly freeTier: boolean },
  publishAt: Date,
): AccessProblem | null {
  const { audience, tierIds } = choice;
  if (audience === 'tiers') {
    if (tierIds.length === 0) return 'no_tiers';
    if (tierIds.some((id) => !offers.paidTierIds.includes(id))) return 'no_tiers';
    if (new Set(tierIds).size !== tierIds.length) return 'no_tiers';
  } else if (tierIds.length > 0) {
    return 'tiers_not_allowed';
  }
  // Template: «Mitglieder» needs a tier («Lege zuerst eine Stufe an.»).
  if (audience === 'members' && offers.paidTierIds.length === 0) return 'no_tiers';
  if (audience === 'followers' && !offers.freeTier && offers.paidTierIds.length === 0) {
    return 'no_tiers';
  }
  if (choice.single && (audience === 'public' || audience === 'purchase')) {
    return 'single_not_allowed';
  }
  if (choice.later !== null) {
    if (WIDTH[choice.later.audience] <= WIDTH[audience]) return 'later_not_wider';
    if (choice.later.from.getTime() <= publishAt.getTime()) return 'later_too_early';
  }
  return null;
}

/** The rules to store for a choice; together they say who may read. */
export function postRules(choice: PostAccessChoice): PostRule[] {
  const rules: PostRule[] = [];
  const now = (kind: PostRuleKind, tierIds: readonly string[] = []): PostRule => ({
    kind,
    tierIds: [...tierIds],
    availableFrom: null,
  });
  if (choice.audience === 'tiers') rules.push(now('tiers', choice.tierIds));
  else rules.push(now(choice.audience));
  if (choice.single || choice.audience === 'purchase') {
    if (choice.audience !== 'purchase') rules.push(now('purchase'));
  }
  if (choice.later !== null) {
    rules.push({ kind: choice.later.audience, tierIds: [], availableFrom: choice.later.from });
  }
  return rules;
}

/** The choice back from stored rules, for the editor. */
export function choiceFromRules(rules: readonly PostRule[]): PostAccessChoice {
  const current = rules.filter((rule) => rule.availableFrom === null);
  const later = rules.find((rule) => rule.availableFrom !== null);
  const main =
    current.find((rule) => rule.kind !== 'purchase') ??
    current.find((rule) => rule.kind === 'purchase');
  const audience: PostAudience = main?.kind ?? 'public';
  return {
    audience,
    tierIds: audience === 'tiers' ? [...(main?.tierIds ?? [])] : [],
    single: audience !== 'purchase' && current.some((rule) => rule.kind === 'purchase'),
    later:
      later?.availableFrom != null && isLaterAudience(later.kind)
        ? { audience: later.kind, from: later.availableFrom }
        : null,
  };
}

function isLaterAudience(kind: PostRuleKind): kind is LaterAudience {
  return (LATER_AUDIENCES as readonly string[]).includes(kind);
}

/** Whether a choice sells the post on its own, so it needs a price (E-3). */
export function sellsSingly(choice: Pick<PostAccessChoice, 'audience' | 'single'>): boolean {
  return choice.audience === 'purchase' || choice.single;
}

/**
 * The rules the access check decides on at a moment: rules that apply from
 * later on are left out until then, and «members» means the paid tiers the
 * creator has now.
 */
export function rulesInForce(
  rules: readonly PostRule[],
  paidTierIds: readonly string[],
  now: Date,
): AccessRule[] {
  const inForce: AccessRule[] = [];
  for (const rule of rules) {
    if (rule.availableFrom !== null && rule.availableFrom.getTime() > now.getTime()) continue;
    switch (rule.kind) {
      case 'public':
      case 'followers':
      case 'purchase':
        inForce.push({ kind: rule.kind });
        break;
      case 'members':
        if (paidTierIds.length > 0) inForce.push({ kind: 'tiers', tierIds: [...paidTierIds] });
        break;
      case 'tiers': {
        const alive = rule.tierIds.filter((id) => paidTierIds.includes(id));
        if (alive.length > 0) inForce.push({ kind: 'tiers', tierIds: alive });
        break;
      }
    }
  }
  return inForce;
}

/**
 * Whether a published post still has readers when the creator's paid tiers
 * are these (template: deleting the last tier turns posts for members back
 * into drafts, so they do not become unreadable). Rules that apply later
 * count too: they will open the post.
 */
export function needsTiers(
  rules: readonly PostRule[],
  tiers: { readonly paidTierIds: readonly string[]; readonly freeTier: boolean },
): boolean {
  const { paidTierIds } = tiers;
  const reachable = rules.some((rule) => {
    switch (rule.kind) {
      case 'public':
        return true;
      case 'followers':
        return tiers.freeTier || paidTierIds.length > 0;
      case 'purchase':
        // Template: a members post sold singly falls back to a draft as well.
        return !rules.some((other) => other.kind === 'members' || other.kind === 'tiers');
      case 'members':
        return paidTierIds.length > 0;
      case 'tiers':
        return rule.tierIds.some((id) => paidTierIds.includes(id));
    }
  });
  return !reachable;
}

// ── Publication (I-4) ─────────────────────────────────────────────────

export const POST_STATUSES = ['draft', 'scheduled', 'published'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** How far ahead a post can be scheduled. */
export const SCHEDULE_MAX_DAYS = 365;

export type ScheduleProblem = 'in_past' | 'too_far';

export function scheduleProblem(at: Date, now: Date): ScheduleProblem | null {
  if (at.getTime() <= now.getTime()) return 'in_past';
  if (at.getTime() - now.getTime() > SCHEDULE_MAX_DAYS * 24 * 60 * 60 * 1000) return 'too_far';
  return null;
}

/** Whether fans can see a post at a moment: published, or scheduled and due. */
export function isLive(
  post: { readonly status: PostStatus; readonly publishAt: Date | null },
  now: Date,
): boolean {
  if (post.status === 'published') return true;
  return (
    post.status === 'scheduled' &&
    post.publishAt !== null &&
    post.publishAt.getTime() <= now.getTime()
  );
}
