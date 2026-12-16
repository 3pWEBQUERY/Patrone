import type { CalendarDate } from '@aera/domain';
import { formatCalendarDate, parseCalendarDate } from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import { lockPage, unpublishPage } from './pages.js';

/**
 * What the onboarding needs beyond one creator's data (PRD ON-1 to ON-11):
 * the person's birth date and consent to the measurement, opening a creator
 * for a user, whether an address is in use, the link of the person who
 * consents for a creator under 18, and the pseudonymous measurement.
 *
 * Everything else of the onboarding is creator data and goes through
 * `forCreator`.
 */

export interface MeasurementConsent {
  /** Version of the question that was answered. */
  readonly version: string;
  readonly at: Date;
}

export interface PersonalDetails {
  readonly userId: string;
  readonly email: string;
  readonly createdAt: Date;
  readonly birthDate: CalendarDate | null;
  /** Support allowed one more change after the payout was set up (F-37). */
  readonly birthDateUnlocked: boolean;
  readonly measurementConsent: MeasurementConsent | null;
}

export interface NewCreator {
  readonly userId: string;
  readonly address: string;
  readonly name: string;
  readonly accentColor: string;
  /** The step after step 1: the consent under 18, else the creator type. */
  readonly stepReached: 'consent' | 'types';
  readonly measurementSubject: string | null;
  /** «Von Patreon umziehen» was chosen in step 1 (ON-2). */
  readonly patreonMovePlanned: boolean;
  readonly at: Date;
  readonly requestId?: string;
}

export interface BirthDateChange {
  readonly requestId?: string;
  /**
   * Set when a birth date is corrected after it was first given: the change
   * goes to the audit log, with whether it moves the person across 18 (the
   * date itself stays out of the log).
   */
  readonly changed?: { readonly wasMinor: boolean; readonly isMinor: boolean };
}

/** The consent of a person with parental responsibility, as its link shows it. */
export interface GuardianLink {
  readonly id: string;
  readonly creatorId: string;
  readonly status: 'requested' | 'given' | 'revoked';
  readonly guardianName: string;
  readonly guardianEmail: string;
  readonly pageName: string;
  readonly address: string;
  readonly textVersion: string | null;
  readonly requestedAt: Date;
  readonly givenAt: Date | null;
  readonly revokedAt: Date | null;
  /** The creator named another person; this link no longer counts. */
  readonly replaced: boolean;
}

export interface OnboardingEventInput {
  readonly subject: string;
  readonly step: 'name' | 'consent' | 'types' | 'areas' | 'look' | 'offer' | 'done';
  readonly kind: 'completed' | 'finished' | 'offer_skipped';
  readonly durationMs: number | null;
  readonly at: Date;
}

/** Per step: how many people completed it; the drop-off is the difference. */
export interface OnboardingFunnel {
  readonly completed: Readonly<Record<string, number>>;
  readonly offerSkipped: number;
  readonly finished: number;
  /** Median time from opening the account to the draft, in ms. */
  readonly medianMsToDraft: number | null;
}

export class AddressInUseError extends Error {
  constructor(address: string) {
    super(`The address ${address} is in use`);
    this.name = 'AddressInUseError';
  }
}

/** A creator a person belongs to, with what was set when it was opened. */
export interface OwnCreator {
  readonly creatorId: string;
  readonly role: 'owner';
  /** When the person joined its team. */
  readonly since: Date;
  readonly address: string;
  readonly pageName: string | null;
  readonly types: readonly string[];
  readonly areasOn: readonly string[];
  readonly areasOff: readonly string[];
  readonly currency: string;
  readonly createdAt: Date;
  /** Locked by the platform moderation (A-4). */
  readonly lockedAt: Date | null;
  readonly onboarding: {
    readonly stepReached: string;
    readonly firstOffer: string | null;
    readonly patreonMovePlanned: boolean;
    readonly startedAt: Date;
    readonly completedAt: Date | null;
  } | null;
}

/** A consent this person asked for as a creator under 18 (ON-9). */
export interface AskedConsent {
  readonly creatorId: string;
  readonly guardianName: string;
  readonly guardianEmail: string;
  readonly status: 'requested' | 'given' | 'revoked';
  readonly textVersion: string | null;
  readonly requestedAt: Date;
  readonly givenAt: Date | null;
  readonly revokedAt: Date | null;
  readonly replacedAt: Date | null;
}

export interface Onboarding {
  personalDetails(userId: string): Promise<PersonalDetails | null>;
  setBirthDate(userId: string, date: CalendarDate, change?: BirthDateChange): Promise<void>;
  /**
   * Support allows one more change of the birth date (F-37, point 2), with
   * the reason in the audit log; false if there is no such account.
   */
  unlockBirthDate(
    userId: string,
    by: { actorUserId: string; reason: string; at: Date; requestId?: string },
  ): Promise<boolean>;
  /**
   * Gives (with a version) or withdraws (null) the consent to measure. A
   * withdrawal also ends the measurement of the person's onboarding and
   * deletes it, and the feed forgets its signals (F-08, F-29).
   */
  setMeasurementConsent(userId: string, consent: MeasurementConsent | null): Promise<void>;
  /** The creators a user belongs to, with the role. */
  creatorsOf(userId: string): Promise<{ creatorId: string; role: 'owner' }[]>;
  /**
   * For the person's data export (F-7, F-50): the creators they belong to,
   * as opened, and the consents they asked for. The content of a page is in
   * the Studio's export.
   */
  ownCreatorsOf(userId: string): Promise<{ creators: OwnCreator[]; consents: AskedConsent[] }>;
  /**
   * The person who opened a creator, whose age decides what the page needs
   * before it goes live (consent and payouts under 18); null for none.
   */
  ownerOf(creatorId: string): Promise<string | null>;
  /** Which of these addresses a creator already has. */
  addressesInUse(addresses: readonly string[]): Promise<Set<string>>;
  /** Opens a creator with its owner, page, look and onboarding, in one go. */
  openCreator(input: NewCreator): Promise<{ creatorId: string }>;

  consentByToken(tokenHash: Uint8Array): Promise<GuardianLink | null>;
  /** Gives the consent once; null if the link does not count (any more). */
  giveConsent(
    tokenHash: Uint8Array,
    input: { textVersion: string; at: Date; requestId?: string },
  ): Promise<GuardianLink | null>;
  /** Withdraws a given consent; null if there is nothing to withdraw. */
  revokeConsent(
    tokenHash: Uint8Array,
    input: { at: Date; requestId?: string },
  ): Promise<GuardianLink | null>;

  recordEvent(event: OnboardingEventInput): Promise<void>;
  /** Removes everything measured under a pseudonym, once consent is withdrawn. */
  forgetSubject(subject: string): Promise<number>;
  funnel(range: { from: Date; to: Date }): Promise<OnboardingFunnel>;
  /** Deletes the events measured before this time (F-37, point 3); returns how many. */
  purgeEventsBefore(before: Date): Promise<number>;
}

const LINK_FIELDS = {
  id: true,
  creatorId: true,
  status: true,
  guardianName: true,
  guardianEmail: true,
  textVersion: true,
  requestedAt: true,
  givenAt: true,
  revokedAt: true,
  replacedAt: true,
  creator: { select: { slug: true, page: { select: { name: true } } } },
} as const;

interface LinkRow {
  id: string;
  creatorId: string;
  status: 'requested' | 'given' | 'revoked';
  guardianName: string;
  guardianEmail: string;
  textVersion: string | null;
  requestedAt: Date;
  givenAt: Date | null;
  revokedAt: Date | null;
  replacedAt: Date | null;
  creator: { slug: string; page: { name: string } | null };
}

function toLink(row: LinkRow): GuardianLink {
  return {
    id: row.id,
    creatorId: row.creatorId,
    status: row.status,
    guardianName: row.guardianName,
    guardianEmail: row.guardianEmail,
    pageName: row.creator.page?.name ?? row.creator.slug,
    address: row.creator.slug,
    textVersion: row.textVersion,
    requestedAt: row.requestedAt,
    givenAt: row.givenAt,
    revokedAt: row.revokedAt,
    replaced: row.replacedAt !== null,
  };
}

const GUARDIAN = { kind: 'service', name: 'api.guardian_link' } as const;

function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) return null;
  if (sorted.length % 2 === 1) return upper;
  // An even count has a value below the middle; the fallback only satisfies the type.
  const lower = sorted[middle - 1] ?? upper;
  return Math.round((lower + upper) / 2);
}

/**
 * The creators a person owns, read inside the transaction of an account
 * deletion (F-15), so that a creator opened meanwhile is not missed.
 */
export async function ownedCreatorIds(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string[]> {
  const rows = await tx.creatorMember.findMany({
    where: { userId, role: 'owner' },
    select: { creatorId: true },
    orderBy: { creatorId: 'asc' },
  });
  return rows.map((row) => row.creatorId);
}

/**
 * Stops the open consent links of a person who deletes the account (F-15,
 * F-54 point 4): the request is replaced by nothing, so its link no longer
 * works. Given and revoked consents stay as they are, as records.
 */
export async function stopConsentRequests(
  tx: Prisma.TransactionClient,
  userId: string,
  at: Date,
): Promise<number> {
  const { count } = await tx.guardianConsent.updateMany({
    where: { userId, status: 'requested', replacedAt: null },
    data: { replacedAt: at },
  });
  return count;
}

export function createOnboarding(client: PrismaClient): Onboarding {
  const bytes = (value: Uint8Array) => new Uint8Array(value);

  return {
    async personalDetails(userId) {
      const row = await client.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          createdAt: true,
          birthDate: true,
          birthDateUnlockedAt: true,
          measurementConsentVersion: true,
          measurementConsentedAt: true,
        },
      });
      if (!row) return null;
      return {
        userId: row.id,
        email: row.email,
        createdAt: row.createdAt,
        birthDate:
          row.birthDate === null
            ? null
            : parseCalendarDate(row.birthDate.toISOString().slice(0, 10)),
        birthDateUnlocked: row.birthDateUnlockedAt !== null,
        measurementConsent:
          row.measurementConsentVersion !== null && row.measurementConsentedAt !== null
            ? { version: row.measurementConsentVersion, at: row.measurementConsentedAt }
            : null,
      };
    },

    async unlockBirthDate(userId, by) {
      return client.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({
          where: { id: userId, anonymizedAt: null },
          data: { birthDateUnlockedAt: by.at },
        });
        if (count === 0) return false;
        await writeAudit(tx, {
          actor: { kind: 'user', userId: by.actorUserId },
          action: 'support.birth_date_unlocked',
          target: { type: 'user', id: userId },
          reason: by.reason,
          ...(by.requestId === undefined ? {} : { requestId: by.requestId }),
        });
        return true;
      });
    },

    async setBirthDate(userId, date, change = {}) {
      await client.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          // A change uses up what support allowed (F-37).
          data: {
            birthDate: new Date(`${formatCalendarDate(date)}T00:00:00Z`),
            birthDateUnlockedAt: null,
          },
        });
        if (change.changed === undefined) return;
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'user.birth_date_changed',
          target: { type: 'user', id: userId },
          reason: 'Geburtsdatum im Onboarding geändert',
          ...(change.requestId === undefined ? {} : { requestId: change.requestId }),
          metadata: { wasMinor: change.changed.wasMinor, isMinor: change.changed.isMinor },
        });
      });
    },

    async setMeasurementConsent(userId, consent) {
      await client.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            measurementConsentVersion: consent?.version ?? null,
            measurementConsentedAt: consent?.at ?? null,
          },
        });
        if (consent === null) {
          // One consent for all measuring (F-08): withdrawn anywhere, the
          // onboarding stops measuring and forgets what it measured, as the
          // feed forgets its signals (trigger discovery_signals_forget).
          const creatorIds = await ownedCreatorIds(tx, userId);
          const measured = await tx.creatorOnboarding.findMany({
            where: { creatorId: { in: creatorIds }, measurementSubject: { not: null } },
            select: { creatorId: true, measurementSubject: true },
          });
          const subjects = measured.flatMap((row) =>
            row.measurementSubject === null ? [] : [row.measurementSubject],
          );
          if (subjects.length > 0) {
            await tx.onboardingEvent.deleteMany({ where: { subject: { in: subjects } } });
            await tx.creatorOnboarding.updateMany({
              where: { creatorId: { in: measured.map((row) => row.creatorId) } },
              data: { measurementSubject: null },
            });
          }
        }
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: consent ? 'measurement.consent_given' : 'measurement.consent_withdrawn',
          target: { type: 'user', id: userId },
          reason: consent
            ? 'Einwilligung in die pseudonyme Messung gegeben'
            : 'Einwilligung in die Messung zurückgezogen',
          ...(consent ? { metadata: { version: consent.version } } : {}),
        });
      });
    },

    async creatorsOf(userId) {
      const rows = await client.creatorMember.findMany({
        where: { userId },
        select: { creatorId: true, role: true },
        orderBy: { createdAt: 'asc' },
      });
      return rows;
    },

    async ownCreatorsOf(userId) {
      const [teams, consents] = await Promise.all([
        client.creatorMember.findMany({
          where: { userId },
          select: {
            role: true,
            createdAt: true,
            creator: {
              select: {
                id: true,
                slug: true,
                types: true,
                areasOn: true,
                areasOff: true,
                currency: true,
                createdAt: true,
                lockedAt: true,
                page: { select: { name: true } },
                onboarding: {
                  select: {
                    stepReached: true,
                    firstOffer: true,
                    patreonMovePlanned: true,
                    createdAt: true,
                    completedAt: true,
                  },
                },
              },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { creatorId: 'asc' }],
        }),
        client.guardianConsent.findMany({
          where: { userId },
          select: {
            creatorId: true,
            guardianName: true,
            guardianEmail: true,
            status: true,
            textVersion: true,
            requestedAt: true,
            givenAt: true,
            revokedAt: true,
            replacedAt: true,
          },
          orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        }),
      ]);
      const creators = teams.map(({ role, createdAt, creator }): OwnCreator => {
        const onboarding = creator.onboarding;
        return {
          creatorId: creator.id,
          role,
          since: createdAt,
          address: creator.slug,
          pageName: creator.page?.name ?? null,
          types: creator.types,
          areasOn: creator.areasOn,
          areasOff: creator.areasOff,
          currency: creator.currency,
          createdAt: creator.createdAt,
          lockedAt: creator.lockedAt,
          onboarding:
            onboarding === null
              ? null
              : {
                  stepReached: onboarding.stepReached,
                  firstOffer: onboarding.firstOffer,
                  patreonMovePlanned: onboarding.patreonMovePlanned,
                  startedAt: onboarding.createdAt,
                  completedAt: onboarding.completedAt,
                },
        };
      });
      return { creators, consents };
    },

    async ownerOf(creatorId) {
      const row = await client.creatorMember.findFirst({
        where: { creatorId, role: 'owner' },
        select: { userId: true },
        orderBy: { createdAt: 'asc' },
      });
      return row?.userId ?? null;
    },

    async addressesInUse(addresses) {
      if (addresses.length === 0) return new Set();
      const rows = await client.creator.findMany({
        where: { slug: { in: [...addresses] } },
        select: { slug: true },
      });
      return new Set(rows.map((row) => row.slug));
    },

    async openCreator(input) {
      try {
        return await client.$transaction(async (tx) => {
          const creator = await tx.creator.create({
            data: { slug: input.address, createdAt: input.at },
            select: { id: true },
          });
          await tx.creatorMember.create({
            data: {
              creatorId: creator.id,
              userId: input.userId,
              role: 'owner',
              createdAt: input.at,
            },
          });
          await tx.page.create({ data: { creatorId: creator.id, name: input.name } });
          await tx.theme.create({
            data: { creatorId: creator.id, accentColor: input.accentColor },
          });
          await tx.creatorOnboarding.create({
            data: {
              creatorId: creator.id,
              stepReached: input.stepReached,
              stepEnteredAt: input.at,
              measurementSubject: input.measurementSubject,
              patreonMovePlanned: input.patreonMovePlanned,
            },
          });
          await writeAudit(tx, {
            actor: { kind: 'user', userId: input.userId },
            action: 'creator.opened',
            target: { type: 'creator', id: creator.id },
            creatorId: creator.id,
            reason: 'Seite im Onboarding angelegt (Schritt 1)',
            ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
            metadata: { address: input.address },
          });
          return { creatorId: creator.id };
        });
      } catch (error) {
        if (isUniqueViolation(error, 'creators_slug_key')) {
          throw new AddressInUseError(input.address);
        }
        throw translateDbError(error);
      }
    },

    async consentByToken(tokenHash) {
      const row = await client.guardianConsent.findUnique({
        where: { tokenHash: bytes(tokenHash) },
        select: LINK_FIELDS,
      });
      return row ? toLink(row) : null;
    },

    async giveConsent(tokenHash, input) {
      return client.$transaction(async (tx) => {
        const updated = await tx.guardianConsent.updateManyAndReturn({
          where: { tokenHash: bytes(tokenHash), status: 'requested', replacedAt: null },
          data: { status: 'given', givenAt: input.at, textVersion: input.textVersion },
          select: { id: true, creatorId: true },
        });
        const row = updated[0];
        if (!row) return null;
        await writeAudit(tx, {
          actor: GUARDIAN,
          action: 'guardian_consent.given',
          target: { type: 'guardian_consent', id: row.id },
          creatorId: row.creatorId,
          reason: 'Zustimmung der erziehungsberechtigten Person über ihren Link',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
          metadata: { textVersion: input.textVersion },
        });
        return toLink(
          await tx.guardianConsent.findUniqueOrThrow({
            where: { id: row.id },
            select: LINK_FIELDS,
          }),
        );
      });
    },

    async revokeConsent(tokenHash, input) {
      return client.$transaction(async (tx) => {
        const updated = await tx.guardianConsent.updateManyAndReturn({
          where: { tokenHash: bytes(tokenHash), status: 'given', replacedAt: null },
          data: { status: 'revoked', revokedAt: input.at },
          select: { id: true, creatorId: true },
        });
        const row = updated[0];
        if (!row) return null;
        await writeAudit(tx, {
          actor: GUARDIAN,
          action: 'guardian_consent.revoked',
          target: { type: 'guardian_consent', id: row.id },
          creatorId: row.creatorId,
          reason: 'Zustimmung über den Link widerrufen',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
        });
        // Without consent the page goes offline at once (BAUPLAN section 11),
        // after a publishing that is under way.
        await lockPage(tx, row.creatorId);
        await unpublishPage(tx, row.creatorId, {
          at: input.at,
          actor: GUARDIAN,
          reason: 'Zustimmung widerrufen',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
        });
        return toLink(
          await tx.guardianConsent.findUniqueOrThrow({
            where: { id: row.id },
            select: LINK_FIELDS,
          }),
        );
      });
    },

    async recordEvent(event) {
      await client.onboardingEvent.create({
        data: {
          subject: event.subject,
          step: event.step,
          kind: event.kind,
          durationMs: event.durationMs,
          occurredAt: event.at,
        },
      });
    },

    async forgetSubject(subject) {
      const { count } = await client.onboardingEvent.deleteMany({ where: { subject } });
      return count;
    },

    async purgeEventsBefore(before) {
      const { count } = await client.onboardingEvent.deleteMany({
        where: { occurredAt: { lt: before } },
      });
      return count;
    },

    async funnel(range) {
      const events = await client.onboardingEvent.findMany({
        where: { occurredAt: { gte: range.from, lt: range.to } },
        select: { subject: true, step: true, kind: true, durationMs: true },
      });
      const completed = new Map<string, Set<string>>();
      const skipped = new Set<string>();
      const toDraft = new Map<string, number>();
      for (const event of events) {
        if (event.kind === 'completed') {
          const subjects = completed.get(event.step) ?? new Set<string>();
          subjects.add(event.subject);
          completed.set(event.step, subjects);
        } else if (event.kind === 'offer_skipped') {
          skipped.add(event.subject);
        } else if (event.durationMs !== null && !toDraft.has(event.subject)) {
          toDraft.set(event.subject, event.durationMs);
        }
      }
      return {
        completed: Object.fromEntries([...completed].map(([step, set]) => [step, set.size])),
        offerSkipped: skipped.size,
        finished: toDraft.size,
        medianMsToDraft: median([...toDraft.values()]),
      };
    },
  };
}
