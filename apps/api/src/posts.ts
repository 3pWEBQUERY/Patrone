import { z } from 'zod';
import {
  GLASS_SELECT,
  glassOfPost,
  IN_TRASH,
  isUuid,
  loadPostRules,
  type PostSearchHit,
  type PostSearchIndex,
  type Prisma,
  type TenantDb,
  type TenantModels,
  type WantedPrice,
} from '@aera/db';
import {
  choiceFromRules,
  earlyAccessEnds,
  isEarlyHours,
  type EarlyAccess,
  COLLECTION_KINDS,
  COLLECTIONS_MAX,
  effectiveGlass,
  GLASS_TEXT_MAX_LENGTH,
  glassTextProblem,
  glassView,
  LATER_AUDIENCES,
  linkUrlProblem,
  normalizeBody,
  normalizeLinkUrl,
  normalizeTag,
  PINNED_POSTS_MAX,
  POLL_OPTIONS_MAX,
  pollOptionsProblem,
  POST_AUDIENCES,
  POST_KINDS,
  POST_MEDIA_PURPOSE,
  POST_STATUSES,
  POST_VISIBILITIES,
  postAccessProblem,
  postBodyProblem,
  postMediaProblem,
  imageDescriptionProblem,
  normalizeImageDescription,
  postRules,
  postTitleProblem,
  PRICE_KINDS,
  refusedBody,
  rulesInForce,
  scheduleProblem,
  sellsSingly,
  seriesPart,
  singleLine,
  TAG_MAX_LENGTH,
  tagKey,
  TAGS_PER_POST_MAX,
  tagsProblem,
  TEASER_LENGTHS,
  type AccessRule,
  type GlassSettings,
  type PostAccessChoice,
  type PostKind,
  type PostRule,
  type PostStatus,
  type PostVisibility,
} from '@aera/domain';
import { storedVariants } from '@aera/media';
import type { AccessResult, PostOffers } from '@aera/access';
import { ApiError } from './errors.js';
import { checkSalePrices, salePrices, type TierEditView } from './offers.js';

/**
 * Posts (PRD I-1, I-2, I-4, V-1 to V-4, V-6, E-3): how they are loaded,
 * shown to the team and to fans, what a save must hold, and how the one
 * access check learns who may read them. The routes live in
 * routes/posts.ts; the page embeds the first posts.
 *
 * - The text is stored in two parts, above and below the paywall mark (V-3).
 *   A fan the check refuses gets the free part and only the length of the
 *   locked one; the locked text never leaves the server (rule 4). Without a
 *   mark, the teaser of the glass lets the start through, cut by the server
 *   for each refused fan (F-44).
 * - Uploads are locked or open one by one (V-4). A refused fan gets the open
 *   ones, the number of the locked ones and their blurred previews (M-3).
 * - The frosted glass of the page, or a post's own, decides what else a
 *   refused fan gets: title, date, number of files, durations and file
 *   details (M-7). A post shows itself behind the glass, only its title, or
 *   not at all (M-8).
 * - A scheduled post carries the time it goes live as its publication time;
 *   fans see it from then on, before the cron job settles its state.
 * - Keywords belong to the title: a fan sees them where the glass shows the
 *   title, and only such posts are found by them (I-5). The search finds a
 *   post only by words in what this viewer may see of it.
 */

/** Posts per page, in «Mein Bereich» as for fans. */
export const POSTS_PAGE_SIZE = 20;

const MEDIA_STATUSES = ['awaiting_upload', 'processing', 'ready', 'rejected'] as const;
const POST_PURPOSES = ['image', 'video', 'audio', 'file'] as const;

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

// ── Cursors ───────────────────────────────────────────────────────────

/** Where a page of posts ends: the time it is sorted by and the id. */
export interface PostCursor {
  readonly at: Date;
  readonly id: string;
}

export function encodeCursor(cursor: PostCursor): string {
  return Buffer.from(`${cursor.at.toISOString()}|${cursor.id}`).toString('base64url');
}

export function decodeCursor(value: string): PostCursor {
  const [time, id, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const at = new Date(time ?? '');
  if (rest.length > 0 || id === undefined || !isUuid(id) || Number.isNaN(at.getTime())) {
    throw new ApiError(400, 'cursor_invalid', 'The cursor is not valid');
  }
  return { at, id };
}

/**
 * Where a page of posts ends for fans: the id of its last post only. Its
 * time stays on the server, since the glass may hide the date (M-7).
 */
export function encodeFanCursor(postId: string): string {
  return Buffer.from(postId).toString('base64url');
}

export function decodeFanCursor(value: string): string {
  const id = Buffer.from(value, 'base64url').toString('utf8');
  if (!isUuid(id)) throw new ApiError(400, 'cursor_invalid', 'The cursor is not valid');
  return id;
}

export const cursorQuery = z.object({ cursor: z.string().max(200).optional() });

// ── Views ─────────────────────────────────────────────────────────────

const laterView = z.object({ audience: z.enum(LATER_AUDIENCES), from: z.date() });

/** V-10: these tiers read the post first, for this many hours after it went live. */
const earlyView = z.object({ tierIds: z.array(z.string()), hours: z.number().int() });

/** The settings of the frosted glass (M-7), of the page or of one post. */
export const glassSettingsView = z.object({
  /** 1 light, 2 as in the template, 3 strong. */
  strength: z.number().int(),
  showTitle: z.boolean(),
  showDate: z.boolean(),
  /** The number of locked files and their blurred previews. */
  showMediaCount: z.boolean(),
  showDuration: z.boolean(),
  /** Name, type and size of a locked file. */
  showFileDetails: z.boolean(),
  /** The creator's words over the glass; empty for none. */
  text: z.string(),
  /** How much of a post without the mark a fan without access reads (F-44). */
  teaser: z.enum(TEASER_LENGTHS),
  /** How many comments the post has (F-46). */
  showCommentCount: z.boolean(),
});

export const glassSettingsBody = z.object({
  strength: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  showTitle: z.boolean(),
  showDate: z.boolean(),
  showMediaCount: z.boolean(),
  showDuration: z.boolean(),
  showFileDetails: z.boolean(),
  text: z.string().max(GLASS_TEXT_MAX_LENGTH * 4),
  teaser: z.enum(TEASER_LENGTHS),
  showCommentCount: z.boolean(),
});

/** The settings a save holds, once the text is checked. */
export function checkGlass(body: z.infer<typeof glassSettingsBody>): GlassSettings {
  if (glassTextProblem(body.text) !== null) {
    throw unprocessable('glass_text_too_long', 'The text over the glass is too long');
  }
  return { ...body, text: singleLine(body.text) };
}

export const accessView = z.object({
  audience: z.enum(POST_AUDIENCES),
  /** For «tiers»: the chosen tiers. */
  tierIds: z.array(z.string()),
  /** «Auch einzeln kaufbar». */
  single: z.boolean(),
  /** Opens to a wider audience from a moment on (I-4). */
  later: laterView.nullable(),
  /** Early access for some tiers (V-10). */
  early: earlyView.nullable(),
});

const salePriceView = z.object({
  currency: z.string(),
  /** The price, or the minimum when fans choose. */
  amount: z.number().int(),
  suggestedAmount: z.number().int().nullable(),
  converted: z.boolean(),
});

const postMediaView = z.object({
  id: z.string(),
  purpose: z.enum(POST_PURPOSES),
  fileName: z.string(),
  byteSize: z.number().int(),
  status: z.enum(MEDIA_STATUSES),
  /** V-4: opens only with the post. */
  locked: z.boolean(),
  /** F-43: what a picture shows, for screen readers; null without one. */
  description: z.string().nullable(),
});

export const postEditView = z.object({
  id: z.string(),
  kind: z.enum(POST_KINDS),
  title: z.string(),
  /** Above and below the paywall mark. */
  body: z.object({ free: z.string(), locked: z.string() }),
  status: z.enum(POST_STATUSES),
  /** When a scheduled post goes live. */
  publishAt: z.date().nullable(),
  /** When it went or goes live; kept while it is a draft again. */
  publishedAt: z.date().nullable(),
  /** The deletion of this tier made it a draft; restoring the tier publishes it again. */
  demotedWithTierId: z.string().nullable(),
  /** Locked by the moderation (A-4): kept for the team to delete, shown to nobody. */
  lockedAt: z.date().nullable(),
  /** Held at the top of «Beiträge» since (F-46). */
  pinnedAt: z.date().nullable(),
  /** Someone bought it on its own: deleted, it stays for them in their library (F-59). */
  sold: z.boolean(),
  access: accessView,
  /** What fans without access find: the post behind the glass, its title, or nothing (M-8). */
  visibility: z.enum(POST_VISIBILITIES),
  /** The post's own glass; null when it shows the page's. */
  glass: glassSettingsView.nullable(),
  priceKind: z.enum(PRICE_KINDS),
  /** The prices of the single sale, by currency as configured. */
  prices: z.array(salePriceView),
  media: z.array(postMediaView),
  /** Answers of a poll with their votes, in their order. */
  poll: z
    .object({
      options: z.array(z.object({ id: z.string(), label: z.string(), votes: z.number().int() })),
      votes: z.number().int(),
    })
    .nullable(),
  linkUrl: z.string().nullable(),
  /** Keywords in the creator's order (I-5). */
  tags: z.array(z.string()),
  /** The collections the post is in; those in the trash are left out. */
  collectionIds: z.array(z.string()),
  /**
   * Its e-mail to the fans (I-8): waiting for the post to go live, going
   * out, or sent at a time to so many fans; null when it is not sent as one.
   */
  email: z
    .object({
      state: z.enum(['pending', 'sending', 'sent']),
      sentAt: z.date().nullable(),
      recipients: z.number().int().nullable(),
    })
    .nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const postPageView = z.object({
  posts: z.array(postEditView),
  /** Pass as `cursor` for the next posts; null at the end. */
  next: z.string().nullable(),
});

export type PostEditView = z.infer<typeof postEditView>;

const fanMediaView = z.object({
  id: z.string(),
  purpose: z.enum(POST_PURPOSES),
  fileName: z.string(),
  byteSize: z.number().int(),
  contentType: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** The stored versions, for /v1/creators/:creatorId/media/:mediaId/files/:variant. */
  variants: z.array(z.string()),
  /** F-43: the picture's text alternative; it comes only with the file. */
  description: z.string().nullable(),
});

const fanPriceView = z.object({
  currency: z.string(),
  amount: z.number().int(),
  suggestedAmount: z.number().int().nullable(),
});

/** A locked upload as the glass shows it (M-3 to M-6); null fields are hidden. */
const lockedPreviewView = z.object({
  purpose: z.enum(POST_PURPOSES),
  /** A locked picture blurred beyond recognition, in the strength of the glass. */
  picture: z
    .object({
      id: z.string(),
      variant: z.string(),
      width: z.number().int().nullable(),
      height: z.number().int().nullable(),
    })
    .nullable(),
  /** How long a locked video or audio runs. */
  durationMs: z.number().int().nullable(),
  /** Name, type and size of a locked file; it cannot be downloaded. */
  file: z
    .object({ fileName: z.string(), contentType: z.string(), byteSize: z.number().int() })
    .nullable(),
});

export const postFanView = z.object({
  id: z.string(),
  kind: z.enum(POST_KINDS),
  /** Null when the glass hides it. */
  title: z.string().nullable(),
  /** Null when the glass hides it. */
  publishedAt: z.date().nullable(),
  /** Who the post is for, for its label (template: accessLabel). */
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.string()),
  single: z.boolean(),
  /** Whether this viewer may read all of it. */
  open: z.boolean(),
  /** Everyone may read it without signing in; search engines learn the rest is paid (M-11). */
  free: z.boolean(),
  /** How the glass looks for a closed post; null when open. */
  glass: z
    .object({
      /** «glass»: behind the glass; «title»: only the title and the way in. */
      visibility: z.enum(['glass', 'title']),
      strength: z.number().int(),
      /** The creator's words over the glass; empty for none (M-9). */
      text: z.string(),
    })
    .nullable(),
  /** The free part; the locked part only when open. */
  body: z.object({ free: z.string(), locked: z.string().nullable() }),
  /** Characters behind the glass when closed (template: placeholder lines). */
  lockedLength: z.number().int(),
  /** Uploads this viewer may see: all when open, the open ones otherwise. */
  media: z.array(fanMediaView),
  /** Uploads behind the glass; null when the glass hides their number. */
  lockedMedia: z.number().int().nullable(),
  /** The locked uploads in their order, as far as the glass shows them. */
  lockedPreviews: z.array(lockedPreviewView),
  /** Only when open. Results for those who voted and for the team. */
  poll: z
    .object({
      options: z.array(
        z.object({ id: z.string(), label: z.string(), votes: z.number().int().nullable() }),
      ),
      votes: z.number().int().nullable(),
      myVote: z.string().nullable(),
    })
    .nullable(),
  /** Only when open. */
  linkUrl: z.string().nullable(),
  /** Keywords, where the title is shown; a filter finds the post by them. */
  tags: z.array(z.string()),
  /** Held at the top of «Beiträge» by the creator (F-46). */
  pinned: z.boolean(),
  /**
   * How many comments it has (F-46); null when the glass hides the number
   * from a viewer without access.
   */
  comments: z.number().int().nullable(),
  /** One heart per person (F-46); only for who may read the post. */
  hearts: z.object({ count: z.number().int(), mine: z.boolean() }).nullable(),
  /**
   * Its place in a series (F-47), counted among the parts this viewer
   * finds; null when it is in none.
   */
  series: z
    .object({
      id: z.string(),
      title: z.string(),
      part: z.number().int(),
      parts: z.number().int(),
      /** The part after it; null for the last. */
      next: z.string().nullable(),
    })
    .nullable(),
  /** How a closed post opens; null when open. */
  unlock: z
    .object({
      /** The cheapest monthly price per currency of the tiers that open it. */
      tierPrices: z.array(z.object({ currency: z.string(), amount: z.number().int() })),
      /** Following for free opens it. */
      followers: z.boolean(),
      /** Bought on its own. */
      single: z
        .object({ priceKind: z.enum(PRICE_KINDS), prices: z.array(fanPriceView) })
        .nullable(),
      /** Opens to more fans from a moment on. */
      later: laterView.nullable(),
      /**
       * Still in early access (V-10): from this moment on, the post opens to
       * whom it is for (`audience` and `tierIds` of the post).
       */
      early: z.object({ until: z.date() }).nullable(),
    })
    .nullable(),
});

export const fanPostsView = z.object({
  posts: z.array(postFanView),
  next: z.string().nullable(),
});

/** A collection a fan can narrow the posts to (I-5). */
export const collectionFanView = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  /** A series lists its parts in order (F-47). */
  kind: z.enum(COLLECTION_KINDS),
});

export type PostFanView = z.infer<typeof postFanView>;
export type FanPostsView = z.infer<typeof fanPostsView>;

// ── Loading ───────────────────────────────────────────────────────────

/**
 * A comment fans see (F-46): not deleted, not locked, and not answering a
 * locked one. A deleted comment with answers keeps its place without text.
 */
export const SHOWN_COMMENT = {
  removedAt: null,
  lockedAt: null,
  OR: [{ parentId: null }, { parent: { lockedAt: null } }],
} as const satisfies Prisma.PostCommentWhereInput;

const POST_SELECT = {
  id: true,
  kind: true,
  title: true,
  freeBody: true,
  lockedBody: true,
  status: true,
  publishAt: true,
  publishedAt: true,
  demotedWithTierId: true,
  lockedAt: true,
  pinnedAt: true,
  linkUrl: true,
  visibility: true,
  ...GLASS_SELECT,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  prices: {
    where: { supersededAt: null },
    select: { currency: true, kind: true, amount: true, suggestedAmount: true, converted: true },
  },
  media: {
    orderBy: { position: 'asc' },
    select: {
      locked: true,
      description: true,
      media: {
        select: {
          id: true,
          purpose: true,
          fileName: true,
          byteSize: true,
          status: true,
          contentType: true,
          width: true,
          height: true,
          variants: true,
          durationMs: true,
          deletedAt: true,
        },
      },
    },
  },
  pollOptions: {
    orderBy: { position: 'asc' },
    select: { id: true, label: true, _count: { select: { votes: true } } },
  },
  tags: { orderBy: { position: 'asc' }, select: { tag: true } },
  // Nested reads skip the trash filter of the tenant: it is named here.
  collections: {
    where: { collection: { deletedAt: null } },
    orderBy: { collectionId: 'asc' },
    select: { collectionId: true },
  },
  mailing: {
    select: {
      state: true,
      sentAt: true,
      recipients: true,
      _count: { select: { deliveries: true } },
    },
  },
  _count: {
    select: {
      hearts: true,
      comments: { where: SHOWN_COMMENT },
      orders: { where: { status: 'paid' } },
    },
  },
} as const satisfies Prisma.PostSelect;

type PostRow = Awaited<ReturnType<typeof findPosts>>[number];

function findPosts(
  tenant: TenantModels,
  where: Prisma.PostWhereInput,
  orderBy: Prisma.PostOrderByWithRelationInput[],
  take: number,
) {
  return tenant.post.findMany({ where, orderBy, take, select: POST_SELECT });
}

/** A currency order: the configured one, the rest alphabetically. */
function byCurrencies(currencies: readonly string[]) {
  const rank = (code: string) => {
    const at = currencies.indexOf(code);
    return at < 0 ? currencies.length : at;
  };
  return <T extends { currency: string }>(a: T, b: T) =>
    rank(a.currency) - rank(b.currency) || a.currency.localeCompare(b.currency);
}

const isPostPurpose = (purpose: string): purpose is (typeof POST_PURPOSES)[number] =>
  (POST_PURPOSES as readonly string[]).includes(purpose);

/**
 * Uploads still there (the trash is not shown), in their order. A post in
 * the trash (F-59) has the uploads that went there with it.
 */
function uploadsOf(row: PostRow) {
  const withPost = (deletedAt: Date | null) =>
    deletedAt === null ||
    (row.deletedAt !== null && deletedAt.getTime() === row.deletedAt.getTime());
  return row.media.flatMap(({ locked, description, media }) =>
    withPost(media.deletedAt) && isPostPurpose(media.purpose)
      ? [{ ...media, purpose: media.purpose, locked, description }]
      : [],
  );
}

function accessOf(rules: readonly PostRule[]): z.infer<typeof accessView> {
  const choice = choiceFromRules(rules);
  return {
    ...choice,
    tierIds: [...choice.tierIds],
    early: choice.early === null ? null : { ...choice.early, tierIds: [...choice.early.tierIds] },
  };
}

function editViewOf(
  row: PostRow,
  rules: readonly PostRule[],
  currencies: readonly string[],
): PostEditView {
  const order = byCurrencies(currencies);
  const votes = row.pollOptions.reduce((sum, option) => sum + option._count.votes, 0);
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: { free: row.freeBody, locked: row.lockedBody },
    status: row.status,
    publishAt: row.publishAt,
    publishedAt: row.publishedAt,
    demotedWithTierId: row.demotedWithTierId,
    lockedAt: row.lockedAt,
    pinnedAt: row.pinnedAt,
    sold: row._count.orders > 0,
    access: accessOf(rules),
    visibility: row.visibility,
    glass: glassOfPost(row),
    priceKind: row.prices[0]?.kind ?? 'fixed',
    prices: row.prices
      .map((price) => ({
        currency: price.currency.trim(),
        amount: price.amount,
        suggestedAmount: price.suggestedAmount,
        converted: price.converted,
      }))
      .sort(order),
    media: uploadsOf(row).map((media) => ({
      id: media.id,
      purpose: media.purpose,
      fileName: media.fileName,
      byteSize: Number(media.byteSize),
      status: media.status,
      locked: media.locked,
      description: media.description,
    })),
    poll:
      row.kind === 'poll'
        ? {
            options: row.pollOptions.map((option) => ({
              id: option.id,
              label: option.label,
              votes: option._count.votes,
            })),
            votes,
          }
        : null,
    linkUrl: row.linkUrl,
    tags: row.tags.map((entry) => entry.tag),
    collectionIds: row.collections.map((entry) => entry.collectionId),
    email:
      row.mailing === null
        ? null
        : {
            // Waiting for its next wave (F-93 point 3), it is already going out.
            state:
              row.mailing.state === 'pending' && row.mailing._count.deliveries > 0
                ? 'sending'
                : row.mailing.state,
            sentAt: row.mailing.sentAt,
            recipients: row.mailing.recipients,
          },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Which posts the studio lists (images of 16.12.2026: «Alle», «Veröffentlicht»,
 * «Geplant», «Entwürfe»), and optionally a part of their title.
 */
export type PostListFilter = (
  { readonly kind: 'all' } | { readonly kind: 'live' | 'scheduled' | 'drafts'; readonly now: Date }
) & { readonly title?: string };

/** The longest part of a title the studio searches for. */
export const POST_TITLE_SEARCH_MAX = 100;

/** Posts live at `now`: published, or scheduled and due (as isLive). */
export function liveAt(now: Date): Prisma.PostWhereInput {
  return {
    OR: [{ status: 'published' }, { status: 'scheduled', publishAt: { lte: now } }],
  };
}

/** Posts scheduled to go live after `now`. */
export function upcomingAt(now: Date): Prisma.PostWhereInput {
  return { status: 'scheduled', publishAt: { gt: now } };
}

/** The posts of a filter: live, coming, or the rest (drafts). */
function listedWhere(only: PostListFilter): Prisma.PostWhereInput {
  const title = only.title?.trim() ?? '';
  const named: Prisma.PostWhereInput =
    title === '' ? {} : { title: { contains: title, mode: 'insensitive' } };
  if (only.kind === 'all') return named;
  const kind =
    only.kind === 'live'
      ? liveAt(only.now)
      : only.kind === 'scheduled'
        ? upcomingAt(only.now)
        : { NOT: { OR: [liveAt(only.now), upcomingAt(only.now)] } };
  return { AND: [named, kind] };
}

/** One post as the studio edits it; null when there is none of the creator's. */
export async function editorPost(
  tenant: TenantDb,
  currencies: readonly string[],
  postId: string,
): Promise<PostEditView | null> {
  const [row] = await findPosts(tenant, { id: postId }, [{ id: 'asc' }], 1);
  if (row === undefined) return null;
  const rules = await loadPostRules(tenant, [row.id]);
  return editViewOf(row, rules.get(row.id) ?? [], currencies);
}

/**
 * The posts of a creator as «Mein Bereich» lists them: all of them, drafts
 * and scheduled ones too, the newest first. The studio narrows them to the
 * live ones, the coming ones or the rest, and to a part of their title.
 */
export async function editorPosts(
  tenant: TenantDb,
  currencies: readonly string[],
  cursor: PostCursor | null,
  only: PostListFilter = { kind: 'all' },
): Promise<z.infer<typeof postPageView>> {
  const after: Prisma.PostWhereInput =
    cursor === null
      ? {}
      : {
          OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }],
        };
  const where: Prisma.PostWhereInput = { AND: [after, listedWhere(only)] };
  const rows = await findPosts(
    tenant,
    where,
    [{ createdAt: 'desc' }, { id: 'desc' }],
    POSTS_PAGE_SIZE + 1,
  );
  const page = rows.slice(0, POSTS_PAGE_SIZE);
  const rules = await loadPostRules(
    tenant,
    page.map((row) => row.id),
  );
  const last = page.at(-1);
  return {
    posts: page.map((row) => editViewOf(row, rules.get(row.id) ?? [], currencies)),
    next:
      rows.length > POSTS_PAGE_SIZE && last !== undefined
        ? encodeCursor({ at: last.createdAt, id: last.id })
        : null,
  };
}

/** Whom the list is for: a viewer as the check answers, or the team's preview. */
export type Decide = (ids: readonly string[]) => Promise<ReadonlyMap<string, AccessResult>>;

export interface FanContext {
  readonly tenant: TenantDb;
  readonly decide: Decide;
  /** The full-text index over the creator's posts. */
  readonly search: PostSearchIndex;
  /** The tiers of the creator with their prices (offers.ts). */
  readonly tiers: readonly TierEditView[];
  /** The frosted glass of the page, for posts without their own. */
  readonly glass: GlassSettings;
  readonly currencies: readonly string[];
  /** The viewer whose votes and hearts are shown; null for guests and previews. */
  readonly voterId: string | null;
  readonly now: Date;
}

/** Posts fans can see at `now`: published, or scheduled and due. */
/** Live posts as fans find them; a locked post is gone for them (A-4). */
const liveWhere = (now: Date): Prisma.PostWhereInput => ({
  lockedAt: null,
  OR: [{ status: 'published' }, { status: 'scheduled', publishAt: { lte: now } }],
});

/**
 * Posts hidden from this viewer (M-8) leave gaps in a page: it reads on in
 * larger rounds, at most this many, and a page still short then carries a
 * cursor on.
 */
const FAN_ROUNDS = 5;
const FAN_ROUND_SIZE = 100;

/** What a fan narrows the posts to (I-5). */
export interface FanFilter {
  /** Words from `searchTerms` (packages/domain); none for no search. */
  readonly terms: readonly string[];
  /** The key of a keyword. */
  readonly tagKey: string | null;
  readonly collectionId: string | null;
  /** The collection is a series: its parts in their order, unless searched (F-47). */
  readonly inOrder: boolean;
}

export const NO_FILTER: FanFilter = {
  terms: [],
  tagKey: null,
  collectionId: null,
  inOrder: false,
};

/** One round of reading: the posts this viewer finds, and where it ended. */
interface Round {
  readonly views: PostFanView[];
  /** The last post read, shown or not; the next round goes on after it. */
  readonly last: PostCursor | null;
  readonly read: number;
}

const NEWEST_FIRST: Prisma.PostOrderByWithRelationInput[] = [
  { publishedAt: 'desc' },
  { id: 'desc' },
];

function afterWhere(after: PostCursor): Prisma.PostWhereInput {
  return {
    OR: [{ publishedAt: { lt: after.at } }, { publishedAt: after.at, id: { lt: after.id } }],
  };
}

/**
 * Whether the words were found in what this viewer sees of the post: all of
 * it when open; else the title with its keywords, the part above the mark,
 * or both, as the glass shows them.
 */
function foundBy(view: PostFanView, hit: PostSearchHit | undefined): boolean {
  if (hit === undefined) return false;
  if (view.open) return true;
  if (view.glass?.visibility === 'title') return hit.inTitle;
  return view.title === null ? hit.inTeaser : hit.inTitleAndTeaser;
}

async function readRound(
  context: FanContext,
  filter: FanFilter,
  after: PostCursor | null,
  size: number,
  /** Posts shown at the top already: the pinned ones (F-46). */
  excluded: readonly string[] = [],
): Promise<Round> {
  const { tenant, now } = context;
  let views: PostFanView[];
  let last: PostCursor | null;
  let read: number;
  if (filter.terms.length === 0) {
    const where: Prisma.PostWhereInput = {
      AND: [
        liveWhere(now),
        ...(excluded.length === 0 ? [] : [{ id: { notIn: [...excluded] } }]),
        ...(after === null ? [] : [afterWhere(after)]),
        ...(filter.tagKey === null ? [] : [{ tags: { some: { key: filter.tagKey } } }]),
        ...(filter.collectionId === null
          ? []
          : [
              {
                collections: {
                  some: { collectionId: filter.collectionId, collection: { deletedAt: null } },
                },
              },
            ]),
      ],
    };
    const rows = await findPosts(tenant, where, NEWEST_FIRST, size);
    views = await fanViewsOf(context, rows);
    const end = rows.at(-1);
    last = end?.publishedAt == null ? null : { at: end.publishedAt, id: end.id };
    read = rows.length;
  } else {
    const hits = await context.search.posts({
      creatorId: tenant.creatorId,
      terms: filter.terms,
      now,
      after,
      limit: size,
      tagKey: filter.tagKey,
      collectionId: filter.collectionId,
    });
    const found = new Map(hits.map((hit) => [hit.id, hit]));
    const rows = await findPosts(
      tenant,
      { AND: [{ id: { in: [...found.keys()] } }, liveWhere(now)] },
      NEWEST_FIRST,
      size,
    );
    views = (await fanViewsOf(context, rows)).filter((view) => foundBy(view, found.get(view.id)));
    const end = hits.at(-1);
    last = end === undefined ? null : { at: end.publishedAt, id: end.id };
    read = hits.length;
  }
  // A keyword counts only where this viewer sees the keywords.
  const { tagKey: key } = filter;
  if (key !== null) views = views.filter((view) => view.tags.some((tag) => tagKey(tag) === key));
  return { views, last, read };
}

/** Where the parts of a series were read to: the place and the post (F-47). */
interface PartCursor {
  readonly position: number;
  readonly id: string;
}

/**
 * The parts of a series this viewer finds, in the creator's order, after
 * `after`. Ties in the place (two parts added at once) go by the post.
 */
async function readSeriesRound(
  context: FanContext,
  filter: FanFilter & { readonly collectionId: string },
  after: PartCursor | null,
  size: number,
): Promise<{ views: PostFanView[]; last: PartCursor | null; read: number }> {
  const { tenant, now } = context;
  const parts = await tenant.collectionPost.findMany({
    where: {
      collectionId: filter.collectionId,
      collection: { deletedAt: null },
      post: { AND: [{ deletedAt: null }, liveWhere(now)] },
      ...(after === null
        ? {}
        : {
            OR: [
              { position: { gt: after.position } },
              { position: after.position, postId: { gt: after.id } },
            ],
          }),
    },
    orderBy: [{ position: 'asc' }, { postId: 'asc' }],
    take: size,
    select: { postId: true, position: true },
  });
  const ids = parts.map((part) => part.postId);
  const rows = await findPosts(
    tenant,
    { AND: [{ id: { in: ids } }, liveWhere(now)] },
    NEWEST_FIRST,
    size,
  );
  const place = new Map(ids.map((id, index) => [id, index]));
  rows.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));
  let views = await fanViewsOf(context, rows);
  const { tagKey: key } = filter;
  if (key !== null) views = views.filter((view) => view.tags.some((tag) => tagKey(tag) === key));
  const end = parts.at(-1);
  return {
    views,
    last: end === undefined ? null : { position: end.position, id: end.postId },
    read: parts.length,
  };
}

/**
 * Reads round by round until a page is full: a round may find posts this
 * viewer does not see. The cursor is the last post shown, or the last one
 * read when the rounds ran out.
 */
async function pageOf<C extends { readonly id: string }>(
  read: (
    after: C | null,
    size: number,
  ) => Promise<{ views: PostFanView[]; last: C | null; read: number }>,
  start: C | null,
): Promise<FanPostsView> {
  let after = start;
  const shown: PostFanView[] = [];
  let more = true;
  for (let round = 0; round < FAN_ROUNDS && more && shown.length <= POSTS_PAGE_SIZE; round += 1) {
    const size = round === 0 ? POSTS_PAGE_SIZE + 1 : FAN_ROUND_SIZE;
    const result = await read(after, size);
    shown.push(...result.views);
    more = result.read === size && result.last !== null;
    if (result.last !== null) after = result.last;
  }
  const posts = shown.slice(0, POSTS_PAGE_SIZE);
  let next: string | null = null;
  const end = posts.at(-1);
  if (shown.length > POSTS_PAGE_SIZE && end !== undefined) next = encodeFanCursor(end.id);
  // Every post read so far was looked at; the next page goes on after the last.
  else if (more && after !== null) next = encodeFanCursor(after.id);
  return { posts, next };
}

const invalidCursor = () => new ApiError(400, 'cursor_invalid', 'The cursor is not valid');

/**
 * The live posts of a creator as fans see them, the newest first, narrowed
 * by a search, a keyword or a collection; the parts of a series in their
 * order (F-47).
 */
export async function fanPosts(
  context: FanContext,
  afterId: string | null,
  filter: FanFilter = NO_FILTER,
): Promise<FanPostsView> {
  const { tenant } = context;
  const { collectionId } = filter;
  if (filter.inOrder && filter.terms.length === 0 && collectionId !== null) {
    let after: PartCursor | null = null;
    if (afterId !== null) {
      // The part the page before ended with, also if it went to the trash since.
      const found = await tenant.collectionPost.findFirst({
        where: { collectionId, postId: afterId },
        select: { position: true },
      });
      if (found === null) throw invalidCursor();
      after = { position: found.position, id: afterId };
    }
    return pageOf(
      (from, size) => readSeriesRound(context, { ...filter, collectionId }, from, size),
      after,
    );
  }
  let after: PostCursor | null = null;
  if (afterId !== null) {
    // The post the page before ended with, also if it went to the trash since.
    const found =
      (await tenant.post.findUnique({ where: { id: afterId }, select: { publishedAt: true } })) ??
      (await tenant.post.findFirst({
        where: { id: afterId, deletedAt: { not: null } },
        select: { publishedAt: true },
      }));
    if (found?.publishedAt == null) throw invalidCursor();
    after = { at: found.publishedAt, id: afterId };
  }
  // Without a filter, the pinned posts come first and only there (F-46).
  const unfiltered = filter.terms.length === 0 && filter.tagKey === null && collectionId === null;
  const pinned = unfiltered
    ? await findPosts(
        tenant,
        { AND: [{ pinnedAt: { not: null } }, liveWhere(context.now)] },
        [{ pinnedAt: 'desc' }, { id: 'desc' }],
        PINNED_POSTS_MAX,
      )
    : [];
  const excluded = pinned.map((row) => row.id);
  const page = await pageOf(
    (from, size) => readRound(context, filter, from, size, excluded),
    after,
  );
  if (after !== null || pinned.length === 0) return page;
  return { posts: [...(await fanViewsOf(context, pinned)), ...page.posts], next: page.next };
}

/**
 * How many posts the page shows (F-91): live ones not in the trash. A post
 * hidden from fans without access (M-8) is not counted, so the number tells
 * nobody of it.
 */
export function livePostCount(tenant: TenantModels, now: Date): Promise<number> {
  return tenant.post.count({
    where: { AND: [{ deletedAt: null, visibility: { not: 'hidden' } }, liveWhere(now)] },
  });
}

/**
 * The collections fans can choose from: those not in the trash with a live
 * post in them, the newest first.
 */
export function fanCollections(
  tenant: TenantModels,
  now: Date,
): Promise<z.infer<typeof collectionFanView>[]> {
  return tenant.collection.findMany({
    where: { posts: { some: { post: { AND: [{ deletedAt: null }, liveWhere(now)] } } } },
    orderBy: [{ position: 'desc' }, { id: 'desc' }],
    select: { id: true, title: true, description: true, kind: true },
  });
}

/** One live post as a fan sees it; null if it is not there for this viewer. */
export async function fanPost(context: FanContext, postId: string): Promise<PostFanView | null> {
  const rows = await findPosts(
    context.tenant,
    { AND: [{ id: postId }, liveWhere(context.now)] },
    [{ id: 'asc' }],
    1,
  );
  const [view] = await fanViewsOf(context, rows);
  return view ?? null;
}

/**
 * The live posts among `postIds` this viewer finds on the page, and whether
 * they see only the preview (F-72): what a view counts as, by the same
 * access check that showed them. Posts the viewer does not find are left out.
 */
export async function seenPosts(
  context: FanContext,
  postIds: readonly string[],
): Promise<{ postId: string; preview: boolean }[]> {
  const ids = [...new Set(postIds)];
  if (ids.length === 0) return [];
  const rows = await findPosts(
    context.tenant,
    { AND: [{ id: { in: ids } }, liveWhere(context.now)] },
    [{ id: 'asc' }],
    ids.length,
  );
  const views = await fanViewsOf(context, rows);
  return views.map((view) => ({ postId: view.id, preview: !view.open }));
}

/**
 * A post in the trash that was live, as its buyer reads it in the library
 * (F-59); null when the access check does not open it to this viewer.
 */
export async function boughtPost(context: FanContext, postId: string): Promise<PostFanView | null> {
  const rows = await findPosts(
    context.tenant,
    { id: postId, ...IN_TRASH, AND: [liveWhere(context.now)] },
    [{ id: 'asc' }],
    1,
  );
  const [view] = await fanViewsOf(context, rows);
  return view?.open === true ? view : null;
}

/** The posts a viewer finds, in their order; hidden ones are left out (M-8). */
async function fanViewsOf(context: FanContext, rows: readonly PostRow[]): Promise<PostFanView[]> {
  const { tenant, tiers, currencies, voterId, now } = context;
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [decisions, rules, votes, hearts, series] = await Promise.all([
    context.decide(ids),
    loadPostRules(tenant, ids),
    voterId === null
      ? Promise.resolve([])
      : tenant.pollVote.findMany({
          where: { userId: voterId, postId: { in: ids } },
          select: { postId: true, optionId: true },
        }),
    voterId === null
      ? Promise.resolve([])
      : tenant.postHeart.findMany({
          where: { userId: voterId, postId: { in: ids } },
          select: { postId: true },
        }),
    seriesOf(context, ids),
  ]);
  const myVotes = new Map(votes.map((vote) => [vote.postId, vote.optionId]));
  const myHearts = new Set(hearts.map((heart) => heart.postId));
  const paidTiers = tiers.filter((tier) => tier.kind === 'paid');
  const paidTierIds = paidTiers.map((tier) => tier.id);
  const freeTier = tiers.some((tier) => tier.kind === 'free');
  const order = byCurrencies(currencies);

  return rows.flatMap((row): PostFanView[] => {
    const decision = decisions.get(row.id);
    if (decision === undefined || isHidden(decision) || row.publishedAt === null) return [];
    const stored = rules.get(row.id) ?? [];
    const inForce = rulesInForce(stored, paidTierIds, now, row.publishedAt);
    const choice = choiceFromRules(stored);
    const open = decision.allowed;
    const settings = effectiveGlass(context.glass, glassOfPost(row));
    // What the glass lets through; a reader of the post sees all of it.
    const glass = open ? null : glassView(row.visibility, settings);
    // The free part above the mark; without a mark, the teaser (F-44).
    const refused = refusedBody({ free: row.freeBody, locked: row.lockedBody }, settings.teaser);
    if (glass?.listed === false) return [];
    const uploads = uploadsOf(row).filter((media) => media.status === 'ready');
    const openUploads = uploads.filter((media) => !media.locked);
    const lockedUploads = uploads.filter((media) => media.locked);
    const shown = glass === null ? uploads : glass.openMedia ? openUploads : [];
    const myVote = myVotes.get(row.id) ?? null;
    // Results for those who voted, and for the team.
    const results = myVote !== null || (decision.allowed && decision.via === 'creator_team');
    const total = row.pollOptions.reduce((sum, option) => sum + option._count.votes, 0);
    return [
      {
        id: row.id,
        kind: row.kind,
        title: glass === null || glass.title ? row.title : null,
        publishedAt: glass === null || glass.date ? row.publishedAt : null,
        audience: choice.audience,
        tierIds: choice.tierIds.filter((id) => paidTierIds.includes(id)),
        single: choice.single,
        open,
        free: inForce.some((rule) => rule.kind === 'public'),
        glass:
          glass === null
            ? null
            : {
                visibility: glass.teaser ? 'glass' : 'title',
                strength: settings.strength,
                text: settings.text,
              },
        body: {
          free: glass === null ? row.freeBody : glass.teaser ? refused.free : '',
          locked: open ? row.lockedBody : null,
        },
        lockedLength: glass?.teaser === true ? refused.lockedLength : 0,
        media: shown.map((media) => ({
          id: media.id,
          purpose: media.purpose,
          fileName: media.fileName,
          byteSize: Number(media.byteSize),
          contentType: media.contentType ?? 'application/octet-stream',
          width: media.width,
          height: media.height,
          variants: storedVariants.parse(media.variants).map((variant) => variant.name),
          description: media.description,
        })),
        lockedMedia: glass === null ? 0 : glass.lockedMedia ? lockedUploads.length : null,
        lockedPreviews:
          glass?.lockedMedia === true
            ? lockedUploads.map((media) => {
                const blurred = storedVariants
                  .parse(media.variants)
                  .find((variant) => variant.name === glass.blur);
                return {
                  purpose: media.purpose,
                  picture:
                    media.purpose === 'image' && blurred !== undefined
                      ? {
                          id: media.id,
                          variant: blurred.name,
                          width: blurred.width ?? null,
                          height: blurred.height ?? null,
                        }
                      : null,
                  durationMs:
                    glass.duration && (media.purpose === 'video' || media.purpose === 'audio')
                      ? media.durationMs
                      : null,
                  file:
                    glass.fileDetails && media.purpose === 'file'
                      ? {
                          fileName: media.fileName,
                          contentType: media.contentType ?? 'application/octet-stream',
                          byteSize: Number(media.byteSize),
                        }
                      : null,
                };
              })
            : [],
        poll:
          open && row.kind === 'poll'
            ? {
                options: row.pollOptions.map((option) => ({
                  id: option.id,
                  label: option.label,
                  votes: results ? option._count.votes : null,
                })),
                votes: results ? total : null,
                myVote,
              }
            : null,
        linkUrl: open ? row.linkUrl : null,
        tags: glass === null || glass.title ? row.tags.map((entry) => entry.tag) : [],
        pinned: row.pinnedAt !== null,
        comments: glass === null || glass.commentCount ? row._count.comments : null,
        hearts: open ? { count: row._count.hearts, mine: myHearts.has(row.id) } : null,
        series: series.get(row.id) ?? null,
        unlock: open
          ? null
          : unlockOf(row, inForce, choice, {
              paidTiers,
              paidTierIds,
              freeTier,
              order,
              now,
              earlyUntil: earlyAccessEnds(stored, row.publishedAt, now),
            }),
      },
    ];
  });
}

type SeriesView = NonNullable<PostFanView['series']>;

/**
 * Where the posts stand in their series (F-47), among the parts this viewer
 * finds: a part hidden from them (M-8) is not counted, so the numbers do
 * not tell of it. A post is in one series at most; should one be in two (a
 * series back from the trash), the first counts.
 */
async function seriesOf(
  context: FanContext,
  ids: readonly string[],
): Promise<Map<string, SeriesView>> {
  const { tenant, now } = context;
  const found = new Map<string, SeriesView>();
  const memberships = await tenant.collectionPost.findMany({
    where: {
      postId: { in: [...ids] },
      collection: { kind: 'series', deletedAt: null },
    },
    orderBy: { collectionId: 'asc' },
    select: { postId: true, collectionId: true, collection: { select: { title: true } } },
  });
  if (memberships.length === 0) return found;
  const seriesIds = [...new Set(memberships.map((entry) => entry.collectionId))];
  const parts = await tenant.collectionPost.findMany({
    where: {
      collectionId: { in: seriesIds },
      post: { AND: [{ deletedAt: null }, { publishedAt: { not: null } }, liveWhere(now)] },
    },
    orderBy: [{ position: 'asc' }, { postId: 'asc' }],
    select: { collectionId: true, postId: true, post: { select: { visibility: true } } },
  });
  const decisions = await context.decide([...new Set(parts.map((part) => part.postId))]);
  const listed = new Map<string, string[]>();
  for (const part of parts) {
    const decision = decisions.get(part.postId);
    if (decision === undefined || isHidden(decision)) continue;
    if (!decision.allowed && part.post.visibility === 'hidden') continue;
    listed.set(part.collectionId, [...(listed.get(part.collectionId) ?? []), part.postId]);
  }
  for (const entry of memberships) {
    if (found.has(entry.postId)) continue;
    const place = seriesPart(listed.get(entry.collectionId) ?? [], entry.postId);
    if (place === null) continue;
    found.set(entry.postId, {
      id: entry.collectionId,
      title: entry.collection.title,
      ...place,
    });
  }
  return found;
}

/** A post the access check does not know for this viewer, or locked for everyone. */
const isHidden = (result: AccessResult): boolean =>
  !result.allowed && (result.reason === 'not_found' || result.reason === 'locked');

/** How a closed post opens: the tiers in force, following, buying it, or waiting. */
function unlockOf(
  row: PostRow,
  inForce: readonly AccessRule[],
  choice: PostAccessChoice,
  offers: {
    paidTiers: readonly TierEditView[];
    paidTierIds: readonly string[];
    freeTier: boolean;
    order: <T extends { currency: string }>(a: T, b: T) => number;
    now: Date;
    /** When early access ends, while it runs (V-10). */
    earlyUntil: Date | null;
  },
): NonNullable<PostFanView['unlock']> {
  const followers = inForce.some((rule) => rule.kind === 'followers');
  // Following opens it through any tier, paid ones included.
  const opening = new Set(
    followers
      ? offers.paidTierIds
      : inForce.flatMap((rule) => (rule.kind === 'tiers' ? rule.tierIds : [])),
  );
  const cheapest = new Map<string, number>();
  for (const tier of offers.paidTiers) {
    if (!opening.has(tier.id)) continue;
    for (const price of tier.prices) {
      if (price.interval !== 'month') continue;
      const known = cheapest.get(price.currency);
      if (known === undefined || price.amount < known) cheapest.set(price.currency, price.amount);
    }
  }
  const sold = inForce.some((rule) => rule.kind === 'purchase') && row.prices.length > 0;
  return {
    tierPrices: [...cheapest]
      .map(([currency, amount]) => ({ currency, amount }))
      .sort(offers.order),
    followers: followers && offers.freeTier,
    single: sold
      ? {
          priceKind: row.prices[0]?.kind ?? 'fixed',
          prices: row.prices
            .map((price) => ({
              currency: price.currency.trim(),
              amount: price.amount,
              suggestedAmount: price.suggestedAmount,
            }))
            .sort(offers.order),
        }
      : null,
    later:
      choice.later !== null && choice.later.from.getTime() > offers.now.getTime()
        ? choice.later
        : null,
    early: offers.earlyUntil === null ? null : { until: offers.earlyUntil },
  };
}

// ── What a save must hold ─────────────────────────────────────────────

export const accessBody = z.object({
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.uuid()).max(50),
  single: z.boolean(),
  later: z.object({ audience: z.enum(LATER_AUDIENCES), from: z.iso.datetime() }).nullable(),
  /** V-10; left out: none. The web editors always send it, so none drops it unseen. */
  early: z
    .object({ tierIds: z.array(z.uuid()).max(50), hours: z.number().int().min(1).max(8760) })
    .nullable()
    .default(null),
});

export const postBody = z.object({
  kind: z.enum(POST_KINDS),
  title: z.string().max(1000),
  /** Split at the paywall mark by the editor (V-3). */
  body: z.object({ free: z.string().max(20_000), locked: z.string().max(20_000) }),
  media: z
    .array(
      z.object({
        id: z.uuid(),
        locked: z.boolean(),
        /** F-43: only for pictures; empty counts as none. */
        description: z.string().max(4000).nullable().default(null),
      }),
    )
    .max(40),
  pollOptions: z.array(z.string().max(1000)).max(POLL_OPTIONS_MAX * 2),
  linkUrl: z.string().max(5000).nullable(),
  access: accessBody,
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
  status: z.enum(POST_STATUSES),
  publishAt: z.iso.datetime().nullable(),
  /** What fans without access find (M-8). */
  visibility: z.enum(POST_VISIBILITIES),
  /** The post's own glass (M-7); null shows the page's. */
  glass: glassSettingsBody.nullable(),
  /** Keywords in their order (I-5); a leading «#» is dropped. */
  tags: z.array(z.string().max(TAG_MAX_LENGTH * 4)).max(TAGS_PER_POST_MAX * 2),
  /** The collections the post is in. */
  collectionIds: z.array(z.uuid()).max(COLLECTIONS_MAX),
  /**
   * Sends the post as an e-mail to the fans once it is live (I-8). Taking it
   * back is possible until the e-mail goes out; a sent one stays sent.
   */
  email: z.boolean(),
});

/** Access and price for several posts at once (V-6). */
export const bulkBody = z.object({
  postIds: z.array(z.uuid()).min(1).max(100),
  access: accessBody,
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
});

export interface CheckedAccess {
  readonly choice: PostAccessChoice;
  readonly rules: PostRule[];
  /** The prices of the single sale; none when it is not sold on its own. */
  readonly prices: WantedPrice[];
}

export interface CheckedPost extends CheckedAccess {
  readonly kind: PostKind;
  readonly title: string;
  readonly freeBody: string;
  readonly lockedBody: string;
  readonly media: readonly {
    readonly mediaId: string;
    readonly locked: boolean;
    readonly description: string | null;
  }[];
  readonly pollOptions: readonly string[];
  readonly linkUrl: string | null;
  readonly status: PostStatus;
  readonly publishAt: Date | null;
  readonly visibility: PostVisibility;
  readonly glass: GlassSettings | null;
  readonly tags: readonly string[];
  readonly collectionIds: readonly string[];
  readonly email: boolean;
}

export interface SaleContext extends PostOffers {
  readonly main: string;
  readonly currencies: readonly string[];
}

/** Early access as asked for; hours not on the list are refused. */
function earlyOf(early: z.infer<typeof accessBody>['early']): EarlyAccess | null {
  if (early === null) return null;
  if (!isEarlyHours(early.hours)) {
    throw unprocessable('access_early_hours', 'Early access lasts one of the offered times');
  }
  return { tierIds: early.tierIds, hours: early.hours };
}

/** Who may read and what a single sale costs; `from` is when the post goes live. */
export function checkAccess(
  body: Pick<z.infer<typeof postBody>, 'access' | 'priceKind' | 'prices'>,
  context: SaleContext,
  from: Date,
): CheckedAccess {
  const { access } = body;
  const choice: PostAccessChoice = {
    audience: access.audience,
    tierIds: access.tierIds,
    single: access.single,
    later:
      access.later === null
        ? null
        : { audience: access.later.audience, from: new Date(access.later.from) },
    early: earlyOf(access.early),
  };
  const problem = postAccessProblem(choice, context, from);
  if (problem !== null) throw unprocessable(`access_${problem}`, 'The access is not valid');
  let prices: WantedPrice[] = [];
  if (sellsSingly(choice)) {
    prices = checkSalePrices(body.priceKind, body.prices, context.main, context.currencies);
  } else if (body.prices.length > 0) {
    throw unprocessable('prices_not_allowed', 'Only a post sold on its own has a price');
  }
  return { choice, rules: postRules(choice), prices };
}

export function checkPost(
  body: z.infer<typeof postBody>,
  context: SaleContext,
  now: Date,
): CheckedPost {
  const { kind } = body;
  const title = singleLine(body.title);
  const titleProblem = postTitleProblem(title);
  if (titleProblem === 'empty') throw unprocessable('title_missing', 'Give the post a title');
  if (titleProblem !== null) throw unprocessable('title_too_long', 'The title is too long');

  const parts = { free: normalizeBody(body.body.free), locked: normalizeBody(body.body.locked) };
  const bodyProblem = postBodyProblem(parts, kind);
  if (bodyProblem === 'empty') throw unprocessable('body_missing', 'Write a few sentences');
  if (bodyProblem !== null) throw unprocessable('body_too_long', 'The text is too long');

  const mediaProblem = postMediaProblem(kind, body.media.length);
  if (mediaProblem !== null) {
    throw unprocessable(`media_${mediaProblem}`, 'The number of uploads does not fit the post');
  }
  if (new Set(body.media.map((media) => media.id)).size !== body.media.length) {
    throw unprocessable('media_repeated', 'Each upload once');
  }
  const media = body.media.map((upload) => ({
    mediaId: upload.id,
    locked: upload.locked,
    description: normalizeImageDescription(upload.description),
  }));
  for (const upload of media) {
    if (upload.description === null) continue;
    if (purposeFor(kind) !== 'image') {
      throw unprocessable('media_description_not_allowed', 'Only a picture has a description');
    }
    if (imageDescriptionProblem(upload.description) !== null) {
      throw unprocessable('media_description_too_long', 'The description is too long');
    }
  }

  let pollOptions: string[] = [];
  if (kind === 'poll') {
    pollOptions = body.pollOptions.map(singleLine);
    const pollProblem = pollOptionsProblem(pollOptions);
    if (pollProblem !== null)
      throw unprocessable(`poll_${pollProblem}`, 'The answers are not valid');
  } else if (body.pollOptions.length > 0) {
    throw unprocessable('poll_not_allowed', 'Only a poll has answers');
  }

  let linkUrl: string | null = null;
  if (kind === 'link') {
    const problem = linkUrlProblem(body.linkUrl ?? '');
    if (problem !== null) throw unprocessable(`link_${problem}`, 'The link is not valid');
    linkUrl = normalizeLinkUrl(body.linkUrl ?? '');
  } else if (body.linkUrl !== null) {
    throw unprocessable('link_not_allowed', 'Only a link post has a link');
  }

  let publishAt: Date | null = null;
  if (body.status === 'scheduled') {
    if (body.publishAt === null) throw unprocessable('publish_at_missing', 'Choose a time');
    publishAt = new Date(body.publishAt);
    const problem = scheduleProblem(publishAt, now);
    if (problem !== null) throw unprocessable(`schedule_${problem}`, 'The time is not valid');
  } else if (body.publishAt !== null) {
    throw unprocessable('publish_at_not_allowed', 'Only a scheduled post has a time');
  }

  const tags = body.tags.map(normalizeTag);
  if (tags.includes('')) throw unprocessable('tags_invalid', 'A keyword is empty');
  const tagProblem = tagsProblem(tags);
  if (tagProblem !== null) throw unprocessable(`tags_${tagProblem}`, 'The keywords are not valid');
  if (new Set(body.collectionIds).size !== body.collectionIds.length) {
    throw unprocessable('collections_repeated', 'Each collection once');
  }

  return {
    kind,
    title,
    freeBody: parts.free,
    lockedBody: parts.locked,
    media,
    pollOptions,
    linkUrl,
    status: body.status,
    publishAt,
    visibility: body.visibility,
    glass: body.glass === null ? null : checkGlass(body.glass),
    tags,
    collectionIds: body.collectionIds,
    email: body.email,
    ...checkAccess(body, context, publishAt ?? now),
  };
}

/** The upload kind a post of this kind takes; none for text, polls and links. */
export function purposeFor(kind: PostKind): (typeof POST_PURPOSES)[number] | null {
  return kind in POST_MEDIA_PURPOSE
    ? POST_MEDIA_PURPOSE[kind as keyof typeof POST_MEDIA_PURPOSE]
    : null;
}

/**
 * The times a save leaves. A post keeps the time it first went live, as in
 * the template, also through a draft; a time still to come never counts as
 * one. A scheduled post carries its time.
 */
export function timesOf(
  status: PostStatus,
  publishAt: Date | null,
  storedPublishedAt: Date | null,
  now: Date,
): { publishAt: Date | null; publishedAt: Date | null } {
  const went =
    storedPublishedAt !== null && storedPublishedAt.getTime() <= now.getTime()
      ? storedPublishedAt
      : null;
  switch (status) {
    case 'draft':
      return { publishAt: null, publishedAt: went };
    case 'scheduled':
      return { publishAt, publishedAt: publishAt };
    case 'published':
      return { publishAt: null, publishedAt: went ?? now };
  }
}
