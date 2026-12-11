import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database } from '@aera/db';
import { NOTIFICATION_KINDS, verifyUnsubscribe } from '@aera/email/unsubscribe';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';

/**
 * Which e-mails a fan gets from each creator, per kind (PRD F-6). Without a
 * choice an e-mail goes out; for now there is one kind, new posts (I-8).
 *
 * - The link at the end of every post e-mail ends these e-mails from that
 *   creator without signing in. Opened in a browser it leads to the page
 *   that asks first, since mail scanners open links; mail programs end them
 *   with one POST (RFC 8058). The link names the fan, the creator and the
 *   kind, signed with EMAIL_LINK_SECRET (packages/email/src/unsubscribe.ts).
 * - Signed in, a fan sees and changes the choices for each creator they are
 *   a fan of.
 */

export interface NotificationRouteDeps {
  config: ApiConfig;
  db: Database;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason: 'A fan opens the link at the end of a post e-mail, signed for them and one creator',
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
});

const linkBody = z.object({ email: z.boolean() });

const creatorChoices = z.object({
  creatorId: z.string(),
  pageName: z.string(),
  pageHost: z.string(),
  /** E-mails of new posts. */
  newPost: z.object({ email: z.boolean() }),
});

const choicesView = z.object({ creators: z.array(creatorChoices) });

const choiceParams = z.object({ creatorId: z.string() });
const choiceBody = z.object({ kind: z.enum(NOTIFICATION_KINDS), email: z.boolean() });

const notFound = () => new ApiError(404, 'not_found', 'Not found');

export const notificationRoutes: FastifyPluginAsyncZod<NotificationRouteDeps> = async (
  app,
  { config, db },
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

  async function emailOn(userId: string, creatorId: string): Promise<boolean> {
    const pref = await db.forCreator(creatorId).notificationPref.findUnique({
      where: { userId_creatorId_kind: { userId, creatorId, kind: 'new_post' } },
      select: { email: true },
    });
    return pref?.email ?? true;
  }

  async function choose(userId: string, creatorId: string, email: boolean): Promise<void> {
    await db.forCreator(creatorId).notificationPref.upsert({
      where: { userId_creatorId_kind: { userId, creatorId, kind: 'new_post' } },
      create: { userId, creatorId, kind: 'new_post', email },
      update: { email },
    });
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
        summary: 'The link of a post e-mail in a browser: on to the page that asks first',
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
        summary: 'Ends these e-mails from this creator with one click (RFC 8058)',
        querystring: linkQuery,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      await choose(target.userId, target.creatorId, false);
      return { ...page, kind: target.kind, email: false };
    },
  );

  app.get(
    '/v1/notifications/link',
    {
      config: LINK,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'The creator and the choice a link of a post e-mail is about',
        querystring: linkQuery,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      return {
        ...page,
        kind: target.kind,
        email: await emailOn(target.userId, target.creatorId),
      };
    },
  );

  app.put(
    '/v1/notifications/link',
    {
      config: LINK,
      schema: {
        tags: ['Benachrichtigungen'],
        summary: 'Ends these e-mails from this creator, or takes them back («Rückgängig»)',
        querystring: linkQuery,
        body: linkBody,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { target, page } = await linkOf(request.query.t);
      await choose(target.userId, target.creatorId, request.body.email);
      return { ...page, kind: target.kind, email: request.body.email };
    },
  );

  /** The choices of a signed-in fan, for every creator they are a fan of. */
  async function choicesOf(userId: string): Promise<z.infer<typeof choicesView>> {
    const creatorIds = await app.access.fanOf(viewerFor({ user: { id: userId } }));
    const creators = await Promise.all(
      creatorIds.map(async (creatorId) => {
        const page = await pageOf(creatorId);
        return page === null
          ? []
          : [{ creatorId, ...page, newPost: { email: await emailOn(userId, creatorId) } }];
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
        summary: 'Which e-mails the signed-in fan gets from each creator',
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
        summary: 'Turns one kind of e-mail from one creator on or off',
        params: choiceParams,
        body: choiceBody,
        response: { 200: choicesView },
      },
    },
    async (request) => {
      const userId = viewerOf(request).user.id;
      const { creatorId } = request.params;
      const fanOf = await app.access.fanOf(viewerFor({ user: { id: userId } }));
      // Only where the viewer is a fan; any other creator is not there.
      if (!fanOf.includes(creatorId)) throw notFound();
      await choose(userId, creatorId, request.body.email);
      return choicesOf(userId);
    },
  );
};
