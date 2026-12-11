import type { InjectOptions } from 'fastify';
import type { EmailJob } from '@aera/email/jobs';
import { authCookies } from '../src/auth/cookies.js';
import type { TestApp } from './helpers.js';

/** Who a request comes from: the cookies and headers a browser would send. */
export interface Identity {
  readonly name: string;
  readonly cookies: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
}

export const ANONYMOUS: Identity = { name: 'anonymous', cookies: {}, headers: {} };

/** A request as the identity sends it. */
export function as(identity: Identity, request: InjectOptions): InjectOptions {
  return {
    ...request,
    cookies: { ...(request.cookies ?? {}), ...identity.cookies },
    headers: { ...(request.headers ?? {}), ...identity.headers },
  };
}

export function cookieNames(test: TestApp): { session: string; link: string } {
  const cookies = authCookies(test.config);
  return { session: cookies.session.name, link: cookies.link.name };
}

/** The token of a sign-in e-mail, read from the link as the web page reads it. */
export function tokenOf(job: Extract<EmailJob, { url: string }>): string {
  const token = new URLSearchParams(new URL(job.url).hash.slice(1)).get('token');
  if (token === null) throw new Error(`no token in ${job.url}`);
  return token;
}

/** The last sign-in e-mail sent to an address. */
export function lastMailTo<K extends EmailJob['kind'] = 'sign_in_link'>(
  test: TestApp,
  email: string,
  kind: K = 'sign_in_link' as K,
): Extract<EmailJob, { kind: K }> {
  const job = test.emails.sent.findLast(
    (sent): sent is Extract<EmailJob, { kind: K }> => sent.to === email && sent.kind === kind,
  );
  if (job === undefined) throw new Error(`no ${kind} e-mail to ${email}`);
  return job;
}

/** Asks for a sign-in link like the web page does; returns the browser's link cookie. */
export async function requestLink(
  test: TestApp,
  email: string,
  options: { nonce?: string; remoteAddress?: string } = {},
): Promise<{ statusCode: number; nonce: string; token: string }> {
  const names = cookieNames(test);
  const response = await test.app.inject({
    method: 'POST',
    url: '/v1/auth/link',
    payload: { email, locale: 'de-CH' },
    ...(options.nonce ? { cookies: { [names.link]: options.nonce } } : {}),
    ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}),
  });
  if (response.statusCode !== 202) {
    throw new Error(`link request answered ${response.statusCode}: ${response.body}`);
  }
  const nonce = response.cookies.find((cookie) => cookie.name === names.link)?.value;
  if (nonce === undefined) throw new Error('no link cookie');
  return { statusCode: response.statusCode, nonce, token: tokenOf(lastMailTo(test, email)) };
}

/** Signs in through the e-mail link, as a browser would. */
export async function signIn(
  test: TestApp,
  email: string,
  options: { headers?: Record<string, string>; remoteAddress?: string } = {},
): Promise<Identity & { readonly created: boolean; readonly secondFactor: string }> {
  const names = cookieNames(test);
  const from = options.remoteAddress === undefined ? {} : { remoteAddress: options.remoteAddress };
  const { nonce, token } = await requestLink(test, email, from);
  const response = await test.app.inject({
    method: 'POST',
    url: '/v1/auth/link/verify',
    cookies: { [names.link]: nonce },
    headers: options.headers ?? {},
    payload: { token },
    ...from,
  });
  if (response.statusCode !== 200) {
    throw new Error(`sign-in answered ${response.statusCode}: ${response.body}`);
  }
  const session = response.cookies.find((cookie) => cookie.name === names.session)?.value;
  if (session === undefined) throw new Error('no session cookie');
  const body = response.json<{ created: boolean; secondFactor: string; csrfToken: string }>();
  return {
    name: email,
    cookies: { [names.session]: session },
    headers: { 'x-csrf-token': body.csrfToken },
    created: body.created,
    secondFactor: body.secondFactor,
  };
}
