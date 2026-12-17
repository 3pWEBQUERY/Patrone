import {
  addDays,
  ADULT_AREAS,
  dayOf,
  formatCalendarDate,
  LATER_AREAS,
  newMembersSince,
  PLATFORM_TIME_ZONE,
  startOfWeek,
  STUDIO_AREAS,
  type Area,
  type CalendarDate,
  type IncomeBookingKind,
  type RevenueKind,
  type StudioArea,
} from '@aera/domain';
import type { IconName } from '@aera/ui';
import type { PostEditView, PostPageView } from '../page/model';
import type { ConvertedView, IncomeBookingView, RevenueView } from './income';

/**
 * The studio as the web shows it (apps/api/src/studio.ts): the views the
 * API answers with, where each area lives, and the small rules of its
 * lists. The rules about who sees what are the server's; here they are
 * only shown.
 */

/** GET /v1/creators/:id/studio and PUT …/areas/:area. */
export interface StudioView {
  readonly creatorId: string;
  /** The functions switched on (SN-2). */
  readonly areasOn: readonly Area[];
  /** The functions that can be switched on now: not the later ones, the inbox from 18. */
  readonly areasOpen: readonly Area[];
  /** The areas of the navigation in order, and those of the phone's dock (SN-1). */
  readonly nav: readonly StudioArea[];
  readonly dock: readonly StudioArea[];
  readonly members: {
    readonly active: number;
    readonly total: number;
    readonly byTier: readonly { readonly tierId: string; readonly active: number }[];
  };
  /** By the filters of «Inhalte» (images of 16.12.2026, F-87). */
  readonly posts: {
    readonly all: number;
    readonly live: number;
    readonly scheduled: number;
    readonly drafts: number;
  };
  /** The next scheduled posts, soonest first («Geplant»). */
  readonly upcoming: readonly UpcomingPost[];
  readonly productSales: readonly { readonly productId: string; readonly sales: number }[];
  /** Gross today and this month and the month's new members (ST-2; section 23). */
  readonly revenue: RevenueView;
  /** The latest payments, newest first (template: «Letzte Zahlungen»). */
  readonly recentPayments: readonly IncomeBookingView[];
  /** Failed renewals still open (section 21), soonest deadline first: tasks on «Start». */
  readonly recoveries: readonly OpenRecovery[];
  /** Payments recovered in the last 90 days, per currency; section 23 shows them. */
  readonly recovered: {
    readonly since: string;
    readonly figures: readonly {
      readonly currency: string;
      readonly amount: number;
      readonly count: number;
    }[];
  };
  /**
   * Paid messages still to be answered and the soonest deadline (section 24;
   * template: «N bezahlte Nachrichten beantworten»).
   */
  readonly inbox: { readonly open: number; readonly nextDeadline: string | null };
}

/** A failed payment of a member that can still be paid (template: «Zahlung von … ist fehlgeschlagen»). */
export interface OpenRecovery {
  readonly id: string;
  readonly subscriptionId: string;
  /** The member, for «Mitglied ansehen». */
  readonly userId: string | null;
  /** Null for an account that was deleted (F-15). */
  readonly email: string | null;
  readonly tierId: string;
  readonly tierName: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly deadline: string;
  /** «Noch N Tage», at least 1. */
  readonly daysLeft: number;
}

/** A scheduled post as «Geplant» lists it. */
export interface UpcomingPost {
  readonly postId: string;
  readonly title: string;
  readonly publishAt: string;
}

/** What a post brought (F-87): shown, bought, earned; revenue null before the first sale. */
export interface PostFigures {
  readonly postId: string;
  readonly sales: number;
  readonly views: number;
  readonly revenue: ConvertedView | null;
}

/** GET …/studio/posts: a page of posts with their figures. */
export interface StudioPostsView extends PostPageView {
  readonly figures: readonly PostFigures[];
}

export type PostFilterKind = 'all' | 'live' | 'scheduled' | 'drafts';

/** The longest part of a title «Beitrag suchen» sends (as the API). */
export const POST_SEARCH_MAX = 100;

/** The query of GET …/studio/posts. */
export function postsQuery(filter: PostFilterKind, search: string, cursor: string | null): string {
  const query = new URLSearchParams({ filter });
  const q = search.trim().slice(0, POST_SEARCH_MAX);
  if (q !== '') query.set('q', q);
  if (cursor !== null) query.set('cursor', cursor);
  return query.toString();
}

/** Where a post stands at `now`: live, still to come, or a draft. */
export function postStateAt(
  post: Pick<PostEditView, 'status' | 'publishAt'>,
  now: Date,
): 'live' | 'scheduled' | 'draft' {
  if (post.status === 'published') return 'live';
  if (post.status === 'scheduled' && post.publishAt !== null) {
    return new Date(post.publishAt).getTime() <= now.getTime() ? 'live' : 'scheduled';
  }
  return 'draft';
}

/** The picture the list shows for a post: its first ready picture; null for none. */
export function postPictureOf(post: Pick<PostEditView, 'media'>): string | null {
  return (
    post.media.find((media) => media.purpose === 'image' && media.status === 'ready')?.id ?? null
  );
}

/** A day of «Geplant»'s week, with the scheduled posts that go live on it. */
export interface PlannedDay {
  readonly day: CalendarDate;
  /** `YYYY-MM-DD`, for keys. */
  readonly key: string;
  readonly today: boolean;
  readonly posts: readonly UpcomingPost[];
}

/** The week of `now` in Zurich, Monday to Sunday, with the posts planned on each day. */
export function plannedWeek(upcoming: readonly UpcomingPost[], now: Date): PlannedDay[] {
  const today = dayOf(PLATFORM_TIME_ZONE, now);
  const monday = startOfWeek(today);
  const todayKey = formatCalendarDate(today);
  return Array.from({ length: 7 }, (_, index) => {
    const day = addDays(monday, index);
    const key = formatCalendarDate(day);
    return {
      day,
      key,
      today: key === todayKey,
      posts: upcoming.filter(
        (post) => formatCalendarDate(dayOf(PLATFORM_TIME_ZONE, new Date(post.publishAt))) === key,
      ),
    };
  });
}

export type MemberStatus = 'active' | 'past_due' | 'paused' | 'canceled' | 'ended';

export interface MemberView {
  readonly userId: string;
  /** Null for an account that was deleted (F-15): shown as «Gelöschtes Konto». */
  readonly email: string | null;
  /** The display name the fan chose for comments (F-46); the e-mail address names them until then. */
  readonly name: string | null;
  /** No name once the tier is gone for good. */
  readonly tier: { readonly id: string; readonly name: string | null };
  readonly since: string;
  /**
   * «Aktiv», «Zahlung offen», «Gekündigt» as in the template, and paused
   * (F-60). `canceled` runs until `endsAt`; `ended` has ended.
   */
  readonly status: MemberStatus;
  readonly endedAt: string | null;
  /** When a cancelled membership ends. */
  readonly endsAt: string | null;
  /** When the member cancelled. */
  readonly canceledAt: string | null;
  /** When a pause ends. */
  readonly resumesAt: string | null;
  readonly note: string | null;
  /** The channel the member came through before joining (F-48); null: not known. */
  readonly origin: ChannelView;
}

/** A channel as the API hands it out (F-48); null where it is not known. */
export type ChannelView = {
  readonly kind: 'direct' | 'search' | 'named';
  readonly name: string | null;
} | null;

/** A channel's name as shown: the creator's or the source's, else «Direkt», «Suche», «Unbekannt». */
export function channelText(
  channel: ChannelView,
  t: (key: 'direct' | 'search' | 'unknown') => string,
): string {
  if (channel === null) return t('unknown');
  if (channel.kind === 'named' && channel.name !== null) return channel.name;
  return channel.kind === 'search' ? t('search') : t('direct');
}

/** A stable key for a channel in a list. */
export function channelKey(channel: ChannelView): string {
  return channel === null ? 'unknown' : `${channel.kind}:${channel.name ?? ''}`;
}

/** A member in the list, with what they paid in all («Gesamtumsatz»). */
export interface MemberRowView extends MemberView {
  readonly revenue: ConvertedView;
}

/** One booking of a member's history («Verlauf»). */
export interface MemberEventView {
  readonly id: string;
  readonly kind: IncomeBookingKind;
  readonly reverses: 'refund' | 'dispute' | null;
  readonly bookedAt: string;
  readonly revenueKind: RevenueKind;
  /** The post's title, the product's or the tier's name; null for a tip or a message. */
  readonly subject: string | null;
  /** The tier paid for before, when it was another one. */
  readonly previousTier: string | null;
}

/** One member as the column on the right shows them (images of 16.12.2026). */
export interface MemberDetailView extends MemberRowView {
  readonly purchases: number;
  readonly messages: number;
  readonly history: readonly MemberEventView[];
  /** The conversation in the inbox; null without one. */
  readonly conversationId: string | null;
  /** «Gratis-Monat schenken» (F-92, point 4): whether it can be given now. */
  readonly gift: MemberGiftState;
  /** The months given, the newest first. */
  readonly gifts: readonly MemberGiftView[];
}

/** Why no month can be given now; `no_membership`: no paid membership runs. */
export type GiftRefusal =
  | 'not_active'
  | 'recovery'
  | 'trial'
  | 'canceling'
  | 'scheduled'
  | 'no_membership'
  | 'page_closing'
  | 'tier_closing';

export interface MemberGiftState {
  readonly problem: GiftRefusal | null;
  /** The next payment now, and where a gift moves it. */
  readonly due: string | null;
  readonly dueAfter: string | null;
  /** A given month that runs: its payment. */
  readonly until: string | null;
}

export interface MemberGiftView {
  readonly id: string;
  readonly givenAt: string;
  readonly dueBefore: string;
  readonly dueAfter: string;
}

/** A line of «Verlauf»: a booking or a month given, by date, the newest first. */
export type MemberHistoryEntry =
  | { readonly kind: 'booking'; readonly at: string; readonly event: MemberEventView }
  | { readonly kind: 'gift'; readonly at: string; readonly gift: MemberGiftView };

export function memberHistory(detail: {
  readonly history: readonly MemberEventView[];
  readonly gifts: readonly MemberGiftView[];
}): MemberHistoryEntry[] {
  const entries: MemberHistoryEntry[] = [
    ...detail.history.map((event) => ({ kind: 'booking' as const, at: event.bookedAt, event })),
    ...detail.gifts.map((gift) => ({ kind: 'gift' as const, at: gift.givenAt, gift })),
  ];
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** How many members each segment holds, without the search. */
export interface MemberSegmentsView {
  readonly all: number;
  readonly new: number;
  readonly past_due: number;
  readonly canceling: number;
  readonly ended: number;
  readonly tiers: readonly { readonly tierId: string; readonly count: number }[];
}

export interface MemberPageView {
  readonly members: readonly MemberRowView[];
  readonly next: string | null;
  /** Everyone who ever held a tier here. */
  readonly total: number;
  /** Those the segment and the search find. */
  readonly matching: number;
  readonly segments: MemberSegmentsView;
}

// ── Where each area lives ──────────────────────────────────────────────

/** The studio's start; every other area is a path below it. */
export const STUDIO_PATH = '/studio';

/** The path segment of each area, in the language of the other paths. */
const SLUGS: Record<StudioArea, string> = {
  start: '',
  content: 'inhalte',
  offers: 'angebote',
  community: 'community',
  live: 'live',
  members: 'mitglieder',
  income: 'einnahmen',
  insights: 'auswertungen',
  settings: 'einstellungen',
};

export function studioPath(area: StudioArea): string {
  const slug = SLUGS[area];
  return slug === '' ? STUDIO_PATH : `${STUDIO_PATH}/${slug}`;
}

/**
 * The area of a path below /studio: `[]` is the start, an unknown or deeper
 * path is null.
 */
export function areaOfSlugs(slugs: readonly string[]): StudioArea | null {
  if (slugs.length === 0) return 'start';
  if (slugs.length > 1) return null;
  const slug = slugs[0];
  const area = STUDIO_AREAS.find((entry) => SLUGS[entry] === slug && slug !== '');
  return area ?? null;
}

/** The area of a whole path, or null when it is not the studio's. */
export function areaOfPath(pathname: string): StudioArea | null {
  const trimmed = pathname.replace(/\/+$/, '');
  if (trimmed === STUDIO_PATH) return 'start';
  if (!trimmed.startsWith(`${STUDIO_PATH}/`)) return null;
  return areaOfSlugs(trimmed.slice(STUDIO_PATH.length + 1).split('/'));
}

// ── The post editor (F-87, image 6) ─────────────────────────────────────

/** The slug of a post not saved yet: /studio/inhalte/neu. */
const NEW_POST_SLUG = 'neu';

/** A post in the editor: a new one, or a saved one by its id. */
export type EditedPost = 'new' | { readonly id: string };

/** Where the studio is: an area, and in «Inhalte» perhaps a post in the editor. */
export interface StudioPlace {
  readonly area: StudioArea;
  readonly post: EditedPost | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** «Beitrag bearbeiten» has its own path below «Inhalte». */
export function postEditorPath(post: EditedPost): string {
  return `${studioPath('content')}/${post === 'new' ? NEW_POST_SLUG : post.id}`;
}

/** The path of a place: an area's, or the editor's. */
export function placePath(place: StudioPlace): string {
  return place.post === null ? studioPath(place.area) : postEditorPath(place.post);
}

/** The place of a path's slugs below /studio, or null for none of the studio's. */
export function placeOfSlugs(slugs: readonly string[]): StudioPlace | null {
  if (slugs.length === 2 && slugs[0] === SLUGS.content) {
    const slug = slugs[1] ?? '';
    if (slug === NEW_POST_SLUG) return { area: 'content', post: 'new' };
    return UUID.test(slug) ? { area: 'content', post: { id: slug } } : null;
  }
  const area = areaOfSlugs(slugs);
  return area === null ? null : { area, post: null };
}

/** The place of a whole path, or null when it is not the studio's. */
export function placeOfPath(pathname: string): StudioPlace | null {
  const trimmed = pathname.replace(/\/+$/, '');
  if (trimmed === STUDIO_PATH) return { area: 'start', post: null };
  if (!trimmed.startsWith(`${STUDIO_PATH}/`)) return null;
  return placeOfSlugs(trimmed.slice(STUDIO_PATH.length + 1).split('/'));
}

/** The area shown: the one asked for while the navigation has it, else the start. */
export function shownArea(wanted: StudioArea, nav: readonly StudioArea[]): StudioArea {
  return nav.includes(wanted) ? wanted : 'start';
}

export const STUDIO_ICONS: Record<StudioArea, IconName> = {
  start: 'home',
  content: 'monitor',
  offers: 'tag',
  community: 'people',
  live: 'live',
  members: 'people',
  income: 'coin',
  insights: 'chart',
  settings: 'gear',
};

// ── Functions (SN-2, SN-3) ─────────────────────────────────────────────

/**
 * How a function's switch shows: usable on or off, or held back because it
 * comes later (F-03) or only from 18 (template: «Ab 18 Jahren»).
 */
export type FeatureState = 'on' | 'off' | 'later' | 'adult';

export function featureState(
  area: Area,
  studio: Pick<StudioView, 'areasOn' | 'areasOpen'>,
): FeatureState {
  if (studio.areasOpen.includes(area)) {
    return studio.areasOn.includes(area) ? 'on' : 'off';
  }
  if (LATER_AREAS.has(area)) return 'later';
  return ADULT_AREAS.has(area) ? 'adult' : 'later';
}

// ── Members (ST-4) ─────────────────────────────────────────────────────

/** How long a note shows in the list before it is cut (template: 34, cut to 32). */
const NOTE_PREVIEW_MAX = 34;
const NOTE_PREVIEW_CUT = 32;

/** A note as one line in the list, cut by characters as people count them. */
export function notePreview(note: string): string {
  const line = note.replace(/\s+/g, ' ').trim();
  const characters = [...line];
  if (characters.length <= NOTE_PREVIEW_MAX) return line;
  return `${characters.slice(0, NOTE_PREVIEW_CUT).join('').trimEnd()}…`;
}

/** The query of the member list: segment, search and where to go on. */
export function membersQuery(segment: string, search: string, cursor: string | null): string {
  const query = new URLSearchParams({ segment });
  const trimmed = search.trim();
  if (trimmed !== '') query.set('q', trimmed);
  if (cursor !== null) query.set('cursor', cursor);
  return query.toString();
}

/** The members on screen with a next page added; one already shown keeps its place. */
export function withMorePeople<M extends MemberView>(shown: readonly M[], more: readonly M[]): M[] {
  const known = new Set(shown.map((member) => member.userId));
  return [...shown, ...more.filter((member) => !known.has(member.userId))];
}

/**
 * Up to two letters for a member's round picture (images of 16.12.2026:
 * «NB» for «Noah B.»): the first letters of the first two words of the
 * name, or of the e-mail address before the @.
 */
export function memberInitials(label: string): string {
  const words = (label.split('@')[0] ?? '')
    .split(/[\s._+-]+/u)
    .filter((word) => /\p{L}|\p{N}/u.test(word));
  return words
    .slice(0, 2)
    .map((word) => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0] ?? '')
    .join('')
    .toLocaleUpperCase('de-CH');
}

/**
 * The status in the list (images of 16.12.2026): «Neu» for an active member
 * who joined this week, as the segment «Neu diese Woche» counts; else the
 * membership's status.
 */
export function memberRowStatus(
  member: Pick<MemberView, 'status' | 'since'>,
  now: Date,
): MemberStatus | 'new' {
  if (member.status !== 'active') return member.status;
  return new Date(member.since).getTime() >= newMembersSince(now).getTime() ? 'new' : 'active';
}

/** What a booking of the history says, before its words (see `MemberHistory`). */
export type MemberEventText =
  | { readonly kind: 'purchase'; readonly subject: string }
  | { readonly kind: 'payment'; readonly tier: string | null }
  | { readonly kind: 'change'; readonly from: string; readonly to: string | null }
  | { readonly kind: 'paid'; readonly revenueKind: RevenueKind }
  | {
      readonly kind: 'refund' | 'dispute' | 'refundFailed' | 'disputeWon';
      readonly subject: string | null;
      readonly revenueKind: RevenueKind;
    };

/**
 * A booking as the history tells it (images of 16.12.2026): «Kauf: …»,
 * «Zahlung Studio-Pass», «Wechsel von Atelier zu Studio-Pass»; a tip or a
 * message by its kind; refunds and disputes with what they took from.
 */
export function memberEventText(event: MemberEventView): MemberEventText {
  const { subject, revenueKind } = event;
  switch (event.kind) {
    case 'payment':
      if (revenueKind === 'membership') {
        return event.previousTier === null
          ? { kind: 'payment', tier: subject }
          : { kind: 'change', from: event.previousTier, to: subject };
      }
      if ((revenueKind === 'post' || revenueKind === 'product') && subject !== null) {
        return { kind: 'purchase', subject };
      }
      return { kind: 'paid', revenueKind };
    case 'refund':
    case 'dispute':
      return { kind: event.kind, subject, revenueKind };
    case 'reversal':
      return {
        kind: event.reverses === 'dispute' ? 'disputeWon' : 'refundFailed',
        subject,
        revenueKind,
      };
  }
}

// ── Exports (ST-6) ─────────────────────────────────────────────────────

export type ExportKind = 'members' | 'payments' | 'content';

const EXPORT_FILES: Record<ExportKind, string> = {
  members: 'members.csv',
  payments: 'payments.csv',
  content: 'content.json',
};

/**
 * Where the browser downloads an export; the server names the file. The
 * payments go out whole (template: one button), though the server also
 * takes a month or a year.
 */
export function exportPath(creatorId: string, kind: ExportKind, locale: string): string {
  const file = EXPORT_FILES[kind];
  const query = new URLSearchParams({ locale });
  return `/v1/creators/${encodeURIComponent(creatorId)}/exports/${file}?${query.toString()}`;
}

// ── Discount on cancelling (F-04, F-62) ─────────────────────────────────

/** The creator's discount on cancelling, with the bounds the API allows. */
export interface RetentionDiscountView {
  readonly on: boolean;
  readonly percent: number;
  readonly months: number;
  readonly percentMin: number;
  readonly percentMax: number;
  readonly monthsMin: number;
  readonly monthsMax: number;
}

export interface MembershipSettingsView {
  readonly retentionDiscount: RetentionDiscountView;
}

/** The discount form as typed. */
export interface DiscountForm {
  readonly on: boolean;
  readonly percent: string;
  readonly months: string;
}

export function discountFormOf(view: RetentionDiscountView): DiscountForm {
  return { on: view.on, percent: String(view.percent), months: String(view.months) };
}

/** A whole number within the bounds, or null. */
function wholeWithin(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

export type DiscountCheck =
  | { readonly ok: true; readonly body: { on: boolean; percent: number; months: number } }
  | { readonly ok: false; readonly percent: boolean; readonly months: boolean };

/** The body to save, or which field is out of its bounds. */
export function checkDiscount(form: DiscountForm, view: RetentionDiscountView): DiscountCheck {
  const percent = wholeWithin(form.percent, view.percentMin, view.percentMax);
  const months = wholeWithin(form.months, view.monthsMin, view.monthsMax);
  if (percent === null || months === null) {
    return { ok: false, percent: percent === null, months: months === null };
  }
  return { ok: true, body: { on: form.on, percent, months } };
}

/** The greeting on «Start» (images of 16.12.2026): by the hour where the creator is. */
export type Greeting = 'morning' | 'day' | 'evening';

export function greetingOf(hour: number): Greeting {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 18) return 'day';
  return 'evening';
}

// ── Search in the side panel (images of 16.12.2026, F-87) ─────────────────

/** The fewest characters the search takes (the API's bound). */
export const STUDIO_SEARCH_MIN = 2;
/** The most it takes: as long as an e-mail address. */
export const STUDIO_SEARCH_MAX = 254;

/** GET …/studio/search: up to five posts, members and payments, and whether there are more. */
export interface StudioSearchView {
  readonly posts: readonly Pick<
    PostEditView,
    'id' | 'title' | 'status' | 'publishAt' | 'publishedAt'
  >[];
  readonly members: readonly MemberView[];
  readonly payments: readonly IncomeBookingView[];
  readonly more: { readonly posts: boolean; readonly members: boolean; readonly payments: boolean };
}

/** The text to search for, trimmed; null while it is shorter than two characters. */
export function searchTextOf(typed: string): string | null {
  const text = typed.trim();
  return text.length < STUDIO_SEARCH_MIN ? null : text.slice(0, STUDIO_SEARCH_MAX);
}

export function studioSearchPath(creatorId: string, text: string): string {
  return `/v1/creators/${creatorId}/studio/search?${new URLSearchParams({ q: text }).toString()}`;
}

/**
 * The groups the search shows, in this order: only those whose area the
 * navigation has, so a function switched off is not found either.
 */
export function searchGroupsOf(
  nav: readonly StudioArea[],
): readonly ('posts' | 'members' | 'payments')[] {
  const groups: ('posts' | 'members' | 'payments')[] = [];
  if (nav.includes('content')) groups.push('posts');
  if (nav.includes('members')) groups.push('members');
  if (nav.includes('income')) groups.push('payments');
  return groups;
}
