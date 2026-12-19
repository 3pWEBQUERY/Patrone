import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import { endFollow, resumeFollowAfterLink, runningFollowOf, type Database } from '@aera/db';
import {
  FAN_NOTIFICATION_KINDS,
  NOTIFICATION_KINDS,
  verifyUnsubscribe,
  type NotificationKind,
  type UnsubscribeTarget,
} from '@aera/email/unsubscribe';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';

/**
 * Which e-mails a person gets about each creator, per kind (PRD F-6).
 * Without a choice an e-mail goes out. The kinds: new posts (I-8), the
 * page's broadcasts (F-93), the answers of the inbox to a fan, new answers
 * in followed topics and mentions in the forum (F-96 point 2); new paid and
 * free messages to the team of a page (section 24, F-73 point 9).
 *
 * - The link at the end of every such e-mail ends this kind of e-mail about
 *   that creator without signing in. Opened in a browser it leads to the page
 *   that asks first, since mail scanners open links; mail programs end them
 *   with one POST (RFC 8058). The link names the fan, the creator and the
 *   kind, signed with EMAIL_LINK_SECRET (packages/email/src/unsubscribe.ts).
 * - Signed in, a fan sees and changes the choices for each creator they are
 *   a fan of (new posts), wrote to (answers) or in whose forum they follow a
 *   topic or were named. The team's own choices are made in the studio.
 */

export interface NotificationRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason:
      'A person opens the link at the end of an e-mail, signed for them, one creator and one kind',
  },
} as const;

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;

/** Tokens are about 100 characters (packages/email/src/unsubscribe.ts). */
const linkQuery = z.object({ t: z.string().max(300) });

const linkView = z.object({
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
  kind: z.enum(NOTIFICATION_KINDS),
  email: z.boolean(),
  /**
   * The link ended the person's follow of the page (F-41): following is
   * being on its e-mail list. «Rückgängig» starts it again.
   */
  leftFollow: z.boolean(),
  /** The person follows the page now: ending the e-mails of new posts ends that too. */
  following: z.boolean(),
});

const linkBody = z.object({ email: z.boolean() });

const choice = z.object({ email: z.boolean() });

const creatorChoices = z.object({
  creatorId: z.string(),
  pageName: z.string(),
  pageHost: z.string(),
  /** E-mails of new posts; null where the viewer is no fan of the creator. */
  newPost: choice.nullable(),
  /** E-mails of the page's broadcasts (F-93); null where the viewer is no fan of the creator. */
  broadcast: choice.nullable(),
  /** E-mails of answers in the inbox; null where the viewer never wrote to the creator. */
  inboxAnswer: choice.nullable(),
  /**
   * E-mails of new answers in followed topics of the forum (F-96 point 2);
   * null where the viewer never followed a topic there nor was named in it.
   */
  forumReply: choice.nullable(),
  /** E-mails of mentions with «@» in the forum; null as for `forumReply`. */
  forumMention: choice.nullable(),
});

const choicesView = z.object({ creators: z.array(creatorChoices) });

const choiceParams = z.object({ creatorId: z.string() });
const choiceBody = z.object({ kind: z.enum(FAN_NOTIFICATION_KINDS), email: z.boolean() });

const notFound = () => new ApiError(404, 'not_found', 'Not found');

export const notificationRoutes: FastifyPluginAsyncZod<NotificationRouteDeps> = async (
  app,
  { config, db, now },
) => {
  // Mail programs post the one-click form (RFC 8058); its content says
  // nothing more than the link, so it is read and dropped. Only this
  // plugin's routes take these types.
  const ignoreForm = (
    _request: unknown,
    _body: string,
    done: (error: null, body: object) => void,
  ) => done(null, {});
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 1024 },
    ignoreForm,
  );
  app.addContentTypeParser(
    'multipart/form-data',
    { parseAs: 'string', bodyLimit: 4096 },
    ignoreForm,
  );

  /** The page of a creator; null where there is none. */
  async function pageOf(creatorId: string) {
    const page = await db.forCreator(creatorId).page.findUnique({
      where: { creatorId },
      select: { name: true, creator: { select: { slug: true } } },
    });
    return page === null
      ? null
      : { pageName: page.name, pageHost: `${page.creator.slug}.${config.domain}` };
  }

  async function emailOn(
    userId: string,
    creatorId: string,
    kind: NotificationKind,
  ): Promise<boolean> {
    const pref = await db.forCreator(creatorId).notificationPref.findUnique({
      where: { userId_creatorId_kind: { userId, creatorId, kind } },
      select: { email: true },
    });
    return pref?.email ?? true;
  }

  async function choose(
    userId: string,
    creatorId: string,
    kind: NotificationKind,
    email: boolean,
  ): Promise<void> {
    await db.forCreator(creatorId).notificationPref.upsert({
      where: { userId_creatorId_kind: { userId, creatorId, kind } },
      create: { userId, creatorId, kind, email },
      update: { email },
    });
  }

  /**
   * Whether the person's last follow of the page ended with the link, and
   * they hold no tier there now (the access check says).
   */
  async function leftByLink(userId: string, creatorId: string): Promise<boolean> {
    const [last, fanOf] = await Promise.all([
      db.forCreator(creatorId).follow.findFirst({
        where: { userId },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: { endedBy: true },
      }),
      app.access.fanOf(viewerFor({ user: { id: userId } })),
    ]);
    return last?.endedBy === 'link' && !fanOf.includes(creatorId);
  }

  /**
   * What the link changes: the choice, and for the e-mails of new posts the
   * follow (F-41): ending them leaves the e-mail list; taking that back
   * follows again, where the link had ended the follow.
   */
  async function chooseByLink(target: UnsubscribeTarget, email: boolean) {
    const { userId, creatorId, kind } = target;
    await choose(userId, creatorId, kind, email);
    if (kind === 'new_post') {
      const tenant = db.forCreator(creatorId);
      if (email) await resumeFollowAfterLink(tenant, { userId, now: now() });
      else await endFollow(tenant, { userId, now: now(), by: 'link' });
    }
    return followOf(target);
  }

  /** Whether the person follows the page, or the link ended that (F-41). */
  async function followOf({ userId, creatorId, kind }: UnsubscribeTarget) {
    if (kind !== 'new_post') return { leftFollow: false, following: false };
    const [left, running] = await Promise.all([
      leftByLink(userId, creatorId),
      runningFollowOf(db.forCreator(creatorId), userId),
    ]);
    return { leftFollow: left, following: running !== null };
  }

  /** The fan, creator and page a link names; anything else is not there. */
  async function linkOf(token: string) {
    const target = verifyUnsubscribe(config.emailLinkKey, token);
    if (target === null) throw notFound();
    const [page, user] = await Promise.all([
      pageOf(target.creatorId),
      db.accounts.findUser(target.userId),
    ]);
    if (page === null || user === null) throw notFound();
    return { target, page };
  }

  app.get(
    '/v1/notifications/unsubscribe',
    {
      config: {
        auth: 'public',
        tenancy: {
          kind: 'none',
          reason: 'Sends the browser on to the page that asks; reads nothing',
        },
      },
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'The link of an e-mail in a browser: on to the page that asks first',
        querystring: linkQuery,
      },
    },
    async (request, reply) => {
      // The token goes in the fragment: only the browser sees it, as on the
      // page for the person with parental responsibility.
      const page = new URL('/abmelden', config.webOrigin);
      page.hash = new URLSearchParams({ token: request.query.t }).toString();
      reply.header('referrer-policy', 'no-referrer');
      return reply.code(303).header('location', page.toString()).send();
    },
  );

  app.post(
    '/v1/notifications/unsubscribe',
    {
      config: LINK,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'Ends this kind of e-mail about this creator with one click (RFC 8058)',
        querystring: linkQuery,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      const follow = await chooseByLink(target, false);
      return { ...page, kind: target.kind, email: false, ...follow };
    },
  );

  app.get(
    '/v1/notifications/link',
    {
      config: LINK,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'The creator, the kind and the choice a link of an e-mail is about',
        querystring: linkQuery,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      const [email, follow] = await Promise.all([
        emailOn(target.userId, target.creatorId, target.kind),
        followOf(target),
      ]);
      return { ...page, kind: target.kind, email, ...follow };
    },
  );

  app.put(
    '/v1/notifications/link',
    {
      config: LINK,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'Ends this kind of e-mail about this creator, or takes it back («Rückgängig»)',
        querystring: linkQuery,
        body: linkBody,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      const follow = await chooseByLink(target, request.body.email);
      return { ...page, kind: target.kind, email: request.body.email, ...follow };
    },
  );

  /**
   * The creators the person is a fan of, those they wrote to, and those in
   * whose forum they follow a topic or were named.
   */
  async function creatorsOf(userId: string) {
    const [fanOf, wroteTo, inForum] = await Promise.all([
      app.access.fanOf(viewerFor({ user: { id: userId } })),
      db.inbox.creatorsWrittenTo(userId),
      db.forumMailPages.creatorsOf(userId),
    ]);
    return { fanOf: new Set(fanOf), wroteTo: new Set(wroteTo), inForum: new Set(inForum) };
  }

  /** Where a kind of e-mail can be chosen: the creators it can come from. */
  function creatorsFor(
    kind: (typeof FAN_NOTIFICATION_KINDS)[number],
    of: Awaited<ReturnType<typeof creatorsOf>>,
  ): Set<string> {
    switch (kind) {
      case 'new_post':
      case 'broadcast':
        return of.fanOf;
      case 'inbox_answer':
        return of.wroteTo;
      case 'forum_reply':
      case 'forum_mention':
        return of.inForum;
    }
  }

  /** The choices of a signed-in fan, for every creator they are a fan of or wrote to. */
  async function choicesOf(userId: string): Promise<z.infer<typeof choicesView>> {
    const { fanOf, wroteTo, inForum } = await creatorsOf(userId);
    const creators = await Promise.all(
      [...new Set([...fanOf, ...wroteTo, ...inForum])].map(async (creatorId) => {
        const page = await pageOf(creatorId);
        if (page === null) return [];
        const [newPost, broadcast, inboxAnswer, forumReply, forumMention] = await Promise.all([
          fanOf.has(creatorId) ? emailOn(userId, creatorId, 'new_post') : null,
          fanOf.has(creatorId) ? emailOn(userId, creatorId, 'broadcast') : null,
          wroteTo.has(creatorId) ? emailOn(userId, creatorId, 'inbox_answer') : null,
          inForum.has(creatorId) ? emailOn(userId, creatorId, 'forum_reply') : null,
          inForum.has(creatorId) ? emailOn(userId, creatorId, 'forum_mention') : null,
        ]);
        return [
          {
            creatorId,
            ...page,
            newPost: newPost === null ? null : { email: newPost },
            broadcast: broadcast === null ? null : { email: broadcast },
            inboxAnswer: inboxAnswer === null ? null : { email: inboxAnswer },
            forumReply: forumReply === null ? null : { email: forumReply },
            forumMention: forumMention === null ? null : { email: forumMention },
          },
        ];
      }),
    );
    return {
      creators: creators
        .flat()
        .sort(
          (a, b) =>
            a.pageName.localeCompare(b.pageName, 'de-CH') || a.creatorId.localeCompare(b.creatorId),
        ),
    };
  }

  app.get(
    '/v1/me/notifications',
    {
      config: SELF,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'Which e-mails the signed-in fan gets about each creator',
        response: { 200: choicesView },
      },
    },
    async (request) => choicesOf(viewerOf(request).user.id),
  );

  app.put(
    '/v1/me/notifications/:creatorId',
    {
      config: SELF,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'Turns one kind of e-mail about one creator on or off',
        params: choiceParams,
        body: choiceBody,
        response: { 200: choicesView },
      },
    },
    async (request) => {
      const userId = viewerOf(request).user.id;
      const { creatorId } = request.params;
      const { kind, email } = request.body;
      // New posts and broadcasts only where the viewer is a fan, answers
      // only where they wrote, the forum's only where they follow a topic or
      // were named; any other creator is not there.
      if (!creatorsFor(kind, await creatorsOf(userId)).has(creatorId)) throw notFound();
      await choose(userId, creatorId, kind, email);
      return choicesOf(userId);
    },
  );
};
