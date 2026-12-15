import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { Secret, TOTP } from 'otpauth';
import type { ApiConfig } from '@aera/config';
import type { AccountUser, Database, StoredPasskey } from '@aera/db';
import type { Challenges } from '../auth/challenges.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import type { SecretBox } from '../auth/secret-box.js';
import { viewerOf, type Sessions } from '../auth/session.js';
import { digest } from '../auth/tokens.js';
import { ApiError } from '../errors.js';
import {
  hashRecoveryCode,
  hashesOf,
  newRecoveryCodes,
  normalizeRecoveryCode,
} from '../auth/recovery-codes.js';
import { signedIn } from './auth.js';

export interface SecondFactorDeps {
  config: ApiConfig;
  db: Database;
  sessions: Sessions;
  limiter: Limiter;
  challenges: Challenges;
  /** Seals the seeds of authenticator apps. */
  totpBox: SecretBox;
  now: () => Date;
}

/** The name the platform shows in passkey prompts and authenticator apps. */
const ISSUER = 'Aera';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_SECRET_BYTES = 20;

const noContent = z.null().describe('No content');
const confirmed = z.object({ secondFactor: z.literal('confirmed') });
const code = z.object({ code: z.string().max(20) });
/** Shown once, when the account got its first second factor (F-34); null otherwise. */
const issuedCodes = z.array(z.string()).nullable();
const recoveryCodeStatus = z.object({
  left: z.number().int(),
  total: z.number().int(),
  createdAt: z.date().nullable(),
});

// The browser's answers as @simplewebauthn/browser returns them; the library
// checks every field, the schema only keeps out what is not even shaped right.
const credentialBase = {
  id: z.string().max(1_400),
  rawId: z.string().max(1_400),
  type: z.literal('public-key'),
  clientExtensionResults: z.looseObject({}),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
};
const registrationResponse = z.object({
  ...credentialBase,
  response: z.looseObject({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
    transports: z.array(z.string()).optional(),
  }),
});
const authenticationResponse = z.object({
  ...credentialBase,
  response: z.looseObject({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
    userHandle: z.string().optional(),
  }),
});
// Passed through to the browser unchanged (navigator.credentials).
const webauthnOptions = z.looseObject({ challenge: z.string() });

const factorList = z.object({
  passkeys: z.array(
    z.object({
      id: z.string(),
      deviceType: z.enum(['singleDevice', 'multiDevice']),
      backedUp: z.boolean(),
      createdAt: z.date(),
      lastUsedAt: z.date().nullable(),
    }),
  ),
  authenticatorApp: z.object({ set: z.boolean(), since: z.date().nullable() }),
  recoveryCodes: recoveryCodeStatus,
});

const passkeyFailed = () =>
  new ApiError(400, 'passkey_failed', 'The passkey could not be verified');
const codeInvalid = () => new ApiError(400, 'code_invalid', 'This code is not valid');

function totpFor(user: AccountUser, secret: Uint8Array): TOTP {
  return new TOTP({
    issuer: ISSUER,
    label: user.email,
    algorithm: 'SHA1',
    digits: TOTP_DIGITS,
    period: TOTP_PERIOD_SECONDS,
    secret: new Secret({ buffer: secret.slice().buffer }),
  });
}

/** The time step a code belongs to, or null if it fits none near now. */
function stepOf(totp: TOTP, input: string, now: Date): bigint | null {
  const token = input.replace(/\s/g, '');
  if (!/^\d{6}$/.test(token)) return null;
  const delta = totp.validate({ token, timestamp: now.getTime(), window: 1 });
  if (delta === null) return null;
  return BigInt(Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS) + delta);
}

const credentialOf = (passkey: StoredPasskey) => ({
  id: isoBase64URL.fromBuffer(new Uint8Array(passkey.credentialId)),
  publicKey: new Uint8Array(passkey.publicKey),
  counter: Number(passkey.counter),
  transports: [...passkey.transports],
});

/**
 * The second factor (PRD section 12, F-07): passkeys and authenticator apps,
 * signing in with a passkey, and confirming a session with either.
 */
export const secondFactorRoutes: FastifyPluginAsyncZod<SecondFactorDeps> = async (app, deps) => {
  const { config, db, sessions, limiter, challenges, totpBox, now } = deps;
  const { limits } = config.auth;
  const rpID = config.domain;
  const expectedOrigin = config.webOrigin;

  const limitIp = (ip: string) =>
    withinLimit(limiter, `ip:${digest(ip)}`, limits.requestsPerIpPerHour);
  const limitAccount = (userId: string) =>
    withinLimit(limiter, `2fa:${userId}`, limits.secondFactorAttemptsPerAccountPerHour);

  /** Platform staff keep at least one factor (F-07: required from the first sign-in). */
  async function guardLastFactor(user: AccountUser): Promise<void> {
    if (user.platformRole === null) return;
    const factors = await db.accounts.factorsOf(user.id);
    if (factors.passkeys + (factors.totp ? 1 : 0) <= 1) {
      throw new ApiError(409, 'last_factor', 'Platform staff keep at least one second factor');
    }
  }

  /**
   * After a factor was added: the account's first recovery codes, if it has
   * none yet (F-34). Returns them once; only their hashes are kept.
   */
  async function firstCodes(userId: string, requestId: string): Promise<string[] | null> {
    const codes = newRecoveryCodes();
    const stored = await db.accounts.issueFirstRecoveryCodes(userId, hashesOf(codes), now(), {
      requestId,
    });
    return stored ? codes : null;
  }

  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.get(
    '/v1/auth/factors',
    {
      config: { auth: 'factor_setup', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'The passkeys and the authenticator app of the account',
        response: { 200: factorList },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const [passkeys, totp, recoveryCodes] = await Promise.all([
        db.accounts.listPasskeys(viewer.user.id),
        db.accounts.findTotp(viewer.user.id),
        db.accounts.recoveryCodesOf(viewer.user.id),
      ]);
      return {
        passkeys: passkeys.map(({ id, deviceType, backedUp, createdAt, lastUsedAt }) => ({
          id,
          deviceType,
          backedUp,
          createdAt,
          lastUsedAt,
        })),
        authenticatorApp: {
          set: totp?.confirmedAt != null,
          since: totp?.confirmedAt ?? null,
        },
        recoveryCodes,
      };
    },
  );

  // ── Adding and removing passkeys ────────────────────────────────────

  app.post(
    '/v1/auth/passkeys/options',
    {
      config: { auth: 'factor_setup', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Options for navigator.credentials.create() to add a passkey',
        response: { 200: webauthnOptions },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const existing = await db.accounts.listPasskeys(viewer.user.id);
      const options = await generateRegistrationOptions({
        rpName: ISSUER,
        rpID,
        userName: viewer.user.email,
        userID: new TextEncoder().encode(viewer.user.id),
        attestationType: 'none',
        excludeCredentials: existing.map((passkey) => ({
          id: isoBase64URL.fromBuffer(new Uint8Array(passkey.credentialId)),
          transports: [...passkey.transports],
        })),
        // Discoverable, so the passkey alone signs in; with a PIN or biometrics.
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      await challenges.put(`register:${viewer.sessionId}`, options.challenge);
      return { ...options };
    },
  );

  app.post(
    '/v1/auth/passkeys',
    {
      config: { auth: 'factor_setup', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Adds the passkey the browser created',
        body: registrationResponse,
        response: { 201: z.object({ id: z.string(), recoveryCodes: issuedCodes }) },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: request.body as RegistrationResponseJSON,
          expectedChallenge: (challenge) =>
            challenges.take(`register:${viewer.sessionId}`, challenge),
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch (error) {
        request.log.info({ reason: (error as Error).message }, 'passkey registration refused');
        throw passkeyFailed();
      }
      if (!verification.verified) throw passkeyFailed();
      const info = verification.registrationInfo;
      const credentialId = isoBase64URL.toBuffer(info.credential.id);
      if (await db.accounts.findPasskey(credentialId)) {
        throw new ApiError(409, 'passkey_exists', 'This passkey is already registered');
      }
      const passkey = await db.accounts.addPasskey(
        viewer.user.id,
        {
          credentialId,
          publicKey: info.credential.publicKey,
          counter: BigInt(info.credential.counter),
          transports: info.credential.transports ?? [],
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
        },
        { requestId: request.id },
      );
      // Whoever adds a factor in this session has just used it.
      await db.accounts.confirmSecondFactor(viewer.sessionId, now());
      const recoveryCodes = await firstCodes(viewer.user.id, request.id);
      return reply.code(201).send({ id: passkey.id, recoveryCodes });
    },
  );

  app.delete(
    '/v1/auth/passkeys/:id',
    {
      config: { auth: 'second_factor', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Removes a passkey',
        params: z.object({ id: z.uuid() }),
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const own = (await db.accounts.listPasskeys(viewer.user.id)).some(
        (passkey) => passkey.id === request.params.id,
      );
      if (!own) throw new ApiError(404, 'not_found', 'Not found');
      await guardLastFactor(viewer.user);
      await db.accounts.removePasskey(viewer.user.id, request.params.id, { requestId: request.id });
      return reply.code(204).send(null);
    },
  );

  // ── Signing in with a passkey ───────────────────────────────────────

  app.post(
    '/v1/auth/passkey/options',
    {
      config: {
        auth: 'public',
        tenancy: { kind: 'none', reason: 'Hands out a random challenge; names no account' },
      },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Options for navigator.credentials.get() to sign in with a passkey',
        response: { 200: webauthnOptions },
      },
    },
    async (request) => {
      await limitIp(request.ip);
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      await challenges.put('sign-in', options.challenge);
      return { ...options };
    },
  );

  app.post(
    '/v1/auth/passkey/verify',
    {
      config: { auth: 'public', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Signs in with a passkey; counts as both factors',
        body: authenticationResponse,
        response: { 200: signedIn },
      },
    },
    async (request, reply) => {
      await limitIp(request.ip);
      const response = request.body as AuthenticationResponseJSON;
      const passkey = await db.accounts.findPasskey(isoBase64URL.toBuffer(response.id));
      if (passkey === null) throw passkeyFailed();
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response,
          expectedChallenge: (challenge) => challenges.take('sign-in', challenge),
          expectedOrigin,
          expectedRPID: rpID,
          credential: credentialOf(passkey),
          // Only with a PIN or biometrics does the passkey stand for two factors.
          requireUserVerification: true,
        });
      } catch (error) {
        request.log.info({ reason: (error as Error).message }, 'passkey sign-in refused');
        throw passkeyFailed();
      }
      if (!verification.verified) throw passkeyFailed();
      const at = now();
      const session = sessions.create(request, at);
      const { user } = await db.accounts.createPasskeySession({
        passkeyId: passkey.id,
        counter: BigInt(verification.authenticationInfo.newCounter),
        now: at,
        session: session.record,
      });
      return sessions.complete(request, reply, {
        token: session.token,
        user,
        created: false,
        secondFactorAt: at,
        now: at,
      });
    },
  );

  // ── Confirming a session with the second factor ─────────────────────

  app.post(
    '/v1/auth/second-factor/passkey/options',
    {
      config: { auth: 'pending_ok', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Options to confirm this session with one of the account’s passkeys',
        response: { 200: webauthnOptions },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const passkeys = await db.accounts.listPasskeys(viewer.user.id);
      if (passkeys.length === 0)
        throw new ApiError(409, 'no_passkey', 'The account has no passkey');
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        allowCredentials: passkeys.map((passkey) => ({
          id: isoBase64URL.fromBuffer(new Uint8Array(passkey.credentialId)),
          transports: [...passkey.transports],
        })),
      });
      await challenges.put(`confirm:${viewer.sessionId}`, options.challenge);
      return { ...options };
    },
  );

  app.post(
    '/v1/auth/second-factor/passkey',
    {
      config: { auth: 'pending_ok', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Confirms this session with a passkey',
        body: authenticationResponse,
        response: { 200: confirmed },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      await limitAccount(viewer.user.id);
      const response = request.body as AuthenticationResponseJSON;
      const passkey = await db.accounts.findPasskey(isoBase64URL.toBuffer(response.id));
      if (passkey === null || passkey.userId !== viewer.user.id) throw passkeyFailed();
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response,
          expectedChallenge: (challenge) =>
            challenges.take(`confirm:${viewer.sessionId}`, challenge),
          expectedOrigin,
          expectedRPID: rpID,
          credential: credentialOf(passkey),
          requireUserVerification: false,
        });
      } catch (error) {
        request.log.info({ reason: (error as Error).message }, 'passkey confirmation refused');
        throw passkeyFailed();
      }
      if (!verification.verified) throw passkeyFailed();
      const at = now();
      await db.accounts.recordPasskeyUse(
        passkey.id,
        BigInt(verification.authenticationInfo.newCounter),
        at,
      );
      await db.accounts.confirmSecondFactor(viewer.sessionId, at);
      return { secondFactor: 'confirmed' as const };
    },
  );

  app.post(
    '/v1/auth/second-factor/totp',
    {
      config: { auth: 'pending_ok', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Confirms this session with a code of the authenticator app',
        body: code,
        response: { 200: confirmed },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      await limitAccount(viewer.user.id);
      const stored = await db.accounts.findTotp(viewer.user.id);
      if (stored?.confirmedAt == null) {
        throw new ApiError(409, 'no_authenticator_app', 'The account has no authenticator app');
      }
      const at = now();
      const step = stepOf(
        totpFor(viewer.user, totpBox.open(stored.secret, viewer.user.id)),
        request.body.code,
        at,
      );
      // A code works once, and no older code after it.
      if (step === null || !(await db.accounts.useTotpStep(viewer.user.id, step))) {
        throw codeInvalid();
      }
      await db.accounts.confirmSecondFactor(viewer.sessionId, at);
      return { secondFactor: 'confirmed' as const };
    },
  );

  app.post(
    '/v1/auth/second-factor/recovery-code',
    {
      config: { auth: 'pending_ok', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Confirms this session with a recovery code; each works once (F-34)',
        body: code.extend({ code: z.string().max(40) }),
        response: { 200: confirmed.extend({ left: z.number().int() }) },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      await limitAccount(viewer.user.id);
      const normalized = normalizeRecoveryCode(request.body.code);
      const at = now();
      if (
        normalized === null ||
        !(await db.accounts.useRecoveryCode(viewer.user.id, hashRecoveryCode(normalized), at, {
          requestId: request.id,
        }))
      ) {
        throw codeInvalid();
      }
      await db.accounts.confirmSecondFactor(viewer.sessionId, at);
      const { left } = await db.accounts.recoveryCodesOf(viewer.user.id);
      return { secondFactor: 'confirmed' as const, left };
    },
  );

  // ── Recovery codes ──────────────────────────────────────────────────

  app.post(
    '/v1/auth/recovery-codes',
    {
      config: { auth: 'second_factor', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Makes new recovery codes; the old ones stop working (F-34)',
        response: { 200: z.object({ recoveryCodes: z.array(z.string()) }) },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const factors = await db.accounts.factorsOf(viewer.user.id);
      // A session confirmed by a passkey sign-in always has a factor; an
      // account without one has nothing for codes to stand in for.
      if (factors.passkeys === 0 && !factors.totp) {
        throw new ApiError(409, 'no_second_factor', 'Set up a second factor first');
      }
      const codes = newRecoveryCodes();
      await db.accounts.renewRecoveryCodes(viewer.user.id, hashesOf(codes), now(), {
        requestId: request.id,
      });
      return { recoveryCodes: codes };
    },
  );

  // ── Setting up and removing the authenticator app ───────────────────

  app.post(
    '/v1/auth/totp',
    {
      config: { auth: 'factor_setup', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Starts setting up an authenticator app; returns its secret once',
        response: { 200: z.object({ secret: z.string(), uri: z.string() }) },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const secret = new Secret({ size: TOTP_SECRET_BYTES });
      const sealed = totpBox.seal(new Uint8Array(secret.buffer), viewer.user.id);
      if (!(await db.accounts.startTotp(viewer.user.id, sealed, now()))) {
        throw new ApiError(409, 'authenticator_app_exists', 'An authenticator app is set up');
      }
      const totp = totpFor(viewer.user, new Uint8Array(secret.buffer));
      return { secret: secret.base32, uri: totp.toString() };
    },
  );

  app.post(
    '/v1/auth/totp/confirm',
    {
      config: { auth: 'factor_setup', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Finishes the setup with the first code of the app',
        body: code,
        response: { 200: confirmed.extend({ recoveryCodes: issuedCodes }) },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      await limitAccount(viewer.user.id);
      const stored = await db.accounts.findTotp(viewer.user.id);
      if (stored === null || stored.confirmedAt !== null) {
        throw new ApiError(409, 'no_setup_started', 'Start the setup first');
      }
      const at = now();
      const step = stepOf(
        totpFor(viewer.user, totpBox.open(stored.secret, viewer.user.id)),
        request.body.code,
        at,
      );
      if (step === null) throw codeInvalid();
      await db.accounts.confirmTotp(viewer.user.id, step, at, { requestId: request.id });
      await db.accounts.confirmSecondFactor(viewer.sessionId, at);
      const recoveryCodes = await firstCodes(viewer.user.id, request.id);
      return { secondFactor: 'confirmed' as const, recoveryCodes };
    },
  );

  app.delete(
    '/v1/auth/totp',
    {
      config: { auth: 'second_factor', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Removes the authenticator app',
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const stored = await db.accounts.findTotp(viewer.user.id);
      if (stored === null) throw new ApiError(404, 'not_found', 'Not found');
      if (stored.confirmedAt !== null) await guardLastFactor(viewer.user);
      await db.accounts.removeTotp(viewer.user.id, { requestId: request.id });
      return reply.code(204).send(null);
    },
  );
};
