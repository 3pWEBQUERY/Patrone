import type { InjectOptions } from 'fastify';
import { randomBytes, randomUUID } from 'node:crypto';
import { loadApiConfig } from '@aera/config';
import {
  addCalendarMonths,
  dayOf,
  GUARDIAN_CONSENT_TEXT_VERSION,
  monthKey,
  PLATFORM_TIME_ZONE,
} from '@aera/domain';
import { signRecoveryLink } from '@aera/email/recovery-link';
import { signUnsubscribe } from '@aera/email/unsubscribe';
import { purchaseKeyCookie } from '../../src/auth/purchase-key.js';
import { newToken } from '../../src/auth/tokens.js';
import type { RouteAuth, RouteTenancy } from '../../src/tenancy.js';
import type { World } from './world.js';

/**
 * The tenant matrix (criterion 15). Every route of the API has exactly one
 * entry here, keyed `METHOD url` as Fastify registers it; a test fails when
 * a route is missing or an entry has no route left.
 *
 * `probes` are the requests an outsider makes against creator A. The runner
 * sends each of them three times: anonymously, signed in as creator B, and
 * signed in as a fan without any entitlement at A. None of the answers may
 * contain any marker of creator A (see world.ts).
 */
export interface MatrixEntry {
  readonly tenancy: RouteTenancy['kind'];
  readonly auth: RouteAuth;
  readonly probes: (world: World) => readonly InjectOptions[];
}

/**
 * A's stream alerts (section 25, F-74): only A's team reaches the studio;
 * a browser source opens only with A's own token, which outsiders do not
 * have. The socket is asked for plainly; the upgrade is probed in
 * stream-alerts.test.ts.
 */
function streamProbes(): Readonly<Record<string, MatrixEntry>> {
  const studio = (world: World) => `/v1/creators/${world.a.creatorId}/stream-alerts`;
  const tokens = (world: World) => {
    const real = world.streamToken;
    return [
      world.a.creatorId,
      'A'.repeat(43),
      `${real.slice(0, 42)}${real.endsWith('x') ? 'y' : 'x'}`,
    ];
  };
  const settings = {
    member: true,
    tip: true,
    purchase: false,
    minTip: 300,
    seconds: 6,
    showMessage: true,
    paper: '#14110f',
    ink: '#fbf7ee',
    accent: null,
    position: 'top',
    imageMediaId: null,
    soundMediaId: null,
    volume: 80,
  };
  const entries: Record<string, MatrixEntry> = {
    'PUT /v1/creators/:creatorId/stream-alerts': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'PUT', url: studio(world), payload: settings },
        // A's picture chosen for B's alerts.
        {
          method: 'PUT',
          url: `/v1/creators/${world.b.creatorId}/stream-alerts`,
          payload: { ...settings, imageMediaId: world.a.mediaId },
        },
      ],
    },
    'POST /v1/creators/:creatorId/stream-alerts/link': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [{ method: 'POST', url: `${studio(world)}/link` }],
    },
    'POST /v1/creators/:creatorId/stream-alerts/test': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'POST', url: `${studio(world)}/test`, payload: { kind: 'tip' } },
      ],
    },
  };
  for (const method of ['GET', 'HEAD'] as const) {
    entries[`${method} /v1/creators/:creatorId/stream-alerts`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [{ method, url: studio(world) }],
    };
    entries[`${method} /v1/stream-alerts/source`] = {
      tenancy: 'link',
      auth: 'public',
      probes: (world) => [
        { method, url: '/v1/stream-alerts/source' },
        ...tokens(world).map((token) => ({
          method,
          url: '/v1/stream-alerts/source',
          headers: { 'x-stream-alert-token': token },
        })),
      ],
    };
    entries[`${method} /v1/stream-alerts/live`] = {
      tenancy: 'link',
      auth: 'public',
      probes: () => [{ method, url: '/v1/stream-alerts/live' }],
    };
  }
  return entries;
}

/**
 * A's forum (F-94): its area is for A's members on a draft page, so only
 * A's team reaches it. Outsiders find neither the area, nor its topics,
 * answers, poll or pictures, and cannot write, vote or delete there; B's
 * own studio does not take A's area.
 */
function forumProbes(): Readonly<Record<string, MatrixEntry>> {
  const base = (world: World, creatorId = world.a.creatorId) => `/v1/creators/${creatorId}`;
  const both = (world: World) => [world.a.creatorId, world.b.creatorId];
  const area = (world: World) => ({
    name: 'Bereich',
    description: '',
    access: {
      read: { audience: 'tiers', tierIds: [world.a.tierId] },
      start: { audience: 'tiers', tierIds: [world.a.tierId] },
      reply: { audience: 'tiers', tierIds: [world.a.tierId] },
    },
  });
  const topic = (world: World, creatorId: string) =>
    `${base(world, creatorId)}/forum/topics/${world.a.forumTopicId}`;
  const entries: Record<string, MatrixEntry> = {
    'POST /v1/creators/:creatorId/studio/forums': {
      tenancy: 'creator',
      auth: 'signed_in',
      // An area in A's forum, or in B's with A's tier.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forums`,
          payload: area(world),
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forums/:forumId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/forums/${world.a.forumId}`,
          payload: area(world),
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forums/order': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/forums/order`,
          payload: { forumIds: [world.a.forumId] },
        })),
    },
    'DELETE /v1/creators/:creatorId/studio/forums/:forumId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: `${base(world, creatorId)}/studio/forums/${world.a.forumId}`,
        })),
    },
    'POST /v1/creators/:creatorId/studio/forum/labels': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forum/labels`,
          payload: { name: 'Kennzeichen' },
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forum/labels/:labelId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/forum/labels/${world.a.forumLabelId}`,
          payload: { name: 'Kennzeichen' },
        })),
    },
    'DELETE /v1/creators/:creatorId/studio/forum/labels/:labelId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: `${base(world, creatorId)}/studio/forum/labels/${world.a.forumLabelId}`,
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forum/rules': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/forum/rules`,
          payload: { rules: ['Regel'] },
        })),
    },
    'POST /v1/creators/:creatorId/forum/topics': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A topic in A's area, or one in B's forum with the picture of A's fan.
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          {
            method: 'POST' as const,
            url: `${base(world, creatorId)}/forum/topics`,
            payload: { forumId: world.a.forumId, kind: 'text', title: 'Titel', body: 'Text' },
          },
          {
            method: 'POST' as const,
            url: `${base(world, creatorId)}/forum/topics`,
            payload: {
              forumId: world.a.forumId,
              kind: 'image',
              title: 'Titel',
              mediaIds: [world.a.forumPictureId],
            },
          },
        ]),
    },
    'DELETE /v1/creators/:creatorId/forum/topics/:topicId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: topic(world, creatorId),
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/marks': {
      tenancy: 'creator',
      auth: 'signed_in',
      // Pinning or labelling A's topic, also with A's label from B's address.
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          {
            method: 'PUT' as const,
            url: `${topic(world, creatorId)}/marks`,
            payload: { pinned: true, closed: true },
          },
          {
            method: 'PUT' as const,
            url: `${topic(world, creatorId)}/marks`,
            payload: { labelId: world.a.forumLabelId },
          },
        ]),
    },
    // Following, saving or opening A's topic, also from B's address: what the
    // outsider may read they may keep, and the answer names nothing of A.
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/follow': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${topic(world, creatorId)}/follow`,
          payload: { following: true },
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/save': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${topic(world, creatorId)}/save`,
          payload: { saved: true },
        })),
    },
    'POST /v1/creators/:creatorId/forum/topics/:topicId/seen': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${topic(world, creatorId)}/seen`,
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/answer': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${topic(world, creatorId)}/answer`,
          payload: { replyId: world.a.forumReplyId },
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/vote': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A vote would tell the score of the topic.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${topic(world, creatorId)}/vote`,
          payload: { value: 1 },
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/poll': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A vote in A's poll would show its answers and their counts.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/forum/topics/${world.a.forumPollId}/poll`,
          payload: { optionId: world.a.forumOptionId },
        })),
    },
    'POST /v1/creators/:creatorId/forum/topics/:topicId/replies': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          {
            method: 'POST' as const,
            url: `${topic(world, creatorId)}/replies`,
            payload: { body: 'Antwort' },
          },
          {
            method: 'POST' as const,
            url: `${topic(world, creatorId)}/replies`,
            payload: { body: 'Antwort', parentId: world.a.forumReplyId },
          },
        ]),
    },
    'DELETE /v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: `${topic(world, creatorId)}/replies/${world.a.forumReplyId}`,
        })),
    },
    'PUT /v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId/vote': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${topic(world, creatorId)}/replies/${world.a.forumReplyId}/vote`,
          payload: { value: -1 },
        })),
    },
    'POST /v1/creators/:creatorId/forum/media': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A picture for A's forum, where outsiders may start nothing.
      probes: (world) => [
        {
          method: 'POST',
          url: `${base(world)}/forum/media`,
          payload: { fileName: 'bild.jpg', contentType: 'image/jpeg', byteSize: 1000 },
        },
      ],
    },
    'POST /v1/creators/:creatorId/forum/media/:mediaId/complete': {
      tenancy: 'creator',
      auth: 'signed_in',
      // The picture of A's fan, named by someone else.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/forum/media/${world.a.forumPictureId}/complete`,
        })),
    },
    'POST /v1/creators/:creatorId/forum/topics/:topicId/report': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A report on A's topic would tell it exists.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${topic(world, creatorId)}/report`,
          payload: { ground: 'rules', description: 'Stört' },
        })),
    },
    'POST /v1/creators/:creatorId/forum/topics/:topicId/replies/:replyId/report': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          (['rules', 'illegal'] as const).map((ground) => ({
            method: 'POST' as const,
            url: `${topic(world, creatorId)}/replies/${world.a.forumReplyId}/report`,
            payload: { ground, description: 'Stört' },
          })),
        ),
    },
    'POST /v1/creators/:creatorId/studio/forum/reports/:reportId/remove': {
      tenancy: 'creator',
      auth: 'signed_in',
      // Deciding A's report from outside would remove the fan's answer.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forum/reports/${world.a.forumReportId}/remove`,
          payload: { reason: 'Verstösst gegen die Regeln' },
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forum/moderation': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/forum/moderation`,
          payload: { filter: false, words: ['Wort'] },
        })),
    },
    'POST /v1/creators/:creatorId/studio/forum/held/:kind/:id/release': {
      tenancy: 'creator',
      auth: 'signed_in',
      // Releasing A's waiting answer from outside would show it to everyone.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forum/held/reply/${world.a.forumHeldReplyId}/release`,
        })),
    },
    'POST /v1/creators/:creatorId/studio/forum/held/:kind/:id/decline': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forum/held/reply/${world.a.forumHeldReplyId}/decline`,
          payload: { reason: 'Verstösst gegen die Regeln' },
        })),
    },
    'PUT /v1/creators/:creatorId/studio/forum/people/:userId/restraint': {
      tenancy: 'creator',
      auth: 'signed_in',
      // Blocking A's fan from outside would keep them out of A's page.
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          [{ kind: 'blocked' }, { kind: 'muted', days: 30 }].map((payload) => ({
            method: 'PUT' as const,
            url: `${base(world, creatorId)}/studio/forum/people/${world.a.fanId}/restraint`,
            payload,
          })),
        ),
    },
    'DELETE /v1/creators/:creatorId/studio/forum/people/:userId/restraint': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: `${base(world, creatorId)}/studio/forum/people/${world.a.fanId}/restraint`,
        })),
    },
    'POST /v1/creators/:creatorId/studio/forum/reports/:reportId/dismiss': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/forum/reports/${world.a.forumReportId}/dismiss`,
        })),
    },
  };
  for (const method of ['GET', 'HEAD'] as const) {
    entries[`${method} /v1/creators/:creatorId/studio/forum/reports`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/forum/reports`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/forum/people`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/forum/people`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/forum/people/:userId`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/forum/people/${world.a.fanId}`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/forum/held`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/forum/held`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/forums`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [{ method, url: `${base(world)}/studio/forums` }],
    };
    // Whom to mention in A's forum (F-96 point 4): only for whoever may write
    // there, and never A's members to anyone else, also from B's address.
    entries[`${method} /v1/creators/:creatorId/forum/mentions`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: `${base(world, creatorId)}/forum/mentions?forum=${world.a.forumId}&q=` },
          {
            method,
            url: `${base(world, creatorId)}/forum/mentions?topic=${world.a.forumTopicId}&q=a`,
          },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/forum`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).map((creatorId) => ({ method, url: `${base(world, creatorId)}/forum` })),
    };
    entries[`${method} /v1/creators/:creatorId/forum/topics`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: `${base(world, creatorId)}/forum/topics` },
          {
            method,
            url: `${base(world, creatorId)}/forum/topics?forum=${world.a.forumId}&order=new`,
          },
          // The lists of A's fan, who follows and saved A's topic, are theirs alone.
          { method, url: `${base(world, creatorId)}/forum/topics?list=followed` },
          { method, url: `${base(world, creatorId)}/forum/topics?list=saved` },
          // The search finds the words of A's members' area for no one else.
          { method, url: `${base(world, creatorId)}/forum/topics?q=Geheimer%20Thementext` },
          { method, url: `${base(world, creatorId)}/forum/topics?q=Geheime-Antwort` },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/forum/topics/:topicId`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: topic(world, creatorId) },
          { method, url: `${base(world, creatorId)}/forum/topics/${world.a.forumPollId}` },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/forum/topics/:topicId/replies`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: `${topic(world, creatorId)}/replies` },
          { method, url: `${topic(world, creatorId)}/replies?parent=${world.a.forumReplyId}` },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/forum/media/:mediaId`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/forum/media/${world.a.forumPictureId}`,
        })),
    };
  }
  return entries;
}

/**
 * A's chat channels (F-98): A's channel is for A's tier on a draft page, so
 * only A's team reaches it. Outsiders find neither the channel's name, nor
 * its messages or threads, and cannot write, edit, delete or mark it read;
 * B's studio and B's address do not take A's channel. The socket is asked for
 * plainly; the upgrade itself is probed in channels.test.ts.
 */
function channelProbes(): Readonly<Record<string, MatrixEntry>> {
  const base = (world: World, creatorId = world.a.creatorId) => `/v1/creators/${creatorId}`;
  const both = (world: World) => [world.a.creatorId, world.b.creatorId];
  const channel = (world: World) => ({
    name: 'Kanal',
    description: '',
    access: {
      read: { audience: 'tiers', tierIds: [world.a.tierId] },
      write: { audience: 'tiers', tierIds: [world.a.tierId] },
    },
  });
  const messages = (world: World, creatorId: string) =>
    `${base(world, creatorId)}/channels/${world.a.channelId}/messages`;
  const entries: Record<string, MatrixEntry> = {
    'POST /v1/creators/:creatorId/studio/channels': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A channel in A's studio, or one in B's with A's tier.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/channels`,
          payload: channel(world),
        })),
    },
    'PUT /v1/creators/:creatorId/studio/channels/order': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/channels/order`,
          payload: { channelIds: [world.a.channelId] },
        })),
    },
    'PUT /v1/creators/:creatorId/studio/channels/:channelId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/studio/channels/${world.a.channelId}`,
          payload: channel(world),
        })),
    },
    'DELETE /v1/creators/:creatorId/studio/channels/:channelId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'DELETE' as const,
          url: `${base(world, creatorId)}/studio/channels/${world.a.channelId}`,
        })),
    },
    'POST /v1/creators/:creatorId/channels/:channelId/messages': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A message in A's channel, or an answer in the thread of A's fan.
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method: 'POST' as const, url: messages(world, creatorId), payload: { body: 'Hallo' } },
          {
            method: 'POST' as const,
            url: messages(world, creatorId),
            payload: { body: 'Hallo', parentId: world.a.channelMessageId },
          },
        ]),
    },
    'PUT /v1/creators/:creatorId/channels/:channelId/messages/:messageId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          [world.a.channelMessageId, world.a.channelReplyId].map((id) => ({
            method: 'PUT' as const,
            url: `${messages(world, creatorId)}/${id}`,
            payload: { body: 'Anders' },
          })),
        ),
    },
    'POST /v1/creators/:creatorId/channels/:channelId/messages/:messageId/report': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A report on A's message would tell it exists, to A's team or to Aera.
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          (['rules', 'illegal'] as const).map((ground) => ({
            method: 'POST' as const,
            url: `${messages(world, creatorId)}/${world.a.channelMessageId}/report`,
            payload: { ground, description: 'Stört' },
          })),
        ),
    },
    'POST /v1/creators/:creatorId/channels/:channelId/messages/:messageId/remove': {
      tenancy: 'creator',
      auth: 'signed_in',
      // Removing A's fan's message from outside would silence them.
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          [world.a.channelMessageId, world.a.channelReplyId].map((id) => ({
            method: 'POST' as const,
            url: `${messages(world, creatorId)}/${id}/remove`,
            payload: { reason: 'Verstösst gegen die Regeln' },
          })),
        ),
    },
    'POST /v1/creators/:creatorId/studio/channels/reports/:reportId/remove': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/channels/reports/${world.a.channelReportId}/remove`,
          payload: { reason: 'Verstösst gegen die Regeln' },
        })),
    },
    'POST /v1/creators/:creatorId/studio/channels/held/:messageId/release': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/channels/held/${world.a.channelHeldId}/release`,
        })),
    },
    'POST /v1/creators/:creatorId/studio/channels/held/:messageId/decline': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/channels/held/${world.a.channelHeldId}/decline`,
          payload: { reason: 'Verstösst gegen die Regeln' },
        })),
    },
    'POST /v1/creators/:creatorId/studio/channels/reports/:reportId/dismiss': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/studio/channels/reports/${world.a.channelReportId}/dismiss`,
        })),
    },
    'DELETE /v1/creators/:creatorId/channels/:channelId/messages/:messageId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          [world.a.channelMessageId, world.a.channelReplyId].map((id) => ({
            method: 'DELETE' as const,
            url: `${messages(world, creatorId)}/${id}`,
          })),
        ),
    },
    ...Object.fromEntries(
      (['PUT', 'DELETE'] as const).map((method) => [
        `${method} /v1/creators/:creatorId/channels/:channelId/messages/:messageId/reactions/:reaction`,
        {
          tenancy: 'creator',
          auth: 'signed_in',
          // A reaction on A's message or on the answer in its thread (F-98 point 3).
          probes: (world: World) =>
            both(world).flatMap((creatorId) =>
              [world.a.channelMessageId, world.a.channelReplyId].map((id) => ({
                method,
                url: `${messages(world, creatorId)}/${id}/reactions/heart`,
              })),
            ),
        } satisfies MatrixEntry,
      ]),
    ),
    'POST /v1/creators/:creatorId/channels/:channelId/media': {
      tenancy: 'creator',
      auth: 'signed_in',
      // A picture for A's channel, where outsiders may write nothing (F-98).
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/channels/${world.a.channelId}/media`,
          payload: { fileName: 'bild.jpg', contentType: 'image/jpeg', byteSize: 1000 },
        })),
    },
    'POST /v1/creators/:creatorId/channels/:channelId/media/:mediaId/complete': {
      tenancy: 'creator',
      auth: 'signed_in',
      // The picture of A's fan, named by someone else.
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'POST' as const,
          url: `${base(world, creatorId)}/channels/${world.a.channelId}/media/${world.a.channelPictureId}/complete`,
        })),
    },
    'PUT /v1/creators/:creatorId/channels/:channelId/read': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method: 'PUT' as const,
          url: `${base(world, creatorId)}/channels/${world.a.channelId}/read`,
        })),
    },
  };
  for (const method of ['GET', 'HEAD'] as const) {
    entries[`${method} /v1/creators/:creatorId/studio/channels`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/channels`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/channels/reports`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/channels/reports`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/channels/held`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/channels/held`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/studio/channels/moderation`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/studio/channels/moderation`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/channels`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).map((creatorId) => ({ method, url: `${base(world, creatorId)}/channels` })),
    };
    entries[`${method} /v1/creators/:creatorId/channels/:channelId/messages`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: messages(world, creatorId) },
          { method, url: `${messages(world, creatorId)}?before=${world.a.channelReplyId}` },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/channels/:channelId/messages/:messageId`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).flatMap((creatorId) =>
          [world.a.channelMessageId, world.a.channelReplyId].map((id) => ({
            method,
            url: `${messages(world, creatorId)}/${id}`,
          })),
        ),
    };
    entries[`${method} /v1/creators/:creatorId/channels/:channelId/messages/:messageId/thread`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${messages(world, creatorId)}/${world.a.channelMessageId}/thread`,
        })),
    };
    // Whom to mention in A's channel (F-98): only for whoever may write there,
    // and never A's members to anyone else, also from B's address.
    entries[`${method} /v1/creators/:creatorId/channels/:channelId/mentions`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).flatMap((creatorId) => [
          { method, url: `${base(world, creatorId)}/channels/${world.a.channelId}/mentions?q=` },
          { method, url: `${base(world, creatorId)}/channels/${world.a.channelId}/mentions?q=a` },
        ]),
    };
    entries[`${method} /v1/creators/:creatorId/channels/:channelId/media/:mediaId`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/channels/${world.a.channelId}/media/${world.a.channelPictureId}`,
        })),
    };
    entries[`${method} /v1/creators/:creatorId/channels/live`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) =>
        both(world).map((creatorId) => ({
          method,
          url: `${base(world, creatorId)}/channels/live`,
        })),
    };
  }
  return entries;
}

/**
 * A fan's inbox at A (section 24): outsiders find neither A's page, which is
 * a draft, nor the conversation of A's fan, and write nothing there. The
 * sockets are asked for plainly; the upgrade itself is probed in inbox.test.ts.
 */
function inboxProbes(): Readonly<Record<string, MatrixEntry>> {
  const inbox = (world: World) => `/v1/creators/${world.a.creatorId}/inbox`;
  const both = (
    key: string,
    entry: Omit<MatrixEntry, 'probes'> & {
      probes: (world: World, method: 'GET' | 'HEAD') => InjectOptions[];
    },
  ): Record<string, MatrixEntry> => ({
    [`GET ${key}`]: { ...entry, probes: (world) => entry.probes(world, 'GET') },
    [`HEAD ${key}`]: { ...entry, probes: (world) => entry.probes(world, 'HEAD') },
  });
  return {
    ...both('/v1/creators/:creatorId/inbox/terms', {
      tenancy: 'creator',
      auth: 'public',
      probes: (world, method) => [{ method, url: `${inbox(world)}/terms` }],
    }),
    ...both('/v1/creators/:creatorId/inbox/conversation', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [
        { method, url: `${inbox(world)}/conversation` },
        { method, url: `${inbox(world)}/conversation?before=${'x'.repeat(8)}` },
        { method, url: `/v1/creators/${world.b.creatorId}/inbox/conversation` },
      ],
    }),
    'POST /v1/creators/:creatorId/inbox/messages': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'POST', url: `${inbox(world)}/messages`, payload: { text: 'Hallo du' } },
      ],
    },
    'POST /v1/creators/:creatorId/inbox/messages/:messageId/report': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'POST',
          url: `${inbox(world)}/messages/${world.a.answerId}/report`,
          payload: { reason: 'other', description: 'Eine fremde Meldung' },
        },
        {
          method: 'POST',
          url: `/v1/creators/${world.b.creatorId}/inbox/messages/${world.a.fanMessageId}/report`,
          payload: { reason: 'other', description: 'Eine fremde Meldung' },
        },
      ],
    },
    'POST /v1/creators/:creatorId/inbox/read': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [{ method: 'POST', url: `${inbox(world)}/read` }],
    },
    ...both('/v1/creators/:creatorId/inbox/live', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [{ method, url: `${inbox(world)}/live` }],
    }),
    ...both('/v1/me/inbox', {
      tenancy: 'self',
      auth: 'signed_in',
      probes: (_world, method) => [{ method, url: '/v1/me/inbox' }],
    }),
    ...both('/v1/me/inbox/live', {
      tenancy: 'self',
      auth: 'signed_in',
      probes: (_world, method) => [{ method, url: '/v1/me/inbox/live' }],
    }),
    // The team's inbox: only A's team reaches it; others find no inbox there.
    ...both('/v1/creators/:creatorId/inbox', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [
        { method, url: inbox(world) },
        { method, url: `${inbox(world)}?filter=paid` },
        { method, url: `${inbox(world)}?filter=unanswered&cursor=${'x'.repeat(8)}` },
      ],
    }),
    ...both('/v1/creators/:creatorId/inbox/conversations/:conversationId', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [
        { method, url: `${inbox(world)}/conversations/${world.a.conversationId}` },
        // A's conversation asked for at B, where it is not.
        {
          method,
          url: `/v1/creators/${world.b.creatorId}/inbox/conversations/${world.a.conversationId}`,
        },
      ],
    }),
    'POST /v1/creators/:creatorId/inbox/conversations/:conversationId/messages': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'POST',
          url: `${inbox(world)}/conversations/${world.a.conversationId}/messages`,
          payload: { text: 'Eine fremde Antwort' },
        },
        {
          method: 'POST',
          url: `${inbox(world)}/conversations/${world.a.conversationId}/messages`,
          payload: {
            text: 'Mit fremdem Anhang',
            attachment: { mediaId: world.a.attachmentMediaId, prices: [] },
          },
        },
      ],
    },
    'POST /v1/creators/:creatorId/inbox/conversations/:conversationId/read': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'POST', url: `${inbox(world)}/conversations/${world.a.conversationId}/read` },
      ],
    },
    ...both('/v1/creators/:creatorId/inbox/settings', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [{ method, url: `${inbox(world)}/settings` }],
    }),
    'PUT /v1/creators/:creatorId/inbox/settings': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'PUT',
          url: `${inbox(world)}/settings`,
          payload: {
            writers: 'paid_all',
            deadlineHours: 24,
            prices: [{ currency: 'CHF', amount: 100, suggestedAmount: null, converted: false }],
          },
        },
      ],
    },
    'PUT /v1/creators/:creatorId/inbox/emails': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'PUT',
          url: `${inbox(world)}/emails`,
          payload: { kind: 'inbox_paid', email: false },
        },
      ],
    },
    ...both('/v1/creators/:creatorId/inbox/templates', {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world, method) => [{ method, url: `${inbox(world)}/templates` }],
    }),
    'POST /v1/creators/:creatorId/inbox/templates': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'POST',
          url: `${inbox(world)}/templates`,
          payload: { name: 'Fremd', text: 'Eine fremde Vorlage', quickSlot: 1 },
        },
      ],
    },
    'PUT /v1/creators/:creatorId/inbox/templates/:templateId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        {
          method: 'PUT',
          url: `${inbox(world)}/templates/${world.a.templateId}`,
          payload: { name: 'Fremd', text: 'Eine fremde Vorlage', quickSlot: null },
        },
        {
          method: 'PUT',
          url: `/v1/creators/${world.b.creatorId}/inbox/templates/${world.a.templateId}`,
          payload: { name: 'Fremd', text: 'Eine fremde Vorlage', quickSlot: null },
        },
      ],
    },
    'DELETE /v1/creators/:creatorId/inbox/templates/:templateId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'DELETE', url: `${inbox(world)}/templates/${world.a.templateId}` },
        {
          method: 'DELETE',
          url: `/v1/creators/${world.b.creatorId}/inbox/templates/${world.a.templateId}`,
        },
      ],
    },
    'PUT /v1/creators/:creatorId/inbox/blocks/:fanId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: 'PUT', url: `${inbox(world)}/blocks/${world.a.fanId}` },
        { method: 'PUT', url: `/v1/creators/${world.b.creatorId}/inbox/blocks/${world.a.fanId}` },
      ],
    },
    'DELETE /v1/creators/:creatorId/inbox/blocks/:fanId': {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [{ method: 'DELETE', url: `${inbox(world)}/blocks/${world.a.fanId}` }],
    },
  };
}

/** The admin area: platform staff only, so every outsider is turned away. */
const ADMIN_PROBES: Readonly<Record<string, MatrixEntry['probes']>> = {
  'GET /v1/admin/queue': () => [
    { method: 'GET', url: '/v1/admin/queue' },
    { method: 'GET', url: '/v1/admin/queue?status=closed' },
  ],
  'GET /v1/admin/reports/:reportId': () => [
    { method: 'GET', url: `/v1/admin/reports/${randomUUID()}` },
  ],
  'GET /v1/admin/targets': (world) => [
    {
      method: 'GET',
      url: `/v1/admin/targets?type=post&id=${world.a.membersPostId}&creatorId=${world.a.creatorId}`,
    },
    { method: 'GET', url: `/v1/admin/targets?type=user&id=${world.a.ownerId}` },
  ],
  'POST /v1/admin/locks': (world) => [
    {
      method: 'POST',
      url: '/v1/admin/locks',
      payload: {
        target: { type: 'post', creatorId: world.a.creatorId, id: world.a.membersPostId },
        reason: 'Gesperrt',
      },
    },
    {
      method: 'POST',
      url: '/v1/admin/locks',
      payload: { target: { type: 'user', id: world.a.ownerId }, reason: 'Gesperrt' },
    },
  ],
  'POST /v1/admin/unlocks': (world) => [
    {
      method: 'POST',
      url: '/v1/admin/unlocks',
      payload: {
        target: { type: 'page', creatorId: world.a.creatorId, id: world.a.creatorId },
        reason: 'Frei',
      },
    },
  ],
  'POST /v1/admin/reports/:reportId/dismiss': () => [
    {
      method: 'POST',
      url: `/v1/admin/reports/${randomUUID()}/dismiss`,
      payload: { reason: 'Kein Verstoss' },
    },
  ],
  'POST /v1/admin/spot-checks': () => [{ method: 'POST', url: '/v1/admin/spot-checks' }],
  'GET /v1/admin/appeals': () => [
    { method: 'GET', url: '/v1/admin/appeals' },
    { method: 'GET', url: '/v1/admin/appeals?status=decided' },
  ],
  'POST /v1/admin/appeals/:appealId/decide': () => [
    {
      method: 'POST',
      url: `/v1/admin/appeals/${randomUUID()}/decide`,
      payload: { outcome: 'rejected', reason: 'Die Sperre bleibt.' },
    },
  ],
  'GET /v1/admin/content/:type/:creatorId/:id': (world) => [
    {
      method: 'GET',
      url: `/v1/admin/content/post/${world.a.creatorId}/${world.a.membersPostId}`,
    },
    {
      method: 'GET',
      url: `/v1/admin/content/product/${world.a.creatorId}/${world.a.productId}`,
    },
    { method: 'GET', url: `/v1/admin/content/page/${world.a.creatorId}/${world.a.creatorId}` },
    { method: 'GET', url: `/v1/admin/content/message/${world.a.creatorId}/${world.a.answerId}` },
  ],
  'GET /v1/admin/media/:creatorId/:mediaId/:variant': (world) => [
    { method: 'GET', url: `/v1/admin/media/${world.a.creatorId}/${world.a.mediaId}/original` },
    {
      method: 'GET',
      url: `/v1/admin/media/${world.a.creatorId}/${world.a.productFileId}/original`,
    },
    {
      method: 'GET',
      url: `/v1/admin/media/${world.a.creatorId}/${world.a.attachmentMediaId}/original`,
    },
  ],
  'POST /v1/admin/accounts/:userId/birth-date/unlock': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/accounts/${world.a.ownerId}/birth-date/unlock`,
      payload: { reason: 'Support' },
    },
  ],
  'POST /v1/admin/accounts/:userId/second-factor/reset': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/accounts/${world.a.ownerId}/second-factor/reset`,
      payload: { reason: 'Support' },
    },
  ],
  'POST /v1/admin/accounts/lookup': (world) => [
    {
      method: 'POST',
      url: '/v1/admin/accounts/lookup',
      payload: { account: world.a.ownerEmail, reason: 'Support' },
    },
    {
      method: 'POST',
      url: '/v1/admin/accounts/lookup',
      payload: { account: world.a.fanId, reason: 'Support' },
    },
  ],
  'GET /v1/admin/switches': () => [{ method: 'GET', url: '/v1/admin/switches' }],
  'PUT /v1/admin/switches/:key': () => [
    {
      method: 'PUT',
      url: '/v1/admin/switches/uploads',
      payload: { enabled: false, reason: 'Ausfall' },
    },
  ],
  'GET /v1/admin/system-messages': () => [{ method: 'GET', url: '/v1/admin/system-messages' }],
  'POST /v1/admin/system-messages': () => [
    {
      method: 'POST',
      url: '/v1/admin/system-messages',
      payload: { textDe: 'Wartung', textEn: 'Maintenance' },
    },
  ],
  'POST /v1/admin/system-messages/:messageId/end': () => [
    { method: 'POST', url: `/v1/admin/system-messages/${randomUUID()}/end` },
  ],
  'POST /v1/admin/payments/lookup': (world) => [
    {
      method: 'POST',
      url: '/v1/admin/payments/lookup',
      payload: { number: world.a.membershipReceiptNumber, reason: 'Support' },
    },
    {
      method: 'POST',
      url: '/v1/admin/payments/lookup',
      payload: { number: world.a.creditNoteNumber, reason: 'Support' },
    },
  ],
  'POST /v1/admin/creators/:creatorId/payments/:paymentId/refunds': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/creators/${world.a.creatorId}/payments/${world.a.membershipLedgerPaymentId}/refunds`,
      payload: { amount: 100, reason: 'Kulanz', requestKey: randomUUID() },
    },
  ],
  'PUT /v1/admin/creators/:creatorId/plan': (world) => [
    {
      method: 'PUT',
      url: `/v1/admin/creators/${world.a.creatorId}/plan`,
      payload: { plan: 'pro', reason: 'Pro vereinbart' },
    },
  ],
  'GET /v1/admin/audit': (world) => [
    { method: 'GET', url: '/v1/admin/audit' },
    { method: 'GET', url: `/v1/admin/audit?creatorId=${world.a.creatorId}` },
  ],
  // Section 27: review before the first payout, holds, overview, figures.
  'GET /v1/admin/payout-reviews': () => [
    { method: 'GET', url: '/v1/admin/payout-reviews' },
    { method: 'GET', url: '/v1/admin/payout-reviews?offset=0&limit=5' },
  ],
  'GET /v1/admin/payout-reviews/:creatorId': (world) => [
    { method: 'GET', url: `/v1/admin/payout-reviews/${world.a.creatorId}` },
  ],
  'POST /v1/admin/payout-reviews/:creatorId/release': (world) => [
    { method: 'POST', url: `/v1/admin/payout-reviews/${world.a.creatorId}/release` },
  ],
  'GET /v1/admin/payouts/:creatorId': (world) => [
    { method: 'GET', url: `/v1/admin/payouts/${world.a.creatorId}` },
  ],
  'POST /v1/admin/payouts/:creatorId/hold': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/payouts/${world.a.creatorId}/hold`,
      payload: { reason: 'Prüfung' },
    },
  ],
  'POST /v1/admin/payouts/:creatorId/new-account': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/payouts/${world.a.creatorId}/new-account`,
      payload: { reason: 'Geprüft' },
    },
  ],
  'POST /v1/admin/payouts/:creatorId/release': (world) => [
    {
      method: 'POST',
      url: `/v1/admin/payouts/${world.a.creatorId}/release`,
      payload: { reason: 'Geklärt' },
    },
  ],
  'GET /v1/admin/payments/disputes': () => [
    { method: 'GET', url: '/v1/admin/payments/disputes' },
    { method: 'GET', url: '/v1/admin/payments/disputes?fraudulent=true' },
  ],
  'GET /v1/admin/payments/refunds': () => [{ method: 'GET', url: '/v1/admin/payments/refunds' }],
  'GET /v1/admin/payments/fraud-warnings': () => [
    { method: 'GET', url: '/v1/admin/payments/fraud-warnings' },
  ],
  'GET /v1/admin/payments/held': () => [{ method: 'GET', url: '/v1/admin/payments/held' }],
  'GET /v1/admin/metrics': () => [
    { method: 'GET', url: '/v1/admin/metrics' },
    { method: 'GET', url: '/v1/admin/metrics?period=12m' },
  ],
};

/** GET routes answer HEAD as well; each is an entry of its own. */
const ADMIN_MATRIX: Readonly<Record<string, MatrixEntry>> = Object.fromEntries(
  Object.entries(ADMIN_PROBES).flatMap(([route, probes]) => {
    const entry: MatrixEntry = { tenancy: 'platform', auth: 'second_factor', probes };
    if (!route.startsWith('GET ')) return [[route, entry]];
    const head: MatrixEntry = {
      ...entry,
      probes: (world) => probes(world).map((probe) => ({ ...probe, method: 'HEAD' as const })),
    };
    return [
      [route, entry],
      [`HEAD ${route.slice('GET '.length)}`, head],
    ];
  }),
);

export const MATRIX: Readonly<Record<string, MatrixEntry>> = {
  'GET /v1/health': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/health' }],
  },
  'HEAD /v1/health': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/health' }],
  },
  'POST /webhooks/stripe': {
    tenancy: 'none',
    auth: 'public',
    // Anyone may post; without the provider's signature nothing is read.
    probes: (world) => [
      {
        method: 'POST',
        url: '/webhooks/stripe',
        headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=00' },
        payload: JSON.stringify({ id: 'evt_x', account: world.a.providerAccountId }),
      },
    ],
  },
  'GET /v1/openapi.json': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/openapi.json' }],
  },
  'HEAD /v1/openapi.json': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/openapi.json' }],
  },
  'GET /v1/auth/session': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/auth/session' }],
  },
  'HEAD /v1/auth/session': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/session' }],
  },
  'POST /v1/auth/link': {
    tenancy: 'none',
    auth: 'public',
    // Asking for a link to A's address answers exactly as for any address.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/link',
        payload: { email: world.a.ownerEmail, locale: 'de-CH' },
      },
    ],
  },
  'POST /v1/auth/link/verify': {
    tenancy: 'self',
    auth: 'public',
    // Whoever holds A's link may sign in with it after seeing the address
    // (F-33), like with any sign-in link; that is tested in auth.test.ts.
    // An outsider without it tries a guessed token and one a letter off.
    probes: (world) => {
      const real = world.a.pendingLinkToken;
      const near = `${real.slice(0, -1)}${real.endsWith('x') ? 'y' : 'x'}`;
      return ['A'.repeat(real.length), near].flatMap((token) =>
        [false, true].map((confirm) => ({
          method: 'POST' as const,
          url: '/v1/auth/link/verify',
          payload: { token, confirm },
        })),
      );
    },
  },
  'POST /v1/auth/sign-out': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'POST', url: '/v1/auth/sign-out' }],
  },
  'POST /v1/auth/sign-out-everywhere': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'POST', url: '/v1/auth/sign-out-everywhere' }],
  },
  'GET /v1/auth/sessions': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/auth/sessions' }],
  },
  'HEAD /v1/auth/sessions': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/sessions' }],
  },
  'DELETE /v1/auth/sessions/:id': {
    tenancy: 'self',
    auth: 'signed_in',
    // Signing out A's device must fail without saying whether it exists.
    probes: (world) => [{ method: 'DELETE', url: `/v1/auth/sessions/${world.a.ownerSessionId}` }],
  },
  'GET /v1/auth/factors': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'GET', url: '/v1/auth/factors' }],
  },
  'HEAD /v1/auth/factors': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/factors' }],
  },
  'POST /v1/auth/passkeys/options': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/passkeys/options' }],
  },
  'POST /v1/auth/passkeys': {
    tenancy: 'self',
    auth: 'factor_setup',
    // Registering A's credential id for oneself must fail without a word about A.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/passkeys',
        payload: registration(world.a.ownerCredentialId),
      },
    ],
  },
  'DELETE /v1/auth/passkeys/:id': {
    tenancy: 'self',
    auth: 'second_factor',
    probes: (world) => [{ method: 'DELETE', url: `/v1/auth/passkeys/${world.a.ownerPasskeyId}` }],
  },
  'POST /v1/auth/passkey/options': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'POST', url: '/v1/auth/passkey/options' }],
  },
  'POST /v1/auth/passkey/verify': {
    tenancy: 'self',
    auth: 'public',
    // Signing in with A's passkey without its key.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/passkey/verify',
        payload: assertion(world.a.ownerCredentialId),
      },
    ],
  },
  'POST /v1/auth/second-factor/passkey/options': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: () => [{ method: 'POST', url: '/v1/auth/second-factor/passkey/options' }],
  },
  'POST /v1/auth/second-factor/passkey': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/second-factor/passkey',
        payload: assertion(world.a.ownerCredentialId),
      },
    ],
  },
  'POST /v1/auth/second-factor/totp': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: () => [
      { method: 'POST', url: '/v1/auth/second-factor/totp', payload: { code: '123456' } },
    ],
  },
  'POST /v1/auth/second-factor/recovery-code': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: () => [
      {
        method: 'POST',
        url: '/v1/auth/second-factor/recovery-code',
        payload: { code: 'abcd-efgh-jkmn-pqrs' },
      },
    ],
  },
  'POST /v1/auth/recovery-codes': {
    tenancy: 'self',
    auth: 'second_factor',
    probes: () => [{ method: 'POST', url: '/v1/auth/recovery-codes' }],
  },
  'POST /v1/auth/totp': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/totp' }],
  },
  'POST /v1/auth/totp/confirm': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/totp/confirm', payload: { code: '123456' } }],
  },
  'DELETE /v1/auth/totp': {
    tenancy: 'self',
    auth: 'second_factor',
    probes: () => [{ method: 'DELETE', url: '/v1/auth/totp' }],
  },
  'GET /v1/auth/providers': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/auth/providers' }],
  },
  'HEAD /v1/auth/providers': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/providers' }],
  },
  'GET /v1/auth/oauth/:provider': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [
      { method: 'GET', url: '/v1/auth/oauth/google?locale=de-CH' },
      { method: 'GET', url: '/v1/auth/oauth/apple?locale=de-CH' },
    ],
  },
  'GET /v1/auth/oauth/:provider/callback': {
    tenancy: 'self',
    auth: 'public',
    // An answer from the provider that the outsider did not ask for.
    probes: () => [
      { method: 'GET', url: '/v1/auth/oauth/google/callback?code=fremd&state=fremd' },
      { method: 'GET', url: '/v1/auth/oauth/apple/callback?code=fremd&state=fremd' },
    ],
  },
  'POST /v1/auth/oauth/apple/callback': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [
      {
        method: 'POST',
        url: '/v1/auth/oauth/apple/callback',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'code=fremd&state=fremd',
      },
    ],
  },
  'POST /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/media`,
        payload: {
          purpose: 'image',
          fileName: 'fremd.jpg',
          contentType: 'image/jpeg',
          byteSize: 10,
        },
      },
    ],
  },
  'GET /v1/creators/:creatorId/page': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/page` }],
  },
  'HEAD /v1/creators/:creatorId/page': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/page` }],
  },
  'PATCH /v1/creators/:creatorId/page': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Taking over A's page: new texts, colour and a picture of A.
    probes: (world) => [
      {
        method: 'PATCH',
        url: `/v1/creators/${world.a.creatorId}/page`,
        payload: {
          name: 'Übernommen',
          tagline: 'Übernommen',
          about: 'Übernommen',
          accentColor: '#000000',
          avatarId: world.a.avatarId,
          seoTitle: 'Übernommen',
          seoDescription: 'Übernommen',
        },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/page/sections': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/page/sections`,
        payload: { sections: ['tips', 'about'] },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/page/tips': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/page/tips`,
        payload: { tipSet: '10-25-50' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/page/faq': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/page/faq`,
        payload: { question: 'Fremde Frage?', answer: 'Fremde Antwort' },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/page/faq/:entryId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/page/faq/${world.a.faqEntryId}`,
        payload: { question: 'Fremde Frage?', answer: 'Fremde Antwort' },
      },
      {
        // A's question through B's own page.
        method: 'PUT',
        url: `/v1/creators/${world.b.creatorId}/page/faq/${world.a.faqEntryId}`,
        payload: { question: 'Fremde Frage?', answer: 'Fremde Antwort' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/page/faq/:entryId/move': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/page/faq/${world.a.faqEntryId}/move`,
        payload: { delta: 1 },
      },
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/page/faq/${world.a.faqEntryId}/move`,
        payload: { delta: -1 },
      },
    ],
  },
  'DELETE /v1/creators/:creatorId/page/faq/:entryId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'DELETE',
        url: `/v1/creators/${world.a.creatorId}/page/faq/${world.a.faqEntryId}`,
      },
      {
        method: 'DELETE',
        url: `/v1/creators/${world.b.creatorId}/page/faq/${world.a.faqEntryId}`,
      },
    ],
  },
  'PUT /v1/creators/:creatorId/page/glass': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/page/glass`,
        payload: {
          strength: 3,
          showTitle: false,
          showDate: false,
          showMediaCount: false,
          showDuration: false,
          showFileDetails: false,
          text: 'Übernommen',
          teaser: 'long',
          showCommentCount: false,
        },
      },
    ],
  },
  'GET /v1/creators/:creatorId/launch': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/launch` }],
  },
  'HEAD /v1/creators/:creatorId/launch': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/launch` }],
  },
  'GET /v1/creators/:creatorId/payouts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/payouts` }],
  },
  'HEAD /v1/creators/:creatorId/payouts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/payouts` }],
  },
  'GET /v1/creators/:creatorId/income': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/income` },
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/income?kind=membership` },
    ],
  },
  'HEAD /v1/creators/:creatorId/income': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/income` },
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/income?kind=membership` },
    ],
  },
  'GET /v1/creators/:creatorId/income/balance': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/income/balance` }],
  },
  'HEAD /v1/creators/:creatorId/income/balance': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/income/balance` },
    ],
  },
  'GET /v1/creators/:creatorId/insights': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/insights` }],
  },
  'HEAD /v1/creators/:creatorId/insights': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/insights` }],
  },
  'POST /v1/creators/:creatorId/checkout': {
    tenancy: 'creator',
    auth: 'public',
    // Buying from A's page, which is a draft: no order, no checkout.
    probes: (world) => {
      const url = `/v1/creators/${world.a.creatorId}/checkout`;
      const common = {
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: `${loadApiConfig().webOrigin}/`,
        email: 'kaeuferin@example.test',
        ageConfirmed: true,
      };
      return [
        {
          method: 'POST',
          url,
          payload: { ...common, kind: 'product', productId: world.a.productId },
        },
        {
          method: 'POST',
          url,
          payload: { ...common, kind: 'post', postId: world.a.membersPostId },
        },
        { method: 'POST', url, payload: { ...common, kind: 'tip', amount: 500, message: 'Danke' } },
        { method: 'POST', url, payload: { ...common, kind: 'message', text: 'Hallo du' } },
        {
          method: 'POST',
          url,
          payload: { ...common, kind: 'attachment', attachmentId: world.a.attachmentId },
        },
        {
          method: 'POST',
          url: `/v1/creators/${world.b.creatorId}/checkout`,
          payload: { ...common, kind: 'attachment', attachmentId: world.a.attachmentId },
        },
      ];
    },
  },
  'GET /v1/creators/:creatorId/orders/:orderId': {
    tenancy: 'creator',
    auth: 'public',
    // A's orders, also with the purchase key of another browser.
    probes: (world) => {
      const orders = `/v1/creators/${world.a.creatorId}/orders`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'GET', url: `${orders}/${world.a.orderId}` },
        { method: 'GET', url: `${orders}/${world.a.guestOrderId}` },
        { method: 'GET', url: `${orders}/${world.a.guestOrderId}`, cookies: otherKey },
        { method: 'GET', url: `/v1/creators/${world.b.creatorId}/orders/${world.a.orderId}` },
      ];
    },
  },
  'HEAD /v1/creators/:creatorId/orders/:orderId': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => {
      const orders = `/v1/creators/${world.a.creatorId}/orders`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'HEAD', url: `${orders}/${world.a.orderId}` },
        { method: 'HEAD', url: `${orders}/${world.a.guestOrderId}` },
        { method: 'HEAD', url: `${orders}/${world.a.guestOrderId}`, cookies: otherKey },
        { method: 'HEAD', url: `/v1/creators/${world.b.creatorId}/orders/${world.a.orderId}` },
      ];
    },
  },
  'GET /v1/creators/:creatorId/orders/:orderId/receipt': {
    tenancy: 'creator',
    auth: 'public',
    // The receipts of A's orders, also with another browser's purchase key.
    probes: (world) => {
      const orders = `/v1/creators/${world.a.creatorId}/orders`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'GET', url: `${orders}/${world.a.orderId}/receipt` },
        { method: 'GET', url: `${orders}/${world.a.guestOrderId}/receipt`, cookies: otherKey },
      ];
    },
  },
  'HEAD /v1/creators/:creatorId/orders/:orderId/receipt': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      {
        method: 'HEAD',
        url: `/v1/creators/${world.a.creatorId}/orders/${world.a.orderId}/receipt`,
      },
    ],
  },
  ...orderCreditNotes(),
  'GET /v1/creators/:creatorId/orders/:orderId/live': {
    tenancy: 'creator',
    auth: 'public',
    // The socket of A's orders, asked for plainly; the upgrade itself is
    // probed in checkout.test.ts.
    probes: (world) => {
      const orders = `/v1/creators/${world.a.creatorId}/orders`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'GET', url: `${orders}/${world.a.orderId}/live` },
        { method: 'GET', url: `${orders}/${world.a.guestOrderId}/live`, cookies: otherKey },
        { method: 'GET', url: `/v1/creators/${world.b.creatorId}/orders/${world.a.orderId}/live` },
      ];
    },
  },
  'HEAD /v1/creators/:creatorId/orders/:orderId/live': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/orders/${world.a.orderId}/live` },
    ],
  },
  ...inboxProbes(),
  ...streamProbes(),
  ...forumProbes(),
  ...channelProbes(),
  'POST /v1/creators/:creatorId/subscriptions': {
    tenancy: 'creator',
    auth: 'public',
    // Joining A's tier on A's page, which is a draft: no membership, no checkout.
    probes: (world) => {
      const url = `/v1/creators/${world.a.creatorId}/subscriptions`;
      const common = {
        tierId: world.a.tierId,
        interval: 'month',
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: `${loadApiConfig().webOrigin}/`,
      };
      return [
        {
          method: 'POST',
          url,
          payload: { ...common, email: 'mitglied@example.test', ageConfirmed: true },
        },
        { method: 'POST', url, payload: { ...common, pay: 'twint' } },
      ];
    },
  },
  'GET /v1/creators/:creatorId/subscriptions/:subscriptionId': {
    tenancy: 'creator',
    auth: 'public',
    // A's memberships, also with the purchase key of another browser.
    probes: (world) => {
      const memberships = `/v1/creators/${world.a.creatorId}/subscriptions`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'GET', url: `${memberships}/${world.a.membershipId}` },
        { method: 'GET', url: `${memberships}/${world.a.guestMembershipId}`, cookies: otherKey },
        {
          method: 'GET',
          url: `/v1/creators/${world.b.creatorId}/subscriptions/${world.a.membershipId}`,
        },
      ];
    },
  },
  'HEAD /v1/creators/:creatorId/subscriptions/:subscriptionId': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      {
        method: 'HEAD',
        url: `/v1/creators/${world.a.creatorId}/subscriptions/${world.a.membershipId}`,
      },
    ],
  },
  'GET /v1/creators/:creatorId/subscriptions/:subscriptionId/live': {
    tenancy: 'creator',
    auth: 'public',
    // The socket of A's memberships, asked for plainly; the upgrade itself is
    // probed in memberships.test.ts.
    probes: (world) => {
      const memberships = `/v1/creators/${world.a.creatorId}/subscriptions`;
      const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
      return [
        { method: 'GET', url: `${memberships}/${world.a.membershipId}/live` },
        {
          method: 'GET',
          url: `${memberships}/${world.a.guestMembershipId}/live`,
          cookies: otherKey,
        },
      ];
    },
  },
  'HEAD /v1/creators/:creatorId/subscriptions/:subscriptionId/live': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      {
        method: 'HEAD',
        url: `/v1/creators/${world.a.creatorId}/subscriptions/${world.a.membershipId}/live`,
      },
    ],
  },
  'POST /v1/creators/:creatorId/payouts/link': {
    tenancy: 'creator',
    auth: 'second_factor',
    // Opening an account for A, or a link into A's account at the provider.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/payouts/link`,
        payload: { country: 'CH', returnTo: 'studio' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/payouts/guardian-link': {
    tenancy: 'creator',
    auth: 'second_factor',
    // A link for A's guardian, sent by an outsider.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/payouts/guardian-link`,
        payload: { locale: 'de-CH' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/payouts/dashboard': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'POST', url: `/v1/creators/${world.a.creatorId}/payouts/dashboard` },
    ],
  },
  'POST /v1/creators/:creatorId/payouts/sync': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'POST', url: `/v1/creators/${world.a.creatorId}/payouts/sync` }],
  },
  'PUT /v1/creators/:creatorId/payouts/interval': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/payouts/interval`,
        payload: { interval: 'daily' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/page/publish': {
    tenancy: 'creator',
    auth: 'second_factor',
    // Putting A's draft online for everyone.
    probes: (world) => [{ method: 'POST', url: `/v1/creators/${world.a.creatorId}/page/publish` }],
  },
  'POST /v1/creators/:creatorId/page/unpublish': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'POST', url: `/v1/creators/${world.a.creatorId}/page/unpublish` },
    ],
  },
  'GET /v1/creators/:creatorId/page/closure': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/page/closure` }],
  },
  'HEAD /v1/creators/:creatorId/page/closure': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/page/closure` }],
  },
  'POST /v1/creators/:creatorId/page/closure': {
    tenancy: 'creator',
    auth: 'second_factor',
    // Letting A's page run out and mailing A's members.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/page/closure`,
        payload: { message: { kind: 'suggested' }, sendAt: 'now' },
      },
    ],
  },
  'DELETE /v1/creators/:creatorId/page/closure': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'DELETE', url: `/v1/creators/${world.a.creatorId}/page/closure` },
    ],
  },
  'GET /v1/creators/:creatorId/studio': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/studio` }],
  },
  'HEAD /v1/creators/:creatorId/studio': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/studio` }],
  },
  'PUT /v1/creators/:creatorId/areas/:area': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Switching A's functions; the answer would show A's figures.
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/areas/shop`,
        payload: { on: false },
      },
    ],
  },
  'GET /v1/creators/:creatorId/studio/posts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/studio/posts` },
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/studio/posts?filter=drafts` },
      {
        method: 'GET',
        url: `/v1/creators/${world.a.creatorId}/studio/posts?filter=scheduled&q=geheim`,
      },
    ],
  },
  'HEAD /v1/creators/:creatorId/studio/posts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/studio/posts` }],
  },
  // The search in the side panel (F-87): A's posts, members and payments.
  'GET /v1/creators/:creatorId/studio/search': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/studio/search?q=geheim` },
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/studio/search?q=example` },
    ],
  },
  'HEAD /v1/creators/:creatorId/studio/search': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/studio/search?q=geheim` },
    ],
  },
  // One post for «Geplant» (F-87): A's post, at A and at the outsider's own B.
  'GET /v1/creators/:creatorId/studio/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => studioPostProbes(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/studio/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => studioPostProbes(world, 'HEAD'),
  },
  'GET /v1/creators/:creatorId/membership-settings': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/membership-settings` },
    ],
  },
  'HEAD /v1/creators/:creatorId/membership-settings': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/membership-settings` },
    ],
  },
  'PUT /v1/creators/:creatorId/membership-settings': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/membership-settings`,
        payload: { on: false, percent: 50, months: 3 },
      },
    ],
  },
  'GET /v1/creators/:creatorId/members': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A's fan, by segment and by part of the e-mail address.
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/members` },
      {
        method: 'GET',
        url: `/v1/creators/${world.a.creatorId}/members?segment=tier:${world.a.tierId}&q=${encodeURIComponent(world.a.fanEmail.slice(0, 6))}`,
      },
    ],
  },
  'HEAD /v1/creators/:creatorId/members': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/members` }],
  },
  'GET /v1/creators/:creatorId/members/:userId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/members/${world.a.fanId}` },
    ],
  },
  'HEAD /v1/creators/:creatorId/members/:userId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/members/${world.a.fanId}` },
    ],
  },
  'PUT /v1/creators/:creatorId/members/:userId/note': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Overwriting the team's note; the answer would show A's fan.
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/members/${world.a.fanId}/note`,
        payload: { text: 'Übernommen' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/members/:userId/gift': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Moving the payment of A's member.
    probes: (world) => [
      { method: 'POST', url: `/v1/creators/${world.a.creatorId}/members/${world.a.fanId}/gift` },
    ],
  },
  'GET /v1/creators/:creatorId/exports/members.csv': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/exports/members.csv` },
    ],
  },
  'HEAD /v1/creators/:creatorId/exports/members.csv': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/exports/members.csv` },
    ],
  },
  'GET /v1/creators/:creatorId/exports/content.json': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/exports/content.json` },
    ],
  },
  'HEAD /v1/creators/:creatorId/exports/content.json': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/exports/content.json` },
    ],
  },
  'GET /v1/creators/:creatorId/exports/payments.csv': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/exports/payments.csv` },
      {
        method: 'GET',
        url: `/v1/creators/${world.a.creatorId}/exports/payments.csv?period=all&locale=en`,
      },
    ],
  },
  'HEAD /v1/creators/:creatorId/exports/payments.csv': {
    tenancy: 'creator',
    auth: 'second_factor',
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/exports/payments.csv` },
      {
        method: 'HEAD',
        url: `/v1/creators/${world.a.creatorId}/exports/payments.csv?period=all&locale=en`,
      },
    ],
  },
  'GET /v1/creators/:creatorId/statements/:month': {
    tenancy: 'creator',
    auth: 'second_factor',
    // The month before this one, the newest month a statement can be ready for.
    probes: (world) => [
      { method: 'GET', url: `/v1/creators/${world.a.creatorId}/statements/${previousMonth()}` },
    ],
  },
  'HEAD /v1/creators/:creatorId/statements/:month': {
    tenancy: 'creator',
    auth: 'second_factor',
    // The month before this one, the newest month a statement can be ready for.
    probes: (world) => [
      { method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/statements/${previousMonth()}` },
    ],
  },
  'GET /v1/pages/:address': {
    tenancy: 'creator',
    auth: 'public',
    // A's page is a draft: nobody but A's team sees it, under any spelling,
    // and nobody but the team can look at it as a guest or member.
    probes: (world) => [
      { method: 'GET', url: `/v1/pages/${world.a.slug}` },
      { method: 'GET', url: `/v1/pages/${world.a.slug.toUpperCase()}` },
      { method: 'GET', url: `/v1/pages/${world.a.slug}?as=guest` },
      { method: 'GET', url: `/v1/pages/${world.a.slug}?as=${world.a.tierId}` },
    ],
  },
  'HEAD /v1/pages/:address': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [{ method: 'HEAD', url: `/v1/pages/${world.a.slug}` }],
  },
  'GET /v1/pages/:address/posts': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => pagePosts(world, 'GET'),
  },
  'HEAD /v1/pages/:address/posts': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => pagePosts(world, 'HEAD'),
  },
  'GET /v1/pages/:address/posts/:postId': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => pagePost(world, 'GET'),
  },
  'HEAD /v1/pages/:address/posts/:postId': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => pagePost(world, 'HEAD'),
  },
  'POST /v1/pages/:address/views': {
    tenancy: 'creator',
    auth: 'public',
    // A's draft page counts nothing for an outsider; B's page not A's post.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/pages/${world.a.slug}/views`,
        payload: { posts: [{ id: world.a.membersPostId, preview: true }] },
      },
      {
        method: 'POST',
        url: '/v1/pages/kanal-b/views',
        payload: { posts: [{ id: world.a.membersPostId, preview: true }] },
      },
    ],
  },
  'POST /v1/pages/:address/visit': {
    tenancy: 'creator',
    auth: 'public',
    // A's draft page counts no click and no visit (F-87); B's page does not know A's code.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/pages/${world.a.slug}/visit`,
        payload: { link: world.a.shortLinkCode, source: null, referrer: null },
      },
      {
        method: 'POST',
        url: '/v1/pages/kanal-b/visit',
        payload: { link: world.a.shortLinkCode, source: null, referrer: null },
      },
    ],
  },
  'GET /v1/creators/:creatorId/short-links': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/short-links` }],
  },
  'HEAD /v1/creators/:creatorId/short-links': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/short-links` }],
  },
  'POST /v1/creators/:creatorId/short-links': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/short-links`,
        payload: { name: 'Fremder Kanal' },
      },
    ],
  },
  'DELETE /v1/creators/:creatorId/short-links/:linkId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'DELETE',
        url: `/v1/creators/${world.a.creatorId}/short-links/${world.a.shortLinkId}`,
      },
      {
        method: 'DELETE',
        url: `/v1/creators/${world.b.creatorId}/short-links/${world.a.shortLinkId}`,
      },
    ],
  },
  ...['GET', 'HEAD'].reduce<Record<string, MatrixEntry>>((all, method) => {
    all[`${method} /v1/creators/:creatorId/broadcasts`] = {
      tenancy: 'creator',
      auth: 'signed_in',
      probes: (world) => [
        { method: method as 'GET', url: `/v1/creators/${world.a.creatorId}/broadcasts` },
      ],
    };
    all[`${method} /v1/me/page-messages`] = {
      tenancy: 'self',
      auth: 'signed_in',
      probes: () => [{ method: method as 'GET', url: '/v1/me/page-messages' }],
    };
    all[`${method} /v1/me/page-messages/:creatorId`] = {
      tenancy: 'self',
      auth: 'signed_in',
      // A page that sent the outsider nothing is not in their inbox.
      probes: (world) => [
        { method: method as 'GET', url: `/v1/me/page-messages/${world.a.creatorId}` },
      ],
    };
    return all;
  }, {}),
  'POST /v1/creators/:creatorId/broadcasts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/broadcasts`,
        payload: { text: 'Fremd', audience: { group: 'members' } },
      },
      // B names A's tier for its own broadcast.
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/broadcasts`,
        payload: { text: 'Fremd', audience: { group: 'tiers', tierIds: [world.a.tierId] } },
      },
    ],
  },
  'POST /v1/creators/:creatorId/broadcasts/audience': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/broadcasts/audience`,
        payload: { group: 'members' },
      },
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/broadcasts/audience`,
        payload: { group: 'tiers', tierIds: [world.a.tierId] },
      },
    ],
  },
  'POST /v1/me/page-messages/:creatorId/read': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [{ method: 'POST', url: `/v1/me/page-messages/${world.a.creatorId}/read` }],
  },
  'GET /v1/creators/:creatorId/promo-codes': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/promo-codes` }],
  },
  'HEAD /v1/creators/:creatorId/promo-codes': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/promo-codes` }],
  },
  'POST /v1/creators/:creatorId/promo-codes': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/promo-codes`,
        payload: {
          code: 'FREMD',
          percent: 50,
          months: 1,
          tierId: null,
          lastDay: null,
          maxRedemptions: null,
        },
      },
      // A code of B for A's tier.
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/promo-codes`,
        payload: {
          code: 'FREMD',
          percent: 50,
          months: 1,
          tierId: world.a.tierId,
          lastDay: null,
          maxRedemptions: null,
        },
      },
    ],
  },
  'POST /v1/creators/:creatorId/promo-codes/:promoId/end': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/promo-codes/${world.a.promoCodeId}/end`,
      },
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/promo-codes/${world.a.promoCodeId}/end`,
      },
    ],
  },
  'POST /v1/creators/:creatorId/promo-codes/check': {
    tenancy: 'creator',
    auth: 'public',
    // A's draft page tells nothing of its codes; B's page does not know A's code or tier.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/promo-codes/check`,
        payload: {
          code: world.a.promoCode,
          tierId: world.a.tierId,
          currency: 'CHF',
          interval: 'month',
        },
      },
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/promo-codes/check`,
        payload: {
          code: world.a.promoCode,
          tierId: world.a.tierId,
          currency: 'CHF',
          interval: 'month',
        },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/currency': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/creators/${world.a.creatorId}/currency`,
        payload: { currency: 'EUR' },
      },
    ],
  },
  'POST /v1/creators/:creatorId/tiers': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/tiers`,
        payload: tierPayload,
      },
    ],
  },
  'PUT /v1/creators/:creatorId/tiers/:tierId': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A's tier, at A and as if it were one's own.
    probes: (world) => offerProbes(world, 'PUT', 'tiers', world.a.tierId, '', tierPayload),
  },
  'DELETE /v1/creators/:creatorId/tiers/:tierId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => offerProbes(world, 'DELETE', 'tiers', world.a.tierId, ''),
  },
  'POST /v1/creators/:creatorId/tiers/:tierId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => offerProbes(world, 'POST', 'tiers', world.a.tierId, '/restore'),
  },
  'POST /v1/creators/:creatorId/products': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Selling A's file in one's own shop, or in A's.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/products`,
        payload: productPayload(world),
      },
      {
        method: 'POST',
        url: `/v1/creators/${world.b.creatorId}/products`,
        payload: productPayload(world),
      },
    ],
  },
  'PUT /v1/creators/:creatorId/products/:productId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      offerProbes(world, 'PUT', 'products', world.a.productId, '', productPayload(world)),
  },
  'DELETE /v1/creators/:creatorId/products/:productId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => offerProbes(world, 'DELETE', 'products', world.a.productId, ''),
  },
  'POST /v1/creators/:creatorId/products/:productId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => offerProbes(world, 'POST', 'products', world.a.productId, '/restore'),
  },
  'GET /v1/creators/:creatorId/posts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postList(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/posts': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postList(world, 'HEAD'),
  },
  'POST /v1/creators/:creatorId/posts': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Posting at A, showing A's picture in a post of one's own, or putting
    // one's own post in A's collection.
    probes: (world) => [
      ...[world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'POST' as const,
        url: `/v1/creators/${creatorId}/posts`,
        payload: postPayload(world),
      })),
      {
        method: 'POST' as const,
        url: `/v1/creators/${world.b.creatorId}/posts`,
        payload: { ...postPayload(world), kind: 'text', media: [], tags: ['Eigenes'] },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/posts/bulk': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Opening A's posts to everyone, at A and as if they were one's own.
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'PUT' as const,
        url: `/v1/creators/${creatorId}/posts/bulk`,
        payload: {
          postIds: [world.a.membersPostId, world.a.pollPostId],
          access: { audience: 'public', tierIds: [], single: false, later: null },
          priceKind: 'fixed',
          prices: [],
        },
      })),
  },
  'PUT /v1/creators/:creatorId/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postProbes(world, 'PUT', world.a.membersPostId, '', postPayload(world)),
  },
  'DELETE /v1/creators/:creatorId/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postProbes(world, 'DELETE', world.a.membersPostId, ''),
  },
  'POST /v1/creators/:creatorId/posts/:postId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postProbes(world, 'POST', world.a.membersPostId, '/restore'),
  },
  'GET /v1/creators/:creatorId/posts/:postId/media/:mediaId/position': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Where A's fan stopped in A's audio for members.
    probes: (world) => positionProbes(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/posts/:postId/media/:mediaId/position': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => positionProbes(world, 'HEAD'),
  },
  'PUT /v1/creators/:creatorId/posts/:postId/media/:mediaId/position': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Saving a spot in A's audio for members, which would show its length.
    probes: (world) => positionProbes(world, 'PUT', { positionMs: 1_000 }),
  },
  'PUT /v1/creators/:creatorId/posts/:postId/vote': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Answering A's poll on a draft page, which would show the results.
    probes: (world) =>
      postProbes(world, 'PUT', world.a.pollPostId, '/vote', { optionId: world.a.pollOptionId }),
  },
  'GET /v1/creators/:creatorId/posts/:postId/comments': {
    tenancy: 'creator',
    auth: 'public',
    // The comments under A's poll on a draft page, read by anyone outside.
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'GET' as const,
        url: `/v1/creators/${creatorId}/posts/${world.a.pollPostId}/comments`,
      })),
  },
  'HEAD /v1/creators/:creatorId/posts/:postId/comments': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'HEAD' as const,
        url: `/v1/creators/${creatorId}/posts/${world.a.pollPostId}/comments`,
      })),
  },
  'POST /v1/creators/:creatorId/posts/:postId/comments': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Commenting under A's poll, or answering A's fan from one's own page.
    probes: (world) => [
      ...postProbes(world, 'POST', world.a.pollPostId, '/comments', { body: 'Hallo' }),
      ...postProbes(world, 'POST', world.a.pollPostId, '/comments', {
        body: 'Antwort',
        parentId: world.a.commentId,
      }),
    ],
  },
  'DELETE /v1/creators/:creatorId/posts/:postId/comments/:commentId': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Deleting the comment of A's fan.
    probes: (world) =>
      postProbes(world, 'DELETE', world.a.pollPostId, `/comments/${world.a.commentId}`),
  },
  'PUT /v1/creators/:creatorId/posts/:postId/comments/:commentId/pin': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      postProbes(world, 'PUT', world.a.pollPostId, `/comments/${world.a.commentId}/pin`, {
        pinned: true,
      }),
  },
  'POST /v1/creators/:creatorId/posts/:postId/comments/:commentId/report': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      postProbes(world, 'POST', world.a.pollPostId, `/comments/${world.a.commentId}/report`, {
        reason: 'harassment',
        description: 'Gemeldet',
      }),
  },
  'PUT /v1/creators/:creatorId/posts/:postId/heart': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A heart for A's poll, which would tell how many A's post has.
    probes: (world) => postProbes(world, 'PUT', world.a.pollPostId, '/heart', { hearted: true }),
  },
  'PUT /v1/creators/:creatorId/follow': {
    tenancy: 'creator',
    auth: 'signed_in',
    // Following A's page, which takes no outsider (F-41).
    probes: (world) => [{ method: 'PUT', url: `/v1/creators/${world.a.creatorId}/follow` }],
  },
  'DELETE /v1/creators/:creatorId/follow': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'DELETE', url: `/v1/creators/${world.a.creatorId}/follow` }],
  },
  'POST /v1/creators/:creatorId/follow/link': {
    tenancy: 'creator',
    auth: 'public',
    // A confirmation link for A's page, which would name it in the e-mail.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/follow/link`,
        payload: { email: world.outsiderFanEmail, locale: 'de-CH' },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/posts/:postId/pin': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => postProbes(world, 'PUT', world.a.pollPostId, '/pin', { pinned: true }),
  },
  'PUT /v1/creators/:creatorId/post-defaults': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A's defaults, or A's tier and template in one's own.
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'PUT' as const,
        url: `/v1/creators/${creatorId}/post-defaults`,
        payload: {
          audience: 'tiers',
          tierIds: [world.a.tierId],
          single: true,
          priceTemplateId: world.a.priceTemplateId,
        },
      })),
  },
  'POST /v1/creators/:creatorId/price-templates': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/price-templates`,
        payload: templatePayload,
      },
    ],
  },
  'PUT /v1/creators/:creatorId/price-templates/:templateId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'PUT' as const,
        url: `/v1/creators/${creatorId}/price-templates/${world.a.priceTemplateId}`,
        payload: templatePayload,
      })),
  },
  'DELETE /v1/creators/:creatorId/price-templates/:templateId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
        method: 'DELETE' as const,
        url: `/v1/creators/${creatorId}/price-templates/${world.a.priceTemplateId}`,
      })),
  },
  'POST /v1/creators/:creatorId/collections': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A collection at A; its title is A's, so the answer would show it is taken.
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/collections`,
        payload: { title: world.a.collectionTitle, description: '' },
      },
    ],
  },
  'PUT /v1/creators/:creatorId/collections/:collectionId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => collectionProbes(world, 'PUT', '', { title: 'Übernommen', description: '' }),
  },
  'DELETE /v1/creators/:creatorId/collections/:collectionId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => collectionProbes(world, 'DELETE', ''),
  },
  'PUT /v1/creators/:creatorId/collections/:collectionId/order': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) =>
      collectionProbes(world, 'PUT', '/order', { postIds: [world.a.membersPostId] }),
  },
  'POST /v1/creators/:creatorId/collections/:collectionId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => collectionProbes(world, 'POST', '/restore'),
  },
  'GET /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaList(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaList(world, 'HEAD'),
  },
  'GET /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'GET', ''),
  },
  'HEAD /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'HEAD', ''),
  },
  'DELETE /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'DELETE', ''),
  },
  'POST /v1/creators/:creatorId/media/:mediaId/complete': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'POST', '/complete'),
  },
  'POST /v1/creators/:creatorId/media/:mediaId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'POST', '/restore'),
  },
  'GET /v1/creators/:creatorId/media/:mediaId/files/:variant': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => mediaFiles(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/media/:mediaId/files/:variant': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => mediaFiles(world, 'HEAD'),
  },
  'GET /v1/onboarding': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/onboarding' }],
  },
  'HEAD /v1/onboarding': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/onboarding' }],
  },
  'GET /v1/onboarding/addresses': {
    tenancy: 'none',
    auth: 'signed_in',
    // Whether A's address is taken is no secret (anyone trying to take it
    // learns it); its alternatives repeat it, so the probe asks for another.
    probes: () => [{ method: 'GET', url: '/v1/onboarding/addresses?address=frei-fuer-alle' }],
  },
  'HEAD /v1/onboarding/addresses': {
    tenancy: 'none',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/onboarding/addresses?address=frei-fuer-alle' }],
  },
  'PUT /v1/onboarding/name': {
    tenancy: 'self',
    auth: 'signed_in',
    // Taking A's address must fail without a word about A.
    probes: (world) => [
      {
        method: 'PUT',
        url: '/v1/onboarding/name',
        payload: {
          name: 'Fremde Seite',
          address: world.a.slug,
          birthDate: { day: '1', month: '1', year: '1990' },
          measurementConsent: false,
          patreonMovePlanned: false,
        },
      },
    ],
  },
  'PUT /v1/onboarding/consent': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'PUT',
        url: '/v1/onboarding/consent',
        payload: {
          guardianName: world.a.guardianName,
          guardianEmail: world.a.guardianEmail,
          locale: 'de-CH',
        },
      },
    ],
  },
  'PUT /v1/onboarding/types': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [
      {
        method: 'PUT',
        url: '/v1/onboarding/types',
        payload: { types: ['music'], continue: false },
      },
    ],
  },
  'PUT /v1/onboarding/areas': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [
      {
        method: 'PUT',
        url: '/v1/onboarding/areas',
        payload: { on: ['posts'], off: [], continue: false },
      },
    ],
  },
  'PUT /v1/onboarding/look': {
    tenancy: 'self',
    auth: 'signed_in',
    // Showing A's pictures on one's own page.
    probes: (world) => [
      {
        method: 'PUT',
        url: '/v1/onboarding/look',
        payload: {
          accentColor: '#ffb38c',
          avatarId: world.a.avatarId,
          coverId: world.a.mediaId,
          continue: false,
        },
      },
    ],
  },
  'PUT /v1/onboarding/offer': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [
      {
        method: 'PUT',
        url: '/v1/onboarding/offer',
        payload: { kind: 'tier', name: 'Mitglied', amount: 500, continue: false },
      },
    ],
  },
  'GET /v1/guardian-consents/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => consentLinks(world, 'GET', ''),
  },
  'HEAD /v1/guardian-consents/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => consentLinks(world, 'HEAD', ''),
  },
  'POST /v1/guardian-consents/:token/give': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) =>
      consentLinks(world, 'POST', '/give').map((probe) => ({
        ...probe,
        payload: {
          name: 'Fremde Person',
          birthDate: { day: '1', month: '1', year: '1970' },
          authority: true,
          agree: true,
          textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
        },
      })),
  },
  'POST /v1/guardian-consents/:token/revoke': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => consentLinks(world, 'POST', '/revoke'),
  },
  'GET /v1/payout-setup/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => payoutSetupLinks(world, 'GET', ''),
  },
  'HEAD /v1/payout-setup/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => payoutSetupLinks(world, 'HEAD', ''),
  },
  'POST /v1/payout-setup/:token/link': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) =>
      payoutSetupLinks(world, 'POST', '/link').map((probe) => ({
        ...probe,
        payload: { country: 'CH' },
      })),
  },
  'POST /v1/payout-setup/:token/sync': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => payoutSetupLinks(world, 'POST', '/sync'),
  },
  'GET /v1/appeals/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => appealLinks(world, 'GET'),
  },
  'HEAD /v1/appeals/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => appealLinks(world, 'HEAD'),
  },
  'POST /v1/appeals/:token': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) =>
      appealLinks(world, 'POST').map((probe) => ({
        ...probe,
        payload: { text: 'Bitte prüft das nochmals.' },
      })),
  },
  'GET /v1/notifications/unsubscribe': {
    tenancy: 'none',
    auth: 'public',
    probes: (world) => unsubscribeLinks(world, 'GET', '/v1/notifications/unsubscribe'),
  },
  'HEAD /v1/notifications/unsubscribe': {
    tenancy: 'none',
    auth: 'public',
    probes: (world) => unsubscribeLinks(world, 'HEAD', '/v1/notifications/unsubscribe'),
  },
  'POST /v1/notifications/unsubscribe': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => [
      ...unsubscribeLinks(world, 'POST', '/v1/notifications/unsubscribe'),
      // As a mail program sends it (RFC 8058).
      ...unsubscribeLinks(world, 'POST', '/v1/notifications/unsubscribe').map((probe) => ({
        ...probe,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'List-Unsubscribe=One-Click',
      })),
    ],
  },
  'GET /v1/notifications/link': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => unsubscribeLinks(world, 'GET', '/v1/notifications/link'),
  },
  'HEAD /v1/notifications/link': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) => unsubscribeLinks(world, 'HEAD', '/v1/notifications/link'),
  },
  'PUT /v1/notifications/link': {
    tenancy: 'link',
    auth: 'public',
    probes: (world) =>
      unsubscribeLinks(world, 'PUT', '/v1/notifications/link').map((probe) => ({
        ...probe,
        payload: { email: false },
      })),
  },
  'GET /v1/me/profile': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/profile' }],
  },
  'HEAD /v1/me/profile': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/profile' }],
  },
  'PUT /v1/me/profile': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'PUT', url: '/v1/me/profile', payload: { displayName: 'Fremd' } }],
  },
  'GET /v1/me/orders': {
    tenancy: 'self',
    auth: 'signed_in',
    // The purchases of whoever asks: never those of A's fan.
    probes: () => [{ method: 'GET', url: '/v1/me/orders' }],
  },
  'HEAD /v1/me/orders': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/orders' }],
  },
  'GET /v1/me/subscriptions': {
    tenancy: 'self',
    auth: 'signed_in',
    // The memberships of whoever asks: never those of A's fan.
    probes: () => [{ method: 'GET', url: '/v1/me/subscriptions' }],
  },
  'HEAD /v1/me/subscriptions': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/subscriptions' }],
  },
  ...memberActions(),
  ...memberReceipts(),
  'GET /v1/me/library': {
    tenancy: 'self',
    auth: 'signed_in',
    // The library of whoever asks: never A's fan's memberships or spots.
    probes: () => [{ method: 'GET', url: '/v1/me/library' }],
  },
  'HEAD /v1/me/library': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/library' }],
  },
  'GET /v1/me/library/creators/:creatorId/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    // A post of A read as a deleted purchase: neither at A nor through B.
    probes: (world) => libraryPostProbes(world, 'GET'),
  },
  'HEAD /v1/me/library/creators/:creatorId/posts/:postId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => libraryPostProbes(world, 'HEAD'),
  },
  'GET /v1/me/exports': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/exports' }],
  },
  'HEAD /v1/me/exports': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/exports' }],
  },
  'POST /v1/me/exports': {
    tenancy: 'self',
    auth: 'signed_in',
    // Asking for one's own export lists one's own, never A's fan's.
    probes: () => [{ method: 'POST', url: '/v1/me/exports', payload: { locale: 'de-CH' } }],
  },
  'GET /v1/me/exports/:exportId/download': {
    tenancy: 'self',
    auth: 'signed_in',
    // The archive of A's fan, by its id.
    probes: (world) => [{ method: 'GET', url: `/v1/me/exports/${world.a.exportId}/download` }],
  },
  'HEAD /v1/me/exports/:exportId/download': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/me/exports/${world.a.exportId}/download` }],
  },
  'GET /v1/me/deletion': {
    tenancy: 'self',
    auth: 'signed_in',
    // What a deletion does to one's own account: never A's pages or address.
    probes: () => [{ method: 'GET', url: '/v1/me/deletion' }],
  },
  'HEAD /v1/me/deletion': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/deletion' }],
  },
  'POST /v1/me/deletion': {
    tenancy: 'self',
    auth: 'signed_in',
    // Typing A's owner's or A's fan's address deletes no one: only one's
    // own address counts, and only for one's own account.
    probes: (world) => [
      { method: 'POST', url: '/v1/me/deletion', payload: { confirm: world.a.ownerEmail } },
      { method: 'POST', url: '/v1/me/deletion', payload: { confirm: world.a.fanEmail } },
    ],
  },
  // ── Discovery feed (F-29): A's page is a draft, so it is never listed ──
  'GET /v1/discover': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      { method: 'GET', url: '/v1/discover' },
      { method: 'GET', url: `/v1/discover?q=${encodeURIComponent(world.a.slug)}` },
      { method: 'GET', url: '/v1/discover?q=geheim' },
      { method: 'GET', url: '/v1/discover?category=music&limit=48' },
    ],
  },
  'HEAD /v1/discover': {
    tenancy: 'creator',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/discover' }],
  },
  'GET /v1/discover/profiles/:address': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      { method: 'GET', url: `/v1/discover/profiles/${world.a.slug}` },
      { method: 'GET', url: `/v1/discover/profiles/${world.a.slug.toUpperCase()}` },
    ],
  },
  'HEAD /v1/discover/profiles/:address': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [{ method: 'HEAD', url: `/v1/discover/profiles/${world.a.slug}` }],
  },
  'GET /v1/discover/cards': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [
      { method: 'GET', url: `/v1/discover/cards?ids=${world.a.creatorId}` },
      { method: 'GET', url: `/v1/discover/cards?ids=${world.a.creatorId},${world.b.creatorId}` },
    ],
  },
  'HEAD /v1/discover/cards': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => [{ method: 'HEAD', url: `/v1/discover/cards?ids=${world.a.creatorId}` }],
  },
  'GET /v1/me/watchlist': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/watchlist' }],
  },
  'HEAD /v1/me/watchlist': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/watchlist' }],
  },
  'PUT /v1/me/watchlist/:creatorId': {
    tenancy: 'self',
    auth: 'signed_in',
    // A draft cannot be saved, nor found through the answer.
    probes: (world) => [{ method: 'PUT', url: `/v1/me/watchlist/${world.a.creatorId}` }],
  },
  'DELETE /v1/me/watchlist/:creatorId': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [{ method: 'DELETE', url: `/v1/me/watchlist/${world.a.creatorId}` }],
  },
  'POST /v1/me/watchlist/merge': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/me/watchlist/merge',
        payload: { creatorIds: [world.a.creatorId] },
      },
    ],
  },
  'GET /v1/me/recommendation': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/recommendation' }],
  },
  'HEAD /v1/me/recommendation': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/recommendation' }],
  },
  'PUT /v1/me/recommendation': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'PUT', url: '/v1/me/recommendation', payload: { enabled: true } }],
  },
  'DELETE /v1/me/recommendation/history': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'DELETE', url: '/v1/me/recommendation/history' }],
  },
  'POST /v1/me/recommendation/signals': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/me/recommendation/signals',
        payload: { kind: 'profile', creatorId: world.a.creatorId },
      },
    ],
  },
  'GET /v1/me/notifications': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/notifications' }],
  },
  'HEAD /v1/me/notifications': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/notifications' }],
  },
  // The bell (F-96 point 2): rows of others, at A or anywhere, never show.
  'GET /v1/me/bell': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/me/bell' }],
  },
  'HEAD /v1/me/bell': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/me/bell' }],
  },
  'POST /v1/me/bell/read': {
    tenancy: 'self',
    auth: 'signed_in',
    // Rows of A's team and A's fan, named by their ids: they stay unread.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/me/bell/read',
        payload: { ids: [world.a.bellMentionId, world.a.bellAnswerId] },
      },
      { method: 'POST', url: '/v1/me/bell/read', payload: { all: true } },
    ],
  },
  'PUT /v1/me/notifications/:creatorId': {
    tenancy: 'self',
    auth: 'signed_in',
    // Choices at A for someone who is no fan of A.
    probes: (world) => [
      {
        method: 'PUT',
        url: `/v1/me/notifications/${world.a.creatorId}`,
        payload: { kind: 'new_post', email: false },
      },
    ],
  },
  'POST /v1/reports': {
    tenancy: 'self',
    auth: 'signed_in',
    // Reports on A's draft page and its posts: not public, so nothing to report.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/reports',
        payload: {
          kind: 'report',
          target: { type: 'post', creatorId: world.a.creatorId, id: world.a.membersPostId },
          reason: 'other',
          description: 'Bitte prüfen.',
        },
      },
      {
        method: 'POST',
        url: '/v1/reports',
        payload: {
          kind: 'copyright',
          target: { type: 'page', creatorId: world.a.creatorId, id: world.a.creatorId },
          description: 'Mein Bild.',
          rightsHolder: 'Jemand',
          work: 'Ein Bild',
        },
      },
    ],
  },
  'GET /v1/system-messages': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/system-messages' }],
  },
  'HEAD /v1/system-messages': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/system-messages' }],
  },
  'GET /v1/creators/:creatorId/locks': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'GET', url: `/v1/creators/${world.a.creatorId}/locks` }],
  },
  'HEAD /v1/creators/:creatorId/locks': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [{ method: 'HEAD', url: `/v1/creators/${world.a.creatorId}/locks` }],
  },
  ...recoveryMatrix(),
  ...ADMIN_MATRIX,
};

/**
 * Unsubscribe links an outsider might make for A's fan: signed with another
 * key, with a changed signature, for someone who does not exist, or no link
 * at all. A real link is the fan's own, sent in a post e-mail.
 */
/** The month before this one in Zurich, as `YYYY-MM`. */
function previousMonth(): string {
  return monthKey(addCalendarMonths(dayOf(PLATFORM_TIME_ZONE, new Date()), -1));
}

function unsubscribeLinks(world: World, method: 'GET' | 'HEAD' | 'POST' | 'PUT', path: string) {
  const target = { userId: world.a.fanId, creatorId: world.a.creatorId, kind: 'new_post' } as const;
  const key = loadApiConfig().emailLinkKey;
  const real = signUnsubscribe(key, target);
  const tokens = [
    signUnsubscribe(randomBytes(32), target),
    `${real.slice(0, -2)}${real.endsWith('AA') ? 'BB' : 'AA'}`,
    signUnsubscribe(key, { ...target, userId: randomUUID() }),
    'kaputt',
  ];
  return tokens.map((t) => ({ method, url: `${path}?t=${encodeURIComponent(t)}` }));
}

/**
 * Links an outsider might try: A's request by its id, and well-formed
 * tokens that belong to nobody. The real token is A's guardian's secret.
 */
function consentLinks(world: World, method: 'GET' | 'HEAD' | 'POST', suffix: string) {
  const real = world.consentToken;
  const almost = `${real.slice(0, 42)}${real.endsWith('x') ? 'y' : 'x'}`;
  return [world.a.consentId, 'A'.repeat(43), almost].map((token) => ({
    method,
    url: `/v1/guardian-consents/${token}${suffix}`,
  }));
}

/**
 * Tokens that are not a payout setup link of A (F-53): A's id, a made-up
 * token, and the token of A's consent request, which is another kind of
 * link, with one character changed and as it is.
 */
function payoutSetupLinks(world: World, method: 'GET' | 'HEAD' | 'POST', suffix: string) {
  const real = world.consentToken;
  const almost = `${real.slice(0, 42)}${real.endsWith('x') ? 'y' : 'x'}`;
  return [world.a.creatorId, 'A'.repeat(43), almost, real].map((token) => ({
    method,
    url: `/v1/payout-setup/${token}${suffix}`,
  }));
}

/**
 * Tokens that are not the appeal of a lock (F-49): A's id, a made-up
 * token, and the token of A's consent request, which is another kind of
 * link, with one character changed and as it is.
 */
function appealLinks(world: World, method: 'GET' | 'HEAD' | 'POST') {
  const real = world.consentToken;
  const almost = `${real.slice(0, 42)}${real.endsWith('x') ? 'y' : 'x'}`;
  return [world.a.creatorId, 'A'.repeat(43), almost, real].map((token) => ({
    method,
    url: `/v1/appeals/${token}`,
  }));
}

/** A's files, asked for directly and through B's address. */
function mediaOf(world: World, method: 'GET' | 'HEAD' | 'POST' | 'DELETE', suffix: string) {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/media/${world.a.mediaId}${suffix}`,
  }));
}

function mediaList(world: World, method: 'GET' | 'HEAD') {
  const url = `/v1/creators/${world.a.creatorId}/media`;
  return [
    { method, url },
    { method, url: `${url}?in=trash` },
  ];
}

/** Every stored version of A's protected file, and A's public profile picture. */
function mediaFiles(world: World, method: 'GET' | 'HEAD') {
  const file = (creatorId: string, mediaId: string, variant: string) => ({
    method,
    url: `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`,
  });
  return [
    file(world.a.creatorId, world.a.mediaId, 'original'),
    file(world.a.creatorId, world.a.mediaId, 'w480'),
    file(world.a.creatorId, world.a.mediaId, 'blur-3'),
    file(world.b.creatorId, world.a.mediaId, 'original'),
    file(world.a.creatorId, world.a.avatarId, 's400'),
    file(world.a.creatorId, world.a.avatarId, 'original'),
    // The paid picture in A's answer to A's fan (section 24).
    file(world.a.creatorId, world.a.attachmentMediaId, 'original'),
    file(world.a.creatorId, world.a.attachmentMediaId, 'w480'),
  ];
}

/** A passkey answer that names a credential but proves nothing. */
function assertion(credentialId: string) {
  const junk = Buffer.from('nicht signiert').toString('base64url');
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: { clientDataJSON: junk, authenticatorData: junk, signature: junk },
    clientExtensionResults: {},
  };
}

function registration(credentialId: string) {
  const junk = Buffer.from('nicht signiert').toString('base64url');
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: { clientDataJSON: junk, attestationObject: junk },
    clientExtensionResults: {},
  };
}

const tierPayload = {
  name: 'Übernommen',
  benefits: ['Übernommen'],
  seatLimit: null,
  prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
};

const productPayload = (world: World) => ({
  name: 'Übernommen',
  description: '',
  priceKind: 'fixed',
  prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false }],
  fileIds: [world.a.productFileId],
  licenseKeys: ['UEBERNOMMEN-1'],
});

const postPayload = (world: World) => ({
  kind: 'image',
  title: 'Übernommen',
  body: { free: 'Übernommen', locked: '' },
  media: [{ id: world.a.mediaId, locked: false }],
  pollOptions: [],
  linkUrl: null,
  access: { audience: 'public', tierIds: [], single: false, later: null },
  priceKind: 'fixed',
  prices: [],
  status: 'published',
  publishAt: null,
  visibility: 'glass',
  glass: null,
  tags: [],
  collectionIds: [world.a.collectionId],
  email: true,
});

/** A's collection, addressed at A and at the outsider's own creator B. */
function collectionProbes(
  world: World,
  method: 'PUT' | 'DELETE' | 'POST',
  suffix: string,
  payload?: object,
): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/collections/${world.a.collectionId}${suffix}`,
    ...(payload === undefined ? {} : { payload }),
  }));
}

const templatePayload = {
  name: 'Übernommen',
  priceKind: 'fixed',
  prices: [{ currency: 'CHF', amount: 100, suggestedAmount: null, converted: false }],
};

/** A's posts as the team lists them, and more of them after a cursor. */
function postList(world: World, method: 'GET' | 'HEAD'): InjectOptions[] {
  const cursor = Buffer.from(`2030-01-01T00:00:00.000Z|${world.a.membersPostId}`).toString(
    'base64url',
  );
  return [
    { method, url: `/v1/creators/${world.a.creatorId}/posts` },
    { method, url: `/v1/creators/${world.a.creatorId}/posts?cursor=${cursor}` },
    { method, url: `/v1/creators/${world.b.creatorId}/posts?cursor=${cursor}` },
  ];
}

/** More posts of A's draft page, as anyone and as a preview. */
function pagePosts(world: World, method: 'GET' | 'HEAD'): InjectOptions[] {
  const cursor = Buffer.from(world.a.membersPostId).toString('base64url');
  return [
    { method, url: `/v1/pages/${world.a.slug}/posts` },
    { method, url: `/v1/pages/${world.a.slug}/posts?cursor=${cursor}` },
    { method, url: `/v1/pages/${world.a.slug}/posts?as=guest` },
    { method, url: `/v1/pages/${world.a.slug}/posts?as=${world.a.tierId}` },
    // Searching and narrowing A's posts, and A's collection on B's page.
    { method, url: `/v1/pages/${world.a.slug}/posts?q=Gesperrter&as=guest` },
    { method, url: `/v1/pages/${world.a.slug}/posts?tag=${world.a.postTag}` },
    { method, url: `/v1/pages/${world.a.slug}/posts?collection=${world.a.collectionId}` },
    { method, url: `/v1/pages/kanal-b/posts?collection=${world.a.collectionId}` },
  ];
}

/** One post of A on A's draft page, and on B's page. */
function pagePost(world: World, method: 'GET' | 'HEAD'): InjectOptions[] {
  return [
    { method, url: `/v1/pages/${world.a.slug}/posts/${world.a.membersPostId}` },
    { method, url: `/v1/pages/kanal-b/posts/${world.a.membersPostId}` },
  ];
}

/** A post of A, addressed at A and at the outsider's own creator B. */
function postProbes(
  world: World,
  method: 'PUT' | 'DELETE' | 'POST',
  postId: string,
  suffix: string,
  payload?: object,
): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/posts/${postId}${suffix}`,
    ...(payload === undefined ? {} : { payload }),
  }));
}

/** A's post for members as the studio opens it, at A and at the outsider's B (F-87). */
function studioPostProbes(world: World, method: 'GET' | 'HEAD'): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/studio/posts/${world.a.membersPostId}`,
  }));
}

/** A's post for members as a bought post in the trash, at A and at the outsider's B (F-59). */
function libraryPostProbes(world: World, method: 'GET' | 'HEAD'): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/me/library/creators/${creatorId}/posts/${world.a.membersPostId}`,
  }));
}

/** A's audio in A's post, addressed at A and at the outsider's own creator B. */
function positionProbes(
  world: World,
  method: 'GET' | 'HEAD' | 'PUT',
  payload?: object,
): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/posts/${world.a.audioPostId}/media/${world.a.audioMediaId}/position`,
    ...(payload === undefined ? {} : { payload }),
  }));
}

/** A tier or product of A, addressed at A and at the outsider's own creator B. */
function offerProbes(
  world: World,
  method: 'PUT' | 'DELETE' | 'POST',
  kind: 'tiers' | 'products',
  id: string,
  suffix: string,
  payload?: object,
): InjectOptions[] {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/${kind}/${id}${suffix}`,
    ...(payload === undefined ? {} : { payload }),
  }));
}

/**
 * The actions on one's own memberships (section 20): every outsider asks
 * about A's fan's and A's guest's memberships, which are no business of
 * theirs, and about one that does not exist.
 */
/**
 * The payment recovery (section 21). Through the e-mail link, an outsider
 * tries links signed with another key, with a changed signature, for a
 * recovery that does not exist, and no link at all; signed in, they ask
 * about A's fan's and A's guest's memberships and one that does not exist.
 */
function recoveryMatrix(): Record<string, MatrixEntry> {
  const actions: readonly (readonly [string, object])[] = [
    ['', {}],
    ['/checkout', { returnUrl: '/zahlung', locale: 'de-CH' }],
    ['/apply', { checkoutId: 'cs_test_fremd' }],
    ['/retry', {}],
  ];
  const entries: Record<string, MatrixEntry> = {};
  for (const [suffix, payload] of actions) {
    entries[`POST /v1/recovery-link${suffix}`] = {
      tenancy: 'link',
      auth: 'public',
      probes: (world) =>
        recoveryLinks(world).map((token) => ({
          method: 'POST',
          url: `/v1/recovery-link${suffix}`,
          payload: { ...payload, token },
        })),
    };
    const methods = suffix === '' ? (['GET', 'HEAD'] as const) : (['POST'] as const);
    for (const method of methods) {
      entries[`${method} /v1/me/subscriptions/:subscriptionId/recovery${suffix}`] = {
        tenancy: 'self',
        auth: 'signed_in',
        probes: (world) =>
          [world.a.paidMembershipId, world.a.guestMembershipId, randomUUID()].map((id) => ({
            method,
            url: `/v1/me/subscriptions/${id}/recovery${suffix}`,
            ...(method === 'POST' ? { payload } : {}),
          })),
      };
    }
  }
  return entries;
}

function recoveryLinks(world: World): string[] {
  const target = { recoveryId: randomUUID(), creatorId: world.a.creatorId };
  const key = loadApiConfig().emailLinkKey;
  const real = signRecoveryLink(key, target);
  return [
    signRecoveryLink(randomBytes(32), target),
    `${real.slice(0, -2)}${real.endsWith('AA') ? 'BB' : 'AA'}`,
    real,
    'kaputt',
  ];
}

/**
 * The credit note of a refund through an order (section 22): A's refund
 * through A's orders, with another browser's purchase key, and through B.
 */
function orderCreditNotes(): Record<string, MatrixEntry> {
  const entries: Record<string, MatrixEntry> = {};
  for (const method of ['GET', 'HEAD'] as const) {
    entries[`${method} /v1/creators/:creatorId/orders/:orderId/refunds/:refundId/credit-note`] = {
      tenancy: 'creator',
      auth: 'public',
      probes: (world) => {
        const otherKey = { [purchaseKeyCookie(loadApiConfig()).name]: newToken() };
        const note = (creatorId: string, orderId: string) =>
          `/v1/creators/${creatorId}/orders/${orderId}/refunds/${world.a.refundId}/credit-note`;
        return [
          { method, url: note(world.a.creatorId, world.a.orderId) },
          { method, url: note(world.a.creatorId, world.a.guestOrderId), cookies: otherKey },
          { method, url: note(world.b.creatorId, world.a.orderId) },
        ];
      },
    };
  }
  return entries;
}

/** A's member's receipts (F-64): the list and the PDF, by membership and payment. */
function memberReceipts(): Record<string, MatrixEntry> {
  const entries: Record<string, MatrixEntry> = {};
  for (const method of ['GET', 'HEAD'] as const) {
    entries[`${method} /v1/me/subscriptions/:subscriptionId/payments`] = {
      tenancy: 'self',
      auth: 'signed_in',
      probes: (world) =>
        [world.a.paidMembershipId, world.a.membershipId, randomUUID()].map((id) => ({
          method,
          url: `/v1/me/subscriptions/${id}/payments`,
        })),
    };
    entries[`${method} /v1/me/subscriptions/:subscriptionId/payments/:paymentId/receipt`] = {
      tenancy: 'self',
      auth: 'signed_in',
      probes: (world) => [
        {
          method,
          url: `/v1/me/subscriptions/${world.a.paidMembershipId}/payments/${world.a.membershipPaymentId}/receipt`,
        },
        {
          method,
          url: `/v1/me/subscriptions/${world.a.membershipId}/payments/${world.a.membershipPaymentId}/receipt`,
        },
      ],
    };
    entries[
      `${method} /v1/me/subscriptions/:subscriptionId/payments/:paymentId/refunds/:refundId/credit-note`
    ] = {
      tenancy: 'self',
      auth: 'signed_in',
      probes: (world) =>
        [world.a.paidMembershipId, world.a.membershipId].map((id) => ({
          method,
          url: `/v1/me/subscriptions/${id}/payments/${world.a.membershipPaymentId}/refunds/${world.a.refundId}/credit-note`,
        })),
    };
  }
  return entries;
}

function memberActions(): Record<string, MatrixEntry> {
  const actions: readonly (readonly [
    'GET' | 'HEAD' | 'POST' | 'DELETE',
    string,
    object | undefined,
  ])[] = [
    ['GET', '/plans', undefined],
    ['HEAD', '/plans', undefined],
    ['GET', '/offer?reason=too_expensive', undefined],
    ['HEAD', '/offer?reason=too_expensive', undefined],
    ['POST', '/pause', { months: 1 }],
    ['DELETE', '/pause', undefined],
    ['POST', '/change', { tierId: randomUUID(), interval: 'month' }],
    ['DELETE', '/change', undefined],
    ['POST', '/cancel', { reason: 'no_time', declined: 'pause' }],
    ['DELETE', '/cancel', undefined],
    ['POST', '/offer', { reason: 'too_expensive', kind: 'discount' }],
    ['POST', '/refresh', undefined],
  ];
  return Object.fromEntries(
    actions.map(([method, suffix, payload]) => [
      `${method} /v1/me/subscriptions/:subscriptionId${suffix.replace(/\?.*$/, '')}`,
      {
        tenancy: 'self',
        auth: 'signed_in',
        probes: (world: World) =>
          [world.a.membershipId, world.a.guestMembershipId, randomUUID()].map((id) => ({
            method,
            url: `/v1/me/subscriptions/${id}${suffix}`,
            ...(payload === undefined ? {} : { payload }),
          })),
      } satisfies MatrixEntry,
    ]),
  );
}
