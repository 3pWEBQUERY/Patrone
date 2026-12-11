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

/** Asks a person with parental responsibility to consent (ON-9, F-09). */
export const guardianConsentMail = z.object({
  kind: z.literal('guardian_consent'),
  to: address,
  locale: z.enum(locales),
  /** Contains a secret; never logged. */
  url: z.url({ protocol: /^https?$/ }),
  pageName: z.string().min(1).max(60),
  /** Where the page will be, e.g. mara.aera.ch. */
  pageHost: z.string().min(1).max(300),
  /** The address of the person under 18 who asks. */
  requester: address,
});

const link = z.url({ protocol: /^https?$/ });

/**
 * A new post of a creator a fan follows (I-8). A fan who may read the post
 * gets its text; anyone else only what its card shows, and a word on how it
 * opens. Uploads stay on the page: the e-mail carries text and a link.
 */
export const newPostMail = z.object({
  kind: z.literal('new_post'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** Null where the glass hides the title from this fan. */
  title: z.string().min(1).max(200).nullable(),
  /** All of the text for a reader, the part above the mark otherwise; may be empty. */
  text: z.string().max(40_000),
  /** Whether the fan may read the whole post. */
  whole: z.boolean(),
  postUrl: link,
  /** Ends these e-mails from this creator without signing in (RFC 8058). */
  unsubscribeUrl: link,
});

/**
 * A lock or an unlock of the moderation (A-4), told to the person concerned
 * with the moderation's reason: the owner of the page, or the account.
 */
export const moderationNoticeMail = z.object({
  kind: z.literal('moderation_notice'),
  to: address,
  locale: z.enum(locales),
  action: z.enum(['lock', 'unlock']),
  concerns: z.discriminatedUnion('type', [
    z.object({
      type: z.enum(['page', 'post', 'product']),
      /** The page's name, the post's title or the product's name. */
      name: z.string().min(1).max(200),
    }),
    z.object({ type: z.literal('account') }),
  ]),
  reason: z.string().min(1).max(2000),
});

export const emailJob = z.discriminatedUnion('kind', [
  signInLinkMail,
  guardianConsentMail,
  newPostMail,
  moderationNoticeMail,
]);

export type EmailJob = z.infer<typeof emailJob>;
export type SignInLinkMail = z.infer<typeof signInLinkMail>;
export type GuardianConsentMail = z.infer<typeof guardianConsentMail>;
export type NewPostMail = z.infer<typeof newPostMail>;
export type ModerationNoticeMail = z.infer<typeof moderationNoticeMail>;

/**
 * The e-mails of a post go out from this queue: the worker finds the fans,
 * asks the one access check what each may read and queues one e-mail each.
 * The API puts a job here for the time the post goes live; an hourly sweep
 * of the worker puts one for any mailing that was lost or stopped.
 */
export const POST_MAIL_QUEUE = 'post-mail';

const uuid = z.uuid();

export const postMailJob = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('send'), creatorId: uuid, mailingId: uuid }),
  z.object({ kind: z.literal('sweep') }),
]);

export type PostMailJob = z.infer<typeof postMailJob>;

/**
 * One job per mailing and time: saving the post again for the same time
 * adds none, a new time adds another (the earlier one finds it not yet live).
 */
export function postMailJobId(mailingId: string, at: Date): string {
  return `send_${mailingId}_${at.getTime()}`;
}
