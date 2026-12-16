import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { ApiConfig } from '@aera/config';
import type { Database, OriginTarget } from '@aera/db';
import {
  channelCookieValue,
  channelOfCookie,
  MEASUREMENT_CONSENT_VERSION,
  type Channel,
} from '@aera/domain';
import { z } from 'zod';
import { expired } from './auth/cookies.js';

/**
 * Where fans come from (F-48, W-3). The browser of a signed-in fan who
 * consents to the measurement (F-08), to the text that names the channel,
 * keeps the last channel before a purchase in a cookie of the page: HttpOnly,
 * only for the page's own host and only sent to the API, without anything
 * that names the person. A purchase or membership then keeps it, again only
 * with that consent (the database checks it too). Anyone else keeps no
 * cookie, and one left from before is dropped.
 */

export interface OriginCookie {
  readonly name: string;
  readonly options: CookieSerializeOptions;
}

export function originCookie(config: ApiConfig): OriginCookie {
  const secure = new URL(config.webOrigin).protocol === 'https:';
  return {
    name: `${secure ? '__Secure-' : ''}aera_kanal`,
    options: {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      // No domain: the page's own host keeps it, so each page has its own.
      path: '/v1/',
      maxAge: config.origins.keepDays * 24 * 60 * 60,
    },
  };
}

/** Whether the person consents to the measurement as its text names the channel. */
export async function consentsToOrigins(db: Database, userId: string): Promise<boolean> {
  const details = await db.onboarding.personalDetails(userId);
  return details?.measurementConsent?.version === MEASUREMENT_CONSENT_VERSION;
}

/**
 * Keeps the channel of an arrival in the browser, or drops what it keeps:
 * kept only for a signed-in person who consents; `null` keeps what is there.
 * «Direkt» says only that nothing named a channel, as on a reload or a
 * bookmark: it does not replace a channel the browser keeps.
 */
export async function rememberChannel(
  db: Database,
  cookie: OriginCookie,
  request: FastifyRequest,
  reply: FastifyReply,
  channel: Channel | null,
): Promise<void> {
  const userId = request.viewer?.user.id ?? null;
  const consents = userId !== null && (await consentsToOrigins(db, userId));
  if (consents) {
    if (channel === null) return;
    const kept = channelOfCookie(request.cookies[cookie.name]);
    if (channel.kind === 'direct' && kept !== null) return;
    reply.setCookie(cookie.name, channelCookieValue(channel), cookie.options);
    return;
  }
  if (request.cookies[cookie.name] !== undefined) {
    reply.setCookie(cookie.name, '', expired(cookie.options));
  }
}

/**
 * Keeps the channel the browser holds for a purchase or membership of the
 * signed-in buyer. A channel is never worth a failed purchase: a refusal is
 * only logged.
 */
export async function noteOrigin(
  db: Database,
  cookie: OriginCookie,
  request: FastifyRequest,
  creatorId: string,
  target: OriginTarget,
): Promise<void> {
  const userId = request.viewer?.user.id ?? null;
  const channel = channelOfCookie(request.cookies[cookie.name]);
  if (userId === null || channel === null) return;
  try {
    if (!(await consentsToOrigins(db, userId))) return;
    await db.origins.record(creatorId, userId, target, channel);
  } catch (error) {
    request.log.warn({ err: error, ...target }, 'The channel of a purchase was not kept');
  }
}

/** A channel as the Studio shows it; `null` where it is not known. */
export const channelView = z
  .object({
    kind: z.enum(['direct', 'search', 'named']),
    name: z.string().nullable(),
  })
  .nullable();
export type ChannelView = z.infer<typeof channelView>;
