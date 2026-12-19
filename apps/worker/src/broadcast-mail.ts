import { broadcastMail, signUnsubscribe, type BroadcastMail, type EmailJob } from '@aera/email';
import { ringForBroadcast } from '@aera/db';
import { defaultLocale, isLocale } from '@aera/i18n';
import {
  STALE_AFTER_MS,
  unsubscribeUrl,
  type PostMailDeps,
  type QueuedJob,
  type SendOutcome,
} from './post-mail.js';

/**
 * A broadcast of a page, «Rundnachricht» (§31 part 5b, F-93). The worker
 * asks the one access check who the broadcast's conditions reach now,
 * writes each of them into `broadcast_recipients` (that is the message in
 * their inbox, under «Von {Seite}») and queues one e-mail each, except to a
 * fan who ended the broadcasts of this page by e-mail (F-93 point 1). The
 * team never gets it, nor does a deleted account.
 *
 * Like a post's mailing it is taken on with a lease that each batch renews,
 * and the recipients already written keep a second run from sending anyone a
 * second e-mail.
 */

/** The id of a fan's e-mail of a broadcast; the queue holds it a day, against doubles. */
export function broadcastEmailJobId(broadcastId: string, userId: string): string {
  return `broadcast_${broadcastId}_${userId}`;
}

/** The fan's inbox, opened at the page's messages («Von {Seite}»). */
export function pageMessagesUrl(webOrigin: string, creatorId: string): string {
  const url = new URL('/konto/postfach', webOrigin);
  url.searchParams.set('von', creatorId);
  return url.toString();
}

class LeaseLost extends Error {
  constructor() {
    super('another run took the broadcast on');
  }
}

/** Sends one broadcast; safe to run again for the same one. */
export async function sendBroadcast(
  deps: PostMailDeps,
  ref: { readonly creatorId: string; readonly broadcastId: string },
): Promise<SendOutcome> {
  const { creatorId, broadcastId } = ref;
  const tenant = deps.db.forCreator(creatorId);
  const broadcast = await deps.db.broadcasts.one(creatorId, broadcastId);
  if (broadcast === null) return { kind: 'gone' };
  if (broadcast.state === 'sent') return { kind: 'sent_before' };
  // Switched off by the platform (A-9): it waits, and the sweep sends it once on again.
  if (!(await deps.db.featureFlags.isEnabled('broadcasts', true))) {
    return { kind: 'switched_off' };
  }
  const page = await tenant.page.findUnique({ where: { creatorId }, select: { name: true } });
  if (page === null) return { kind: 'gone' };

  const claimedAt = deps.now();
  const claimed = await tenant.broadcast.updateMany({
    where: {
      id: broadcastId,
      OR: [
        { state: 'pending' },
        { state: 'sending', startedAt: { lt: new Date(claimedAt.getTime() - STALE_AFTER_MS) } },
      ],
    },
    data: { state: 'sending', startedAt: claimedAt },
  });
  if (claimed.count === 0) return { kind: 'busy' };

  let lease = claimedAt;
  const renew = async () => {
    const at = deps.now();
    const renewed = await tenant.broadcast.updateMany({
      where: { id: broadcastId, state: 'sending', startedAt: lease },
      data: { startedAt: at },
    });
    if (renewed.count === 0) throw new LeaseLost();
    lease = at;
  };

  try {
    // Who it reaches is decided now, when it goes out, by the one access check.
    let after: string | null = null;
    for (;;) {
      const fans = await deps.access.broadcastRecipients(creatorId, broadcast.audience, {
        after,
        limit: deps.batchSize,
      });
      const last = fans.at(-1);
      if (last === undefined) break;
      after = last;
      const endedBy = await tenant.notificationPref.findMany({
        where: { userId: { in: [...fans] }, kind: 'broadcast', email: false },
        select: { userId: true },
      });
      const ended = new Set(endedBy.map((row) => row.userId));
      // A recipient written by an earlier run keeps what it was given.
      await tenant.broadcastRecipient.createMany({
        data: fans.map((userId) => ({ broadcastId, creatorId, userId, mail: !ended.has(userId) })),
        skipDuplicates: true,
      });
      // Their bell shows it as well (F-96 point 2); a second run adds no row.
      await ringForBroadcast(tenant, { creatorId, broadcastId, userIds: fans, at: deps.now() });
      await renew();
      if (fans.length < deps.batchSize) break;
    }
    await queueBroadcastEmails(deps, creatorId, broadcastId, broadcast.body, page.name, renew);
    // Everyone it reached: in the inbox, most of them also by e-mail.
    const recipients = await tenant.broadcastRecipient.count({ where: { broadcastId } });
    const done = await tenant.broadcast.updateMany({
      where: { id: broadcastId, state: 'sending', startedAt: lease },
      data: { state: 'sent', sentAt: deps.now(), recipients },
    });
    if (done.count === 0) throw new LeaseLost();
    deps.logger.info({ creatorId, broadcastId, recipients }, 'broadcast sent');
    return { kind: 'sent', recipients };
  } catch (error) {
    if (error instanceof LeaseLost) {
      deps.logger.warn({ creatorId, broadcastId }, 'broadcast taken over');
      return { kind: 'taken_over' };
    }
    // Back to waiting, so that the retry takes it on at once.
    await tenant.broadcast
      .updateMany({
        where: { id: broadcastId, state: 'sending', startedAt: lease },
        data: { state: 'pending' },
      })
      .catch((reason: unknown) => {
        deps.logger.error({ err: reason, creatorId, broadcastId }, 'could not release broadcast');
      });
    throw error;
  }
}

/** Queues the e-mail of every recipient not yet queued who still gets e-mails. */
async function queueBroadcastEmails(
  deps: PostMailDeps,
  creatorId: string,
  broadcastId: string,
  body: string,
  pageName: string,
  renew: () => Promise<void>,
): Promise<void> {
  const tenant = deps.db.forCreator(creatorId);
  const inboxUrl = pageMessagesUrl(deps.platform.webOrigin, creatorId);
  let after: string | null = null;
  for (;;) {
    const batch: { userId: string }[] = await tenant.broadcastRecipient.findMany({
      where: {
        broadcastId,
        mail: true,
        queuedAt: null,
        ...(after === null ? {} : { userId: { gt: after } }),
      },
      orderBy: { userId: 'asc' },
      take: deps.batchSize,
      select: { userId: true },
    });
    const last = batch.at(-1);
    if (last === undefined) return;
    after = last.userId;
    const addresses = new Map(
      (await deps.db.mail.addressesOf(batch.map((row) => row.userId))).map((address) => [
        address.userId,
        address,
      ]),
    );
    const jobs: QueuedJob<EmailJob>[] = [];
    const queued: string[] = [];
    for (const { userId } of batch) {
      const address = addresses.get(userId);
      if (address === undefined) {
        // Left unqueued: the message waits in the inbox; the log names no address.
        deps.logger.warn(
          { creatorId, broadcastId, userId },
          'broadcast e-mail has no address for this fan',
        );
        continue;
      }
      const mail: BroadcastMail = {
        kind: 'broadcast',
        to: address.email,
        locale: isLocale(address.locale) ? address.locale : defaultLocale,
        pageName,
        text: body,
        inboxUrl,
        unsubscribeUrl: unsubscribeUrl(
          deps.platform.webOrigin,
          signUnsubscribe(deps.linkKey, { userId, creatorId, kind: 'broadcast' }),
        ),
      };
      const checked = broadcastMail.safeParse(mail);
      if (!checked.success) {
        deps.logger.warn({ creatorId, broadcastId, userId }, 'broadcast e-mail is not valid');
        continue;
      }
      jobs.push({ id: broadcastEmailJobId(broadcastId, userId), data: checked.data });
      queued.push(userId);
    }
    if (jobs.length > 0) {
      await deps.emails.queue(jobs);
      await tenant.broadcastRecipient.updateMany({
        where: { broadcastId, userId: { in: queued }, queuedAt: null },
        data: { queuedAt: deps.now() },
      });
    }
    await renew();
  }
}
