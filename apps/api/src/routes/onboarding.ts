import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import { AddressInUseError, isUniqueViolation, type Database, type TenantDb } from '@aera/db';
import {
  addressAlternatives,
  addressProblem,
  areaChoices,
  AREAS,
  ONBOARDING_AREAS,
  areasOn,
  canOpenStep,
  checkTierPrice,
  CREATOR_TYPES,
  DEFAULT_PAGE_COLOR,
  GUARDIAN_NAME_MAX_LENGTH,
  GUARDIAN_NAME_MIN_LENGTH,
  isAreaOpen,
  isMinor,
  isOldEnough,
  isReservedAddress,
  laterStep,
  MEASUREMENT_CONSENT_VERSION,
  normalizeColor,
  ONBOARDING_CURRENCY,
  ONBOARDING_STEPS,
  pageNameProblem,
  parseBirthDate,
  PLATFORM_TIME_ZONE,
  resumeStep,
  stepAfter,
  TIER_NAME_MAX_LENGTH,
  TIER_PRICE_MAX,
  TIER_PRICE_MIN,
  TIP_SETS,
  tipSet,
  todayIn,
  type Area,
  type CalendarDate,
  type CreatorType,
  type OnboardingStep,
  type TipSetId,
} from '@aera/domain';
import { EMAIL_PATTERN } from '@aera/email/jobs';
import { locales } from '@aera/i18n';
import { viewerFor } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { hashToken, newToken } from '../auth/tokens.js';
import { viewerOf, type Viewer } from '../auth/session.js';
import type { EmailOutbox } from '../email-outbox.js';
import { ApiError } from '../errors.js';
import { birthDateLockedOf } from '../payouts.js';
import { requireSwitchOn } from '../switches.js';

/**
 * The onboarding (PRD ST-1, ON-1 to ON-11): from an account to the draft of
 * the own page, in the steps of the template. Each step is saved on the
 * server when it is completed, so it can be continued on any device.
 *
 * Step 1 opens the creator: the address is reserved from then on, and the
 * page exists as a draft only its owner sees (S-1).
 */

export interface OnboardingRouteDeps {
  config: ApiConfig;
  db: Database;
  emails: EmailOutbox;
  limiter: Limiter;
  now: () => Date;
}

/** New consent requests per creator and hour: each one sends an e-mail. */
const CONSENT_REQUESTS_PER_HOUR = 5;

const calendarDate = z.object({
  year: z.number().int(),
  month: z.number().int(),
  day: z.number().int(),
});

/** The three fields of the template as typed; the server reads them. */
const typedDate = z.object({
  day: z.string().max(4),
  month: z.string().max(4),
  year: z.string().max(6),
});

const mediaRef = z.object({
  id: z.string(),
  status: z.enum(['awaiting_upload', 'processing', 'ready', 'rejected']),
});

const TIP_SET_IDS = TIP_SETS.map((set) => set.id) as [TipSetId, ...TipSetId[]];

const offerView = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tier'),
    tierId: z.string(),
    name: z.string(),
    price: z.object({ amount: z.number().int(), currency: z.string() }),
  }),
  z.object({
    kind: z.literal('tip'),
    /** The set of the template the amounts match, if any. */
    tipSet: z.enum(TIP_SET_IDS).nullable(),
    amounts: z.array(z.number().int()),
    currency: z.string(),
  }),
  z.object({ kind: z.literal('none') }),
]);

const guardianView = z.object({
  name: z.string(),
  email: z.string(),
  status: z.enum(['requested', 'given', 'revoked']),
  requestedAt: z.date(),
  givenAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
});

const stateView = z.object({
  person: z.object({
    email: z.string(),
    birthDate: calendarDate.nullable(),
    /**
     * The payout is set up, so the birth date stays as it is; a change goes
     * through support (F-37, point 2).
     */
    birthDateLocked: z.boolean(),
    /** Under 18 today; null until the birth date is known. */
    minor: z.boolean().nullable(),
    measurementConsent: z.boolean(),
  }),
  creator: z
    .object({
      id: z.string(),
      address: z.string(),
      name: z.string(),
      accentColor: z.string(),
      avatar: mediaRef.nullable(),
      cover: mediaRef.nullable(),
      types: z.array(z.enum(CREATOR_TYPES)),
      /** What the creator switched on or off; the rest follows the types. */
      areaChoices: z.object({ on: z.array(z.enum(AREAS)), off: z.array(z.enum(AREAS)) }),
      areasOn: z.array(z.enum(AREAS)),
      patreonMovePlanned: z.boolean(),
      offer: offerView.nullable(),
      guardian: guardianView.nullable(),
      stepReached: z.enum(ONBOARDING_STEPS),
      completedAt: z.date().nullable(),
    })
    .nullable(),
  /** The step to show when the onboarding opens. */
  resume: z.enum(ONBOARDING_STEPS),
  settings: z.object({
    /** Pages live at <address>.<domain>. */
    domain: z.string(),
    currency: z.string(),
    /** Platform fee on memberships, for the line «kommen bei dir an». */
    feeBasisPoints: z.number().int(),
    priceMin: z.number().int(),
    priceMax: z.number().int(),
    /** Largest profile or cover picture the upload accepts, in bytes. */
    pictureMaxBytes: z.number().int(),
    measurementConsentVersion: z.string(),
    /** Where to write for a change of a fixed birth date (F-37); null if not set. */
    supportEmail: z.string().nullable(),
  }),
});

type StateView = z.infer<typeof stateView>;
type OfferView = z.infer<typeof offerView>;
type MediaStatus = z.infer<typeof mediaRef>['status'];

const addressQuery = z.object({ address: z.string().max(100) });

const addressView = z.object({
  status: z.enum(['free', 'taken', 'reserved', 'invalid']),
  problem: z.enum(['missing', 'too_short', 'trailing_hyphen', 'invalid']).nullable(),
  /** Free alternatives for a taken address, at most two, as in the template. */
  alternatives: z.array(z.string()),
});

const continueFlag = z.boolean().default(true);

const nameBody = z.object({
  name: z.string().max(200),
  address: z.string().max(100),
  birthDate: typedDate,
  measurementConsent: z.boolean(),
  patreonMovePlanned: z.boolean(),
});

const consentBody = z.object({
  guardianName: z.string().max(200),
  guardianEmail: z.string().max(254),
  /** Language of the e-mail: the one the onboarding is shown in. */
  locale: z.enum(locales),
});

const typesBody = z.object({
  types: z.array(z.enum(CREATOR_TYPES)).min(1).max(CREATOR_TYPES.length),
  continue: continueFlag,
});

// Step 3 shows the areas of the template only (ONBOARDING_AREAS).
const areasBody = z.object({
  on: z.array(z.enum(ONBOARDING_AREAS)).max(ONBOARDING_AREAS.length),
  off: z.array(z.enum(ONBOARDING_AREAS)).max(ONBOARDING_AREAS.length),
  continue: continueFlag,
});

const lookBody = z.object({
  accentColor: z.string().max(20),
  avatarId: z.uuid().nullable(),
  coverId: z.uuid().nullable(),
  continue: continueFlag,
});

const offerBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tier'),
    name: z.string().max(200),
    /** Minor units (Rappen), as the client read the field. */
    amount: z.number().int(),
    continue: continueFlag,
  }),
  z.object({
    kind: z.literal('tip'),
    tipSet: z.enum(TIP_SET_IDS),
    continue: continueFlag,
  }),
  z.object({ kind: z.literal('none'), continue: continueFlag }),
]);

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

const unique = <T>(values: readonly T[]) => [...new Set(values)];

export const onboardingRoutes: FastifyPluginAsyncZod<OnboardingRouteDeps> = async (app, deps) => {
  const { config, db, emails, limiter, now } = deps;
  const own = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;

  const today = () => todayIn(PLATFORM_TIME_ZONE, now());

  const settings: StateView['settings'] = {
    domain: config.domain,
    currency: ONBOARDING_CURRENCY,
    feeBasisPoints: config.fees.standardBps,
    priceMin: TIER_PRICE_MIN,
    priceMax: TIER_PRICE_MAX,
    pictureMaxBytes: config.media.imageMaxBytes,
    measurementConsentVersion: MEASUREMENT_CONSENT_VERSION,
    supportEmail: config.supportEmail,
  };

  /** The creator the viewer opened; null before step 1. */
  async function ownCreator(viewer: Viewer): Promise<TenantDb | null> {
    const [first] = await app.access.creatorsOf(viewerFor({ user: viewer.user }));
    return first === undefined ? null : db.forCreator(first.creatorId);
  }

  async function person(viewer: Viewer) {
    const details = await db.onboarding.personalDetails(viewer.user.id);
    if (details === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
    return details;
  }

  const minorOn = (birthDate: CalendarDate | null) =>
    birthDate === null ? null : isMinor(birthDate, today());

  async function loadState(viewer: Viewer): Promise<StateView> {
    const details = await person(viewer);
    const minor = minorOn(details.birthDate);
    const tenant = await ownCreator(viewer);
    const base = {
      person: {
        email: details.email,
        birthDate: details.birthDate,
        birthDateLocked:
          tenant !== null && (await birthDateLockedOf(tenant, details.birthDateUnlocked)),
        minor,
        measurementConsent: details.measurementConsent !== null,
      },
      settings,
    };
    if (tenant === null) return { ...base, creator: null, resume: 'name' };

    const { creatorId } = tenant;
    const [creator, page, theme, onboarding, guardian, tips] = await Promise.all([
      tenant.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { slug: true, types: true, areasOn: true, areasOff: true, currency: true },
      }),
      tenant.page.findUnique({
        where: { creatorId },
        select: {
          name: true,
          avatar: { select: { id: true, status: true, deletedAt: true } },
          cover: { select: { id: true, status: true, deletedAt: true } },
        },
      }),
      tenant.theme.findUnique({ where: { creatorId }, select: { accentColor: true } }),
      tenant.creatorOnboarding.findUnique({ where: { creatorId } }),
      tenant.guardianConsent.findFirst({ where: { replacedAt: null } }),
      tenant.tipSettings.findUnique({ where: { creatorId } }),
    ]);
    if (page === null || onboarding === null) {
      // A creator that did not come through the onboarding (none exists in
      // production; only seeded test data).
      throw new ApiError(409, 'onboarding_unavailable', 'This creator has no onboarding');
    }

    let offer: OfferView | null = null;
    if (onboarding.firstOffer === 'tier' && onboarding.tierId !== null) {
      // «Mein Bereich» may have changed the tier since, or deleted it: then
      // the onboarding shows it as it is now, or no offer at all.
      const tier = await tenant.tier.findUnique({
        where: { id: onboarding.tierId },
        select: {
          id: true,
          name: true,
          prices: {
            where: { supersededAt: null, interval: 'month' },
            orderBy: { createdAt: 'asc' },
            select: { amount: true, currency: true },
          },
        },
      });
      const prices = (tier?.prices ?? []).map((entry) => ({
        amount: entry.amount,
        currency: entry.currency.trim(),
      }));
      const main = creator.currency.trim();
      const price =
        prices.find((entry) => entry.currency === main) ??
        prices.find((entry) => entry.currency === ONBOARDING_CURRENCY) ??
        prices[0];
      if (tier !== null && price !== undefined) {
        offer = { kind: 'tier', tierId: tier.id, name: tier.name, price };
      }
    } else if (onboarding.firstOffer === 'tip' && tips !== null) {
      const set = TIP_SETS.find((entry) => sameOrder(entry.amounts, tips.amounts));
      offer = {
        kind: 'tip',
        tipSet: set?.id ?? null,
        amounts: tips.amounts,
        currency: tips.currency.trim(),
      };
    } else if (onboarding.firstOffer === 'none') {
      offer = { kind: 'none' };
    }

    const picture = (media: { id: string; status: MediaStatus; deletedAt: Date | null } | null) =>
      media === null || media.deletedAt !== null ? null : { id: media.id, status: media.status };
    const choices = areaChoices(creator.areasOn, creator.areasOff);
    return {
      ...base,
      creator: {
        id: creatorId,
        address: creator.slug,
        name: page.name,
        accentColor: theme?.accentColor ?? DEFAULT_PAGE_COLOR,
        avatar: picture(page.avatar),
        cover: picture(page.cover),
        types: creator.types,
        areaChoices: { on: creator.areasOn, off: creator.areasOff },
        areasOn: areasOn(creator.types, choices, { minor: minor ?? false }),
        patreonMovePlanned: onboarding.patreonMovePlanned,
        offer,
        guardian:
          guardian === null
            ? null
            : {
                name: guardian.guardianName,
                email: guardian.guardianEmail,
                status: guardian.status,
                requestedAt: guardian.requestedAt,
                givenAt: guardian.givenAt,
                revokedAt: guardian.revokedAt,
              },
        stepReached: onboarding.stepReached,
        completedAt: onboarding.completedAt,
      },
      resume: resumeStep(onboarding.stepReached, { minor: minor ?? false }),
    };
  }

  /** The creator of a signed-in person who has passed step 1. */
  async function openedCreator(viewer: Viewer) {
    const tenant = await ownCreator(viewer);
    if (tenant === null) throw new ApiError(409, 'step_not_reached', 'Complete step 1 first');
    const onboarding = await tenant.creatorOnboarding.findUnique({
      where: { creatorId: tenant.creatorId },
    });
    if (onboarding === null) {
      throw new ApiError(409, 'onboarding_unavailable', 'This creator has no onboarding');
    }
    const details = await person(viewer);
    const minor = minorOn(details.birthDate) ?? false;
    return { tenant, onboarding, details, minor };
  }

  type Opened = Awaited<ReturnType<typeof openedCreator>>;

  function requireStep(opened: Opened, step: OnboardingStep): void {
    if (!canOpenStep(step, opened.onboarding.stepReached, { minor: opened.minor })) {
      throw new ApiError(409, 'step_not_reached', 'Complete the steps before this one first');
    }
  }

  async function measure(
    subject: string | null,
    event: {
      step: OnboardingStep;
      kind: 'completed' | 'finished' | 'offer_skipped';
      durationMs: number | null;
      at: Date;
    },
  ): Promise<void> {
    if (subject === null) return;
    await db.onboarding.recordEvent({ subject, ...event });
  }

  /**
   * «Weiter» on a step: the step after it is reached, and the measurement
   * notes the completion (with its time when the step was the furthest one).
   */
  async function complete(opened: Opened, step: OnboardingStep, at: Date): Promise<void> {
    const { tenant, onboarding, minor } = opened;
    const next = stepAfter(step, { minor });
    const reached = laterStep(onboarding.stepReached, next);
    const first = reached !== onboarding.stepReached;
    const durationMs =
      onboarding.stepReached === step
        ? Math.max(0, at.getTime() - onboarding.stepEnteredAt.getTime())
        : null;
    const finishing = reached === 'done' && onboarding.completedAt === null;
    await tenant.creatorOnboarding.update({
      where: { creatorId: tenant.creatorId },
      data: {
        ...(first ? { stepReached: reached, stepEnteredAt: at } : {}),
        ...(finishing ? { completedAt: at } : {}),
      },
    });
    await measure(onboarding.measurementSubject, { step, kind: 'completed', durationMs, at });
    if (finishing) {
      const creator = await tenant.creator.findUniqueOrThrow({
        where: { id: tenant.creatorId },
        select: { createdAt: true },
      });
      await measure(onboarding.measurementSubject, {
        step: 'done',
        kind: 'finished',
        durationMs: Math.max(0, at.getTime() - creator.createdAt.getTime()),
        at,
      });
    }
  }

  // ── Address ────────────────────────────────────────────────────────

  app.get(
    '/v1/onboarding/addresses',
    {
      config: {
        auth: 'signed_in',
        tenancy: {
          kind: 'none',
          reason: 'Says only whether an address is in use, as any attempt to take it would',
        },
      },
      schema: {
        tags: ['Onboarding'],
        summary: 'Whether an address is free, with free alternatives if it is not',
        querystring: addressQuery,
        response: { 200: addressView },
      },
    },
    async (request): Promise<z.infer<typeof addressView>> => {
      const address = request.query.address;
      const problem = addressProblem(address);
      if (problem !== null) return { status: 'invalid', problem, alternatives: [] };
      if (isReservedAddress(address)) {
        return { status: 'reserved', problem: null, alternatives: await freeOf(address) };
      }
      const free = { status: 'free', problem: null, alternatives: [] } as const;
      if (address === (await addressOf(viewerOf(request)))) return { ...free, alternatives: [] };
      const taken = await db.onboarding.addressesInUse([address]);
      if (!taken.has(address)) return { ...free, alternatives: [] };
      return { status: 'taken', problem: null, alternatives: await freeOf(address) };
    },
  );

  async function addressOf(viewer: Viewer): Promise<string | null> {
    const tenant = await ownCreator(viewer);
    if (tenant === null) return null;
    const creator = await tenant.creator.findUniqueOrThrow({
      where: { id: tenant.creatorId },
      select: { slug: true },
    });
    return creator.slug;
  }

  async function freeOf(address: string): Promise<string[]> {
    const candidates = addressAlternatives(address).filter((value) => !isReservedAddress(value));
    const taken = await db.onboarding.addressesInUse(candidates);
    return candidates.filter((value) => !taken.has(value)).slice(0, 2);
  }

  /** The token travels in the fragment, so it never reaches a server log. */
  function consentUrl(token: string): string {
    const url = new URL('/zustimmung', config.webOrigin);
    url.hash = `token=${token}`;
    return url.href;
  }

  // ── State ──────────────────────────────────────────────────────────

  app.get(
    '/v1/onboarding',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Where the onboarding of the signed-in person stands',
        response: { 200: stateView },
      },
    },
    async (request) => loadState(viewerOf(request)),
  );

  // ── Step 1: name, address, birth date (ON-2, ON-9) ───────────────────

  app.put(
    '/v1/onboarding/name',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Step 1: opens the creator with name and address, or changes them',
        body: nameBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const body = request.body;
      const at = now();

      const nameProblem = pageNameProblem(body.name);
      if (nameProblem !== null) throw unprocessable(`name_${nameProblem}`, 'The name is not valid');
      const name = body.name.trim();
      const address = body.address;
      const problem = addressProblem(address);
      if (problem !== null) throw unprocessable(`address_${problem}`, 'The address is not valid');
      if (isReservedAddress(address)) {
        throw new ApiError(409, 'address_taken', 'The address is not available');
      }
      const birth = parseBirthDate(
        body.birthDate.day,
        body.birthDate.month,
        body.birthDate.year,
        today(),
      );
      if (!birth.ok)
        throw unprocessable(`birth_date_${birth.problem}`, 'The birth date is not valid');
      if (!isOldEnough(birth.date, today())) {
        throw unprocessable('too_young', 'Aera is for people of 16 and over');
      }
      const minor = isMinor(birth.date, today());
      const tenant = await ownCreator(viewer);
      // A new page waits while the platform has switched sign-ups off (A-9).
      if (tenant === null) await requireSwitchOn(db, 'creator_signup');

      const before = await person(viewer);
      if (before.birthDate === null || !sameDate(before.birthDate, birth.date)) {
        if (tenant !== null && (await birthDateLockedOf(tenant, before.birthDateUnlocked))) {
          throw new ApiError(
            409,
            'birth_date_locked',
            'The payout is set up; support changes the birth date',
          );
        }
        await db.onboarding.setBirthDate(viewer.user.id, birth.date, {
          requestId: request.id,
          ...(before.birthDate === null
            ? {}
            : { changed: { wasMinor: isMinor(before.birthDate, today()), isMinor: minor } }),
        });
      }
      const consentChanged = body.measurementConsent !== (before.measurementConsent !== null);
      if (consentChanged) {
        await db.onboarding.setMeasurementConsent(
          viewer.user.id,
          body.measurementConsent ? { version: MEASUREMENT_CONSENT_VERSION, at } : null,
        );
      }

      if (tenant === null) {
        try {
          const subject = body.measurementConsent ? randomUUID() : null;
          const { creatorId } = await db.onboarding.openCreator({
            userId: viewer.user.id,
            address,
            name,
            accentColor: DEFAULT_PAGE_COLOR,
            stepReached: minor ? 'consent' : 'types',
            measurementSubject: subject,
            patreonMovePlanned: body.patreonMovePlanned,
            at,
            requestId: request.id,
          });
          await measure(subject, { step: 'name', kind: 'completed', durationMs: null, at });
          request.log.info({ creatorId }, 'creator opened');
        } catch (error) {
          if (error instanceof AddressInUseError) {
            throw new ApiError(409, 'address_taken', 'The address is not available');
          }
          throw error;
        }
        return loadState(viewer);
      }

      const opened = await openedCreator(viewer);
      const { creatorId } = tenant;
      let subject = opened.onboarding.measurementSubject;
      if (body.measurementConsent && subject === null) subject = randomUUID();
      if (!body.measurementConsent && subject !== null) {
        await db.onboarding.forgetSubject(subject);
        subject = null;
      }
      const current = await tenant.guardianConsent.findFirst({
        where: { replacedAt: null },
        select: { id: true },
      });
      const creator = await tenant.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { areasOn: true, areasOff: true },
      });
      try {
        await tenant.transaction(async (tx) => {
          await tx.creator.update({
            where: { id: creatorId },
            data: {
              slug: address,
              // The inbox is for creators of 18 and over (template, ON-4).
              ...(minor
                ? {
                    areasOn: creator.areasOn.filter((area) => area !== 'inbox'),
                    areasOff: creator.areasOff.filter((area) => area !== 'inbox'),
                  }
                : {}),
            },
          });
          await tx.page.update({ where: { creatorId }, data: { name } });
          // Someone under 18 without a request for consent is sent back to it.
          const needsConsent = minor && current === null;
          const reached = needsConsent
            ? earlierStep(opened.onboarding.stepReached, 'consent')
            : laterStep(opened.onboarding.stepReached, stepAfter('name', { minor }));
          await tx.creatorOnboarding.update({
            where: { creatorId },
            data: {
              patreonMovePlanned: body.patreonMovePlanned,
              measurementSubject: subject,
              ...(reached !== opened.onboarding.stepReached
                ? { stepReached: reached, stepEnteredAt: at }
                : {}),
              ...(reached !== 'done' ? { completedAt: null } : {}),
            },
          });
        });
      } catch (error) {
        if (isUniqueViolation(error, 'creators_slug_key')) {
          throw new ApiError(409, 'address_taken', 'The address is not available');
        }
        throw error;
      }
      await measure(subject, { step: 'name', kind: 'completed', durationMs: null, at });
      return loadState(viewer);
    },
  );

  // ── Consent of a person with parental responsibility (ON-9, F-09) ────

  app.put(
    '/v1/onboarding/consent',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Under 18: names the person who consents and sends them the link',
        body: consentBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const opened = await openedCreator(viewer);
      if (!opened.minor) throw new ApiError(409, 'consent_not_needed', 'Only needed under 18');
      requireStep(opened, 'consent');
      const { tenant } = opened;
      const { creatorId } = tenant;
      const at = now();

      const guardianName = request.body.guardianName.trim();
      if (
        [...guardianName].length < GUARDIAN_NAME_MIN_LENGTH ||
        [...guardianName].length > GUARDIAN_NAME_MAX_LENGTH
      ) {
        throw unprocessable('guardian_name_invalid', 'Enter the name of the person');
      }
      const guardianEmail = request.body.guardianEmail.trim().toLowerCase();
      if (!EMAIL_PATTERN.test(guardianEmail)) {
        throw unprocessable('guardian_email_invalid', 'The address looks incomplete');
      }
      if (guardianEmail === viewer.user.email.toLowerCase()) {
        throw unprocessable('guardian_email_own', 'This is the own address of the creator');
      }

      const current = await tenant.guardianConsent.findFirst({ where: { replacedAt: null } });
      const unchanged =
        current !== null &&
        current.status !== 'revoked' &&
        current.guardianName === guardianName &&
        current.guardianEmail === guardianEmail;
      if (!unchanged) {
        await withinLimit(limiter, `consent:${creatorId}`, CONSENT_REQUESTS_PER_HOUR);
        const token = newToken();
        const created = await tenant.transaction(async (tx) => {
          if (current !== null) {
            await tx.guardianConsent.update({
              where: { id: current.id },
              data: { replacedAt: at },
            });
          }
          return tx.guardianConsent.create({
            data: {
              creatorId,
              userId: viewer.user.id,
              guardianName,
              guardianEmail,
              tokenHash: new Uint8Array(hashToken(token)),
              requestedAt: at,
            },
            select: { id: true },
          });
        });
        const page = await tenant.page.findUniqueOrThrow({
          where: { creatorId },
          select: { name: true, creator: { select: { slug: true } } },
        });
        try {
          await emails.send({
            kind: 'guardian_consent',
            to: guardianEmail,
            locale: request.body.locale,
            url: consentUrl(token),
            pageName: page.name,
            pageHost: `${page.creator.slug}.${config.domain}`,
            requester: viewer.user.email,
          });
        } catch (error) {
          // Without its e-mail the link reaches nobody: the next attempt
          // sends a fresh one.
          await tenant.guardianConsent.update({
            where: { id: created.id },
            data: { replacedAt: now() },
          });
          throw error;
        }
      }
      await complete(opened, 'consent', at);
      return loadState(viewer);
    },
  );

  // ── Step 2: creator types (ON-3) ─────────────────────────────────────

  app.put(
    '/v1/onboarding/types',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Step 2: what the creator makes',
        body: typesBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const opened = await openedCreator(viewer);
      requireStep(opened, 'types');
      const at = now();
      const types: CreatorType[] = CREATOR_TYPES.filter((type) =>
        request.body.types.includes(type),
      );
      await opened.tenant.creator.update({
        where: { id: opened.tenant.creatorId },
        data: { types },
      });
      if (request.body.continue) await complete(opened, 'types', at);
      return loadState(viewer);
    },
  );

  // ── Step 3: areas (ON-4) ─────────────────────────────────────────────

  app.put(
    '/v1/onboarding/areas',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Step 3: the areas switched on or off against the suggestion',
        body: areasBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const opened = await openedCreator(viewer);
      requireStep(opened, 'areas');
      const at = now();
      const on = unique(request.body.on);
      const off = unique(request.body.off);
      if (on.some((area) => off.includes(area))) {
        throw unprocessable('areas_conflict', 'An area is either on or off');
      }
      const closed = on.find((area) => !isAreaOpen(area, { minor: opened.minor }));
      if (closed !== undefined) {
        throw unprocessable('area_unavailable', `The area ${closed} cannot be switched on`);
      }
      const creator = await opened.tenant.creator.findUniqueOrThrow({
        where: { id: opened.tenant.creatorId },
        select: { types: true },
      });
      if (areasOn(creator.types, areaChoices(on, off), { minor: opened.minor }).length === 0) {
        throw unprocessable('no_area', 'Switch on at least one area');
      }
      await opened.tenant.creator.update({
        where: { id: opened.tenant.creatorId },
        data: { areasOn: sorted(on), areasOff: sorted(off) },
      });
      if (request.body.continue) await complete(opened, 'areas', at);
      return loadState(viewer);
    },
  );

  // ── Step 4: look (ON-5) ──────────────────────────────────────────────

  app.put(
    '/v1/onboarding/look',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Step 4: profile picture, cover picture and colour',
        body: lookBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const opened = await openedCreator(viewer);
      requireStep(opened, 'look');
      const { tenant } = opened;
      const { creatorId } = tenant;
      const at = now();
      const color = normalizeColor(request.body.accentColor);
      if (color === null) throw unprocessable('color_invalid', 'Choose a colour');

      for (const [purpose, id] of [
        ['avatar', request.body.avatarId],
        ['cover', request.body.coverId],
      ] as const) {
        if (id === null) continue;
        // Only the creator's own pictures, made for this purpose and not refused.
        const media = await tenant.media.findUnique({
          where: { id },
          select: { purpose: true, status: true },
        });
        if (
          media === null ||
          media.purpose !== purpose ||
          !(media.status === 'processing' || media.status === 'ready')
        ) {
          throw unprocessable('picture_unavailable', `The ${purpose} picture is not available`);
        }
      }
      await tenant.transaction(async (tx) => {
        await tx.page.update({
          where: { creatorId },
          data: { avatarId: request.body.avatarId, coverId: request.body.coverId },
        });
        await tx.theme.update({ where: { creatorId }, data: { accentColor: color } });
      });
      if (request.body.continue) await complete(opened, 'look', at);
      return loadState(viewer);
    },
  );

  // ── Step 5: first offer (ON-6) ───────────────────────────────────────

  app.put(
    '/v1/onboarding/offer',
    {
      config: own,
      schema: {
        tags: ['Onboarding'],
        summary: 'Step 5: a membership tier, a tip set, or nothing for now',
        body: offerBody,
        response: { 200: stateView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const opened = await openedCreator(viewer);
      requireStep(opened, 'offer');
      const { tenant, onboarding } = opened;
      const { creatorId } = tenant;
      const body = request.body;
      const at = now();

      if (body.kind === 'tier') {
        const name = body.name.trim();
        if (name === '') throw unprocessable('tier_name_missing', 'Name the tier');
        if ([...name].length > TIER_NAME_MAX_LENGTH) {
          throw unprocessable('tier_name_too_long', 'The name of the tier is too long');
        }
        const price = checkTierPrice(body.amount);
        if (!price.ok) throw unprocessable(`price_${price.problem}`, 'The price is not valid');
      }

      await tenant.transaction(async (tx) => {
        const creator = await tx.creator.findUniqueOrThrow({
          where: { id: creatorId },
          select: { areasOn: true, areasOff: true },
        });
        // The tier the onboarding made earlier, if the choice moves away from it.
        const dropTier = async () => {
          if (onboarding.tierId === null) return;
          await tx.creatorOnboarding.update({
            where: { creatorId },
            data: { firstOffer: null, tierId: null },
          });
          // A tier someone joined stays in «Mein Bereich»: its memberships
          // and their payments hold on to it and to its prices.
          if ((await tx.subscription.count({ where: { tierId: onboarding.tierId } })) > 0) return;
          await tx.price.deleteMany({ where: { tierId: onboarding.tierId } });
          await tx.tier.delete({ where: { id: onboarding.tierId } });
        };
        const switchOn = async (area: Area) => {
          await tx.creator.update({
            where: { id: creatorId },
            data: {
              areasOn: sorted(unique([...creator.areasOn, area])),
              areasOff: creator.areasOff.filter((entry) => entry !== area),
            },
          });
        };

        if (body.kind === 'tier') {
          const name = body.name.trim();
          // tier_id is set exactly when the first offer is a tier.
          let tierId = onboarding.tierId;
          if (tierId === null) {
            const position = await tx.tier.count();
            const tier = await tx.tier.create({
              data: { creatorId, name, position },
              select: { id: true },
            });
            tierId = tier.id;
          } else {
            await tx.tier.update({ where: { id: tierId }, data: { name } });
          }
          const current = await tx.price.findFirst({
            where: { tierId, supersededAt: null, currency: ONBOARDING_CURRENCY, interval: 'month' },
            select: { id: true, amount: true },
          });
          if (current?.amount !== body.amount) {
            if (current !== null) {
              await tx.price.update({ where: { id: current.id }, data: { supersededAt: at } });
            }
            await tx.price.create({
              data: {
                creatorId,
                tierId,
                amount: body.amount,
                currency: ONBOARDING_CURRENCY,
                interval: 'month',
                createdAt: at,
              },
            });
          }
          await tx.creatorOnboarding.update({
            where: { creatorId },
            data: { firstOffer: 'tier', tierId },
          });
          // A tier is a membership once the step is done (template: submitOffer).
          if (body.continue) await switchOn('membership');
        } else if (body.kind === 'tip') {
          await dropTier();
          const amounts = [...tipSet(body.tipSet).amounts];
          await tx.tipSettings.upsert({
            where: { creatorId },
            create: { creatorId, currency: ONBOARDING_CURRENCY, amounts },
            update: { currency: ONBOARDING_CURRENCY, amounts },
          });
          await tx.creatorOnboarding.update({
            where: { creatorId },
            data: { firstOffer: 'tip', tierId: null },
          });
          if (body.continue) await switchOn('tips');
        } else {
          await dropTier();
          await tx.creatorOnboarding.update({
            where: { creatorId },
            data: { firstOffer: 'none', tierId: null },
          });
        }
      });

      if (body.continue) {
        if (body.kind === 'none') {
          await measure(onboarding.measurementSubject, {
            step: 'offer',
            kind: 'offer_skipped',
            durationMs: null,
            at,
          });
        }
        await complete(opened, 'offer', at);
      }
      return loadState(viewer);
    },
  );
};

function sorted(areas: readonly Area[]): Area[] {
  return AREAS.filter((area) => areas.includes(area));
}

function sameOrder(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameDate(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function earlierStep(a: OnboardingStep, b: OnboardingStep): OnboardingStep {
  return ONBOARDING_STEPS.indexOf(a) <= ONBOARDING_STEPS.indexOf(b) ? a : b;
}
