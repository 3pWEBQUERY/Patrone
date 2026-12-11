import { z } from 'zod';
import {
  isUuid,
  loadPostRules,
  type Prisma,
  type TenantDb,
  type TenantModels,
  type WantedPrice,
} from '@aera/db';
import {
  choiceFromRules,
  isLive,
  LATER_AUDIENCES,
  linkUrlProblem,
  normalizeBody,
  normalizeLinkUrl,
  POLL_OPTIONS_MAX,
  pollOptionsProblem,
  POST_AUDIENCES,
  POST_KINDS,
  POST_MEDIA_PURPOSE,
  POST_STATUSES,
  postAccessProblem,
  postBodyProblem,
  postMediaProblem,
  postRules,
  postTitleProblem,
  PRICE_KINDS,
  rulesInForce,
  scheduleProblem,
  sellsSingly,
  singleLine,
  type PostAccessChoice,
  type PostKind,
  type PostRule,
  type PostStatus,
} from '@aera/domain';
import { storedVariants } from '@aera/media';
import type {
  AccessResult,
  BatchResolvers,
  MediaHolders,
  ResourceResolvers,
} from './access/access-control.js';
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
 *   locked one; the locked text never leaves the server (rule 4).
 * - Uploads are locked or open one by one (V-4). A refused fan gets the open
 *   ones and only the number of the locked ones.
 * - A scheduled post carries the time it goes live as its publication time;
 *   fans see it from then on, before the cron job settles its state.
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

export const cursorQuery = z.object({ cursor: z.string().max(200).optional() });

// ── Views ─────────────────────────────────────────────────────────────

const laterView = z.object({ audience: z.enum(LATER_AUDIENCES), from: z.date() });

export const accessView = z.object({
  audience: z.enum(POST_AUDIENCES),
  /** For «tiers»: the chosen tiers. */
  tierIds: z.array(z.string()),
  /** «Auch einzeln kaufbar». */
  single: z.boolean(),
  /** Opens to a wider audience from a moment on (I-4). */
  later: laterView.nullable(),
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
  access: accessView,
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
});

const fanPriceView = z.object({
  currency: z.string(),
  amount: z.number().int(),
  suggestedAmount: z.number().int().nullable(),
});

export const postFanView = z.object({
  id: z.string(),
  kind: z.enum(POST_KINDS),
  title: z.string(),
  publishedAt: z.date(),
  /** Who the post is for, for its label (template: accessLabel). */
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.string()),
  single: z.boolean(),
  /** Whether this viewer may read all of it. */
  open: z.boolean(),
  /** The free part; the locked part only when open. */
  body: z.object({ free: z.string(), locked: z.string().nullable() }),
  /** Characters behind the glass when closed (template: placeholder lines). */
  lockedLength: z.number().int(),
  /** Uploads this viewer may see: all when open, the open ones otherwise. */
  media: z.array(fanMediaView),
  /** Uploads behind the glass. */
  lockedMedia: z.number().int(),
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
    })
    .nullable(),
});

export const fanPostsView = z.object({
  posts: z.array(postFanView),
  next: z.string().nullable(),
});

export type PostFanView = z.infer<typeof postFanView>;
export type FanPostsView = z.infer<typeof fanPostsView>;

// ── Loading ───────────────────────────────────────────────────────────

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
  linkUrl: true,
  createdAt: true,
  updatedAt: true,
  prices: {
    where: { supersededAt: null },
    select: { currency: true, kind: true, amount: true, suggestedAmount: true, converted: true },
  },
  media: {
    orderBy: { position: 'asc' },
    select: {
      locked: true,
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
          deletedAt: true,
        },
      },
    },
  },
  pollOptions: {
    orderBy: { position: 'asc' },
    select: { id: true, label: true, _count: { select: { votes: true } } },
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

/** Uploads still there (the trash is not shown), in their order. */
function uploadsOf(row: PostRow) {
  return row.media.flatMap(({ locked, media }) =>
    media.deletedAt === null && isPostPurpose(media.purpose)
      ? [{ ...media, purpose: media.purpose, locked }]
      : [],
  );
}

function accessOf(rules: readonly PostRule[]): z.infer<typeof accessView> {
  const choice = choiceFromRules(rules);
  return { ...choice, tierIds: [...choice.tierIds] };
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
    access: accessOf(rules),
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
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The posts of a creator as «Mein Bereich» lists them: all of them, drafts
 * and scheduled ones too, the newest first.
 */
export async function editorPosts(
  tenant: TenantDb,
  currencies: readonly string[],
  cursor: PostCursor | null,
): Promise<z.infer<typeof postPageView>> {
  const where: Prisma.PostWhereInput =
    cursor === null
      ? {}
      : {
          OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }],
        };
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
  /** The tiers of the creator with their prices (offers.ts). */
  readonly tiers: readonly TierEditView[];
  readonly currencies: readonly string[];
  /** The viewer whose votes are shown; null for guests and previews. */
  readonly voterId: string | null;
  readonly now: Date;
}

/** Posts fans can see at `now`: published, or scheduled and due. */
const liveWhere = (now: Date): Prisma.PostWhereInput => ({
  OR: [{ status: 'published' }, { status: 'scheduled', publishAt: { lte: now } }],
});

/** The live posts of a creator as fans see them, the newest first. */
export async function fanPosts(
  context: FanContext,
  cursor: PostCursor | null,
): Promise<FanPostsView> {
  const { tenant, now } = context;
  const where: Prisma.PostWhereInput =
    cursor === null
      ? liveWhere(now)
      : {
          AND: [
            liveWhere(now),
            {
              OR: [
                { publishedAt: { lt: cursor.at } },
                { publishedAt: cursor.at, id: { lt: cursor.id } },
              ],
            },
          ],
        };
  const rows = await findPosts(
    tenant,
    where,
    [{ publishedAt: 'desc' }, { id: 'desc' }],
    POSTS_PAGE_SIZE + 1,
  );
  const page = rows.slice(0, POSTS_PAGE_SIZE);
  const views = await fanViewsOf(context, page);
  const last = page.at(-1);
  return {
    posts: views,
    next:
      rows.length > POSTS_PAGE_SIZE && last?.publishedAt != null
        ? encodeCursor({ at: last.publishedAt, id: last.id })
        : null,
  };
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

async function fanViewsOf(context: FanContext, rows: readonly PostRow[]): Promise<PostFanView[]> {
  const { tenant, tiers, currencies, voterId, now } = context;
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [decisions, rules, votes] = await Promise.all([
    context.decide(ids),
    loadPostRules(tenant, ids),
    voterId === null
      ? Promise.resolve([])
      : tenant.pollVote.findMany({
          where: { userId: voterId, postId: { in: ids } },
          select: { postId: true, optionId: true },
        }),
  ]);
  const myVotes = new Map(votes.map((vote) => [vote.postId, vote.optionId]));
  const paidTiers = tiers.filter((tier) => tier.kind === 'paid');
  const paidTierIds = paidTiers.map((tier) => tier.id);
  const freeTier = tiers.some((tier) => tier.kind === 'free');
  const order = byCurrencies(currencies);

  return rows.flatMap((row): PostFanView[] => {
    const decision = decisions.get(row.id);
    if (decision === undefined || isNotFound(decision) || row.publishedAt === null) return [];
    const stored = rules.get(row.id) ?? [];
    const choice = choiceFromRules(stored);
    const open = decision.allowed;
    const uploads = uploadsOf(row).filter((media) => media.status === 'ready');
    const shown = open ? uploads : uploads.filter((media) => !media.locked);
    const myVote = myVotes.get(row.id) ?? null;
    // Results for those who voted, and for the team.
    const results = myVote !== null || (decision.allowed && decision.via === 'creator_team');
    const total = row.pollOptions.reduce((sum, option) => sum + option._count.votes, 0);
    return [
      {
        id: row.id,
        kind: row.kind,
        title: row.title,
        publishedAt: row.publishedAt,
        audience: choice.audience,
        tierIds: choice.tierIds.filter((id) => paidTierIds.includes(id)),
        single: choice.single,
        open,
        body: { free: row.freeBody, locked: open ? row.lockedBody : null },
        lockedLength: open ? 0 : row.lockedBody.length,
        media: shown.map((media) => ({
          id: media.id,
          purpose: media.purpose,
          fileName: media.fileName,
          byteSize: Number(media.byteSize),
          contentType: media.contentType ?? 'application/octet-stream',
          width: media.width,
          height: media.height,
          variants: storedVariants.parse(media.variants).map((variant) => variant.name),
        })),
        lockedMedia: uploads.length - shown.length,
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
        unlock: open
          ? null
          : unlockOf(row, stored, choice, { paidTiers, paidTierIds, freeTier, order, now }),
      },
    ];
  });
}

const isNotFound = (result: AccessResult): boolean =>
  !result.allowed && result.reason === 'not_found';

/** How a closed post opens: the tiers in force, following, buying it, or waiting. */
function unlockOf(
  row: PostRow,
  stored: readonly PostRule[],
  choice: PostAccessChoice,
  offers: {
    paidTiers: readonly TierEditView[];
    paidTierIds: readonly string[];
    freeTier: boolean;
    order: <T extends { currency: string }>(a: T, b: T) => number;
    now: Date;
  },
): NonNullable<PostFanView['unlock']> {
  const inForce = rulesInForce(stored, offers.paidTierIds, offers.now);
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
  };
}

// ── What a save must hold ─────────────────────────────────────────────

export const accessBody = z.object({
  audience: z.enum(POST_AUDIENCES),
  tierIds: z.array(z.uuid()).max(50),
  single: z.boolean(),
  later: z.object({ audience: z.enum(LATER_AUDIENCES), from: z.iso.datetime() }).nullable(),
});

export const postBody = z.object({
  kind: z.enum(POST_KINDS),
  title: z.string().max(1000),
  /** Split at the paywall mark by the editor (V-3). */
  body: z.object({ free: z.string().max(20_000), locked: z.string().max(20_000) }),
  media: z.array(z.object({ id: z.uuid(), locked: z.boolean() })).max(40),
  pollOptions: z.array(z.string().max(1000)).max(POLL_OPTIONS_MAX * 2),
  linkUrl: z.string().max(5000).nullable(),
  access: accessBody,
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
  status: z.enum(POST_STATUSES),
  publishAt: z.iso.datetime().nullable(),
});

/** Access and price for several posts at once (V-6). */
export const bulkBody = z.object({
  postIds: z.array(z.uuid()).min(1).max(100),
  access: accessBody,
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
});

/** The creator's paid tiers and whether there is a follower tier. */
export interface PostOffers {
  readonly paidTierIds: readonly string[];
  readonly freeTier: boolean;
}

export async function postOffersOf(tenant: TenantModels): Promise<PostOffers> {
  const tiers = await tenant.tier.findMany({ select: { id: true, kind: true } });
  return {
    paidTierIds: tiers.filter((tier) => tier.kind === 'paid').map((tier) => tier.id),
    freeTier: tiers.some((tier) => tier.kind === 'free'),
  };
}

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
  readonly media: readonly { readonly mediaId: string; readonly locked: boolean }[];
  readonly pollOptions: readonly string[];
  readonly linkUrl: string | null;
  readonly status: PostStatus;
  readonly publishAt: Date | null;
}

export interface SaleContext extends PostOffers {
  readonly main: string;
  readonly currencies: readonly string[];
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

  return {
    kind,
    title,
    freeBody: parts.free,
    lockedBody: parts.locked,
    media: body.media.map((media) => ({ mediaId: media.id, locked: media.locked })),
    pollOptions,
    linkUrl,
    status: body.status,
    publishAt,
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

// ── Access (CLAUDE.md, rule 1) ─────────────────────────────────────────

/**
 * Who may read posts. Until publishing exists (section 11) every page is a
 * draft, which only its team sees (S-1): outside the team's preview no rule
 * opens a post yet. In the preview, a live post is open to whom its rules
 * in force say; drafts and posts not yet due are for the team only.
 */
export const postBatchResolvers: BatchResolvers = {
  async post(tenant, ids, { now, preview }) {
    const [posts, offers] = await Promise.all([
      tenant.post.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, status: true, publishAt: true },
      }),
      postOffersOf(tenant),
    ]);
    const rules = await loadPostRules(
      tenant,
      posts.map((post) => post.id),
    );
    return new Map(
      posts.map((post) => [
        post.id,
        {
          rules:
            preview && isLive(post, now)
              ? rulesInForce(rules.get(post.id) ?? [], offers.paidTierIds, now)
              : [],
        },
      ]),
    );
  },
};

export const postResolvers: ResourceResolvers = {
  async post(tenant, id, context) {
    const resolve = postBatchResolvers.post;
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  },
};

/**
 * The uploads of a post are seen through the post. Open uploads (V-4) too,
 * until the page is public (section 11): then they open to everyone who sees
 * the post's card.
 */
export const postMediaHolders: MediaHolders = async (tenant, mediaId) => {
  const links = await tenant.postMedia.findMany({ where: { mediaId }, select: { postId: true } });
  return links.map((link) => ({ type: 'post' as const, id: link.postId }));
};
