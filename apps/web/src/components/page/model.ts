import {
  FIXED_SECTION,
  isSectionOpen,
  PAGE_SECTIONS,
  readableOn,
  TAB_PATHS,
  TAB_SECTIONS,
  isTabSection,
  tabOfPath,
  type ChecklistItemId,
  type CollectionKind,
  type CreatorType,
  type LaterAudience,
  type PageFont,
  type PageMode,
  type PageSection,
  type PostAudience,
  type PostKind,
  type PostStatus,
  type PriceKind,
  type ProductKind,
  type TabSection,
  type TeaserLength,
  type TierKind,
  type TipSetId,
} from '@aera/domain';
import type { CSSProperties } from 'react';
import type { MediaRef } from '../onboarding/model';
import type { ClosureView } from './closure';
import type { ConvertedView } from '../studio/income';

/**
 * The page as the API describes it (apps/api/src/routes/page.ts): the
 * editor's view in «Mein Bereich», and what fans get from GET /v1/pages/:address.
 */

export interface Price {
  readonly amount: number;
  readonly currency: string;
}

export type Interval = 'month' | 'year';
export type MediaFileStatus = 'awaiting_upload' | 'processing' | 'ready' | 'rejected';

export interface TierPrice extends Price {
  readonly interval: Interval;
  /** Taken from the conversion suggestion and not overwritten (F-10). */
  readonly converted: boolean;
}

export interface TierEditView {
  readonly id: string;
  readonly kind: TierKind;
  readonly name: string;
  readonly benefits: readonly string[];
  readonly seatLimit: number | null;
  /** By currency as configured, the month before the year. */
  readonly prices: readonly TierPrice[];
}

/** A tier as its team sees it: with its running paid memberships (F-63). */
export interface TierEditorView extends TierEditView {
  readonly members: number;
}

/** A paid tier deleted while memberships of it run (F-63). */
export interface ClosingTierView {
  readonly id: string;
  readonly name: string;
  /** Memberships of it still running. */
  readonly members: number;
  /** When the last of them ends at the latest; null once none runs. */
  readonly endsBy: string | null;
}

export interface ProductPrice extends Price {
  /** With fans choosing: the suggested amount; `amount` is then the minimum. */
  readonly suggestedAmount: number | null;
  readonly converted: boolean;
}

export interface ProductFile {
  readonly id: string;
  readonly fileName: string;
  readonly byteSize: number;
  readonly status: MediaFileStatus;
}

/** The picture of a product: an upload and how far its check got. */
export interface ProductImage {
  readonly id: string;
  readonly status: MediaFileStatus;
}

export interface ProductEditView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly kind: ProductKind;
  readonly priceKind: PriceKind;
  readonly prices: readonly ProductPrice[];
  readonly files: readonly ProductFile[];
  /** The picture on its card (F-91, Bild 3), as the worker left it. */
  readonly image: ProductImage | null;
  readonly licenseKeys: readonly string[];
  /** Locked by the moderation (A-4): fans no longer see it; the team may only delete it. */
  readonly lockedAt: string | null;
  /** Someone bought it: deleted, it stays in their library (F-59). */
  readonly sold: boolean;
}

/** One euro in each currency, in millionths; null before the first rates. */
export type RatesView = {
  readonly date: string;
  readonly perEuro: Readonly<Record<string, number>>;
} | null;

export interface TipsView {
  readonly amounts: readonly number[];
  readonly currency: string;
  readonly tipSet: TipSetId | null;
}

// ── Posts (apps/api/src/posts.ts) ───────────────────────────────────────

/** The kinds of upload a post holds; text, polls and links hold none. */
export type PostMediaPurpose = 'image' | 'video' | 'audio' | 'file';

/** Who may read a post (V-1, V-2, I-4). */
export interface PostAccess {
  readonly audience: PostAudience;
  /** For «tiers»: the chosen tiers. */
  readonly tierIds: readonly string[];
  /** «Auch einzeln kaufbar». */
  readonly single: boolean;
  /** Opens to more fans from a moment on (ISO time). */
  readonly later: { readonly audience: LaterAudience; readonly from: string } | null;
  /** V-10: these tiers read it first, for this many hours after it went live. */
  readonly early: { readonly tierIds: readonly string[]; readonly hours: number } | null;
}

export interface SalePrice extends Price {
  /** With fans choosing: the suggested amount; `amount` is then the minimum. */
  readonly suggestedAmount: number | null;
  readonly converted: boolean;
}

/** 1 light, 2 as in the template, 3 strong (M-7). */
export type GlassStrength = 1 | 2 | 3;

/** The frosted glass over what fans may not read yet (M-7), of the page or of a post. */
export interface GlassSettings {
  readonly strength: GlassStrength;
  readonly showTitle: boolean;
  readonly showDate: boolean;
  /** The number of locked files and their blurred previews. */
  readonly showMediaCount: boolean;
  readonly showDuration: boolean;
  /** Name, type and size of a locked file. */
  readonly showFileDetails: boolean;
  /** How many comments a post has (F-46). */
  readonly showCommentCount: boolean;
  /** The creator's words over the glass; empty for none. */
  readonly text: string;
  /** How much of a post without the mark fans without access read (F-44). */
  readonly teaser: TeaserLength;
}

/** What fans without access find (M-8). */
export type PostVisibility = 'glass' | 'title' | 'hidden';

export interface PostMediaEdit {
  readonly id: string;
  readonly purpose: PostMediaPurpose;
  readonly fileName: string;
  readonly byteSize: number;
  readonly status: MediaFileStatus;
  /** V-4: opens only with the post. */
  readonly locked: boolean;
  /** F-43: what a picture shows, for screen readers; null without one. */
  readonly description: string | null;
}

export interface PostEditView {
  readonly id: string;
  readonly kind: PostKind;
  readonly title: string;
  /** Above and below the paywall mark. */
  readonly body: { readonly free: string; readonly locked: string };
  readonly status: PostStatus;
  /** When a scheduled post goes live (ISO time). */
  readonly publishAt: string | null;
  /** When it went or goes live; kept while it is a draft again. */
  readonly publishedAt: string | null;
  /** The deletion of this tier made it a draft. */
  readonly demotedWithTierId: string | null;
  readonly access: PostAccess;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePrice[];
  readonly visibility: PostVisibility;
  /** The post's own glass; null when it shows the page's. */
  readonly glass: GlassSettings | null;
  readonly media: readonly PostMediaEdit[];
  readonly poll: {
    readonly options: readonly {
      readonly id: string;
      readonly label: string;
      readonly votes: number;
    }[];
    readonly votes: number;
  } | null;
  readonly linkUrl: string | null;
  /** Keywords in the creator's order (I-5). */
  readonly tags: readonly string[];
  /** The collections the post is in; those in the trash are left out. */
  readonly collectionIds: readonly string[];
  /** Its e-mail to the fans (I-8); null when it is not sent as one. */
  readonly email: PostEmail | null;
  /** Locked by the moderation (A-4): fans no longer see it; the team may only delete it. */
  readonly lockedAt: string | null;
  /** Held at the top of «Beiträge» since (F-46); null when not pinned. */
  readonly pinnedAt: string | null;
  /** Someone bought it on its own: deleted, it stays in their library (F-59). */
  readonly sold: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A post's e-mail: waiting for the post to go live, going out, or sent. */
export interface PostEmail {
  readonly state: 'pending' | 'sending' | 'sent';
  readonly sentAt: string | null;
  readonly recipients: number | null;
}

/** A collection of posts in «Mein Bereich» (I-5). */
export interface CollectionEditView {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Newest first, or a series with its parts in order (F-47). */
  readonly kind: CollectionKind;
  /** Posts in it, drafts included. */
  readonly posts: number;
  /** The parts of a series in their order, drafts included; none for a collection. */
  readonly parts: readonly SeriesPartView[];
}

export interface SeriesPartView {
  readonly id: string;
  readonly title: string;
  readonly status: PostStatus;
}

/** A collection fans can narrow the posts to: only those with a live post. */
export interface CollectionFanView {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly kind: CollectionKind;
}

/** Where a post stands in its series, among the parts this fan finds (F-47). */
export interface PostSeriesView {
  readonly id: string;
  readonly title: string;
  readonly part: number;
  readonly parts: number;
  /** The part after it; null for the last. */
  readonly next: string | null;
}

export interface PostPageView {
  readonly posts: readonly PostEditView[];
  /** Pass as `cursor` for the next posts; null at the end. */
  readonly next: string | null;
}

/** What a new post starts with (V-6). */
export interface PostDefaults {
  readonly audience: PostAudience;
  readonly tierIds: readonly string[];
  readonly single: boolean;
  readonly priceTemplateId: string | null;
}

/** Saved prices for posts sold on their own (V-6). */
export interface PriceTemplate {
  readonly id: string;
  readonly name: string;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePrice[];
}

export interface PostFanMedia {
  readonly id: string;
  readonly purpose: PostMediaPurpose;
  readonly fileName: string;
  readonly byteSize: number;
  readonly contentType: string;
  readonly width: number | null;
  readonly height: number | null;
  /** The stored versions, for /v1/creators/:creatorId/media/:mediaId/files/:variant. */
  readonly variants: readonly string[];
  /** F-43: the picture's text alternative; null makes it decoration. */
  readonly description: string | null;
}

/** A locked upload as the glass shows it; null fields are hidden. */
export interface LockedPreview {
  readonly purpose: PostMediaPurpose;
  /** A locked picture, blurred beyond recognition. */
  readonly picture: {
    readonly id: string;
    readonly variant: string;
    readonly width: number | null;
    readonly height: number | null;
  } | null;
  readonly durationMs: number | null;
  readonly file: {
    readonly fileName: string;
    readonly contentType: string;
    readonly byteSize: number;
  } | null;
}

/** How a closed post opens. */
export interface PostUnlock {
  /** The cheapest monthly price per currency of the tiers that open it. */
  readonly tierPrices: readonly Price[];
  /** Following for free opens it. */
  readonly followers: boolean;
  readonly single: {
    readonly priceKind: PriceKind;
    readonly prices: readonly (Price & { readonly suggestedAmount: number | null })[];
  } | null;
  readonly later: { readonly audience: LaterAudience; readonly from: string } | null;
  /** Still in early access (V-10): opens to whom it is for at this ISO time. */
  readonly early: { readonly until: string } | null;
}

export interface PostFanView {
  readonly id: string;
  readonly kind: PostKind;
  /** Null when the glass hides it. */
  readonly title: string | null;
  /** Null when the glass hides it. */
  readonly publishedAt: string | null;
  readonly audience: PostAudience;
  readonly tierIds: readonly string[];
  readonly single: boolean;
  /** Whether this viewer may read all of it. */
  readonly open: boolean;
  /** Everyone may read it without signing in (M-11). */
  readonly free: boolean;
  /** How the glass looks for a closed post; null when open. */
  readonly glass: {
    readonly visibility: 'glass' | 'title';
    readonly strength: number;
    readonly text: string;
  } | null;
  /** The free part; the locked part only when open. */
  readonly body: { readonly free: string; readonly locked: string | null };
  /** Characters behind the glass when closed. */
  readonly lockedLength: number;
  readonly media: readonly PostFanMedia[];
  /** Uploads behind the glass; null when the glass hides their number. */
  readonly lockedMedia: number | null;
  /** The locked uploads in their order, as far as the glass shows them. */
  readonly lockedPreviews: readonly LockedPreview[];
  readonly poll: {
    readonly options: readonly {
      readonly id: string;
      readonly label: string;
      readonly votes: number | null;
    }[];
    readonly votes: number | null;
    readonly myVote: string | null;
  } | null;
  readonly linkUrl: string | null;
  /** Keywords, where the title is shown. */
  readonly tags: readonly string[];
  /** Held at the top of «Beiträge» by the creator (F-46). */
  readonly pinned: boolean;
  /** How many comments it has; null when the glass hides the number. */
  readonly comments: number | null;
  /** One heart per person; only for who may read the post. */
  readonly hearts: { readonly count: number; readonly mine: boolean } | null;
  /** Its place in a series; null when in none. */
  readonly series: PostSeriesView | null;
  /** Null when open. */
  readonly unlock: PostUnlock | null;
}

export interface FanPostsView {
  readonly posts: readonly PostFanView[];
  readonly next: string | null;
}

/** Live for everyone, or a draft only its team sees (S-1). */
export type PageStatus = 'draft' | 'live';

/** Title and description for search engines; empty means the page's own. */
export interface PageSeo {
  readonly title: string;
  readonly description: string;
}

export interface ChecklistItemView {
  readonly id: ChecklistItemId;
  /** Publishing waits for it (MB-8). */
  readonly required: boolean;
  readonly done: boolean;
  /** Shown with «Kommt später»: what it leads to is not built yet. */
  readonly later: boolean;
}

/** The way to the page going live (apps/api/src/launch.ts). */
export interface LaunchView {
  readonly status: PageStatus;
  readonly publishedAt: string | null;
  readonly items: readonly ChecklistItemView[];
  /** Required items still open, in order: publishing waits for them. */
  readonly missing: readonly ChecklistItemId[];
  readonly progress: { readonly done: number; readonly total: number };
  /** Under 18: the person asked for consent. */
  readonly guardian: {
    readonly name: string;
    readonly email: string;
    readonly status: 'requested' | 'given' | 'revoked';
    readonly revokedAt: string | null;
  } | null;
  /**
   * The page runs out (section 20a): live for its members only until the
   * last membership ends. Null when it does not.
   */
  readonly closure: ClosureView | null;
  /** The month so far, once the page is live (MB-9); null before. */
  readonly figures: {
    readonly revenueMonth: ConvertedView;
    readonly newMembers: number;
  } | null;
  /** What goes live, for the dialog «Seite veröffentlichen?». */
  readonly offer: {
    readonly livePosts: number;
    readonly draftPosts: number;
    readonly tiers: number;
    readonly products: number;
    readonly tips: boolean;
  };
}

/** What the head of the page counts, and the tier marked «Beliebt» (F-91). */
export interface PageFigures {
  /** Members with a tier in force; null when the creator hides the number. */
  readonly memberCount: number | null;
  readonly postCount: number;
  readonly popularTierId: string | null;
}

export interface PageEditorView {
  readonly creatorId: string;
  readonly address: string;
  readonly status: PageStatus;
  readonly publishedAt: string | null;
  readonly seo: PageSeo;
  readonly launch: LaunchView;
  readonly name: string;
  readonly tagline: string;
  readonly about: string;
  readonly accentColor: string;
  /** The look of the page (F-38): «Klar» or «Elegant», light, dark or as the device. */
  readonly font: PageFont;
  readonly mode: PageMode;
  readonly avatar: MediaRef | null;
  readonly cover: MediaRef | null;
  /** Stands in place of the name in the head of the page (F-38). */
  readonly logo: MediaRef | null;
  readonly types: readonly CreatorType[];
  /** The sections on the page, in their order, hidden ones included. */
  readonly sections: readonly PageSection[];
  /** Sections on the page that fans do not see (F-91): content and area stay. */
  readonly hiddenSections: readonly PageSection[];
  /** The main currency: prices are typed in it, the others are suggested. */
  readonly currency: string;
  /** With the running paid memberships of each: deleting one with members ends them (F-63). */
  readonly tiers: readonly TierEditorView[];
  /**
   * Paid tiers deleted while memberships of them ran (F-63): off the page
   * until the last of those ends; «Stufe behalten» brings one back.
   */
  readonly closingTiers: readonly ClosingTierView[];
  readonly products: readonly ProductEditView[];
  /** The newest posts, drafts included; more with GET .../posts?cursor. */
  readonly posts: PostPageView;
  /** The frosted glass of the page, for posts without their own. */
  readonly glass: GlassSettings;
  /** Collections of posts, the newest first. */
  readonly collections: readonly CollectionEditView[];
  readonly postDefaults: PostDefaults;
  readonly priceTemplates: readonly PriceTemplate[];
  readonly tips: TipsView;
  /** The questions of the FAQ in their order (F-05), also while it is hidden. */
  readonly faq: readonly FaqEntry[];
  readonly rates: RatesView;
  /** The plan (F-12); in stage 1 only an admin sets it. */
  readonly plan: CreatorPlan;
  /** «Betrieben mit Aera» as the creator chose it; only Pro hides it (S-7, F-12). */
  readonly madeWith: boolean;
  /** The number of members in the head of the page; the creator can hide it (F-91 point 1). */
  readonly showMemberCount: boolean;
  /** The figures of the head and «Beliebt», as fans see them (F-91). */
  readonly figures: PageFigures;
  /** How the page shows in the discovery feed (F-02, F-29). */
  readonly discovery: {
    /** Listed once live; false: the creator opted out. */
    readonly listed: boolean;
    /** The place on the card of the feed; empty for none. */
    readonly city: string;
  };
  readonly settings: {
    readonly domain: string;
    readonly pictureMaxBytes: number;
    readonly fileMaxBytes: number;
    /** The currencies the platform takes, the first is the default. */
    readonly currencies: readonly string[];
  };
}

export interface TierFanView {
  readonly id: string;
  readonly kind: TierKind;
  readonly name: string;
  readonly benefits: readonly string[];
  readonly prices: readonly (Price & { readonly interval: Interval })[];
}

/** A tier on the page with its free seats (E-1). */
export interface TierSeatView extends TierFanView {
  /** Null for a tier without a limit; 0 is «Ausgebucht». */
  readonly seatsLeft: number | null;
}

/** The viewer's running membership on a page: its tier says «Du bist Mitglied». */
export interface ViewerMembership {
  readonly id: string;
  readonly tierId: string;
  readonly interval: Interval;
  readonly status: 'active' | 'past_due' | 'paused';
  /** When a cancelled membership ends. */
  readonly cancelAt: string | null;
}

export interface ProductFanView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly kind: ProductKind;
  readonly priceKind: PriceKind;
  readonly prices: readonly (Price & { readonly suggestedAmount: number | null })[];
  /** Checked files only. */
  readonly files: readonly { readonly fileName: string; readonly byteSize: number }[];
  /** The checked picture on its card (F-91, Bild 3); the access check opens it as the card. */
  readonly imageId: string | null;
  /** False once a limited product is sold out. */
  readonly buyable: boolean;
}

/** A question of the FAQ with its answer (F-05). */
export interface FaqEntry {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

export type FanSection =
  | { readonly kind: 'about'; readonly text: string }
  | {
      readonly kind: 'membership';
      readonly tiers: readonly TierSeatView[];
      /** The viewer's running membership here; null for anyone else and in «Ansehen als». */
      readonly membership: ViewerMembership | null;
      /** The signed-in viewer can join with their TWINT mandate (criterion 3). */
      readonly twintMandate: boolean;
      /** The signed-in viewer follows the page: its free tier (F-41). */
      readonly following: boolean;
      /** The tier with the most new members lately: «Beliebt» (F-91 point 2). */
      readonly popularTierId: string | null;
    }
  | ({
      readonly kind: 'posts';
      /** Collections to narrow the posts to. */
      readonly collections: readonly CollectionFanView[];
    } & FanPostsView)
  | { readonly kind: 'shop'; readonly products: readonly ProductFanView[] }
  | {
      readonly kind: 'tips';
      /** In the main currency; the same numbers hold in every other one (F-40). */
      readonly amounts: readonly number[];
      readonly currency: string;
      /** The currencies a fan may tip in, the main one first. */
      readonly currencies: readonly string[];
      /** The longest message a fan may send along with a tip. */
      readonly messageMaxLength: number;
    }
  | { readonly kind: 'faq'; readonly entries: readonly FaqEntry[] }
  /** The forum (F-94): its topics load in the browser, as the viewer may read them. */
  | { readonly kind: 'forum'; readonly forums: number }
  /** The channels (F-98): their messages load in the browser, as the viewer may read them. */
  | { readonly kind: 'channels'; readonly channels: number };

export interface PublicPageView {
  readonly creatorId: string;
  readonly address: string;
  readonly status: PageStatus;
  readonly publishedAt: string | null;
  readonly seo: PageSeo;
  readonly name: string;
  readonly tagline: string;
  readonly accentColor: string;
  readonly font: PageFont;
  readonly mode: PageMode;
  /** Only pictures that passed the check. */
  readonly avatar: { readonly id: string } | null;
  readonly cover: { readonly id: string } | null;
  readonly logo: { readonly id: string } | null;
  readonly types: readonly CreatorType[];
  /** The creator's main currency; fans may switch to another one with prices. */
  readonly currency: string;
  /**
   * The page runs out (section 20a): only members and the team see it, and
   * nobody joins, buys or tips any more until it goes offline.
   */
  readonly closing: boolean;
  /** «Betrieben mit Aera» in the foot (S-7); false only when a Pro creator hid it (F-12). */
  readonly madeWith: boolean;
  /** The members and posts in the head (F-91); null where the page shows none. */
  readonly memberCount: number | null;
  readonly postCount: number | null;
  readonly sections: readonly FanSection[];
}

/** The plans of a creator (F-12). */
export type CreatorPlan = 'standard' | 'pro';

/** Whether the page shows «Betrieben mit Aera»: always, unless a Pro creator hid it. */
export function madeWithShown(plan: CreatorPlan, chosen: boolean): boolean {
  return plan !== 'pro' || chosen;
}

/** Where the creator works on the page. */
export const MY_AREA_PATH = '/mein-bereich';

/** The creator's colour and the text colour that reads on it. */
export function accentStyle(color: string): CSSProperties {
  return { '--accent': color, '--on-accent': readableOn(color) } as CSSProperties;
}

/** The address of a page as people type it: <address>.<domain>. */
export function pageHost(address: string, domain: string): string {
  return `${address}.${domain}`;
}

/** The id of a section on the page; the tabs and the calls jump there. */
export function sectionAnchor(section: PageSection): string {
  return `sec-${section}`;
}

/**
 * Sections that can still be added, in their default order: those a creator
 * can add first, then those of a later stage («Kommt später»).
 */
export function absentSections(shown: readonly PageSection[]): PageSection[] {
  const absent = PAGE_SECTIONS.filter(
    (section) => section !== FIXED_SECTION && !shown.includes(section),
  );
  return [...absent.filter(isSectionOpen), ...absent.filter((section) => !isSectionOpen(section))];
}

/** Sections that also appear as a tab of the page. */
export function tabsOf(shown: readonly PageSection[]): PageSection[] {
  return shown.filter((section) => TAB_SECTIONS.has(section));
}

export interface Call {
  readonly section: 'membership' | 'tips';
  /** Only the first call is set in the page's colour. */
  readonly main: boolean;
}

/**
 * The buttons below the name (template: renderHead): «Mitglied werden» once
 * there is a tier, «Trinkgeld geben» with tips; the first one is the main one.
 */
export function callsOf(options: { membership: boolean; tips: boolean }): Call[] {
  const calls: Call[] = [];
  if (options.membership) calls.push({ section: 'membership', main: true });
  if (options.tips) calls.push({ section: 'tips', main: calls.length === 0 });
  return calls;
}

/**
 * Members and posts in the head of the editor (image 1 of 17.12.2026), as
 * fans see them: a number shows with its section, and not while it is nought.
 */
export function headFigures(view: PageEditorView): {
  members: number | null;
  posts: number | null;
} {
  const shown = visibleSections(view);
  const of = (count: number | null, section: PageSection) =>
    count !== null && count > 0 && shown.includes(section) ? count : null;
  return {
    members: of(view.figures.memberCount, 'membership'),
    posts: of(view.figures.postCount, 'posts'),
  };
}

/** The sections on the page that fans see, in their order (F-91). */
export function visibleSections(page: PageEditorView): PageSection[] {
  return page.sections.filter((section) => !page.hiddenSections.includes(section));
}

export function editorCalls(page: PageEditorView): Call[] {
  const visible = visibleSections(page);
  return callsOf({
    membership: visible.includes('membership') && page.tiers.length > 0,
    tips: visible.includes('tips'),
  });
}

export function fanCalls(page: PublicPageView): Call[] {
  // A page that runs out takes nobody new (section 20a).
  if (page.closing) return [];
  return callsOf({
    membership: page.sections.some(
      (section) => section.kind === 'membership' && section.tiers.length > 0,
    ),
    tips: page.sections.some((section) => section.kind === 'tips'),
  });
}

/**
 * The sections fans see: while the page runs out (section 20a), the shop
 * and the tips go, as nothing can be bought or tipped any more.
 */
export function fanSectionsOf(page: PublicPageView): readonly FanSection[] {
  if (!page.closing) return page.sections;
  return page.sections.filter((section) => section.kind !== 'shop' && section.kind !== 'tips');
}

// ── Views of the page (F-91 point 3) ─────────────────────────────────

/** A product's place in the shop, for links from «Start» and the link page. */
export function productAnchor(productId: string): string {
  return `produkt-${productId}`;
}

/** «Start» or one tab of the page, each a view with an address of its own. */
export type PageView = 'start' | TabSection;

/** How many posts and products «Start» shows of its sections (images 2 and 3 of 17.12.2026). */
export const START_ITEMS = 3;

/** «Start», then a view for every tab the page shows. */
export function viewsOf(shown: readonly PageSection[]): PageView[] {
  return ['start', ...tabsOf(shown).filter(isTabSection)];
}

/** The address of a view below the page's own: «Start» at its root. */
export function viewPath(view: PageView): string {
  return view === 'start' ? '/' : `/${TAB_PATHS[view]}`;
}

/** The view at a path below the page; «Start» for its root, null for any other path. */
export function viewOfPath(pathname: string): PageView | null {
  const path = pathname.replace(/^\/+|\/+$/g, '');
  return path === '' ? 'start' : tabOfPath(path);
}

/**
 * The sections a view shows: «Start» all of them (posts and products in
 * short), a tab its own section only.
 */
export function sectionsInView<T extends { readonly kind: PageSection }>(
  view: PageView,
  sections: readonly T[],
): T[] {
  return view === 'start' ? [...sections] : sections.filter((section) => section.kind === view);
}

/** Sections that «Start» puts in the column on the right (image 2): «Über mich» and tips. */
const ASIDE_SECTIONS: ReadonlySet<PageSection> = new Set(['about', 'tips']);

/** «Start» in two columns: the offers and posts, and on the right «Über mich» and tips. */
export function startColumns<T extends { readonly kind: PageSection }>(
  sections: readonly T[],
): { main: T[]; aside: T[] } {
  return {
    main: sections.filter((section) => !ASIDE_SECTIONS.has(section.kind)),
    aside: sections.filter((section) => ASIDE_SECTIONS.has(section.kind)),
  };
}

/**
 * The view to show a section in: the current one where it stands there,
 * else its tab, else «Start».
 */
export function viewShowing(
  section: PageSection,
  current: PageView,
  views: readonly PageView[],
): PageView {
  if (current === 'start' || current === section) return current;
  return isTabSection(section) && views.includes(section) ? section : 'start';
}

/**
 * Links made before the tabs had views of their own (post e-mails, the
 * library, the link page) name a post or section with an anchor on the
 * page's root: the view that shows it now.
 */
export function viewOfAnchor(hash: string, views: readonly PageView[]): PageView | null {
  let view: PageView | null = null;
  if (/^#beitrag-[A-Za-z0-9_-]+$/.test(hash) || hash === `#${sectionAnchor('posts')}`) {
    view = 'posts';
  } else if (hash === `#${sectionAnchor('shop')}`) view = 'shop';
  return view !== null && views.includes(view) ? view : null;
}

/** Whether the visitor has a running membership on the page: «Du bist Mitglied». */
export function isMemberOf(page: PublicPageView): boolean {
  return page.sections.some(
    (section) => section.kind === 'membership' && section.membership !== null,
  );
}

/**
 * The viewer's running membership is of a tier no longer on the page: it was
 * deleted and runs out with the paid period (F-63).
 */
export function holdsDeletedTier(page: PublicPageView): boolean {
  return page.sections.some(
    (section) =>
      section.kind === 'membership' &&
      section.membership !== null &&
      !section.tiers.some((tier) => tier.id === section.membership?.tierId),
  );
}

/** Text in paragraphs: a blank line starts a new one, a line break stays one. */
export function paragraphsOf(text: string): string[][] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => part.split('\n'));
}

/** At most this many characters, counted as people see them (code points). */
export function clip(text: string, max: number): string {
  const characters = [...text];
  return characters.length <= max ? text : characters.slice(0, max).join('');
}

/** A one-line text as typed into the head: runs of white space become one space. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function lengthOf(text: string): number {
  return [...text].length;
}

/** The cover picture in both widths the worker makes (packages/media). */
export function coverSources(creatorId: string, mediaId: string): { src: string; srcSet: string } {
  const base = `/v1/creators/${creatorId}/media/${mediaId}/files`;
  return { src: `${base}/w900`, srcSet: `${base}/w900 900w, ${base}/w1800 1800w` };
}

export function avatarSource(creatorId: string, mediaId: string): string {
  return `/v1/creators/${creatorId}/media/${mediaId}/files/s400`;
}

/** The picture of a product in both widths the worker makes (packages/media, F-91). */
export function productPictureSources(
  creatorId: string,
  mediaId: string,
): { src: string; srcSet: string } {
  const base = `/v1/creators/${creatorId}/media/${mediaId}/files`;
  return { src: `${base}/w480`, srcSet: `${base}/w480 480w, ${base}/w960 960w` };
}

/** The logo in the width the worker makes (packages/media, F-38). */
export function logoSource(creatorId: string, mediaId: string): string {
  return `/v1/creators/${creatorId}/media/${mediaId}/files/w600`;
}

/** The look of a page as attributes of its sheet; the CSS reads them (F-38). */
export function lookAttributes(look: { font: PageFont; mode: PageMode }): {
  'data-font': PageFont;
  'data-mode': PageMode;
} {
  return { 'data-font': look.font, 'data-mode': look.mode };
}

/** A stored version of an upload; the API checks access and sends a signed link. */
export function mediaSource(creatorId: string, mediaId: string, variant: string): string {
  return `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`;
}
