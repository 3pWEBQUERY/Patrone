import { describe, expect, it } from 'vitest';
import {
  actionOf,
  editorIn,
  openTaskCount,
  openTasks,
  pageLink,
  progressShare,
  readyToLaunch,
  studioNext,
  taskCopy,
  withLaunch,
} from './launch';
import type { ChecklistItemView, LaunchView, PageEditorView } from './model';

const item = (
  id: ChecklistItemView['id'],
  done: boolean,
  extra: Partial<ChecklistItemView> = {},
): ChecklistItemView => ({ id, required: false, done, later: false, ...extra });

const launch = (change: Partial<LaunchView> = {}): LaunchView => ({
  status: 'draft',
  publishedAt: null,
  items: [item('setup', true), item('look', false), item('post', false, { required: true })],
  missing: ['post'],
  progress: { done: 1, total: 3 },
  guardian: null,
  closure: null,
  figures: null,
  offer: { livePosts: 0, draftPosts: 2, tiers: 1, products: 0, tips: true },
  ...change,
});

const editor = (change: Partial<PageEditorView> = {}) =>
  ({
    creatorId: 'c1',
    address: 'mira',
    status: 'draft',
    publishedAt: null,
    name: 'Mira',
    launch: launch(),
    ...change,
  }) as PageEditorView;

describe('answers of the API', () => {
  it('finds the editor view in every shape', () => {
    const view = editor();
    expect(editorIn(view)).toBe(view);
    expect(editorIn({ id: 'p1', page: view })).toBe(view);
    expect(editorIn({ page: view, demotedPosts: 2 })).toBe(view);
  });

  it('ignores answers without one', () => {
    expect(editorIn(null)).toBeNull();
    expect(editorIn(undefined)).toBeNull();
    expect(editorIn('ok')).toBeNull();
    expect(editorIn({ id: 'p1' })).toBeNull();
    expect(editorIn({ page: { name: 'Mira' } })).toBeNull();
    expect(editorIn({ tips: [] })).toBeNull();
  });

  it('takes over only what concerns going live', () => {
    const current = editor({ name: 'Mira typing' });
    const live = launch({ status: 'live', publishedAt: '2026-12-11T09:00:00.000Z' });
    const server = editor({
      name: 'Mira',
      status: 'live',
      publishedAt: '2026-12-11T09:00:00.000Z',
      launch: live,
    });
    const next = withLaunch(current, server);
    expect(next.name).toBe('Mira typing');
    expect(next.status).toBe('live');
    expect(next.publishedAt).toBe('2026-12-11T09:00:00.000Z');
    expect(next.launch).toBe(live);
  });
});

describe('texts of the checklist', () => {
  it('follows the template for the page and its look', () => {
    const state = launch();
    expect(taskCopy(item('setup', true), state)).toEqual({ text: 'setup', sub: 'address' });
    expect(taskCopy(item('look', false), state)).toEqual({ text: 'look', sub: 'lookSub' });
    expect(taskCopy(item('look', true), state)).toEqual({ text: 'lookDone', sub: null });
    expect(taskCopy(item('post', false), state)).toEqual({ text: 'post', sub: null });
  });

  it('names the person who consents and what happened to the request', () => {
    const guardian = (status: 'requested' | 'given' | 'revoked') =>
      launch({
        guardian: {
          name: 'Eva',
          email: 'eva@example.test',
          status,
          revokedAt: status === 'revoked' ? '2026-12-10T10:00:00.000Z' : null,
        },
      });
    const consent = item('consent', false, { required: true });
    expect(taskCopy(consent, guardian('requested'))).toEqual({
      text: 'consent',
      sub: 'consentSub',
    });
    expect(taskCopy(consent, guardian('revoked'))).toEqual({
      text: 'consent',
      sub: 'consentRevokedSub',
    });
    expect(taskCopy({ ...consent, done: true }, guardian('given'))).toEqual({
      text: 'consent',
      sub: null,
    });
    // The request could not be sent: nobody is named yet.
    expect(taskCopy(consent, launch())).toEqual({ text: 'consentNobody', sub: 'consentAgainSub' });
  });

  it('says why payouts are needed', () => {
    const adult = launch();
    expect(taskCopy(item('payout', false, { later: true }), adult).sub).toBe('payoutSub');
    expect(taskCopy(item('payout', false, { required: true, later: true }), adult).sub).toBe(
      'payoutSubPaid',
    );
    const minor = launch({ items: [item('consent', false, { required: true })] });
    expect(taskCopy(item('payout', false, { required: true }), minor).sub).toBe('payoutSubMinor');
    expect(taskCopy(item('payout', true, { required: true }), adult).sub).toBeNull();
  });

  it('asks for a first tier or for benefits', () => {
    expect(taskCopy(item('tiers', false), launch()).sub).toBe('tiersSubBenefits');
    const none = launch({ offer: { ...launch().offer, tiers: 0 } });
    expect(taskCopy(item('tiers', false), none).sub).toBe('tiersSubFirst');
    expect(taskCopy(item('tiers', true), launch()).sub).toBeNull();
  });

  it('keeps the second line of what comes later', () => {
    const later = { later: true };
    expect(taskCopy(item('patreon', false, later), launch())).toEqual({
      text: 'patreon',
      sub: 'patreonSub',
    });
    expect(taskCopy(item('channel', false, later), launch())).toEqual({
      text: 'channel',
      sub: 'channelSub',
    });
  });
});

describe('where an item leads', () => {
  it('leads from open items that are built', () => {
    expect(actionOf(item('look', false))).toBe('look');
    expect(actionOf(item('post', false))).toBe('post');
    expect(actionOf(item('tiers', false))).toBe('tiers');
    expect(actionOf(item('consent', false))).toBe('consent');
    expect(actionOf(item('payout', false, { required: true }))).toBe('payout');
  });

  it('leads nowhere from done items and what comes later', () => {
    expect(actionOf(item('look', true))).toBeNull();
    expect(actionOf(item('setup', true))).toBeNull();
    expect(actionOf(item('payout', true))).toBeNull();
    expect(actionOf(item('payout', false, { later: true }))).toBeNull();
    expect(actionOf(item('patreon', false, { later: true }))).toBeNull();
    expect(actionOf(item('channel', false, { later: true }))).toBeNull();
  });
});

describe('state of the launch', () => {
  it('lists what is still open, without what comes later', () => {
    const state = launch({
      items: [
        item('setup', true),
        item('look', false),
        item('payout', false, { later: true }),
        item('tiers', false),
      ],
    });
    expect(openTasks(state).map((entry) => entry.id)).toEqual(['look', 'tiers']);
  });

  it('is ready once nothing required is missing', () => {
    expect(readyToLaunch(launch())).toBe(false);
    expect(readyToLaunch(launch({ missing: [] }))).toBe(true);
  });

  it('fills the meter by the share of done items', () => {
    expect(progressShare(launch())).toBeCloseTo(1 / 3);
    expect(progressShare(launch({ progress: { done: 0, total: 0 } }))).toBe(0);
    expect(progressShare(launch({ progress: { done: 4, total: 4 } }))).toBe(1);
  });

  it("copies the link with the platform's scheme and port", () => {
    expect(pageLink('mira', 'aera.ch', 'https://aera.ch')).toBe('https://mira.aera.ch');
    expect(pageLink('mira', 'aera.localhost', 'http://localhost:3000')).toBe(
      'http://mira.aera.localhost:3000',
    );
  });
});

describe('«Als Nächstes» beside the live page (F-91)', () => {
  const overview = {
    recoveries: [{ id: 'r1' }, { id: 'r2' }],
    inbox: { open: 3, nextDeadline: null },
    upcoming: [
      { postId: 'p1', title: 'Studio-Tagebuch 12', publishAt: '2026-12-20T10:00:00Z' },
      { postId: 'p2', title: 'Später', publishAt: '2026-12-24T10:00:00Z' },
    ],
  };

  it('takes the failed payments, the paid messages and the soonest scheduled post', () => {
    expect(studioNext(overview)).toEqual({
      recoveries: 2,
      inbox: 3,
      scheduled: { postId: 'p1', title: 'Studio-Tagebuch 12' },
    });
  });

  it('has nothing scheduled without upcoming posts', () => {
    expect(studioNext({ ...overview, upcoming: [] }).scheduled).toBeNull();
  });

  it('counts the open items, each failed payment and the messages as one task', () => {
    const live = launch({ status: 'live' });
    expect(openTaskCount(live, null)).toBe(2);
    expect(openTaskCount(live, studioNext(overview))).toBe(2 + 2 + 1);
    expect(
      openTaskCount(live, { recoveries: 0, inbox: 0, scheduled: { postId: 'p', title: 't' } }),
    ).toBe(2);
  });
});
