import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  membershipSettingsOf,
  readSectionOrder,
  readSectionSwitches,
  saveRetentionDiscount,
  isUuid,
  writeSectionLayout,
  type Database,
  type MembershipSettingsRow,
  type TenantDb,
} from '@aera/db';
import {
  areaOf,
  areasOn,
  AREAS,
  chooseArea,
  isAreaOpen,
  MEMBER_PAGE_SIZE,
  memberNoteTooLong,
  normalizeMemberNote,
  PAGE_SECTIONS,
  parseMemberSegment,
  RETENTION_MONTHS_MAX,
  RETENTION_MONTHS_MIN,
  RETENTION_PERCENT_MAX,
  RETENTION_PERCENT_MIN,
  retentionDiscountProblem,
  sectionsOn,
  withoutSection,
  withSection,
  type Viewer,
} from '@aera/domain';
import { locales } from '@aera/i18n';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { creatorIsMinor } from '../launch.js';
import { memberGiftsOf } from '../gifts.js';
import { editorOf, editorView, notFound } from '../page-view.js';
import {
  decodeCursor,
  editorPost,
  editorPosts,
  encodeCursor,
  POST_TITLE_SEARCH_MAX,
  postEditView,
  postPageView,
  type PostListFilter,
} from '../posts.js';
import {
  incomeBookingView,
  incomeBookingViewOf,
  memberFiguresOf,
  memberRevenueOf,
  postFiguresOf,
  postFiguresView,
} from '../income.js';
import {
  allMembers,
  auditExport,
  exportFileName,
  memberPageView,
  memberDetailView,
  membersCsv,
  memberView,
  memberViewOf,
  studioAreas,
  studioOf,
  studioView,
  tierNames,
} from '../studio.js';

/**
 * The studio (PRD SN-1 to SN-3, ST-2, ST-4, ST-6), for the creator's team.
 *
 * - The overview says which functions are on, which areas the navigation
 *   and the phone's dock show, the members' figures, the revenue and the
 *   latest payments (section 23).
 * - Switching a function off hides it and deletes nothing (SN-3); for a
 *   section of the page it leaves the page too, and comes back in its place.
 * - Members are whoever holds or held a tier; the list, its segments and the
 *   notes are the team's only. The exports need a second factor (PRD 12:
 *   creators sign in with one) and are written to the audit log.
 */

export interface StudioRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const memberParams = creatorParams.extend({ userId: z.string() });
const areaParams = creatorParams.extend({ area: z.enum(AREAS) });
const exportQuery = z.object({ locale: z.enum(locales).default('de-CH') });

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

/** A member's «Gesamtumsatz»; every member asked for has one. */
function paidBy<T>(revenue: ReadonlyMap<string, T>, userId: string): T {
  const paid = revenue.get(userId);
  if (paid === undefined) throw new Error('A member’s revenue is missing');
  return paid;
}

/** The discount on cancelling (F-62, point 3): 5 to 90 % for 1 to 12 months, or off. */
const membershipSettingsView = z.object({
  retentionDiscount: z.object({
    on: z.boolean(),
    percent: z.number().int(),
    months: z.number().int(),
    /** The bounds the form keeps to. */
    percentMin: z.number().int(),
    percentMax: z.number().int(),
    monthsMin: z.number().int(),
    monthsMax: z.number().int(),
  }),
});

function membershipSettingsViewOf(
  settings: MembershipSettingsRow,
): z.infer<typeof membershipSettingsView> {
  return {
    retentionDiscount: {
      on: settings.retentionDiscount !== null,
      percent: settings.retentionPercent,
      months: settings.retentionMonths,
      percentMin: RETENTION_PERCENT_MIN,
      percentMax: RETENTION_PERCENT_MAX,
      monthsMin: RETENTION_MONTHS_MIN,
      monthsMax: RETENTION_MONTHS_MAX,
    },
  };
}

/** Longest search the member list takes: an e-mail address is at most 254 characters. */
const MEMBER_SEARCH_MAX_LENGTH = 254;

/** Hits the studio's search shows of each kind (images of 16.12.2026: «Suchen»). */
export const STUDIO_SEARCH_SHOWN = 5;

/** The search in the side panel: posts, members and payments (F-87). */
const studioSearchView = z.object({
  posts: z.array(
    postEditView.pick({ id: true, title: true, status: true, publishAt: true, publishedAt: true }),
  ),
  members: z.array(memberView),
  payments: z.array(incomeBookingView),
  /** Whether there are more than shown, for «Alle zeigen» in the area. */
  more: z.object({ posts: z.boolean(), members: z.boolean(), payments: z.boolean() }),
});

const contentExportView = z.object({
  exportedAt: z.date(),
  page: z.object({
    address: z.string(),
    name: z.string(),
    tagline: z.string(),
    about: z.string(),
    seo: editorView.shape.seo,
    accentColor: z.string(),
    types: editorView.shape.types,
    sections: editorView.shape.sections,
    currency: z.string(),
  }),
  tiers: editorView.shape.tiers,
  products: editorView.shape.products,
  posts: z.array(postEditView),
  collections: editorView.shape.collections,
  tips: editorView.shape.tips,
});

export const studioRoutes: FastifyPluginAsyncZod<StudioRouteDeps> = async (app, deps) => {
  const { config, db, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const exports = { auth: 'second_factor', tenancy: { kind: 'creator' } } as const;

  /** The creator's data and the person acting, for its team only. */
  async function teamOf(
    request: FastifyRequest,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; requester: Viewer; userId: string }> {
    const signedIn = viewerOf(request);
    const requester = viewerFor(signedIn);
    const role = await app.access.actsFor(requester, creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), requester, userId: signedIn.user.id };
  }

  async function overview(tenant: TenantDb, requester: Viewer) {
    const at = now();
    return studioOf(
      app.access,
      db,
      requester,
      tenant,
      await creatorIsMinor(db, tenant.creatorId, at),
      at,
    );
  }

  app.get(
    '/v1/creators/:creatorId/studio',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The functions, the navigation and the figures of the studio',
        params: creatorParams,
        response: { 200: studioView },
      },
    },
    async (request, reply) => {
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      // It names members with their addresses (open payments, section 21).
      reply.header('cache-control', 'private, no-store');
      return overview(tenant, requester);
    },
  );

  app.put(
    '/v1/creators/:creatorId/areas/:area',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'Switches a function on or off; switching off hides it and deletes nothing',
        params: areaParams,
        body: z.object({ on: z.boolean() }),
        response: { 200: studioView },
      },
    },
    async (request, reply) => {
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      reply.header('cache-control', 'private, no-store');
      const { area } = request.params;
      const { on } = request.body;
      const minor = await creatorIsMinor(db, tenant.creatorId, now());
      if (!isAreaOpen(area, { minor })) {
        throw unprocessable('area_unavailable', `The function ${area} cannot be switched on`);
      }
      const { creator, choices } = await studioAreas(tenant, minor);
      const next = chooseArea(creator.types, choices, area, on, { minor });
      const section = PAGE_SECTIONS.find((entry) => areaOf(entry) === area);
      await tenant.transaction(async (tx) => {
        const shown = sectionsOn(
          await readSectionOrder(tx),
          await readSectionSwitches(
            tx,
            tenant.creatorId,
            areasOn(creator.types, choices, { minor: false }),
          ),
        );
        await writeSectionLayout(tx, tenant.creatorId, {
          shown:
            section === undefined
              ? shown
              : on
                ? withSection(shown, section)
                : withoutSection(shown, section),
          areasOn: AREAS.filter((entry) => next[entry] === true),
          areasOff: AREAS.filter((entry) => next[entry] === false),
        });
      });
      return overview(tenant, requester);
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/posts',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary:
          'The posts of the studio: all, live, scheduled or drafts, by title, with their figures',
        params: creatorParams,
        querystring: z.object({
          filter: z.enum(['all', 'live', 'scheduled', 'drafts']).default('all'),
          /** A part of the title (images of 16.12.2026: «Beitrag suchen»). */
          q: z.string().max(POST_TITLE_SEARCH_MAX).default(''),
          cursor: z.string().max(200).optional(),
        }),
        response: {
          200: postPageView.extend({
            /** Views, sales and revenue of each post on this page (F-87). */
            figures: z.array(postFiguresView),
          }),
        },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      const { filter, cursor, q } = request.query;
      const only: PostListFilter =
        filter === 'all' ? { kind: 'all', title: q } : { kind: filter, now: now(), title: q };
      const page = await editorPosts(
        tenant,
        config.currencies,
        cursor === undefined ? null : decodeCursor(cursor),
        only,
      );
      const ids = page.posts.map((post) => post.id);
      const sales = await app.access.purchaseCounts(requester, tenant.creatorId, 'post', ids);
      return { ...page, figures: await postFiguresOf(db, tenant, ids, sales) };
    },
  );

  app.get(
    '/v1/creators/:creatorId/studio/posts/:postId',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'One post as the studio edits it, e.g. from «Geplant» (F-87)',
        params: creatorParams.extend({ postId: z.string() }),
        response: { 200: postEditView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { tenant } = await teamOf(request, request.params.creatorId);
      const { postId } = request.params;
      const post = isUuid(postId) ? await editorPost(tenant, config.currencies, postId) : null;
      if (post === null) throw notFound();
      return post;
    },
  );

  // ── Search (F-87) ──────────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/studio/search',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary:
          'The search in the side panel: posts by title, members by address or name, payments by receipt number, fan or subject',
        params: creatorParams,
        querystring: z.object({
          /** At least two characters; at most as long as an e-mail address. */
          q: z.string().trim().min(2).max(MEMBER_SEARCH_MAX_LENGTH),
        }),
        response: { 200: studioSearchView },
      },
    },
    async (request, reply) => {
      // It names fans with their addresses.
      reply.header('cache-control', 'private, no-store');
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      const { q } = request.query;
      const take = STUDIO_SEARCH_SHOWN + 1;
      const [posts, members, payments] = await Promise.all([
        tenant.post.findMany({
          where: { title: { contains: q.slice(0, POST_TITLE_SEARCH_MAX), mode: 'insensitive' } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
          select: { id: true, title: true, status: true, publishAt: true, publishedAt: true },
        }),
        app.access.membersOf(requester, {
          creatorId: tenant.creatorId,
          segment: { kind: 'all' },
          search: q,
          after: null,
          limit: take,
        }),
        db.income.bookings({
          creatorId: tenant.creatorId,
          from: null,
          to: null,
          revenueKind: null,
          order: 'newest',
          after: null,
          limit: take,
          search: q,
        }),
      ]);
      const shownMembers = members.slice(0, STUDIO_SEARCH_SHOWN);
      const [names, origins] = await Promise.all([
        tierNames(
          tenant,
          shownMembers.map((member) => member.tierId),
        ),
        db.origins.ofMembers(
          tenant.creatorId,
          shownMembers.map((member) => member.userId),
        ),
      ]);
      return {
        posts: posts.slice(0, STUDIO_SEARCH_SHOWN),
        members: shownMembers.map((member) => memberViewOf(member, names, origins)),
        payments: payments.slice(0, STUDIO_SEARCH_SHOWN).map(incomeBookingViewOf),
        more: {
          posts: posts.length > STUDIO_SEARCH_SHOWN,
          members: members.length > STUDIO_SEARCH_SHOWN,
          payments: payments.length > STUDIO_SEARCH_SHOWN,
        },
      };
    },
  );

  // ── Members ────────────────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/members',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The members, newest first, by segment and part of the e-mail address',
        params: creatorParams,
        querystring: z.object({
          segment: z.string().max(60).default('all'),
          q: z.string().max(MEMBER_SEARCH_MAX_LENGTH).default(''),
          cursor: z.string().max(200).optional(),
        }),
        response: { 200: memberPageView },
      },
    },
    async (request) => {
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      const segment = parseMemberSegment(request.query.segment);
      if (segment === null) {
        throw new ApiError(400, 'segment_invalid', 'The segment is not valid');
      }
      const { cursor, q: search } = request.query;
      const after = cursor === undefined ? null : decodeCursor(cursor);
      const query = { creatorId: tenant.creatorId, segment, search };
      const [found, counted, segments] = await Promise.all([
        app.access.membersOf(requester, {
          ...query,
          after: after === null ? null : { since: after.at, userId: after.id },
          limit: MEMBER_PAGE_SIZE + 1,
        }),
        app.access.countMembers(requester, query),
        app.access.memberSegments(requester, tenant.creatorId),
      ]);
      const shown = found.slice(0, MEMBER_PAGE_SIZE);
      const ids = shown.map((member) => member.userId);
      const [names, origins, revenue] = await Promise.all([
        tierNames(
          tenant,
          shown.map((member) => member.tierId),
        ),
        db.origins.ofMembers(tenant.creatorId, ids),
        memberRevenueOf(db, tenant, ids),
      ]);
      const last = shown.at(-1);
      return {
        members: shown.map((member) => ({
          ...memberViewOf(member, names, origins),
          revenue: paidBy(revenue, member.userId),
        })),
        next:
          found.length > MEMBER_PAGE_SIZE && last !== undefined
            ? encodeCursor({ at: last.since, id: last.userId })
            : null,
        ...counted,
        segments: {
          all: segments.all,
          new: segments.new,
          past_due: segments.past_due,
          canceling: segments.canceling,
          ended: segments.ended,
          tiers: [...segments.byTier].map(([tierId, count]) => ({ tierId, count })),
        },
      };
    },
  );

  app.get(
    '/v1/creators/:creatorId/members/:userId',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary:
          'One member with the team’s note, what they paid, their purchases, paid messages and latest bookings',
        params: memberParams,
        response: { 200: memberDetailView },
      },
    },
    async (request) => {
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      const member = await app.access.memberOf(requester, tenant.creatorId, request.params.userId);
      if (member === null) throw notFound();
      const { userId } = member;
      const [names, origins, revenue, figures, conversation, gifts] = await Promise.all([
        tierNames(tenant, [member.tierId]),
        db.origins.ofMembers(tenant.creatorId, [userId]),
        memberRevenueOf(db, tenant, [userId]),
        memberFiguresOf(db, tenant.creatorId, userId),
        tenant.conversation.findFirst({ where: { fanId: userId }, select: { id: true } }),
        memberGiftsOf(tenant, userId, now()),
      ]);
      return {
        ...memberViewOf(member, names, origins),
        revenue: paidBy(revenue, userId),
        ...figures,
        conversationId: conversation?.id ?? null,
        ...gifts,
      };
    },
  );

  app.put(
    '/v1/creators/:creatorId/members/:userId/note',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The team’s note on a member; an empty note removes it',
        params: memberParams,
        body: z.object({ text: z.string().max(4000) }),
        response: { 200: memberView },
      },
    },
    async (request) => {
      const { tenant, requester, userId: author } = await teamOf(request, request.params.creatorId);
      const { userId } = request.params;
      const text = normalizeMemberNote(request.body.text);
      if (memberNoteTooLong(text)) {
        throw unprocessable('note_too_long', 'A note has at most 600 characters');
      }
      const member = await app.access.memberOf(requester, tenant.creatorId, userId);
      if (member === null) throw notFound();
      // A deleted account (F-15) lost its notes; no new one is written about it.
      if (member.email === null && text !== '') {
        throw new ApiError(409, 'member_deleted', 'The account was deleted');
      }
      if (text === '') {
        await tenant.memberNote.deleteMany({ where: { userId } });
      } else {
        await tenant.memberNote.upsert({
          where: { creatorId_userId: { creatorId: tenant.creatorId, userId } },
          create: { creatorId: tenant.creatorId, userId, text, updatedByUserId: author },
          update: { text, updatedByUserId: author },
        });
      }
      return memberViewOf(
        { ...member, note: text === '' ? null : text },
        await tierNames(tenant, [member.tierId]),
        await db.origins.ofMembers(tenant.creatorId, [userId]),
      );
    },
  );

  // ── Exports (ST-6) ─────────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/exports/members.csv',
    {
      config: exports,
      schema: {
        tags: ['Studio'],
        summary: 'All members as CSV for spreadsheets: e-mail, tier, since, status, note',
        params: creatorParams,
        querystring: exportQuery,
      },
    },
    async (request, reply) => {
      const { tenant, requester, userId } = await teamOf(request, request.params.creatorId);
      const at = now();
      await auditExport(db, {
        userId,
        creatorId: tenant.creatorId,
        kind: 'members',
        requestId: request.id,
      });
      const members = await allMembers(app.access, requester, tenant, db.origins);
      const { locale } = request.query;
      return reply
        .header('cache-control', 'private, no-store')
        .header(
          'content-disposition',
          `attachment; filename="${exportFileName(locale, 'members', at)}"`,
        )
        .type('text/csv; charset=utf-8')
        .send(membersCsv(locale, members));
    },
  );

  app.get(
    '/v1/creators/:creatorId/exports/content.json',
    {
      config: exports,
      schema: {
        tags: ['Studio'],
        summary: 'The page, its posts, tiers, products and collections as JSON',
        params: creatorParams,
        querystring: exportQuery,
        response: { 200: contentExportView },
      },
    },
    async (request, reply) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const at = now();
      await auditExport(db, {
        userId,
        creatorId: tenant.creatorId,
        kind: 'content',
        requestId: request.id,
      });
      const editor = await editorOf(config, db, tenant, at);
      const posts = [...editor.posts.posts];
      let next = editor.posts.next;
      while (next !== null) {
        const page = await editorPosts(tenant, config.currencies, decodeCursor(next));
        posts.push(...page.posts);
        next = page.next;
      }
      reply
        .header('cache-control', 'private, no-store')
        .header(
          'content-disposition',
          `attachment; filename="${exportFileName(request.query.locale, 'content', at)}"`,
        );
      return {
        exportedAt: at,
        page: {
          address: editor.address,
          name: editor.name,
          tagline: editor.tagline,
          about: editor.about,
          seo: editor.seo,
          accentColor: editor.accentColor,
          types: editor.types,
          sections: editor.sections,
          currency: editor.currency,
        },
        tiers: editor.tiers,
        products: editor.products,
        posts,
        collections: editor.collections,
        tips: editor.tips,
      };
    },
  );

  // ── Memberships: the discount on cancelling (F-04, F-62) ─────────────

  app.get(
    '/v1/creators/:creatorId/membership-settings',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The discount members are offered when they cancel («Rabatt bei Kündigung»)',
        params: creatorParams,
        response: { 200: membershipSettingsView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { tenant } = await teamOf(request, request.params.creatorId);
      return membershipSettingsViewOf(await membershipSettingsOf(tenant));
    },
  );

  app.put(
    '/v1/creators/:creatorId/membership-settings',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'Switches the discount on cancelling on or off and sets how much for how long',
        params: creatorParams,
        body: z.object({
          on: z.boolean(),
          percent: z.number().int(),
          months: z.number().int(),
        }),
        response: { 200: membershipSettingsView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      const { on, percent, months } = request.body;
      const problem = retentionDiscountProblem({ percent, months });
      if (problem !== null) {
        throw unprocessable(
          `discount_${problem}`,
          `The discount's ${problem} lies outside its bounds`,
        );
      }
      return membershipSettingsViewOf(await saveRetentionDiscount(tenant, { on, percent, months }));
    },
  );
};
