import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database, GuardianLink } from '@aera/db';
import {
  ADULT_AGE,
  ageOn,
  GUARDIAN_CONSENT_TEXT_VERSION,
  GUARDIAN_NAME_MAX_LENGTH,
  GUARDIAN_NAME_MIN_LENGTH,
  parseBirthDate,
  PLATFORM_TIME_ZONE,
  todayIn,
} from '@aera/domain';
import { hashToken, isWellFormedToken } from '../auth/tokens.js';
import { ApiError } from '../errors.js';

/**
 * The page of the person with parental responsibility (ON-9, F-09). They
 * reach it with the link of their e-mail, which is all they need: no account,
 * no sign-in. There they give their name and their own birth date (they must
 * be of age), declare that they may act for the person under 18, and consent.
 * The same link withdraws the consent later.
 *
 * Stored are the time, their e-mail address and the version of the text they
 * agreed to; their name and birth date are checked, not stored (F-09).
 */

export interface GuardianConsentRouteDeps {
  config: ApiConfig;
  db: Database;
  now: () => Date;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason:
      'The person with parental responsibility opens the request with the link of their e-mail',
  },
} as const;

const tokenParams = z.object({ token: z.string().max(100) });

const linkView = z.object({
  /** `replaced`: the creator named another person; this link no longer counts. */
  status: z.enum(['requested', 'given', 'revoked', 'replaced']),
  /** As the creator entered it. */
  guardianName: z.string(),
  pageName: z.string(),
  /** Where the page will be, e.g. mara.aera.ch. */
  pageHost: z.string(),
  requestedAt: z.date(),
  givenAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
  /** The version of the declaration: the one agreed to, or else the current one. */
  textVersion: z.string(),
});

const giveBody = z.object({
  name: z.string().max(200),
  birthDate: z.object({
    day: z.string().max(4),
    month: z.string().max(4),
    year: z.string().max(6),
  }),
  /** «Ich bin erziehungsberechtigt und darf die Person vertreten.» */
  authority: z.literal(true),
  /** Consent to the terms for creators under 18. */
  agree: z.literal(true),
  /** The version of the text the page showed. */
  textVersion: z.string().max(40),
});

const notFound = () => new ApiError(404, 'not_found', 'Not found');

export const guardianConsentRoutes: FastifyPluginAsyncZod<GuardianConsentRouteDeps> = async (
  app,
  { config, db, now },
) => {
  function view(link: GuardianLink): z.infer<typeof linkView> {
    return {
      status: link.replaced ? 'replaced' : link.status,
      guardianName: link.guardianName,
      pageName: link.pageName,
      pageHost: `${link.address}.${config.domain}`,
      requestedAt: link.requestedAt,
      givenAt: link.givenAt,
      revokedAt: link.revokedAt,
      textVersion: link.textVersion ?? GUARDIAN_CONSENT_TEXT_VERSION,
    };
  }

  /** The request behind a link; anything that is not one is simply not there. */
  async function linkOf(token: string): Promise<{ hash: Uint8Array; link: GuardianLink }> {
    if (!isWellFormedToken(token)) throw notFound();
    const hash = hashToken(token);
    const link = await db.onboarding.consentByToken(hash);
    if (link === null) throw notFound();
    return { hash, link };
  }

  function refuseIfReplaced(link: GuardianLink): void {
    if (link.replaced) {
      throw new ApiError(409, 'link_replaced', 'This request was replaced by a newer one');
    }
  }

  app.get(
    '/v1/guardian-consents/:token',
    {
      config: LINK,
      schema: {
        tags: ['Zustimmung'],
        summary: 'The request for consent behind a link',
        params: tokenParams,
        response: { 200: linkView },
      },
    },
    async (request, reply) => {
      const { link } = await linkOf(request.params.token);
      // The link is a secret: no cache keeps the answer.
      reply.header('cache-control', 'private, no-store');
      return view(link);
    },
  );

  app.post(
    '/v1/guardian-consents/:token/give',
    {
      config: LINK,
      schema: {
        tags: ['Zustimmung'],
        summary: 'Gives the consent, once',
        params: tokenParams,
        body: giveBody,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { hash, link } = await linkOf(request.params.token);
      refuseIfReplaced(link);
      if (link.status !== 'requested') {
        throw new ApiError(409, `already_${link.status}`, 'This request was already answered');
      }
      const body = request.body;
      if (body.textVersion !== GUARDIAN_CONSENT_TEXT_VERSION) {
        throw new ApiError(409, 'text_changed', 'The text changed; read it again');
      }
      const name = body.name.trim();
      if (
        [...name].length < GUARDIAN_NAME_MIN_LENGTH ||
        [...name].length > GUARDIAN_NAME_MAX_LENGTH
      ) {
        throw new ApiError(422, 'name_invalid', 'Enter your name');
      }
      const at = now();
      const today = todayIn(PLATFORM_TIME_ZONE, at);
      const birth = parseBirthDate(
        body.birthDate.day,
        body.birthDate.month,
        body.birthDate.year,
        today,
      );
      if (!birth.ok) {
        throw new ApiError(422, `birth_date_${birth.problem}`, 'The birth date is not valid');
      }
      if (ageOn(birth.date, today) < ADULT_AGE) {
        throw new ApiError(422, 'not_adult', 'Only a person of age can consent');
      }
      const given = await db.onboarding.giveConsent(hash, {
        textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
        at,
        requestId: request.id,
      });
      // Answered by a second tab in the meantime.
      if (given === null)
        throw new ApiError(409, 'already_given', 'This request was already answered');
      return view(given);
    },
  );

  app.post(
    '/v1/guardian-consents/:token/revoke',
    {
      config: LINK,
      schema: {
        tags: ['Zustimmung'],
        summary: 'Withdraws a given consent; the page goes offline',
        params: tokenParams,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { hash, link } = await linkOf(request.params.token);
      refuseIfReplaced(link);
      const revoked = await db.onboarding.revokeConsent(hash, { at: now(), requestId: request.id });
      if (revoked === null) throw new ApiError(409, 'not_given', 'There is no consent to withdraw');
      return view(revoked);
    },
  );
};
