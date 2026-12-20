import {
  ANONYMOUS,
  INBOX_WRITERS_DEFAULT,
  PAID_SOURCES,
  areaChoices,
  decideAccess,
  forumRestraintOf,
  holdsPaidTier,
  isAreaOn,
  isClaimHash,
  isPlatformRole,
  newMembersSince,
  staffMay,
  writeTermsOf,
  type BroadcastAudience,
  type MemberSegment,
  type AccessDecision,
  type AccessRule,
  type CreatorRole,
  type EntitlementFact,
  type ForumRestraint,
  type ResourceType,
  type Viewer,
  type WriteTerms,
} from '@aera/domain';
import {
  hasRunningMemberships,
  isUuid,
  liveAndTrashed,
  streamAlertSettingsOf,
  type ContentRef,
  type Database,
  type HeldEntitlement,
  type Member,
  type MemberCursor,
  type MemberSegmentCounts,
  type MemberSummary,
  type Mentionable,
  type TenantDb,
} from '@aera/db';
import { isPublicVariant } from '@aera/media';
import { channelGatesOf } from './channels.js';
import { forumGatesOf, paidTierIdsOf } from './forum.js';
import { creatorIsMinor } from './inbox.js';

/**
 * The one access check of the platform (CLAUDE.md, rule 1). API routes, media
 * links, chat, live and the WebSocket all ask `canAccess`; none of them reads
 * entitlements or decides on its own. A test makes sure no other module
 * reads the entitlements table.
 */

/** A protected thing, always addressed within its creator. */
export interface ResourceRef {
  readonly creatorId: string;
  readonly type: ResourceType;
  readonly id: string;
}

/** What a resolver needs to know besides the resource. */
export interface ResolveContext {
  /** Rules that apply from a moment on count from then. */
  readonly now: Date;
  /**
   * The team's preview of the fan view («Ansehen als»): the rules as they
   * would be once the creator's page is public, never handed to anyone but
   * the team.
   */
  readonly preview: boolean;
  /**
   * The signed-in person asking, for resources that are for named people
   * only, such as a broadcast (F-93); null for guests, the team's preview
   * and when the readers of a resource are asked.
   */
  readonly viewerId: string | null;
}

/**
 * Loads the access rules of one resource type from the creator's data, as
 * they are in force. Returns null if the creator has no such resource
 * (deleted ones included). Each feature registers its resolver: tiers and
 * products in section 7, posts in section 8.
 */
export type ResourceResolver = (
  tenant: TenantDb,
  id: string,
  context: ResolveContext,
) => Promise<ResolvedResource | null>;

/** The rules of a resource as they are in force. */
export interface ResolvedResource {
  /** Who may see all of it. */
  readonly rules: readonly AccessRule[];
  /**
   * Who may also see what its card shows openly, such as the blurred
   * previews of a locked post (PRD M-3); none when the card shows nothing
   * beyond what the rules open.
   */
  readonly card?: readonly AccessRule[];
  /**
   * Locked by the platform moderation (A-4): nobody sees it or its card, the
   * creator's team included.
   */
  readonly locked?: boolean;
  /**
   * In the trash, kept for those who bought it (F-59): its rules open it to
   * buyers only, never through a role in the team, and whoever they do not
   * open it to learns nothing of it.
   */
  readonly trashed?: boolean;
}

export type ResourceResolvers = Partial<Record<ResourceType, ResourceResolver>>;

/**
 * The same for many resources of one type at once, for lists such as the
 * posts of a page. Resources the creator does not have are left out.
 */
export type BatchResolver = (
  tenant: TenantDb,
  ids: readonly string[],
  context: ResolveContext,
) => Promise<ReadonlyMap<string, ResolvedResource>>;

export type BatchResolvers = Partial<Record<ResourceType, BatchResolver>>;

export type AccessResult =
  AccessDecision | { readonly allowed: false; readonly reason: 'not_found' };

/**
 * Whom the team's preview shows the page to (template: «Ansehen als»
 * «Nicht-Mitglied» or «Mitglied, <Stufe>»).
 */
export type PreviewAs =
  { readonly kind: 'guest' } | { readonly kind: 'member'; readonly tierId: string };

/** One stored version of an uploaded file. */
export interface MediaFileRef {
  readonly creatorId: string;
  readonly mediaId: string;
  /** `original` or a variant such as `w960` (packages/media/src/rules.ts). */
  readonly variant: string;
}

/**
 * The resources of a creator that show a version of an uploaded file, such
 * as the posts of section 8 or the products of section 7, and how much of a
 * resource one must be allowed to see for it: all of it, or its card (the
 * blurred preview of a locked picture, an upload the creator left open).
 * Each feature registers its own.
 */
export type MediaHolders = (
  tenant: TenantDb,
  mediaId: string,
  variant: string,
) => Promise<readonly MediaHolder[]>;

export interface MediaHolder {
  readonly type: ResourceType;
  readonly id: string;
  /** `card` lets the card's rules count too; without it, only the rules. */
  readonly part?: 'whole' | 'card';
  /** The resource is locked (A-4): the file is seen by nobody, not even the team. */
  readonly locked?: boolean;
  /**
   * What holds the file waits for the team's release (F-98 point 4): until
   * then only this person sees it through the holder, as long as they read
   * it; the team sees it as it sees all of its page's files.
   */
  readonly heldFor?: string;
}

/**
 * Whether the viewer finds a creator's page (S-1, A-4): its team always, and
 * anyone else only while it is live and neither the page nor its owner is
 * locked by the moderation.
 */
export interface PageAccess {
  readonly visible: boolean;
  /** The viewer's role in the team; null outside it. */
  readonly role: CreatorRole | null;
  /** The page or its owner is locked: gone for everyone but the team. */
  readonly locked: boolean;
  /**
   * The page runs out (F-13): seen by its team and the holders of a paid
   * tier only, until the last membership has ended.
   */
  readonly closing: boolean;
}

/**
 * From which side a signed-in person reads a conversation of the inbox
 * (section 24): the fan whose conversation it is, or the team of the page.
 */
export type ConversationSide =
  | { readonly side: 'fan'; readonly fanId: string }
  | { readonly side: 'team'; readonly role: CreatorRole; readonly fanId: string };

/**
 * The page a browser source for stream alerts follows (section 25, F-74),
 * and the files it may load.
 */
export interface StreamAlertSourceAccess {
  readonly creatorId: string;
  /** When the link in use was made; a source opened before has ended. */
  readonly issuedAt: Date;
  /** The picture and sound of the alerts: the only files the source loads. */
  readonly media: readonly string[];
}

export interface AccessControl {
  canAccess(viewer: Viewer, resource: ResourceRef): Promise<AccessResult>;
  /**
   * The same check for many resources of one type and creator, answered per
   * id; entitlements and role are read once.
   */
  canAccessMany(
    viewer: Viewer,
    creatorId: string,
    type: ResourceType,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, AccessResult>>;
  /**
   * What a guest or a member of one tier would be allowed once the page is
   * public, for the team's preview of the fan view. Only the team may ask;
   * anyone else finds nothing.
   */
  previewMany(
    requester: Viewer,
    as: PreviewAs,
    creatorId: string,
    type: ResourceType,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, AccessResult>>;
  /**
   * An uploaded file, once checked: the public variants of profile and cover
   * pictures for anyone, everything for the creator team, and the rest for
   * whoever may see a resource that shows it, or only its card where the
   * card shows this version (a blurred preview, an open upload).
   */
  canAccessMedia(viewer: Viewer, file: MediaFileRef): Promise<AccessResult>;
  /**
   * The creator's fans: whoever holds an entitlement in force there (a tier,
   * a purchase), ordered by id, a page at a time after `after`.
   */
  fansOf(
    creatorId: string,
    page: { readonly after: string | null; readonly limit: number },
  ): Promise<readonly string[]>;
  /**
   * Whether anyone holds a paid membership at the creator now: an
   * entitlement in force on a paid tier (one in the trash included) that
   * someone paid for, by subscription, order or gift. A page with such
   * members is not taken offline until F-13 is answered.
   */
  hasPayingMembers(creatorId: string): Promise<boolean>;
  /**
   * Everyone on the creator’s team, ordered by id; for
   * telling the team that a fan named it with «@» (F-96 point 2). Server
   * side only: no route hands the list out.
   */
  teamOf(creatorId: string): Promise<readonly string[]>;
  /**
   * For each of these people, whether they may see all of a resource and its
   * card, as canAccess would answer each of them, and their role in the
   * creator's team; for the post e-mails (I-8). Rules and roles are read once.
   */
  readersOf(
    creatorId: string,
    type: ResourceType,
    id: string,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, Readers>>;
  /**
   * The creator's members for the studio (ST-4): whoever holds or held a
   * tier there, newest first, a page at a time after `after`. Only the team
   * may ask; anyone else finds none.
   */
  membersOf(requester: Viewer, query: MemberQuery): Promise<readonly Member[]>;
  /** How many members there are, and how many the segment and search find. */
  countMembers(
    requester: Viewer,
    query: Omit<MemberQuery, 'after' | 'limit'>,
  ): Promise<{ readonly total: number; readonly matching: number }>;
  /** The size of every segment, without a search; all zero for anyone but the team. */
  memberSegments(requester: Viewer, creatorId: string): Promise<MemberSegmentCounts>;
  /** One member, for the team; null for anyone who never held a tier there. */
  memberOf(requester: Viewer, creatorId: string, userId: string): Promise<Member | null>;
  /**
   * The figures of the studio's start and offers (ST-2): members with a tier
   * in force, in all and by tier, and those who joined since a moment.
   */
  memberSummary(requester: Viewer, creatorId: string, joinedSince: Date): Promise<MemberSummary>;
  /**
   * How many people a broadcast with these conditions reaches now (F-93
   * point 2), for the team before it sends; zero for anyone else.
   */
  countBroadcastAudience(
    requester: Viewer,
    creatorId: string,
    audience: BroadcastAudience,
  ): Promise<number>;
  /**
   * Who a broadcast with these conditions reaches now, ordered by id, a page
   * at a time after `after`; for the worker that sends it (F-93 point 2).
   * Never the page's team, nor a deleted account.
   */
  broadcastRecipients(
    creatorId: string,
    audience: BroadcastAudience,
    page: { readonly after: string | null; readonly limit: number },
  ): Promise<readonly string[]>;
  /**
   * How often each of these posts or products was bought (by order or as a
   * gift); for the team, nothing for anyone else.
   */
  purchaseCounts(
    requester: Viewer,
    creatorId: string,
    type: 'post' | 'product',
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
  /** The creators the viewer is a fan of; none for anyone else. */
  fanOf(viewer: Viewer): Promise<readonly string[]>;
  /**
   * For the viewer's recommendation in the feed (F-29): how many other
   * people who consent to the measurement chose each creator together with
   * one of these, on their watch list or as a membership. Only numbers, and
   * none for guests.
   */
  chosenTogether(
    viewer: Viewer,
    creatorIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
  /**
   * What the viewer holds now, for their library (F-4, F-50): their
   * entitlements in force, the oldest first. Whether a post or product is
   * still there to be seen, canAccessMany answers; none for anyone else.
   */
  holdingsOf(viewer: Viewer): Promise<readonly HeldEntitlement[]>;
  /**
   * Every entitlement the viewer ever held, ended and revoked ones too, for
   * their own data export (F-7, F-50); none for anyone else.
   */
  entitlementsOf(viewer: Viewer): Promise<readonly HeldEntitlement[]>;
  /** The viewer's role in the creator's team; null for everyone else. */
  actsFor(viewer: Viewer, creatorId: string): Promise<CreatorRole | null>;
  /** The creators the viewer acts for, the oldest first; none for anyone else. */
  creatorsOf(
    viewer: Viewer,
  ): Promise<readonly { readonly creatorId: string; readonly role: CreatorRole }[]>;
  /** Whether the viewer finds the creator's page, and in which role. */
  pageAccess(viewer: Viewer, creatorId: string): Promise<PageAccess>;
  /**
   * Who reads a conversation of the inbox (section 24, F-73): the team of
   * the page always, the fan whose conversation it is while the page is not
   * locked (A-4); null for everyone else, and for a conversation the page
   * does not have. The API, the WebSocket and the worker ask here.
   */
  conversationAccess(
    viewer: Viewer,
    creatorId: string,
    conversationId: string,
  ): Promise<ConversationSide | null>;
  /**
   * What writing to the creator costs the viewer (D-1, F-73 point 1):
   * `closed` where the page is not found, the inbox is off or closed (under
   * 18, PRD section 2), for the team itself and for a blocked fan;
   * otherwise free or paid, by the creator's setting and whether the viewer
   * holds a paid tier there. Someone not signed in gets the terms of a fan
   * without a membership; writing needs signing in, which the route asks.
   */
  writeTerms(viewer: Viewer, creatorId: string): Promise<WriteTerms>;
  /**
   * What the viewer may do in these areas of the creator's forum (F-94,
   * FO-2): read them, start a topic and answer, each by the area's own
   * rules. Writing needs signing in, never a guest's purchase key, and
   * reading: whoever may write may read. The team may do all three. An
   * area the creator does not have is not found.
   */
  forumRights(
    viewer: Viewer,
    creatorId: string,
    forumIds: readonly string[],
  ): Promise<ReadonlyMap<string, ForumRights>>;
  /**
   * What the viewer may do in these chat channels of the creator (F-98
   * point 1, C-1): read them and write there, each by the channel's own
   * rules. Writing needs signing in, never a guest's purchase key, and
   * reading. The team may do both. The page's block and a mute in its forum
   * hold in its channels too (F-98 point 4). A channel the creator does not
   * have is not found.
   */
  channelRights(
    viewer: Viewer,
    creatorId: string,
    channelIds: readonly string[],
  ): Promise<ReadonlyMap<string, ChannelRights>>;
  /**
   * Whom the viewer may mention with «@» in the creator's forum (FO-11,
   * F-96 point 4): members and followers of the page, holding one of its
   * tiers now, and whoever wrote in its forum as a fan; by the start of a
   * word of their name, or exactly these people, at most `limit` by name.
   * Never the viewer, the team (named under the page's name), someone the
   * page blocked, nor a deleted or locked account. Whether the viewer may
   * write where they mention, forumRights answers. None for anyone but a
   * signed-in person.
   */
  forumMentionables(
    viewer: Viewer,
    creatorId: string,
    match: { readonly prefix: string } | { readonly ids: readonly string[] },
    limit: number,
  ): Promise<readonly Mentionable[]>;
  /**
   * Whom the viewer may mention with «@» in the page's channels (F-98, as
   * forumMentionables): members and followers of the page, holding one of
   * its tiers now, and whoever wrote in its channels as a fan. The same
   * people are left out. Whether the viewer may write in the channel,
   * channelRights answers.
   */
  channelMentionables(
    viewer: Viewer,
    creatorId: string,
    match: { readonly prefix: string } | { readonly ids: readonly string[] },
    limit: number,
  ): Promise<readonly Mentionable[]>;
  /**
   * The page a browser source for stream alerts follows (section 25, F-74
   * points 1 and 8): the one whose link in use has this token hash, while
   * the page is not locked (A-4) and its area «Stream» is on; with the
   * picture and sound of its alerts. Null for any other token. A source
   * needs no account: the link is its key. The source's API and WebSocket
   * ask here, and ask again while a source stays open.
   */
  streamAlertSource(tokenHash: Uint8Array): Promise<StreamAlertSourceAccess | null>;
  /**
   * Platform staff reviewing content that was reported or acted on (A-3,
   * A-4), locked or not. Each review is written to the audit log before it
   * is allowed; anyone else, and any other content, finds nothing.
   */
  review(viewer: Viewer, target: ContentRef, requestId?: string): Promise<AccessResult>;
  /**
   * The same for an uploaded file: one drawn for a spot check, one of
   * content under review, or a picture of a page under review.
   */
  reviewMedia(viewer: Viewer, file: MediaFileRef, requestId?: string): Promise<AccessResult>;
}

/** What a viewer may do in an area of a forum. */
export interface ForumRights {
  readonly read: AccessResult;
  readonly start: AccessResult;
  readonly reply: AccessResult;
  /**
   * What keeps the viewer from writing in this forum (F-95 point 4): the
   * page's block or a mute in the forum. Reading stays open; starting a
   * topic and answering, and with them rating and voting, are refused.
   * Null for the free and for the team, which is never kept out.
   */
  readonly restraint: ForumRestraint | null;
}

/** What a viewer may do in a chat channel (F-98). */
export interface ChannelRights {
  readonly read: AccessResult;
  readonly write: AccessResult;
  /**
   * What keeps the viewer from writing in the page's channels: its block or
   * a mute, shared with the forum (F-98 point 4). Reading stays open. Null
   * for the free and for the team, which is never kept out.
   */
  readonly restraint: ForumRestraint | null;
}

/** Which members of a creator to list (ST-4). */
export interface MemberQuery {
  readonly creatorId: string;
  readonly segment: MemberSegment;
  /** Part of the e-mail address; empty for everyone. */
  readonly search: string;
  readonly after: MemberCursor | null;
  readonly limit: number;
}

const NO_SEGMENTS: MemberSegmentCounts = Object.freeze({
  all: 0,
  new: 0,
  past_due: 0,
  canceling: 0,
  ended: 0,
  byTier: new Map(),
});
const NO_MEMBERS: MemberSummary = Object.freeze({ active: 0, joined: 0, activeByTier: new Map() });

/** What one person may see of a resource: all of it, and its card. */
export interface Readers {
  readonly whole: AccessResult;
  readonly card: AccessResult;
  /** Their role in the creator's team, whatever the rules say; null outside it. */
  readonly role: CreatorRole | null;
}

export interface AccessControlDeps {
  readonly db: Database;
  readonly resolvers: ResourceResolvers;
  readonly batchResolvers?: BatchResolvers;
  readonly mediaHolders?: readonly MediaHolders[];
  readonly now?: () => Date;
  /**
   * Days a guest's browser sees what it bought (F-55, GUEST_PURCHASE_DAYS);
   * without them, a guest sees only what is public.
   */
  readonly guestPurchaseDays?: number;
}

const DAY_MS = 86_400_000;

const NOT_FOUND: AccessResult = Object.freeze({ allowed: false, reason: 'not_found' });
const LOCKED: AccessResult = Object.freeze({ allowed: false, reason: 'locked' });
const REVIEW: AccessResult = Object.freeze({ allowed: true, via: 'moderation' });

/** A single purchase: bought for oneself, or for someone else. */
const PURCHASE_SOURCES = ['order', 'gift'] as const;

/** The viewer of the access check for a signed-in person, or anyone. */
export function viewerFor(signedIn: { readonly user: { readonly id: string } } | null): Viewer {
  return signedIn === null ? ANONYMOUS : { kind: 'user', userId: signedIn.user.id };
}

/**
 * The viewer of content (posts, files): a signed-in person as they are; a
 * browser without a session that holds a purchase key as a guest with a
 * purchase (F-55); anyone else as anonymous. Only content asks this way:
 * a guest is never on a team, a follower or a reader of the library.
 */
export function contentViewerFor(
  signedIn: { readonly user: { readonly id: string } } | null,
  claimHash: string | null,
): Viewer {
  if (signedIn !== null || claimHash === null) return viewerFor(signedIn);
  return { kind: 'guest', claimHash };
}

/**
 * Whether the page is gone for everyone but its team (A-4): the page or its
 * owner is locked. A locked owner has no session either (accounts).
 */
async function pageLocked(tenant: TenantDb): Promise<boolean> {
  const [creator, owner] = await Promise.all([
    tenant.creator.findUnique({ where: { id: tenant.creatorId }, select: { lockedAt: true } }),
    tenant.creatorMember.findFirst({
      where: { role: 'owner' },
      select: { user: { select: { lockedAt: true } } },
    }),
  ]);
  return (creator?.lockedAt ?? null) !== null || (owner?.user.lockedAt ?? null) !== null;
}

/**
 * How the page stands for the access check: locked (A-4), and while it runs
 * out (F-13) the paid tiers whose holders still see its posts; null while
 * it does not run out.
 */
interface PageGate {
  readonly locked: boolean;
  readonly closing: readonly string[] | null;
}

async function pageGate(tenant: TenantDb): Promise<PageGate> {
  const [locked, closure] = await Promise.all([
    pageLocked(tenant),
    tenant.pageClosure.findFirst({
      where: { withdrawnAt: null, completedAt: null },
      select: { id: true },
    }),
  ]);
  return { locked, closing: closure === null ? null : await paidTierIdsOf(tenant) };
}

/**
 * What a page that runs out keeps for its paying members only: its posts.
 * What someone bought (a product) stays theirs, and a tier is its members'
 * anyway.
 */
const CLOSING_GATED: ReadonlySet<ResourceType> = new Set<ResourceType>(['post']);

/**
 * A resource as its page has it: on a locked page, for its team only; the
 * posts of a page that runs out, for its team and paying members only.
 */
function onPage(
  found: ResolvedResource,
  type: ResourceType,
  gate: PageGate,
  part: 'whole' | 'card',
) {
  const rules = part === 'card' ? [...found.rules, ...(found.card ?? [])] : found.rules;
  return {
    rules,
    locked: found.locked === true,
    teamOnly: gate.locked,
    ...(gate.closing !== null && CLOSING_GATED.has(type) ? { membersOnly: gate.closing } : {}),
  };
}

/**
 * The decision on a resource the resolver found. Something in the trash is
 * for its buyers alone (F-59): no role in the team opens it, and a refusal
 * reads as if it were not there.
 */
function decideFound(
  input: Parameters<typeof decideAccess>[0],
  found: ResolvedResource,
): AccessResult {
  if (found.trashed !== true) return decideAccess(input);
  const seen = decideAccess({ ...input, creatorRole: null });
  return seen.allowed ? seen : NOT_FOUND;
}

/** Everyone on the creator's team, whatever their role. */
async function teamIdsOf(tenant: TenantDb): Promise<string[]> {
  const team = await tenant.creatorMember.findMany({ select: { userId: true } });
  return team.map((member) => member.userId);
}

async function roleIn(tenant: TenantDb, userId: string): Promise<CreatorRole | null> {
  const membership = await tenant.creatorMember.findUnique({
    where: { creatorId_userId: { creatorId: tenant.creatorId, userId } },
    select: { role: true },
  });
  return membership?.role ?? null;
}

/** Whether the viewer can be asked about at all: ids and keys in their form. */
/** The signed-in person behind a viewer; null for guests and the anonymous. */
function userIdOf(viewer: Viewer): string | null {
  return viewer.kind === 'user' ? viewer.userId : null;
}

function wellFormed(viewer: Viewer): boolean {
  switch (viewer.kind) {
    case 'anonymous':
      return true;
    case 'user':
      return isUuid(viewer.userId);
    case 'guest':
      return isClaimHash(viewer.claimHash);
  }
}

const ENTITLEMENT_FACT = {
  id: true,
  userId: true,
  creatorId: true,
  resourceType: true,
  resourceId: true,
  sourceType: true,
  startsAt: true,
  endsAt: true,
  revokedAt: true,
} as const;

interface Facts {
  readonly entitlements: EntitlementFact[];
  readonly creatorRole: CreatorRole | null;
}

const NO_FACTS: Facts = Object.freeze({ entitlements: [], creatorRole: null });

/**
 * The viewer's entitlements at a creator that can open these resources (any
 * tier, or the resources themselves), and the viewer's role there. A guest's
 * browser (F-55) has the entitlements of the orders paid, and the
 * memberships begun, with its purchase key in the last `guestDays` days,
 * and no role.
 */
/** What keeps this person from writing in the creator's forum now, if anything. */
async function restraintOf(
  tenant: TenantDb,
  userId: string,
  at: Date,
): Promise<ForumRestraint | null> {
  const [blocks, mute] = await Promise.all([
    tenant.inboxBlock.count({ where: { userId } }),
    tenant.forumMute.findFirst({
      where: { userId, mutedUntil: { gt: at } },
      select: { mutedUntil: true },
    }),
  ]);
  return forumRestraintOf({ blocked: blocks > 0, mutedUntil: mute?.mutedUntil ?? null }, at);
}

async function factsOf(
  tenant: TenantDb,
  viewer: Viewer,
  type: ResourceType,
  ids: readonly string[],
  at: Date,
  guestDays: number | null,
): Promise<Facts> {
  // In force now, and a tier or one of these resources.
  const opens = {
    revokedAt: null,
    startsAt: { lte: at },
    OR: [{ endsAt: null }, { endsAt: { gt: at } }],
    AND: [
      {
        OR: [
          { resourceType: 'tier' as const },
          { resourceType: type, resourceId: { in: [...ids] } },
        ],
      },
    ],
  };
  switch (viewer.kind) {
    case 'anonymous':
      return NO_FACTS;
    case 'user': {
      const [entitlements, creatorRole] = await Promise.all([
        tenant.entitlement.findMany({
          where: { userId: viewer.userId, ...opens },
          select: ENTITLEMENT_FACT,
        }),
        roleIn(tenant, viewer.userId),
      ]);
      return { entitlements, creatorRole };
    }
    case 'guest': {
      if (guestDays === null || !isClaimHash(viewer.claimHash)) return NO_FACTS;
      const claimHash = Uint8Array.from(Buffer.from(viewer.claimHash, 'hex'));
      const since = new Date(at.getTime() - guestDays * DAY_MS);
      const [orders, memberships] = await Promise.all([
        tenant.order.findMany({
          where: { claimHash, status: 'paid', paidAt: { gte: since } },
          select: { id: true },
        }),
        // A guest who joined a tier (F-64): its access, for as long as it lasts.
        tenant.subscription.findMany({
          where: { claimHash, startedAt: { gte: since } },
          select: { id: true },
        }),
      ]);
      if (orders.length === 0 && memberships.length === 0) return NO_FACTS;
      const entitlements = await tenant.entitlement.findMany({
        where: {
          ...opens,
          AND: [
            ...opens.AND,
            {
              OR: [
                { sourceType: 'order', sourceId: { in: orders.map((order) => order.id) } },
                {
                  sourceType: 'subscription',
                  sourceId: { in: memberships.map((membership) => membership.id) },
                },
              ],
            },
          ],
        },
        select: ENTITLEMENT_FACT,
      });
      return {
        entitlements: entitlements.map((entitlement) => ({
          ...entitlement,
          claimHash: viewer.claimHash,
        })),
        creatorRole: null,
      };
    }
  }
}

function batchOf(one: ResourceResolver): BatchResolver {
  return async (tenant, ids, context) => {
    const pairs = await Promise.all(
      ids.map(async (id) => [id, await one(tenant, id, context)] as const),
    );
    return new Map(pairs.flatMap(([id, found]) => (found === null ? [] : [[id, found] as const])));
  };
}

export function createAccessControl({
  db,
  resolvers,
  batchResolvers = {},
  mediaHolders = [],
  now = () => new Date(),
  guestPurchaseDays,
}: AccessControlDeps): AccessControl {
  const guestDays = guestPurchaseDays ?? null;

  /** The rules of these resources; unknown types and malformed ids are not there. */
  async function resolveAll(
    tenant: TenantDb,
    type: ResourceType,
    ids: readonly string[],
    context: ResolveContext,
  ): Promise<ReadonlyMap<string, ResolvedResource>> {
    const single = resolvers[type];
    const many = batchResolvers[type] ?? (single === undefined ? undefined : batchOf(single));
    const valid = [...new Set(ids.filter(isUuid))];
    if (many === undefined || valid.length === 0) return new Map();
    return many(tenant, valid, context);
  }

  /** One resource, all of it or its card. */
  async function decideOne(
    viewer: Viewer,
    ref: ResourceRef,
    part: 'whole' | 'card',
    /** Only what lies in the trash, for a file in the trash (F-59). */
    trashedOnly = false,
  ): Promise<AccessResult> {
    // Unknown types and malformed ids are simply not there (fail closed).
    const resolve = resolvers[ref.type];
    if (!resolve || !isUuid(ref.creatorId) || !isUuid(ref.id)) return NOT_FOUND;
    if (!wellFormed(viewer)) return NOT_FOUND;

    const tenant = db.forCreator(ref.creatorId);
    const at = now();
    const [found, gate] = await Promise.all([
      resolve(tenant, ref.id, { now: at, preview: false, viewerId: userIdOf(viewer) }),
      pageGate(tenant),
    ]);
    if (!found) return NOT_FOUND;
    if (trashedOnly && found.trashed !== true) return NOT_FOUND;

    const facts = await factsOf(tenant, viewer, ref.type, [ref.id], at, guestDays);
    return decideFound(
      {
        viewer,
        resource: {
          type: ref.type,
          id: ref.id,
          creatorId: ref.creatorId,
          ...onPage(found, ref.type, gate, part),
        },
        ...facts,
        now: at,
      },
      found,
    );
  }

  /** Whether the viewer is platform staff who may review content (A-3). */
  /** Whom the viewer may mention with «@» in the page's forum or channels. */
  async function mentionablesIn(
    place: 'forum' | 'channels',
    viewer: Viewer,
    creatorId: string,
    match: { readonly prefix: string } | { readonly ids: readonly string[] },
    limit: number,
  ): Promise<readonly Mentionable[]> {
    if (viewer.kind !== 'user' || !isUuid(viewer.userId) || !isUuid(creatorId)) return [];
    return db.mentionables.find({
      creatorId,
      place,
      now: now(),
      without: [viewer.userId, ...(await teamIdsOf(db.forCreator(creatorId)))],
      match,
      limit,
    });
  }

  async function isModerator(viewer: Viewer): Promise<boolean> {
    if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return false;
    const user = await db.accounts.findUser(viewer.userId);
    if (user === null || user.lockedAt !== null || user.platformRole === null) return false;
    return isPlatformRole(user.platformRole) && staffMay(user.platformRole, 'moderate');
  }

  async function recordReview(
    viewer: Viewer,
    target: { readonly type: string; readonly id: string; readonly creatorId: string },
    requestId: string | undefined,
  ): Promise<AccessResult> {
    if (viewer.kind !== 'user') return NOT_FOUND;
    await db.audit({
      actor: { kind: 'user', userId: viewer.userId },
      action: 'moderation.content_viewed',
      target: { type: target.type, id: target.id },
      creatorId: target.creatorId,
      reason: 'Sichtung gemeldeter oder gesperrter Inhalte (A-3, A-4)',
      ...(requestId === undefined ? {} : { requestId }),
    });
    return REVIEW;
  }

  /** Whether the requester acts for the creator, in any role. */
  async function isTeam(requester: Viewer, creatorId: string): Promise<boolean> {
    return (await access.actsFor(requester, creatorId)) !== null;
  }

  const access: AccessControl = {
    canAccess: (viewer, ref) => decideOne(viewer, ref, 'whole'),

    async canAccessMany(viewer, creatorId, type, ids) {
      const answers = new Map<string, AccessResult>(ids.map((id) => [id, NOT_FOUND]));
      if (!isUuid(creatorId) || !wellFormed(viewer)) return answers;
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [found, gate] = await Promise.all([
        resolveAll(tenant, type, ids, { now: at, preview: false, viewerId: userIdOf(viewer) }),
        pageGate(tenant),
      ]);
      if (found.size === 0) return answers;
      const present = [...found.keys()];
      const facts = await factsOf(tenant, viewer, type, present, at, guestDays);
      for (const [id, resolved] of found) {
        answers.set(
          id,
          decideFound(
            {
              viewer,
              resource: { type, id, creatorId, ...onPage(resolved, type, gate, 'whole') },
              ...facts,
              now: at,
            },
            resolved,
          ),
        );
      }
      return answers;
    },

    async previewMany(requester, as, creatorId, type, ids) {
      const answers = new Map<string, AccessResult>(ids.map((id) => [id, NOT_FOUND]));
      if (requester.kind !== 'user' || (await access.actsFor(requester, creatorId)) === null) {
        return answers;
      }
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [found, gate] = await Promise.all([
        resolveAll(tenant, type, ids, { now: at, preview: true, viewerId: null }),
        pageGate(tenant),
      ]);
      // A member of the chosen tier, and nothing else: no role in the team.
      const viewer: Viewer = as.kind === 'guest' ? ANONYMOUS : requester;
      const entitlements: EntitlementFact[] =
        as.kind === 'guest'
          ? []
          : [
              {
                id: 'preview',
                userId: requester.userId,
                creatorId,
                resourceType: 'tier',
                resourceId: as.tierId,
                // A member as one who pays: as they see a page that runs out.
                sourceType: 'subscription',
                startsAt: new Date(0),
                endsAt: null,
                revokedAt: null,
              },
            ];
      for (const [id, resolved] of found) {
        // The preview shows the page; the trash is not on it.
        if (resolved.trashed === true) continue;
        answers.set(
          id,
          decideAccess({
            viewer,
            resource: { type, id, creatorId, ...onPage(resolved, type, gate, 'whole') },
            entitlements,
            creatorRole: null,
            now: at,
          }),
        );
      }
      return answers;
    },

    async canAccessMedia(viewer, file) {
      if (!isUuid(file.creatorId) || !isUuid(file.mediaId) || !wellFormed(viewer)) {
        return NOT_FOUND;
      }
      const tenant = db.forCreator(file.creatorId);
      // Deleted files are in the trash and not served, not even to the team;
      // those of a post or product someone bought stay for its buyers (F-59).
      const [media] = await liveAndTrashed((trash) =>
        tenant.media.findMany({
          where: { id: file.mediaId, ...trash },
          select: { purpose: true, status: true, deletedAt: true },
        }),
      );
      if (media === undefined || media.status !== 'ready') return NOT_FOUND;
      const trashed = media.deletedAt !== null;

      const [held, closed, creatorRole] = await Promise.all([
        Promise.all(mediaHolders.map((holders) => holders(tenant, file.mediaId, file.variant))),
        pageLocked(tenant),
        viewer.kind === 'user' ? roleIn(tenant, viewer.userId) : Promise.resolve(null),
      ]);
      const holders = held.flat();
      // The file of locked content is seen by nobody, the team included (A-4).
      if (holders.some((holder) => holder.locked === true)) return LOCKED;
      const own = decideAccess({
        viewer,
        resource: {
          type: 'media',
          id: file.mediaId,
          creatorId: file.creatorId,
          rules: isPublicVariant(media.purpose, file.variant) ? [{ kind: 'public' }] : [],
          // The pictures of a locked page are for its team only.
          teamOnly: closed,
        },
        entitlements: [],
        creatorRole,
        now: now(),
      });
      if (own.allowed && !trashed) return own;
      for (const holder of holders) {
        if (
          holder.heldFor !== undefined &&
          (viewer.kind !== 'user' || viewer.userId !== holder.heldFor)
        ) {
          continue;
        }
        const seen = await decideOne(
          viewer,
          { creatorId: file.creatorId, type: holder.type, id: holder.id },
          trashed ? 'whole' : (holder.part ?? 'whole'),
          trashed,
        );
        if (seen.allowed) return seen;
      }
      return trashed ? NOT_FOUND : own;
    },

    async fansOf(creatorId, { after, limit }) {
      if (!isUuid(creatorId) || (after !== null && !isUuid(after))) return [];
      const at = now();
      const rows = await db.forCreator(creatorId).entitlement.findMany({
        where: {
          revokedAt: null,
          startsAt: { lte: at },
          OR: [{ endsAt: null }, { endsAt: { gt: at } }],
          ...(after === null ? {} : { userId: { gt: after } }),
        },
        select: { userId: true },
        distinct: ['userId'],
        orderBy: { userId: 'asc' },
        take: limit,
      });
      return rows.map((row) => row.userId);
    },

    async hasPayingMembers(creatorId) {
      if (!isUuid(creatorId)) return false;
      const tenant = db.forCreator(creatorId);
      // A running membership counts, also while it pauses without access (F-60).
      if (await hasRunningMemberships(tenant)) return true;
      const at = now();
      const held = await tenant.entitlement.findMany({
        where: {
          resourceType: 'tier',
          sourceType: { in: [...PAID_SOURCES] },
          revokedAt: null,
          startsAt: { lte: at },
          OR: [{ endsAt: null }, { endsAt: { gt: at } }],
        },
        select: { resourceId: true },
        distinct: ['resourceId'],
      });
      if (held.length === 0) return false;
      const tiers = { id: { in: held.map((row) => row.resourceId) }, kind: 'paid' } as const;
      // A tier in the trash keeps its members until they leave.
      const [live, trashed] = await Promise.all([
        tenant.tier.count({ where: tiers }),
        tenant.tier.count({ where: { ...tiers, deletedAt: { not: null } } }),
      ]);
      return live + trashed > 0;
    },

    async teamOf(creatorId) {
      if (!isUuid(creatorId)) return [];
      return (await teamIdsOf(db.forCreator(creatorId))).sort();
    },

    async readersOf(creatorId, type, id, userIds) {
      const none: Readers = { whole: NOT_FOUND, card: NOT_FOUND, role: null };
      const answers = new Map<string, Readers>(userIds.map((userId) => [userId, none]));
      const resolve = resolvers[type];
      const valid = [...new Set(userIds.filter(isUuid))];
      if (!resolve || !isUuid(creatorId) || !isUuid(id) || valid.length === 0) return answers;
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [found, gate] = await Promise.all([
        resolve(tenant, id, { now: at, preview: false, viewerId: null }),
        pageGate(tenant),
      ]);
      if (found === null) return answers;
      const [entitlements, team] = await Promise.all([
        tenant.entitlement.findMany({
          where: {
            userId: { in: valid },
            revokedAt: null,
            startsAt: { lte: at },
            OR: [{ endsAt: null }, { endsAt: { gt: at } }],
            AND: [{ OR: [{ resourceType: 'tier' }, { resourceType: type, resourceId: id }] }],
          },
          select: ENTITLEMENT_FACT,
        }),
        tenant.creatorMember.findMany({
          where: { userId: { in: valid } },
          select: { userId: true, role: true },
        }),
      ]);
      const roles = new Map(team.map((member) => [member.userId, member.role]));
      for (const userId of valid) {
        const facts = {
          entitlements: entitlements.filter((entitlement) => entitlement.userId === userId),
          creatorRole: roles.get(userId) ?? null,
        };
        const viewer: Viewer = { kind: 'user', userId };
        const decide = (part: 'whole' | 'card') =>
          decideAccess({
            viewer,
            resource: { type, id, creatorId, ...onPage(found, type, gate, part) },
            ...facts,
            now: at,
          });
        answers.set(userId, {
          whole: decide('whole'),
          card: decide('card'),
          role: facts.creatorRole,
        });
      }
      return answers;
    },

    async membersOf(requester, query) {
      if (!(await isTeam(requester, query.creatorId))) return [];
      const at = now();
      return db.members.list({ ...query, now: at, newSince: newMembersSince(at) });
    },

    async countMembers(requester, query) {
      if (!(await isTeam(requester, query.creatorId))) return { total: 0, matching: 0 };
      const at = now();
      return db.members.count({ ...query, now: at, newSince: newMembersSince(at) });
    },

    async memberSegments(requester, creatorId) {
      if (!(await isTeam(requester, creatorId))) return NO_SEGMENTS;
      const at = now();
      return db.members.segments(creatorId, at, newMembersSince(at));
    },

    async memberOf(requester, creatorId, userId) {
      if (!(await isTeam(requester, creatorId))) return null;
      return db.members.one(creatorId, userId, now());
    },

    async countBroadcastAudience(requester, creatorId, audience) {
      if (!(await isTeam(requester, creatorId))) return 0;
      const at = now();
      return db.broadcastAudience.count({
        creatorId,
        now: at,
        newSince: newMembersSince(at),
        audience,
        without: await teamIdsOf(db.forCreator(creatorId)),
      });
    },

    async broadcastRecipients(creatorId, audience, page) {
      if (!isUuid(creatorId)) return [];
      const at = now();
      return db.broadcastAudience.recipients(
        {
          creatorId,
          now: at,
          newSince: newMembersSince(at),
          audience,
          // The team writes the broadcasts and gets none.
          without: await teamIdsOf(db.forCreator(creatorId)),
        },
        page,
      );
    },

    async memberSummary(requester, creatorId, joinedSince) {
      if (!(await isTeam(requester, creatorId))) return NO_MEMBERS;
      return db.members.summary(creatorId, now(), joinedSince);
    },

    async purchaseCounts(requester, creatorId, type, ids) {
      const valid = [...new Set(ids.filter(isUuid))];
      if (valid.length === 0 || !(await isTeam(requester, creatorId))) return new Map();
      const rows = await db.forCreator(creatorId).entitlement.groupBy({
        by: ['resourceId'],
        where: {
          resourceType: type,
          resourceId: { in: valid },
          sourceType: { in: [...PURCHASE_SOURCES] },
        },
        _count: { _all: true },
      });
      return new Map(rows.map((row) => [row.resourceId, row._count._all]));
    },

    async fanOf(viewer) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return [];
      return db.fans.creatorsOf(viewer.userId, now());
    },

    async chosenTogether(viewer, creatorIds) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return new Map();
      return db.fans.chosenTogether(viewer.userId, creatorIds, now());
    },

    async holdingsOf(viewer) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return [];
      return db.fans.inForce(viewer.userId, now());
    },

    async entitlementsOf(viewer) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return [];
      return db.fans.everHeld(viewer.userId);
    },

    async actsFor(viewer, creatorId) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId) || !isUuid(creatorId)) return null;
      return roleIn(db.forCreator(creatorId), viewer.userId);
    },

    async creatorsOf(viewer) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return [];
      return db.onboarding.creatorsOf(viewer.userId);
    },

    async pageAccess(viewer, creatorId) {
      const none: PageAccess = { visible: false, role: null, locked: false, closing: false };
      if (!isUuid(creatorId) || !wellFormed(viewer)) return none;
      const tenant = db.forCreator(creatorId);
      const [page, gate, role] = await Promise.all([
        tenant.page.findUnique({ where: { creatorId }, select: { publishedAt: true } }),
        pageGate(tenant),
        access.actsFor(viewer, creatorId),
      ]);
      if (page === null) return none;
      const { locked } = gate;
      const closing = gate.closing !== null;
      if (role !== null) return { visible: true, role, locked, closing };
      if (page.publishedAt === null || locked) return { visible: false, role, locked, closing };
      if (gate.closing === null) return { visible: true, role, locked, closing };
      // A page that runs out: for those who pay for one of its tiers.
      const at = now();
      const facts = await factsOf(tenant, viewer, 'tier', [], at, guestDays);
      const visible = holdsPaidTier(viewer, facts.entitlements, creatorId, gate.closing, at);
      return { visible, role, locked, closing };
    },

    async conversationAccess(viewer, creatorId, conversationId) {
      if (viewer.kind !== 'user' || !isUuid(viewer.userId)) return null;
      if (!isUuid(creatorId) || !isUuid(conversationId)) return null;
      const tenant = db.forCreator(creatorId);
      const [conversation, role, locked] = await Promise.all([
        tenant.conversation.findFirst({ where: { id: conversationId }, select: { fanId: true } }),
        roleIn(tenant, viewer.userId),
        pageLocked(tenant),
      ]);
      if (conversation === null) return null;
      const { fanId } = conversation;
      if (role !== null) return { side: 'team', role, fanId };
      // On a locked page the conversation is gone for the fan, as the page.
      return fanId === viewer.userId && !locked ? { side: 'fan', fanId } : null;
    },

    async writeTerms(viewer, creatorId) {
      if (!isUuid(creatorId) || !wellFormed(viewer)) return 'closed';
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [page, creator, settings, minor] = await Promise.all([
        access.pageAccess(viewer, creatorId),
        tenant.creator.findUnique({
          where: { id: creatorId },
          select: { types: true, areasOn: true, areasOff: true },
        }),
        tenant.inboxSettings.findFirst({ select: { writers: true } }),
        creatorIsMinor(db, creatorId, at),
      ]);
      // The team does not write to its own page as a fan.
      if (!page.visible || page.role !== null || creator === null) return 'closed';
      const choices = areaChoices(creator.areasOn, creator.areasOff);
      if (!isAreaOn('inbox', creator.types, choices, { minor })) return 'closed';
      const writers = settings?.writers ?? INBOX_WRITERS_DEFAULT;
      if (viewer.kind !== 'user') return writeTermsOf(writers, { member: false, blocked: false });
      const [facts, tiers, blocks] = await Promise.all([
        factsOf(tenant, viewer, 'tier', [], at, guestDays),
        paidTierIdsOf(tenant),
        tenant.inboxBlock.count({ where: { userId: viewer.userId } }),
      ]);
      return writeTermsOf(writers, {
        member: holdsPaidTier(viewer, facts.entitlements, creatorId, tiers, at),
        blocked: blocks > 0,
      });
    },

    async forumRights(viewer, creatorId, forumIds) {
      const none: ForumRights = {
        read: NOT_FOUND,
        start: NOT_FOUND,
        reply: NOT_FOUND,
        restraint: null,
      };
      const answers = new Map<string, ForumRights>(forumIds.map((id) => [id, none]));
      if (!isUuid(creatorId) || !wellFormed(viewer)) return answers;
      const ids = [...new Set(forumIds.filter(isUuid))];
      if (ids.length === 0) return answers;
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [gates, gate] = await Promise.all([forumGatesOf(tenant, ids, false), pageGate(tenant)]);
      if (gates.size === 0) return answers;
      const facts = await factsOf(tenant, viewer, 'forum', [...gates.keys()], at, guestDays);
      // The page's block holds in its forum too, and a mute holds there
      // alone (F-95 point 4); the team is never kept out of its own forum.
      const restraint =
        viewer.kind === 'user' && facts.creatorRole === null
          ? await restraintOf(tenant, viewer.userId, at)
          : null;
      const kept: AccessResult = { allowed: false, reason: 'no_entitlement' };
      const decide = (id: string, rules: readonly AccessRule[]) =>
        decideAccess({
          viewer,
          resource: {
            type: 'forum',
            id,
            creatorId,
            ...onPage({ rules }, 'forum', gate, 'whole'),
          },
          ...facts,
          now: at,
        });
      for (const [id, rules] of gates) {
        const decided = decide(id, rules.read);
        // An area without a rule (a draft page, the area «Forum» off) is for
        // the team only; to anyone else it is not there, not even its card.
        const read = !decided.allowed && rules.read.length === 0 ? NOT_FOUND : decided;
        const write = (writeRules: readonly AccessRule[]): AccessResult => {
          if (viewer.kind !== 'user') return { allowed: false, reason: 'sign_in_required' };
          if (!read.allowed) return read;
          const answer = decide(id, writeRules);
          return answer.allowed && restraint !== null ? kept : answer;
        };
        answers.set(id, {
          read,
          start: write(rules.start),
          reply: write(rules.reply),
          restraint: read.allowed ? restraint : null,
        });
      }
      return answers;
    },

    async channelRights(viewer, creatorId, channelIds) {
      const none: ChannelRights = { read: NOT_FOUND, write: NOT_FOUND, restraint: null };
      const answers = new Map<string, ChannelRights>(channelIds.map((id) => [id, none]));
      if (!isUuid(creatorId) || !wellFormed(viewer)) return answers;
      const ids = [...new Set(channelIds.filter(isUuid))];
      if (ids.length === 0) return answers;
      const tenant = db.forCreator(creatorId);
      const at = now();
      const [gates, gate] = await Promise.all([
        channelGatesOf(tenant, ids, false),
        pageGate(tenant),
      ]);
      if (gates.size === 0) return answers;
      const facts = await factsOf(tenant, viewer, 'channel', [...gates.keys()], at, guestDays);
      // The page's block and a mute in its forum hold here too (F-98
      // point 4); the team is never kept out of its own channels.
      const restraint =
        viewer.kind === 'user' && facts.creatorRole === null
          ? await restraintOf(tenant, viewer.userId, at)
          : null;
      const kept: AccessResult = { allowed: false, reason: 'no_entitlement' };
      const decide = (id: string, rules: readonly AccessRule[]) =>
        decideAccess({
          viewer,
          resource: {
            type: 'channel',
            id,
            creatorId,
            ...onPage({ rules }, 'channel', gate, 'whole'),
          },
          ...facts,
          now: at,
        });
      for (const [id, rules] of gates) {
        const decided = decide(id, rules.read);
        // A channel without a rule (a draft page, the area «Kanäle» off) is
        // for the team only; to anyone else it is not there, not even its name.
        const read = !decided.allowed && rules.read.length === 0 ? NOT_FOUND : decided;
        let write: AccessResult;
        if (viewer.kind !== 'user') write = { allowed: false, reason: 'sign_in_required' };
        else if (!read.allowed) write = read;
        else {
          const answer = decide(id, rules.write);
          write = answer.allowed && restraint !== null ? kept : answer;
        }
        answers.set(id, { read, write, restraint: read.allowed ? restraint : null });
      }
      return answers;
    },

    async forumMentionables(viewer, creatorId, match, limit) {
      return mentionablesIn('forum', viewer, creatorId, match, limit);
    },

    async channelMentionables(viewer, creatorId, match, limit) {
      return mentionablesIn('channels', viewer, creatorId, match, limit);
    },

    async streamAlertSource(tokenHash) {
      const source = await db.streamAlerts.sourceByToken(tokenHash);
      if (source === null) return null;
      const { creatorId } = source;
      const tenant = db.forCreator(creatorId);
      const [creator, locked, minor] = await Promise.all([
        tenant.creator.findUnique({
          where: { id: creatorId },
          select: { types: true, areasOn: true, areasOff: true, currency: true },
        }),
        pageLocked(tenant),
        creatorIsMinor(db, creatorId, now()),
      ]);
      if (creator === null || locked) return null;
      const choices = areaChoices(creator.areasOn, creator.areasOff);
      if (!isAreaOn('stream', creator.types, choices, { minor })) return null;
      const { settings } = await streamAlertSettingsOf(tenant, creator.currency.trim());
      const media = [settings.imageMediaId, settings.soundMediaId].flatMap((id) =>
        id === null ? [] : [id],
      );
      return { creatorId, issuedAt: source.issuedAt, media };
    },

    async review(viewer, target, requestId) {
      if (!isUuid(target.creatorId) || !isUuid(target.id) || !(await isModerator(viewer))) {
        return NOT_FOUND;
      }
      const [state, reviewed] = await Promise.all([
        db.moderation.stateOf(target),
        db.moderation.underReview(target),
      ]);
      if (!state.exists || !reviewed) return NOT_FOUND;
      return recordReview(viewer, target, requestId);
    },

    async reviewMedia(viewer, file, requestId) {
      if (!isUuid(file.creatorId) || !isUuid(file.mediaId) || !(await isModerator(viewer))) {
        return NOT_FOUND;
      }
      const tenant = db.forCreator(file.creatorId);
      const media = await tenant.media.findUnique({
        where: { id: file.mediaId },
        select: { status: true },
      });
      if (media === null || media.status !== 'ready') return NOT_FOUND;
      const target = { type: 'media', id: file.mediaId, creatorId: file.creatorId };
      if (await db.moderation.drawnForCheck(file.creatorId, file.mediaId)) {
        return recordReview(viewer, target, requestId);
      }
      const [held, pictureOf, attachments, channelPictures] = await Promise.all([
        Promise.all(mediaHolders.map((holders) => holders(tenant, file.mediaId, file.variant))),
        tenant.page.findFirst({
          where: { OR: [{ avatarId: file.mediaId }, { coverId: file.mediaId }] },
          select: { creatorId: true },
        }),
        // An attachment is reported with its message (F-73 point 11).
        tenant.messageAttachment.findMany({
          where: { mediaId: file.mediaId },
          select: { messageId: true },
        }),
        // A picture is reported with its channel message (F-98 point 4).
        tenant.chatMessageMedia.findMany({
          where: { mediaId: file.mediaId },
          select: { messageId: true },
        }),
      ]);
      const contents: ContentRef[] = [
        ...held
          .flat()
          .flatMap((holder) =>
            holder.type === 'post' || holder.type === 'product'
              ? [{ type: holder.type, creatorId: file.creatorId, id: holder.id }]
              : [],
          ),
        ...(pictureOf === null
          ? []
          : [{ type: 'page' as const, creatorId: file.creatorId, id: file.creatorId }]),
        ...attachments.map((attachment) => ({
          type: 'message' as const,
          creatorId: file.creatorId,
          id: attachment.messageId,
        })),
        ...channelPictures.map((picture) => ({
          type: 'channel_message' as const,
          creatorId: file.creatorId,
          id: picture.messageId,
        })),
      ];
      for (const content of contents) {
        if (await db.moderation.underReview(content)) {
          return recordReview(viewer, target, requestId);
        }
      }
      return NOT_FOUND;
    },
  };
  return access;
}
