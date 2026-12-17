import { z } from 'zod';
import type { AccessControl } from '@aera/access';
import {
  openPaidMessages,
  openRecoveries,
  recoveredSince,
  type Database,
  type Member,
  type Origins,
  type TenantDb,
} from '@aera/db';
import {
  areaChoices,
  areasOn,
  AREAS,
  isAreaOpen,
  PLATFORM_TIME_ZONE,
  recoveredSince as recoveredFigureSince,
  recoveryDaysLeft,
  startOfMonthIn,
  STUDIO_AREAS,
  studioDock,
  studioNav,
  todayIn,
  toCsv,
  type Channel,
  type Viewer,
} from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';
import {
  convertedView,
  incomeBookingView,
  memberEventView,
  revenueView,
  startFiguresOf,
} from './income.js';
import { channelView } from './origins.js';
import { giftStateView, giftView } from './gifts.js';
import { liveAt, upcomingAt } from './posts.js';

/**
 * The studio (PRD SN-1 to SN-3, ST-2, ST-4, ST-6) as its team sees it: the
 * functions switched on and the areas they show, the figures of the start,
 * the members and the exports. The money figures come from the ledger
 * (section 23, `income.ts`).
 */

export const studioView = z.object({
  creatorId: z.string(),
  /** The functions switched on (SN-2). */
  areasOn: z.array(z.enum(AREAS)),
  /** The functions that can be switched on: not the later ones, the inbox from 18. */
  areasOpen: z.array(z.enum(AREAS)),
  /** The areas of the navigation, in order, and those of the phone's dock (SN-1). */
  nav: z.array(z.enum(STUDIO_AREAS)),
  dock: z.array(z.enum(STUDIO_AREAS)),
  members: z.object({
    /** Members with a tier in force. */
    active: z.number().int(),
    /** Everyone who ever held a tier here. */
    total: z.number().int(),
    /** Members with a tier in force, by tier. */
    byTier: z.array(z.object({ tierId: z.string(), active: z.number().int() })),
  }),
  /**
   * The posts by the studio's filters (images of 16.12.2026: «Alle»,
   * «Veröffentlicht», «Geplant», «Entwürfe»).
   */
  posts: z.object({
    all: z.number().int(),
    live: z.number().int(),
    scheduled: z.number().int(),
    drafts: z.number().int(),
  }),
  /** The next scheduled posts, soonest first, at most UPCOMING_POSTS («Geplant»). */
  upcoming: z.array(z.object({ postId: z.string(), title: z.string(), publishAt: z.date() })),
  /** How often each product was bought. */
  productSales: z.array(z.object({ productId: z.string(), sales: z.number().int() })),
  /**
   * Failed payments not settled yet, nearest deadline first (section 21;
   * template: «Zahlung von … ist fehlgeschlagen. Noch N Tage»).
   */
  recoveries: z.array(
    z.object({
      id: z.string(),
      subscriptionId: z.string(),
      /** The member, for «Mitglied ansehen». */
      userId: z.string().nullable(),
      /** Null for an account that was deleted (F-15). */
      email: z.string().nullable(),
      tierId: z.string(),
      tierName: z.string().nullable(),
      amount: z.number().int(),
      currency: z.string(),
      deadline: z.date(),
      daysLeft: z.number().int(),
    }),
  ),
  /** Gross today and this month and the month's new members (ST-2; section 23). */
  revenue: revenueView,
  /**
   * Paid messages still open and in time, with the soonest deadline (F-73;
   * template: «N bezahlte Nachrichten beantworten»).
   */
  inbox: z.object({ open: z.number().int(), nextDeadline: z.date().nullable() }),
  /** The latest payments, newest first (template: «Letzte Zahlungen»). */
  recentPayments: z.array(incomeBookingView),
  /** Payments recovered since `since` (the last 90 days), per currency. */
  recovered: z.object({
    since: z.date(),
    figures: z.array(
      z.object({ currency: z.string(), amount: z.number().int(), count: z.number().int() }),
    ),
  }),
});
export type StudioView = z.infer<typeof studioView>;

/** Open recoveries on the start at most; the members' segment «Zahlung offen» lists them all. */
export const STUDIO_RECOVERIES = 50;

/** How many scheduled posts «Geplant» lists (images of 16.12.2026, F-87). */
export const UPCOMING_POSTS = 10;

/** The functions of a creator, switched on and open, as the studio shows them. */
export async function studioAreas(tenant: TenantDb, minor: boolean) {
  const creator = await tenant.creator.findUniqueOrThrow({
    where: { id: tenant.creatorId },
    select: { types: true, areasOn: true, areasOff: true },
  });
  const choices = areaChoices(creator.areasOn, creator.areasOff);
  return {
    creator,
    choices,
    on: areasOn(creator.types, choices, { minor }),
    open: AREAS.filter((area) => isAreaOpen(area, { minor })),
  };
}

export async function studioOf(
  access: AccessControl,
  db: Pick<Database, 'income' | 'exchangeRates'>,
  requester: Viewer,
  tenant: TenantDb,
  minor: boolean,
  now: Date,
): Promise<StudioView> {
  const { creatorId } = tenant;
  const monthStart = startOfMonthIn(PLATFORM_TIME_ZONE, now);
  const [areas, summary, counted, all, live, scheduled, upcoming, products] = await Promise.all([
    studioAreas(tenant, minor),
    access.memberSummary(requester, creatorId, monthStart),
    access.countMembers(requester, { creatorId, segment: { kind: 'all' }, search: '' }),
    tenant.post.count(),
    tenant.post.count({ where: liveAt(now) }),
    tenant.post.count({ where: upcomingAt(now) }),
    tenant.post.findMany({
      where: upcomingAt(now),
      orderBy: [{ publishAt: 'asc' }, { id: 'asc' }],
      take: UPCOMING_POSTS,
      select: { id: true, title: true, publishAt: true },
    }),
    tenant.product.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const sales = await access.purchaseCounts(
    requester,
    creatorId,
    'product',
    products.map((product) => product.id),
  );
  const nav = studioNav(areas.on);
  const since = recoveredFigureSince(now);
  const [recoveries, recovered, figures, inbox] = await Promise.all([
    studioRecoveries(access, requester, tenant, now),
    recoveredSince(tenant, since),
    startFiguresOf(db, tenant, now),
    openPaidMessages(tenant, now),
  ]);
  return {
    creatorId,
    areasOn: areas.on,
    areasOpen: areas.open,
    nav,
    dock: studioDock(nav),
    members: {
      active: summary.active,
      total: counted.total,
      byTier: [...summary.activeByTier].map(([tierId, active]) => ({ tierId, active })),
    },
    posts: { all, live, scheduled, drafts: all - live - scheduled },
    upcoming: upcoming.flatMap((post) =>
      post.publishAt === null
        ? []
        : [{ postId: post.id, title: post.title, publishAt: post.publishAt }],
    ),
    productSales: products.map((product) => ({
      productId: product.id,
      sales: sales.get(product.id) ?? 0,
    })),
    recoveries,
    revenue: figures.revenue,
    inbox: { open: inbox.count, nextDeadline: inbox.nextDeadline },
    recentPayments: figures.recentPayments,
    recovered: { since, figures: recovered },
  };
}

/** The open recoveries with their member and tier, as the start shows them. */
async function studioRecoveries(
  access: AccessControl,
  requester: Viewer,
  tenant: TenantDb,
  now: Date,
): Promise<StudioView['recoveries']> {
  const open = await openRecoveries(tenant, STUDIO_RECOVERIES);
  const userIds = [...new Set(open.flatMap((recovery) => recovery.userId ?? []))];
  const [names, members] = await Promise.all([
    tierNames(
      tenant,
      open.map((recovery) => recovery.tierId),
    ),
    Promise.all(userIds.map((userId) => access.memberOf(requester, tenant.creatorId, userId))),
  ]);
  const emails = new Map(
    members.flatMap((member) => (member === null ? [] : [[member.userId, member.email] as const])),
  );
  return open.map((recovery) => ({
    id: recovery.id,
    subscriptionId: recovery.subscriptionId,
    userId: recovery.userId,
    // Null for an account that was deleted (F-15).
    email: emails.get(recovery.userId ?? '') ?? null,
    tierId: recovery.tierId,
    tierName: names.get(recovery.tierId) ?? null,
    amount: recovery.amount,
    currency: recovery.currency,
    deadline: recovery.deadline,
    daysLeft: recoveryDaysLeft(recovery.deadline, now),
  }));
}

// ── Members (ST-4) ─────────────────────────────────────────────────────

export const memberView = z.object({
  userId: z.string(),
  /**
   * The e-mail address; null for an account that was deleted (F-15): the
   * views say «Gelöschtes Konto».
   */
  email: z.string().nullable(),
  /** The display name the fan chose for comments (F-46); null until chosen. */
  name: z.string().nullable(),
  /** The tier held now, or the one that ended last; no name once it is gone for good. */
  tier: z.object({ id: z.string(), name: z.string().nullable() }),
  since: z.date(),
  /**
   * Template: «Aktiv», «Zahlung offen», «Gekündigt am …»; with section 20 also
   * paused (F-60). `canceled` runs to `endsAt`; `ended` once no tier is in
   * force and no membership runs.
   */
  status: z.enum(['active', 'past_due', 'paused', 'canceled', 'ended']),
  endedAt: z.date().nullable(),
  /** When a cancelled membership ends. */
  endsAt: z.date().nullable(),
  /** When the member cancelled it (F-62); the reason stays counted only. */
  canceledAt: z.date().nullable(),
  /** When a pause ends. */
  resumesAt: z.date().nullable(),
  /** The team's note; only the team sees it. */
  note: z.string().nullable(),
  /**
   * The channel the member came through before joining, of the newest
   * membership that has one (F-48); null where it is not known.
   */
  origin: channelView,
});
export type MemberView = z.infer<typeof memberView>;

/** A member in the list, with what they paid in all («Gesamtumsatz»). */
export const memberRowView = memberView.extend({ revenue: convertedView });
export type MemberRowView = z.infer<typeof memberRowView>;

/**
 * One member as the column on the right shows them (images of 16.12.2026):
 * what they paid, how often they bought and paid for a message, their latest
 * bookings and their conversation in the inbox, if any.
 */
export const memberDetailView = memberRowView.extend({
  /** Payments for posts and products («Käufe»). */
  purchases: z.number().int(),
  /** Payments for messages («Bezahlte Nachrichten»). */
  messages: z.number().int(),
  /** The latest bookings, newest first («Verlauf»). */
  history: z.array(memberEventView),
  /** The conversation with the member in the inbox (section 24); null without one. */
  conversationId: z.string().nullable(),
  /** «Gratis-Monat schenken» (F-92, point 4): whether it can be given now. */
  gift: giftStateView,
  /** The months given to the member, the newest first («Verlauf»). */
  gifts: z.array(giftView),
});
export type MemberDetailView = z.infer<typeof memberDetailView>;

/** How many members each segment holds, without the search (images of 16.12.2026). */
export const memberSegmentsView = z.object({
  all: z.number().int(),
  new: z.number().int(),
  past_due: z.number().int(),
  canceling: z.number().int(),
  ended: z.number().int(),
  /** By the tier held now or last; tiers without members are missing. */
  tiers: z.array(z.object({ tierId: z.string(), count: z.number().int() })),
});

export const memberPageView = z.object({
  members: z.array(memberRowView),
  /** Pass as `cursor` for the next members; null at the end. */
  next: z.string().nullable(),
  /** Everyone who ever held a tier here. */
  total: z.number().int(),
  /** Those the segment and the search find. */
  matching: z.number().int(),
  segments: memberSegmentsView,
});

/** The names of these tiers, those in the trash too. */
export async function tierNames(
  tenant: TenantDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const wanted = { id: { in: [...new Set(ids)] } };
  if (wanted.id.in.length === 0) return new Map();
  const select = { id: true, name: true } as const;
  const [live, trashed] = await Promise.all([
    tenant.tier.findMany({ where: wanted, select }),
    tenant.tier.findMany({ where: { ...wanted, deletedAt: { not: null } }, select }),
  ]);
  return new Map([...live, ...trashed].map((tier) => [tier.id, tier.name]));
}

function memberStatus(member: Member): MemberView['status'] {
  const running = member.membership;
  if (running === null) return member.active ? 'active' : 'ended';
  if (running.status === 'active') return running.cancelAt === null ? 'active' : 'canceled';
  return running.status;
}

export function memberViewOf(
  member: Member,
  names: ReadonlyMap<string, string>,
  origins: ReadonlyMap<string, Channel> = new Map(),
): MemberView {
  return {
    userId: member.userId,
    email: member.email,
    name: member.name,
    tier: { id: member.tierId, name: names.get(member.tierId) ?? null },
    since: member.since,
    status: memberStatus(member),
    endedAt: member.endedAt,
    endsAt: member.membership?.cancelAt ?? null,
    canceledAt: member.membership?.canceledAt ?? null,
    resumesAt: member.membership?.resumeAt ?? null,
    note: member.note,
    origin: origins.get(member.userId) ?? null,
  };
}

/** A channel as the export writes it; empty where it is not known. */
function channelText(locale: Locale, channel: MemberView['origin']): string {
  if (channel === null) return '';
  if (channel.kind === 'named') return channel.name ?? '';
  return messages[locale].studio.channels[channel.kind];
}

// ── Exports (ST-6) ─────────────────────────────────────────────────────

/** Members read per query while an export is written. */
export const EXPORT_PAGE_SIZE = 1000;

/** A day in Zurich as YYYY-MM-DD, as the template's file names and dates. */
export function isoDay(at: Date): string {
  const { year, month, day } = todayIn(PLATFORM_TIME_ZONE, at);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The file name of an export, as the template names it. */
export function exportFileName(locale: Locale, kind: 'members' | 'content', now: Date): string {
  const texts = messages[locale].studio.export;
  const name = kind === 'members' ? texts.membersFile : texts.contentFile;
  return name.replace('{day}', isoDay(now));
}

/**
 * The members as the template's CSV: name (F-46), e-mail, tier, member
 * since, status, origin (F-48; empty where it is not known), note.
 */
export function membersCsv(locale: Locale, members: readonly MemberView[]): string {
  const texts = messages[locale].studio.export;
  return toCsv([
    [
      texts.columnName,
      texts.columnEmail,
      texts.columnTier,
      texts.columnSince,
      texts.columnStatus,
      texts.columnOrigin,
      texts.columnNote,
    ],
    ...members.map((member) => [
      member.name ?? '',
      member.email ?? texts.deletedAccount,
      member.tier.name ?? texts.tierGone,
      isoDay(member.since),
      {
        active: texts.statusActive,
        past_due: texts.statusPastDue,
        paused: texts.statusPaused,
        canceled: texts.statusEnded,
        ended: texts.statusEnded,
      }[member.status],
      channelText(locale, member.origin),
      member.note ?? '',
    ]),
  ]);
}

/** Every member of the creator for the export, page by page. */
export async function allMembers(
  access: AccessControl,
  requester: Viewer,
  tenant: TenantDb,
  origins: Origins,
): Promise<MemberView[]> {
  const found: Member[] = [];
  let after: { since: Date; userId: string } | null = null;
  for (;;) {
    const page = await access.membersOf(requester, {
      creatorId: tenant.creatorId,
      segment: { kind: 'all' },
      search: '',
      after,
      limit: EXPORT_PAGE_SIZE,
    });
    found.push(...page);
    const last = page.at(-1);
    if (page.length < EXPORT_PAGE_SIZE || last === undefined) break;
    after = { since: last.since, userId: last.userId };
  }
  const names = await tierNames(
    tenant,
    found.map((member) => member.tierId),
  );
  const channels = await origins.ofMembers(
    tenant.creatorId,
    found.map((member) => member.userId),
  );
  return found.map((member) => memberViewOf(member, names, channels));
}

/** What the audit log says of each export, and why. */
const EXPORT_AUDIT = {
  members: { action: 'creator.members_exported', reason: 'Mitglieder exportiert' },
  content: { action: 'creator.content_exported', reason: 'Inhalte exportiert' },
  payments: { action: 'creator.payments_exported', reason: 'Zahlungen exportiert' },
  statement: { action: 'creator.statement_downloaded', reason: 'Abrechnung geladen' },
} as const;

/** Whom the audit log names for an export; `period` says which months it held. */
export async function auditExport(
  db: Database,
  entry: {
    readonly userId: string;
    readonly creatorId: string;
    readonly kind: keyof typeof EXPORT_AUDIT;
    readonly requestId: string;
    readonly period?: string;
  },
): Promise<void> {
  const { action, reason } = EXPORT_AUDIT[entry.kind];
  await db.audit({
    actor: { kind: 'user', userId: entry.userId },
    action,
    target: { type: 'creator', id: entry.creatorId },
    creatorId: entry.creatorId,
    reason: entry.period === undefined ? reason : `${reason} (${entry.period})`,
    requestId: entry.requestId,
  });
}
