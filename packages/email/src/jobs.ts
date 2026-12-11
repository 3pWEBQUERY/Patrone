import { z } from 'zod';
import { locales } from '@aera/i18n';

/**
 * E-mails are sent by the worker, never by a request handler: the API puts a
 * job into this queue and answers at once. A job holds everything the e-mail
 * needs, because the worker has no database access of its own.
 */
export const EMAIL_QUEUE = 'email';

/** Prefix of the queue's Redis keys; the API and the worker must agree on it. */
export const QUEUE_PREFIX = 'aera:queue';

/** Same rule as the e-mail field of the onboarding template. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const address = z.string().max(254).regex(EMAIL_PATTERN);

export const signInLinkMail = z.object({
  kind: z.literal('sign_in_link'),
  to: address,
  locale: z.enum(locales),
  /** Contains a secret; never logged. */
  url: z.url({ protocol: /^https?$/ }),
  validMinutes: z.number().int().positive(),
});

export const emailJob = z.discriminatedUnion('kind', [signInLinkMail]);

export type EmailJob = z.infer<typeof emailJob>;
export type SignInLinkMail = z.infer<typeof signInLinkMail>;
