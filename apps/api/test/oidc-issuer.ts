import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import Provider, { type ClientMetadata } from 'oidc-provider';

/**
 * A local OpenID provider (oidc-provider) in place of Apple and Google. The
 * sign-in runs through the same protocol: discovery, authorization with
 * PKCE, state and nonce, the code exchange and the signed ID token.
 */
export interface TestAccount {
  email?: string;
  /** Apple sends the string "true". */
  emailVerified?: boolean | 'true';
}

export interface TestIssuer {
  readonly issuer: string;
  readonly accounts: Map<string, TestAccount>;
  close(): Promise<void>;
}

export const GOOGLE_CLIENT = { id: 'aera-google', secret: 'google-test-secret' };
export const APPLE_CLIENT = { id: 'aera-apple', secret: 'apple-test-secret' };

export interface IssuerOptions {
  /** A fixed port; by default the system picks a free one. */
  port?: number;
  /** The account for a subject that is not in `accounts`. */
  accountFor?: (subject: string) => TestAccount | undefined;
}

export async function startIssuer(
  webOrigin: string,
  options: IssuerOptions = {},
): Promise<TestIssuer> {
  const accounts = new Map<string, TestAccount>();
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const issuer = `http://127.0.0.1:${port}`;
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'jwk',
  });
  const client = (id: string, secret: string, name: string): ClientMetadata => ({
    client_id: id,
    client_secret: secret,
    redirect_uris: [new URL(`/v1/auth/oauth/${name}/callback`, webOrigin).href],
    token_endpoint_auth_method: 'client_secret_post',
    response_types: ['code'],
    grant_types: ['authorization_code'],
  });

  const provider = new Provider(issuer, {
    clients: [
      client(GOOGLE_CLIENT.id, GOOGLE_CLIENT.secret, 'google'),
      client(APPLE_CLIENT.id, APPLE_CLIENT.secret, 'apple'),
    ],
    jwks: { keys: [{ ...key, use: 'sig', alg: 'RS256' }] },
    cookies: { keys: ['local test issuer'] },
    claims: { openid: ['sub'], email: ['email', 'email_verified'] },
    // Like Apple and Google: the address is in the ID token itself.
    conformIdTokenClaims: false,
    pkce: { required: () => true },
    features: { devInteractions: { enabled: true } },
    findAccount: (_ctx, sub) => ({
      accountId: sub,
      claims: () => {
        const account = accounts.get(sub) ?? options.accountFor?.(sub) ?? {};
        return {
          sub,
          ...(account.email === undefined ? {} : { email: account.email }),
          ...(account.emailVerified === undefined ? {} : { email_verified: account.emailVerified }),
        };
      },
    }),
  });
  server.on('request', provider.callback());

  return {
    issuer,
    accounts,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

/** How the provider answered: a redirect to the callback, or Apple's form post. */
export type ProviderAnswer =
  | { readonly kind: 'redirect'; readonly url: URL }
  | { readonly kind: 'form_post'; readonly action: URL; readonly fields: Record<string, string> };

/**
 * Plays the browser at the provider: signs in as `subject` and agrees, or
 * cancels, and returns where the provider sends the browser back to.
 */
export async function answerAtProvider(
  authorizationUrl: string,
  options: { subject: string; cancel?: boolean },
): Promise<ProviderAnswer> {
  const jar = new Map<string, string>();
  const go = async (url: URL, init: { method?: string; body?: string } = {}) => {
    const response = await fetch(url, {
      redirect: 'manual',
      method: init.method ?? 'GET',
      headers: {
        cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
        ...(init.body === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
      },
      ...(init.body === undefined ? {} : { body: init.body }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const at = pair.indexOf('=');
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };

  let url = new URL(authorizationUrl);
  const issuer = url.origin;
  for (let step = 0; step < 12; step += 1) {
    const response = await go(url);
    const location = response.headers.get('location');
    if (location !== null) {
      url = new URL(location, url);
      if (url.origin !== issuer) return { kind: 'redirect', url };
      continue;
    }
    const html = await response.text();
    const form = /<form method="post" action="([^"]+)">/.exec(html);
    if (form?.[1] !== undefined && !form[1].startsWith('/')) {
      const fields: Record<string, string> = {};
      for (const [, name = '', value = ''] of html.matchAll(
        /<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g,
      )) {
        fields[name] = value.replaceAll('&amp;', '&').replaceAll('&quot;', '"');
      }
      return { kind: 'form_post', action: new URL(form[1].replaceAll('&amp;', '&')), fields };
    }
    // The login or consent page of oidc-provider's development interactions.
    const prompt = /name="prompt" value="(login|consent)"/.exec(html)?.[1];
    if (prompt === undefined) throw new Error(`unexpected provider page: ${html.slice(0, 300)}`);
    if (options.cancel === true) {
      url = new URL(`${url.pathname}/abort`, url);
      continue;
    }
    const body =
      prompt === 'login'
        ? new URLSearchParams({ prompt, login: options.subject, password: 'test' })
        : new URLSearchParams({ prompt });
    const answer = await go(url, { method: 'POST', body: body.toString() });
    const next = answer.headers.get('location');
    if (next === null) throw new Error(`the provider did not take the ${prompt}`);
    url = new URL(next, url);
  }
  throw new Error('the provider did not answer within 12 steps');
}
