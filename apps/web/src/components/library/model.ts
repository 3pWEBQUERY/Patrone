import { postPath, TAB_PATHS } from '@aera/domain';
import type { PostFanView } from '../page/model';
import type { Refunded } from './refunds';

/**
 * The fan area (PRD F-4, F-7; F-50) as the API describes it
 * (apps/api/src/routes/library.ts): the library, resuming audio and video,
 * and the export of a person's own data. Dates come as ISO strings.
 */

/** The library of the signed-in person. */
export const LIBRARY_PATH = '/bibliothek';
/** The export of their data. */
export const DATA_PATH = '/konto/daten';
/** Their memberships: pause, change, cancel, receipts (section 20, F-5). */
export const MEMBERSHIPS_PATH = '/konto/mitgliedschaften';

export interface MembershipView {
  readonly tierId: string;
  readonly tierName: string;
  readonly since: string;
  /** Null while it runs on; the end of a membership that was ended. */
  readonly until: string | null;
  /** The free tier, followed: «Nicht mehr folgen» ends it here (F-41). */
  readonly follow: boolean;
}

export interface PurchaseView {
  readonly id: string;
  readonly title: string;
  readonly since: string;
  /** The creator deleted it: off the page, kept here for its buyer (F-59). */
  readonly deleted: boolean;
}

/** A bought post the creator deleted, as its buyer reads it in the library (F-59). */
export interface BoughtPostView {
  readonly pageName: string;
  readonly pageHost: string;
  readonly post: PostFanView;
}

/** Where the library reads a bought post the creator deleted (F-59). */
export function boughtPostPath(creatorId: string, postId: string): string {
  return `/v1/me/library/creators/${encodeURIComponent(creatorId)}/posts/${encodeURIComponent(postId)}`;
}

/** The library's own page of such a post. */
export function boughtPostLink(creatorId: string, postId: string): string {
  return `/bibliothek/beitrag/${encodeURIComponent(creatorId)}/${encodeURIComponent(postId)}`;
}

/** A file of a bought product, for …/media/:mediaId/files/original; checked files only. */
export interface BoughtFileView {
  readonly mediaId: string;
  readonly fileName: string;
  readonly byteSize: number;
}

/** A bought product with the files its buyer downloads (E-2). */
export interface ProductPurchaseView extends PurchaseView {
  readonly files: readonly BoughtFileView[];
}

/**
 * An attachment the person bought in a conversation (D-3), downloaded
 * through …/media/:mediaId/files/original. Free ones stay in the
 * conversation (Konto › Postfach).
 */
export interface AttachmentPurchaseView {
  readonly id: string;
  readonly purpose: 'image' | 'video' | 'audio' | 'file';
  readonly fileName: string;
  readonly byteSize: number;
  readonly mediaId: string;
  readonly since: string;
}

export interface LibraryCreatorView {
  readonly creatorId: string;
  readonly pageName: string;
  /** The address of the page, e.g. mara.aera.ch. */
  readonly pageHost: string;
  readonly avatar: { readonly id: string } | null;
  readonly memberships: readonly MembershipView[];
  readonly posts: readonly PurchaseView[];
  readonly products: readonly ProductPurchaseView[];
  /** Bought attachments of the inbox, newest first. */
  readonly attachments: readonly AttachmentPurchaseView[];
}

export interface ResumeView {
  readonly creatorId: string;
  readonly pageName: string;
  readonly pageHost: string;
  readonly postId: string;
  readonly postTitle: string;
  readonly mediaId: string;
  readonly purpose: 'audio' | 'video';
  readonly fileName: string;
  readonly positionMs: number;
  readonly durationMs: number | null;
  /** Share heard, 0 to 1; null without a known length. */
  readonly progress: number | null;
  readonly updatedAt: string;
}

/** GET /v1/me/library. */
export interface LibraryView {
  readonly creators: readonly LibraryCreatorView[];
  readonly resume: readonly ResumeView[];
}

/** One paid order of the signed-in person (GET /v1/me/orders), with its refunds. */
export interface BoughtOrderView extends Refunded {
  readonly id: string;
  readonly creatorId: string;
  readonly pageName: string;
  readonly kind: 'post' | 'product' | 'tip' | 'message' | 'attachment';
  /**
   * Null for a tip, a paid message or an attachment, or where the buyer may
   * no longer see what they bought.
   */
  readonly title: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly paidAt: string;
  /** Set once the receipt is numbered; until then there is none to download. */
  readonly receiptNumber: string | null;
  readonly licenseKey: string | null;
}

/** GET /v1/me/orders: the newest first, page by page. */
export interface OrdersView {
  readonly orders: readonly BoughtOrderView[];
  /** Pass as `cursor` for the next purchases; null at the end. */
  readonly next: string | null;
}

export const ORDERS_API = '/v1/me/orders';

export function ordersPath(cursor: string | null): string {
  return cursor === null ? ORDERS_API : `${ORDERS_API}?cursor=${encodeURIComponent(cursor)}`;
}

/** The next page of purchases after the ones shown; one shown twice stays once. */
export function withMoreOrders(
  shown: readonly BoughtOrderView[],
  more: readonly BoughtOrderView[],
): readonly BoughtOrderView[] {
  const known = new Set(shown.map((order) => order.id));
  return [...shown, ...more.filter((order) => !known.has(order.id))];
}

/** GET …/media/:mediaId/position. */
export interface PositionView {
  readonly positionMs: number;
  /** Where playback starts: the saved spot, or the top once heard to the end. */
  readonly resumeAtMs: number;
  readonly durationMs: number | null;
  /** How often the player saves while it plays. */
  readonly saveEveryMs: number;
}

export type ExportStatus = 'queued' | 'running' | 'ready' | 'failed' | 'expired';

export interface ExportView {
  readonly id: string;
  readonly status: ExportStatus;
  readonly locale: 'de-CH' | 'en';
  readonly requestedAt: string;
  readonly finishedAt: string | null;
  /** Until when it can be downloaded; set once it is ready. */
  readonly expiresAt: string | null;
  readonly byteSize: number | null;
  /** Whether it can be downloaded now. */
  readonly available: boolean;
  /** The name of the archive once it is ready. */
  readonly fileName: string | null;
}

/** GET /v1/me/exports: the newest first. */
export interface ExportsView {
  readonly exports: readonly ExportView[];
  /** Days an archive can be downloaded. */
  readonly keepDays: number;
}

/** POST /v1/me/exports; 202 for a new export, 200 when one is under way. */
export const EXPORTS_API = '/v1/me/exports';

export function downloadPath(exportId: string): string {
  return `${EXPORTS_API}/${encodeURIComponent(exportId)}/download`;
}

export function positionPath(ids: {
  readonly creatorId: string;
  readonly postId: string;
  readonly mediaId: string;
}): string {
  const part = encodeURIComponent;
  return `/v1/creators/${part(ids.creatorId)}/posts/${part(ids.postId)}/media/${part(ids.mediaId)}/position`;
}

/** While an export is asked for or being written, no other can be asked for. */
export function pendingExport(exports: readonly ExportView[]): ExportView | null {
  return exports.find((entry) => entry.status === 'queued' || entry.status === 'running') ?? null;
}

/** How often «Daten» asks again while an export is being written. */
export const EXPORT_POLL_MS = 5_000;

/**
 * The spot to save, in whole milliseconds: where the player stands, never
 * past the length the API knows (a browser may count a little longer).
 */
export function spotOf(currentTimeSeconds: number, durationMs: number | null): number {
  const spot = Number.isFinite(currentTimeSeconds)
    ? Math.max(0, Math.floor(currentTimeSeconds * 1000))
    : 0;
  return durationMs === null ? spot : Math.min(spot, durationMs);
}

/** A spot or a length as a clock: 4:05, 1:02:03. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}

/** A share from 0 to 1 as a whole percentage for a progress bar. */
export function percentOf(progress: number): number {
  return Math.round(Math.min(1, Math.max(0, progress)) * 100);
}

/** A post on its page: in «Beiträge», at the post's anchor (F-91). */
export function postLink(pageUrl: string, postId: string): string {
  return new URL(postPath(postId), pageUrl).href;
}

/** The shop of a page (F-91): a view of its own. */
export function shopLink(pageUrl: string): string {
  return new URL(TAB_PATHS.shop, pageUrl).href;
}

/** The post a link names: #beitrag-<id>; null for any other anchor. */
export function linkedPostId(hash: string): string | null {
  const match = /^#beitrag-([A-Za-z0-9_-]+)$/.exec(hash);
  return match?.[1] ?? null;
}
