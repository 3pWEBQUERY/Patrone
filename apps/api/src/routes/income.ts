import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, TenantDb } from '@aera/db';
import { monthKey, parseMonthKey, PLATFORM_TIME_ZONE, REVENUE_KINDS } from '@aera/domain';
import { locales } from '@aera/i18n';
import type { PaymentProvider } from '@aera/payments';
import { viewerFor } from '@aera/access';
import { viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import {
  balanceOf,
  balanceView,
  incomeOf,
  incomeView,
  insightsOf,
  insightsView,
} from '../income.js';
import { notFound } from '../page-view.js';
import {
  exportBookings,
  parseExportPeriod,
  paymentsCsv,
  paymentsFileName,
} from '../payments-export.js';
import { documentIssuer } from '../refunds.js';
import { renderStatement, statementData, statementText } from '../statement.js';
import { auditExport } from '../studio.js';

/**
 * Income, insights, the export «Zahlungen» and the monthly statements of a
 * creator (PRD ST-3, ST-5, ST-6, section 9; F-70, F-71), for its team.
 *
 * - Every figure comes from the ledger (`income.ts`); the balance at Stripe
 *   is asked apart, so the income never waits for Stripe.
 * - The export and the statements need a second factor, as the other
 *   exports do, and are written to the audit log.
 */

export interface IncomeRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const statementParams = creatorParams.extend({ month: z.string().max(7) });
const exportQuery = z.object({ locale: z.enum(locales).default('de-CH') });

const statementMissing = () =>
  new ApiError(404, 'statement_not_found', 'No statement of this month is ready');

export const incomeRoutes: FastifyPluginAsyncZod<IncomeRouteDeps> = async (app, deps) => {
  const { config, db, provider, now } = deps;
  const tenancy = { kind: 'creator' } as const;
  const team = { auth: 'signed_in', tenancy } as const;
  const exports = { auth: 'second_factor', tenancy } as const;

  /** The creator's data and the person acting, for its team only. */
  async function teamOf(
    request: FastifyRequest,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; userId: string }> {
    const signedIn = viewerOf(request);
    const role = await app.access.actsFor(viewerFor(signedIn), creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), userId: signedIn.user.id };
  }

  app.get(
    '/v1/creators/:creatorId/income',
    {
      config: team,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Net this month, the share Aera holds, the newest bookings and the statements',
        params: creatorParams,
        querystring: z.object({ kind: z.enum(['all', ...REVENUE_KINDS]).default('all') }),
        response: { 200: incomeView },
      },
    },
    async (request, reply) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      // It names fans with their addresses and a tip's message (F-58).
      reply.header('cache-control', 'private, no-store');
      const { kind } = request.query;
      return incomeOf(db, tenant, kind === 'all' ? null : kind, now());
    },
  );

  app.get(
    '/v1/creators/:creatorId/income/balance',
    {
      config: team,
      schema: {
        tags: ['Einnahmen'],
        summary: 'The balance: the share Aera holds and what the Stripe account holds',
        params: creatorParams,
        response: { 200: balanceView },
      },
    },
    async (request, reply) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      reply.header('cache-control', 'private, no-store');
      return balanceOf(db, provider, tenant, (error) => {
        request.log.warn({ err: error }, 'The Stripe balance could not be read');
      });
    },
  );

  app.get(
    '/v1/creators/:creatorId/insights',
    {
      config: team,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Recurring revenue, churn, recovered payments and revenue by kind and post',
        params: creatorParams,
        response: { 200: insightsView },
      },
    },
    async (request, reply) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      reply.header('cache-control', 'private, no-store');
      return insightsOf(db, tenant, now());
    },
  );

  app.get(
    '/v1/creators/:creatorId/exports/payments.csv',
    {
      config: exports,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Every booking of a month, a year or all time as CSV for the bookkeeping',
        params: creatorParams,
        querystring: exportQuery.extend({ period: z.string().max(7).default('all') }),
      },
    },
    async (request, reply) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const { locale } = request.query;
      const period = parseExportPeriod(request.query.period);
      if (period === null) {
        throw new ApiError(400, 'period_invalid', 'The period is all, a year or a month');
      }
      const at = now();
      await auditExport(db, {
        userId,
        creatorId: tenant.creatorId,
        kind: 'payments',
        requestId: request.id,
        period: request.query.period,
      });
      const bookings = await exportBookings(
        db.income,
        tenant.creatorId,
        period,
        PLATFORM_TIME_ZONE,
      );
      return reply
        .header('cache-control', 'private, no-store')
        .header(
          'content-disposition',
          `attachment; filename="${paymentsFileName(locale, period, at)}"`,
        )
        .type('text/csv; charset=utf-8')
        .send(paymentsCsv(locale, bookings));
    },
  );

  app.get(
    '/v1/creators/:creatorId/statements/:month',
    {
      config: exports,
      schema: {
        tags: ['Einnahmen'],
        summary: 'The statement of a month as a PDF, once it is ready',
        params: statementParams,
        querystring: exportQuery,
      },
    },
    async (request, reply) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const month = parseMonthKey(request.params.month);
      if (month === null) throw statementMissing();
      const key = monthKey(month);
      const ready = (await db.income.statements(tenant.creatorId)).find(
        (row) => monthKey(row.month) === key,
      );
      if (ready === undefined) throw statementMissing();
      const issuer = documentIssuer(config);
      await auditExport(db, {
        userId,
        creatorId: tenant.creatorId,
        kind: 'statement',
        requestId: request.id,
        period: key,
      });
      const [data, page] = await Promise.all([
        statementData(db.income, tenant.creatorId, month, PLATFORM_TIME_ZONE),
        tenant.page.findUnique({ where: { creatorId: tenant.creatorId }, select: { name: true } }),
      ]);
      if (page === null) throw statementMissing();
      const content = {
        ...data,
        locale: request.query.locale,
        issuer,
        pageName: page.name,
        month,
        timeZone: PLATFORM_TIME_ZONE,
        readyAt: ready.readyAt,
      };
      const pdf = await renderStatement(content);
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${statementText(content).fileName}"`)
        .send(pdf);
    },
  );
};
