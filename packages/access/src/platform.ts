import type { Database } from '@aera/db';
import {
  createAccessControl,
  type AccessControl,
  type MediaHolders,
  type ResourceResolvers,
} from './access-control.js';
import {
  broadcastBatchResolvers,
  broadcastMediaHolders,
  broadcastResolvers,
} from './broadcasts.js';
import { channelBatchResolvers, channelMediaHolders, channelResolvers } from './channels.js';
import { forumBatchResolvers, forumMediaHolders, forumResolvers } from './forum.js';
import { attachmentMediaHolders, inboxBatchResolvers, inboxResolvers } from './inbox.js';
import {
  offerResolvers,
  postBatchResolvers,
  postMediaHolders,
  postResolvers,
  productFileHolders,
  productPictureHolders,
} from './resolvers.js';

export interface PlatformAccessDeps {
  readonly db: Database;
  /**
   * Rules a test puts in place of those of the platform; a type given here
   * answers lists too, through its single resolver.
   */
  readonly resolvers?: ResourceResolvers;
  readonly mediaHolders?: readonly MediaHolders[];
  readonly now?: () => Date;
  /** Days a guest's browser sees what it bought (F-55); only the API serves guests. */
  readonly guestPurchaseDays?: number;
}

/**
 * The access check with the rules of every section. The API, the worker and
 * any later process build it here, so that all of them decide alike.
 */
export function createPlatformAccess({
  db,
  resolvers = {},
  mediaHolders = [],
  now,
  guestPurchaseDays,
}: PlatformAccessDeps): AccessControl {
  return createAccessControl({
    db,
    resolvers: {
      ...offerResolvers,
      ...postResolvers,
      ...inboxResolvers,
      ...broadcastResolvers,
      ...forumResolvers,
      ...channelResolvers,
      ...resolvers,
    },
    batchResolvers: Object.fromEntries(
      Object.entries({
        ...postBatchResolvers,
        ...inboxBatchResolvers,
        ...broadcastBatchResolvers,
        ...forumBatchResolvers,
        ...channelBatchResolvers,
      }).filter(([type]) => !(type in resolvers)),
    ),
    mediaHolders: [
      productFileHolders,
      productPictureHolders,
      postMediaHolders,
      attachmentMediaHolders,
      broadcastMediaHolders,
      forumMediaHolders,
      channelMediaHolders,
      ...mediaHolders,
    ],
    ...(now === undefined ? {} : { now }),
    ...(guestPurchaseDays === undefined ? {} : { guestPurchaseDays }),
  });
}
