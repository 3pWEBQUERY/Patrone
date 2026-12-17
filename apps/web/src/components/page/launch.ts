import type { ChecklistItemId } from '@aera/domain';
import { pageUrl } from './host';
import type { ChecklistItemView, LaunchView, PageEditorView } from './model';

/**
 * The way to the page going live in «Mein Bereich» (MB-5 to MB-9): which
 * texts each item of the checklist shows, what goes live, and how every
 * answer of the API brings the checklist up to date. The rules are the
 * server's (apps/api/src/launch.ts); here they are only shown.
 */

function isEditor(value: unknown): value is PageEditorView {
  return typeof value === 'object' && value !== null && 'launch' in value && 'creatorId' in value;
}

/**
 * The editor's view in an answer of the API, whichever shape it has: the
 * view itself, or `{ id, page }` and `{ page, demotedPosts }`.
 */
export function editorIn(data: unknown): PageEditorView | null {
  if (isEditor(data)) return data;
  if (typeof data === 'object' && data !== null && 'page' in data && isEditor(data.page)) {
    return data.page;
  }
  return null;
}

/** Takes over what the server says about going live; everything else stays. */
export function withLaunch(current: PageEditorView, server: PageEditorView): PageEditorView {
  return {
    ...current,
    status: server.status,
    publishedAt: server.publishedAt,
    launch: server.launch,
    // The figures of the head change with posts and members, as the checklist does.
    figures: server.figures,
  };
}

/** Keys under `page.launch.tasks`: the item's text … */
export type TaskText =
  | 'setup'
  | 'look'
  | 'lookDone'
  | 'consent'
  | 'consentNobody'
  | 'payout'
  | 'post'
  | 'tiers'
  | 'patreon'
  | 'channel';
/** … and its second line. */
export type TaskSub =
  | 'lookSub'
  | 'consentSub'
  | 'consentRevokedSub'
  | 'consentAgainSub'
  | 'payoutSub'
  | 'payoutSubPaid'
  | 'payoutSubMinor'
  | 'tiersSubBenefits'
  | 'tiersSubFirst'
  | 'patreonSub'
  | 'channelSub';

/** The texts an item is shown with. */
export interface TaskCopy {
  readonly text: TaskText;
  /** `null` without a second line; `'address'` stands for the page's address. */
  readonly sub: TaskSub | 'address' | null;
}

/** Which texts the item shows, as in the template's tasks(). */
export function taskCopy(item: ChecklistItemView, launch: LaunchView): TaskCopy {
  const open = (sub: TaskSub) => (item.done ? null : sub);
  switch (item.id) {
    case 'setup':
      return { text: 'setup', sub: 'address' };
    case 'look':
      return item.done ? { text: 'lookDone', sub: null } : { text: 'look', sub: 'lookSub' };
    case 'consent': {
      const guardian = launch.guardian;
      if (guardian === null) return { text: 'consentNobody', sub: open('consentAgainSub') };
      return {
        text: 'consent',
        sub: open(guardian.status === 'revoked' ? 'consentRevokedSub' : 'consentSub'),
      };
    }
    case 'payout': {
      // Under 18 it runs through the person with parental responsibility (F-09).
      const minor = launch.items.some((entry) => entry.id === 'consent');
      const sub = minor ? 'payoutSubMinor' : item.required ? 'payoutSubPaid' : 'payoutSub';
      return { text: 'payout', sub: open(sub) };
    }
    case 'post':
      return { text: 'post', sub: null };
    case 'tiers':
      return {
        text: 'tiers',
        sub: open(launch.offer.tiers > 0 ? 'tiersSubBenefits' : 'tiersSubFirst'),
      };
    case 'patreon':
      return { text: 'patreon', sub: open('patreonSub') };
    case 'channel':
      return { text: 'channel', sub: 'channelSub' };
  }
}

/**
 * Items that lead somewhere from the checklist. Payouts wait while the
 * platform has no payment provider; the move from Patreon and linked
 * channels come with later sections. Until then they are `later` and lead
 * nowhere.
 */
export type TaskAction = 'look' | 'post' | 'tiers' | 'consent' | 'payout';
const ACTIONS: ReadonlySet<ChecklistItemId> = new Set<TaskAction>([
  'look',
  'post',
  'tiers',
  'consent',
  'payout',
]);

/** What an open item leads to; `null` when it leads nowhere yet. */
export function actionOf(item: ChecklistItemView): TaskAction | null {
  if (item.done || item.later || !ACTIONS.has(item.id)) return null;
  return item.id as TaskAction;
}

/** Items still to do, without those that come later (the overview's list). */
export function openTasks(launch: LaunchView): ChecklistItemView[] {
  return launch.items.filter((item) => !item.later && !item.done);
}

/** Whether every required item is done, so the page can go live. */
export function readyToLaunch(launch: LaunchView): boolean {
  return launch.missing.length === 0;
}

/** The share of done items for the meter, between 0 and 1. */
export function progressShare(launch: LaunchView): number {
  const { done, total } = launch.progress;
  return total === 0 ? 0 : Math.min(1, done / total);
}

/**
 * The link to the page, as «Link kopieren» copies it: with the scheme and
 * port of the platform the creator works on, without a trailing slash.
 */
export function pageLink(address: string, domain: string, webOrigin: string): string {
  return pageUrl(address, { domain, webOrigin }).replace(/\/$/, '');
}

/**
 * What the studio adds to «Als Nächstes» beside the page once it is live
 * (image 1 of 17.12.2026): failed payments, paid messages to answer and
 * the next scheduled post, from the studio's overview.
 */
export interface StudioNext {
  readonly recoveries: number;
  readonly inbox: number;
  readonly scheduled: { readonly postId: string; readonly title: string } | null;
}

export function studioNext(overview: {
  readonly recoveries: readonly unknown[];
  readonly inbox: { readonly open: number };
  readonly upcoming: readonly { readonly postId: string; readonly title: string }[];
}): StudioNext {
  const first = overview.upcoming[0];
  return {
    recoveries: overview.recoveries.length,
    inbox: Math.max(0, overview.inbox.open),
    scheduled: first === undefined ? null : { postId: first.postId, title: first.title },
  };
}

/**
 * «Offene Aufgaben»: the checklist's open items, each failed payment and
 * the paid messages as one task, as on the studio's «Start». A scheduled
 * post is news, not a task.
 */
export function openTaskCount(launch: LaunchView, next: StudioNext | null): number {
  const pending = openTasks(launch).length;
  if (next === null) return pending;
  return pending + next.recoveries + (next.inbox > 0 ? 1 : 0);
}
