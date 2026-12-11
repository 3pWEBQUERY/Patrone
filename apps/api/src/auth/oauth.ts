import { sign } from 'node:crypto';
import * as client from 'openid-client';
import type { AppleConfig, GoogleConfig, OAuthConfig } from '@aera/config';
import type { OAuthProvider } from '@aera/db';

/**
 * Sign-in with Google and Apple over OpenID Connect: authorization code with
 * PKCE, state and nonce (PRD F-1). The provider's ID token names the account
 * (`sub`) and its e-mail address; only an address the provider has
 * confirmed may join an existing account (see db/accounts.ts).
 */
export interface OAuthIdentity {
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
}

export interface OAuthClient {
  readonly provider: OAuthProvider;
  /** Apple answers with a form post to the callback, Google with a redirect. */
  readonly formPost: boolean;
  authorizationUrl(input: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  }): Promise<URL>;
  /** Trades the code from the callback for the identity; throws if any check fails. */
  exchange(input: {
    callbackUrl: URL;
    verifier: string;
    state: string;
    nonce: string;
  }): Promise<OAuthIdentity>;
}

export type OAuthClients = Readonly<Partial<Record<OAuthProvider, OAuthClient>>>;

const SCOPE = 'openid email';
/** Apple accepts a client secret for at most six months; ours lives five minutes. */
const APPLE_SECRET_SECONDS = 5 * 60;

/**
 * The client secret Apple asks for: a JWT signed with the team's key
 * (ES256), naming the team as issuer and the Services ID as subject.
 */
export function appleClientSecret(apple: AppleConfig, now: Date): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(now.getTime() / 1000);
  const data = `${encode({ alg: 'ES256', kid: apple.keyId, typ: 'JWT' })}.${encode({
    iss: apple.teamId,
    iat: issuedAt,
    exp: issuedAt + APPLE_SECRET_SECONDS,
    aud: 'https://appleid.apple.com',
    sub: apple.clientId,
  })}`;
  const signature = sign('sha256', Buffer.from(data), {
    key: apple.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${data}.${signature.toString('base64url')}`;
}

/** The identity in an ID token; Apple sends `email_verified` as the string "true". */
export function identityFromClaims(claims: client.IDToken | undefined): OAuthIdentity {
  if (claims === undefined) throw new Error('the provider sent no ID token');
  const email = typeof claims.email === 'string' && claims.email !== '' ? claims.email : null;
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  return { subject: claims.sub, email, emailVerified: verified };
}

function oidcClient(
  provider: OAuthProvider,
  settings: { issuer: string; clientId: string },
  auth: () => client.ClientAuth,
  formPost: boolean,
): OAuthClient {
  // Local test issuers run on plain http; the configuration refuses that in production.
  const execute =
    new URL(settings.issuer).protocol === 'http:' ? [client.allowInsecureRequests] : [];
  // Discovery once; a failure is retried with the next sign-in.
  let metadata: Promise<client.ServerMetadata> | null = null;
  const server = () => {
    metadata ??= client
      .discovery(new URL(settings.issuer), settings.clientId, undefined, undefined, { execute })
      .then((configuration) => configuration.serverMetadata())
      .catch((error: unknown) => {
        metadata = null;
        throw error;
      });
    return metadata;
  };
  // A fresh configuration per use, so Apple's short-lived secret is always new.
  const configuration = async () => {
    const result = new client.Configuration(await server(), settings.clientId, undefined, auth());
    for (const step of execute) step(result);
    return result;
  };

  return {
    provider,
    formPost,
    async authorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
      return client.buildAuthorizationUrl(await configuration(), {
        redirect_uri: redirectUri,
        scope: SCOPE,
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        ...(formPost ? { response_mode: 'form_post' } : {}),
      });
    },
    async exchange({ callbackUrl, verifier, state, nonce }) {
      const tokens = await client.authorizationCodeGrant(await configuration(), callbackUrl, {
        pkceCodeVerifier: verifier,
        expectedState: state,
        expectedNonce: nonce,
        idTokenExpected: true,
      });
      return identityFromClaims(tokens.claims());
    },
  };
}

export function googleClient(google: GoogleConfig): OAuthClient {
  return oidcClient('google', google, () => client.ClientSecretPost(google.clientSecret), false);
}

export function appleClient(
  apple: AppleConfig,
  options: { now: () => Date; clientSecret?: (apple: AppleConfig, now: Date) => string },
): OAuthClient {
  const secret = options.clientSecret ?? appleClientSecret;
  return oidcClient(
    'apple',
    apple,
    () => client.ClientSecretPost(secret(apple, options.now())),
    true,
  );
}

/** The providers that are switched on in the configuration. */
export function createOAuthClients(oauth: OAuthConfig, now: () => Date): OAuthClients {
  return {
    ...(oauth.google ? { google: googleClient(oauth.google) } : {}),
    ...(oauth.apple ? { apple: appleClient(oauth.apple, { now }) } : {}),
  };
}

export const randomState = client.randomState;
export const randomNonce = client.randomNonce;
export const randomPkceVerifier = client.randomPKCECodeVerifier;
export const pkceChallenge = client.calculatePKCECodeChallenge;
