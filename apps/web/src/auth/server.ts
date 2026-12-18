import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { loadPlatformConfig } from '@aera/config';
import type { DeletionView } from '../components/account/deletion';
import {
  feedPath,
  RECOMMENDATION_API,
  type DiscoverFeed,
  type FeedQuery,
  type RecommendationView,
} from '../components/discover/model';
import {
  boughtPostPath,
  type BoughtPostView,
  type ExportsView,
  type LibraryView,
  type OrdersView,
} from '../components/library/model';
import type { MyMembershipsView } from '../components/memberships/model';
import type { NotificationChoicesView } from '../components/notifications/model';
import {
  inboxPaths,
  pageMessagePaths,
  type InboxTermsView,
  type MyInboxView,
  type PageSendersView,
} from '../components/inbox/model';
import type { OnboardingState } from '../components/onboarding/model';
import type { PageEditorView, PublicPageView } from '../components/page/model';
import {
  CONFIRM_PATH,
  SECURITY_PATH,
  SIGN_IN_PATH,
  type Factors,
  type Providers,
  type Session,
  type SessionList,
  type SignedInSession,
} from './session';

let apiOrigin: string | undefined;

/** Asks the API on the server side, with the cookies of the browser's request. */
async function askApi(path: string): Promise<Response> {
  apiOrigin ??= loadPlatformConfig().apiOrigin;
  const cookie = (await cookies()).toString();
  return fetch(new URL(path, apiOrigin), {
    headers: cookie === '' ? {} : { cookie },
    cache: 'no-store',
  });
}

async function fromApi<T>(path: string): Promise<T> {
  const response = await askApi(path);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
}

export function getSession(): Promise<Session> {
  return fromApi<Session>('/v1/auth/session');
}

export function getProviders(): Promise<Providers> {
  return fromApi<Providers>('/v1/auth/providers');
}

export function getFactors(): Promise<Factors> {
  return fromApi<Factors>('/v1/auth/factors');
}

export function getSessions(): Promise<SessionList> {
  return fromApi<SessionList>('/v1/auth/sessions');
}

/** Which e-mails the signed-in fan gets from each creator (GET /v1/me/notifications). */
export function getNotificationChoices(): Promise<NotificationChoicesView> {
  return fromApi<NotificationChoicesView>('/v1/me/notifications');
}

/** What the signed-in person holds and can resume (GET /v1/me/library). */
export function getLibrary(): Promise<LibraryView> {
  return fromApi<LibraryView>('/v1/me/library');
}

/** A bought post the creator deleted, as its buyer reads it (F-59); null when it is not theirs. */
export async function getBoughtPost(
  creatorId: string,
  postId: string,
): Promise<BoughtPostView | null> {
  const path = boughtPostPath(creatorId, postId);
  const response = await askApi(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as BoughtPostView;
}

/** The first page of what the signed-in person paid for (GET /v1/me/orders). */
export function getOrders(): Promise<OrdersView> {
  return fromApi<OrdersView>('/v1/me/orders');
}

/** The first page of the signed-in fan's conversations with pages (GET /v1/me/inbox). */
export function getMyInbox(): Promise<MyInboxView> {
  return fromApi<MyInboxView>(inboxPaths.mine());
}

/** The pages that sent the signed-in fan broadcasts or posts (GET /v1/me/page-messages). */
export function getMyPageMessages(): Promise<PageSendersView> {
  return fromApi<PageSendersView>(pageMessagePaths.senders);
}

/** The signed-in person's memberships at all creators (GET /v1/me/subscriptions). */
export function getMemberships(): Promise<MyMembershipsView> {
  return fromApi<MyMembershipsView>('/v1/me/subscriptions');
}

/** The exports of the signed-in person's data (GET /v1/me/exports). */
export function getExports(): Promise<ExportsView> {
  return fromApi<ExportsView>('/v1/me/exports');
}

/** What deleting the signed-in account does and what stops it (GET /v1/me/deletion). */
export function getDeletion(): Promise<DeletionView> {
  return fromApi<DeletionView>('/v1/me/deletion');
}

/** The name the signed-in person comments under (F-46); null until chosen. */
export function getProfile(): Promise<{ displayName: string | null }> {
  return fromApi<{ displayName: string | null }>('/v1/me/profile');
}

/** Whether the personal recommendation of the feed is on (F-08, F-29). */
export function getRecommendation(): Promise<RecommendationView> {
  return fromApi<RecommendationView>(RECOMMENDATION_API);
}

/** Where the onboarding of the signed-in person stands (GET /v1/onboarding). */
export function getOnboarding(): Promise<OnboardingState> {
  return fromApi<OnboardingState>('/v1/onboarding');
}

/** The page as its team edits it in «Mein Bereich». */
export function getPageEditor(creatorId: string): Promise<PageEditorView> {
  return fromApi<PageEditorView>(`/v1/creators/${encodeURIComponent(creatorId)}/page`);
}

/**
 * The page at an address as the person asking may see it; null where the
 * API has none for them (no such page, or a draft of someone else's).
 */
export async function getPublicPage(address: string): Promise<PublicPageView | null> {
  const path = `/v1/pages/${encodeURIComponent(address)}`;
  const response = await askApi(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as PublicPageView;
}

/**
 * What writing to a page costs the person asking (section 24): the one
 * access check answers. Null when the API does not answer; then the page
 * offers no writing rather than failing.
 */
export async function getInboxTerms(creatorId: string): Promise<InboxTermsView | null> {
  const response = await askApi(inboxPaths.terms(creatorId));
  return response.ok ? ((await response.json()) as InboxTermsView) : null;
}

/**
 * The first part of the discovery feed for the person asking (GET
 * /v1/discover); null when the API does not answer, then the page asks again
 * from the browser instead of failing.
 */
export async function getDiscoverFeed(
  query: FeedQuery,
  limit: number,
): Promise<DiscoverFeed | null> {
  try {
    const response = await askApi(feedPath(query, 0, limit));
    if (!response.ok) return null;
    return (await response.json()) as DiscoverFeed;
  } catch {
    return null;
  }
}

/** A system message of the platform (GET /v1/system-messages). */
export interface SystemMessage {
  readonly id: string;
  readonly textDe: string;
  readonly textEn: string;
  readonly endsAt: string | null;
}

/** The band must never hold a page up: a slow or failing API shows none. */
const SYSTEM_MESSAGES_TIMEOUT_MS = 1500;

/**
 * The system messages shown now (A-9), the same for everyone: asked without
 * the visitor's cookies, at every render: an ended message is gone at once.
 */
export async function getSystemMessages(): Promise<readonly SystemMessage[]> {
  apiOrigin ??= loadPlatformConfig().apiOrigin;
  try {
    const response = await fetch(new URL('/v1/system-messages', apiOrigin), {
      cache: 'no-store',
      signal: AbortSignal.timeout(SYSTEM_MESSAGES_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { messages?: SystemMessage[] };
    return body.messages ?? [];
  } catch {
    return [];
  }
}

/**
 * The session of a page behind the sign-in. Without one the browser goes to
 * the sign-in page; with a second factor still to enter, to its confirmation;
 * staff without a factor, to the security page that sets one up (F-07), the
 * one page the API answers for them.
 */
export async function requireSession(
  options: { allowPending?: boolean; allowFactorSetup?: boolean } = {},
): Promise<SignedInSession> {
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  if (session.session.secondFactor === 'pending' && options.allowPending !== true) {
    redirect(CONFIRM_PATH);
  }
  if (session.session.secondFactor === 'setup_required' && options.allowFactorSetup !== true) {
    redirect(SECURITY_PATH);
  }
  return session;
}
