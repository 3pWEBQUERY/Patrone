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

/**
 * Confirms that the address wants to follow a page (E-2, F-41): the link
 * signs in, creating the account on first use, and starts the follow.
 */
export const followLinkMail = z.object({
  kind: z.literal('follow_link'),
  to: address,
  locale: z.enum(locales),
  /** Contains a secret; never logged. */
  url: z.url({ protocol: /^https?$/ }),
  validMinutes: z.number().int().positive(),
  pageName: z.string().min(1).max(60),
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

/**
 * Sends the person with parental responsibility the link to set up the
 * payout account on their own device (F-53, point 1).
 */
export const payoutSetupMail = z.object({
  kind: z.literal('payout_setup'),
  to: address,
  locale: z.enum(locales),
  /** Contains a secret; never logged. */
  url: z.url({ protocol: /^https?$/ }),
  pageName: z.string().min(1).max(60),
  /** The address of the person under 18 who asks. */
  requester: address,
  validDays: z.number().int().positive(),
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
 * A broadcast of a page, «Rundnachricht» (§31 part 5b, F-93 point 1): its
 * whole text, and the way to the inbox, where it waits under «Von {Seite}».
 * It has no answer.
 */
export const broadcastMail = z.object({
  kind: z.literal('broadcast'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** The broadcast's text, 1 to 2000 characters. */
  text: z.string().min(1).max(2000),
  inboxUrl: link,
  /** Ends the broadcasts of this creator by e-mail, without signing in (RFC 8058). */
  unsubscribeUrl: link,
});

/**
 * A lock or an unlock of the moderation (A-4), told to the person concerned
 * with the moderation's reason: the owner of the page, the account, or for
 * a message of the inbox the person who wrote it (F-73 point 11).
 */
export const moderationNoticeMail = z.object({
  kind: z.literal('moderation_notice'),
  to: address,
  locale: z.enum(locales),
  action: z.enum(['lock', 'unlock']),
  concerns: z.discriminatedUnion('type', [
    z.object({
      type: z.enum([
        'page',
        'post',
        'product',
        'message',
        'comment',
        'forum_topic',
        'forum_reply',
        'channel_message',
      ]),
      /** The page's name, the post's title, the product's name, or the start of the message. */
      name: z.string().min(1).max(200),
    }),
    z.object({ type: z.literal('account') }),
  ]),
  reason: z.string().min(1).max(2000),
  /**
   * With a lock: the link to appeal it and until when (F-49, point 5). The
   * key is in the part after `#`; a locked account cannot sign in.
   */
  appeal: z
    .object({
      url: link,
      /** ISO 8601. */
      expiresAt: z.iso.datetime({ offset: true }),
      timeZone: z.string().min(1).max(64),
    })
    .optional(),
});

/** What an e-mail of the moderation names: content by its name, or the account. */
const moderationConcerns = z.discriminatedUnion('type', [
  z.object({
    type: z.enum([
      'page',
      'post',
      'product',
      'message',
      'comment',
      'forum_topic',
      'forum_reply',
      'channel_message',
    ]),
    name: z.string().min(1).max(200),
  }),
  z.object({ type: z.literal('account') }),
]);

/**
 * The moderation decided an appeal against its lock and keeps the lock
 * (F-49, point 5), with the reason of the person who decided. A granted
 * appeal lifts the lock; that is told by the moderation notice of the unlock.
 */
export const appealRejectedMail = z.object({
  kind: z.literal('appeal_rejected'),
  to: address,
  locale: z.enum(locales),
  concerns: moderationConcerns,
  reason: z.string().min(1).max(2000),
});

/**
 * A report a person sent is dealt with (F-49, point 6): what they reported
 * is locked, or nothing was locked. Without the moderation's reason: that is
 * for the person concerned only.
 */
export const reportClosedMail = z.object({
  kind: z.literal('report_closed'),
  to: address,
  locale: z.enum(locales),
  outcome: z.enum(['locked', 'dismissed']),
  concerns: z.object({
    type: z.enum([
      'page',
      'post',
      'product',
      'message',
      'comment',
      'forum_topic',
      'forum_reply',
      'channel_message',
    ]),
    /** Null once the content is gone: the e-mail then says «what you reported». */
    name: z.string().min(1).max(200).nullable(),
  }),
});

/**
 * The team of a page removed a topic or an answer of the person from its
 * forum after a report (F-95 point 1), or did not release it (points 2 and
 * 3), with the team's reason. Told to the person who wrote it.
 */
export const forumRemovedMail = z.object({
  kind: z.literal('forum_removed'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  concerns: z.object({
    type: z.enum(['topic', 'reply']),
    /** The topic's title, or the start of the answer. */
    name: z.string().min(1).max(200),
  }),
  /**
   * Removed after a report, or declined while it waited for the team
   * (F-95 points 2 and 3). Jobs queued before the second had none.
   */
  outcome: z.enum(['removed', 'declined']).default('removed'),
  reason: z.string().min(1).max(2000),
});

/**
 * The team of a page removed a message of the person from a channel (F-98
 * point 4), after a report or of its own accord, or did not release it
 * while it waited for the team, with the team's reason. Told to the person
 * who wrote it. Only the channel's name and the start of the message go
 * into it.
 */
export const channelRemovedMail = z.object({
  kind: z.literal('channel_removed'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  channelName: z.string().min(1).max(60),
  /** The start of the message; null for one of pictures only. */
  excerpt: z.string().min(1).max(200).nullable(),
  outcome: z.enum(['removed', 'declined']),
  reason: z.string().min(1).max(2000),
});

/**
 * An admin held or released the payouts of a page (A-4; F-75, point 2),
 * told with the admin's reason to the person who owns the page and, when
 * the payout account is in their name, to the guardian (F-09).
 */
export const payoutNoticeMail = z.object({
  kind: z.literal('payout_notice'),
  to: address,
  locale: z.enum(locales),
  action: z.enum(['hold', 'release']),
  /** The owner of the page, or the guardian who holds its payout account. */
  recipient: z.enum(['owner', 'guardian']),
  /** The page's name; null before the onboarding gave it one. */
  pageName: z.string().min(1).max(200).nullable(),
  /** After a release: a lock of the page or its owner still keeps the transfers waiting. */
  stillLocked: z.boolean(),
  reason: z.string().min(1).max(2000),
});

/**
 * A person's export of their own data is ready (F-7, F-50). The link leads
 * to the account's «Daten» page, where only the signed-in person downloads it.
 */
export const dataExportReadyMail = z.object({
  kind: z.literal('data_export_ready'),
  to: address,
  locale: z.enum(locales),
  url: link,
  /** Until when the archive can be downloaded. */
  expiresAt: z.iso.datetime(),
  /** The time zone the date is shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
});

/**
 * A purchase or a tip was paid (section 19, F-57), or a paid message or
 * attachment (section 24): what, from which page, the amount and the
 * receipt's number. The receipt lies in the library; the link leads there,
 * or for a message or an attachment to the fan's inbox, and the person
 * signs in with this address to see it.
 */
export const purchaseReceiptMail = z.object({
  kind: z.literal('purchase_receipt'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  item: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('post'), title: z.string().min(1).max(200) }),
    z.object({ kind: z.literal('product'), name: z.string().min(1).max(200) }),
    z.object({ kind: z.literal('tip') }),
    /** A paid message (section 24): its text is not repeated by e-mail. */
    z.object({ kind: z.literal('message') }),
    /** A paid attachment of a creator's answer (section 24). */
    z.object({ kind: z.literal('attachment') }),
  ]),
  /** Formatted for the locale, e.g. «CHF 15.00». */
  amount: z.string().min(1).max(40),
  receiptNumber: z.string().regex(/^[0-9]{4}-[0-9]{6,}$/),
  paidAt: z.iso.datetime(),
  /** The time zone the date is shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  url: link,
});

/**
 * A member joined, changes tier, pauses or cancels (section 20, F-64): one
 * e-mail each, with the tier, the price and the day that matters. The
 * receipts lie in the fan area as PDF; the monthly charge has no e-mail.
 */
export const membershipNoticeMail = z.object({
  kind: z.literal('membership_notice'),
  to: address,
  locale: z.enum(locales),
  /**
   * trial_ending: the reminder before a trial's end (F-92, point 3); gift:
   * the creator gave a month and the next payment moved (F-92, point 4).
   */
  event: z.enum(['joined', 'trial_ending', 'gift', 'changed', 'paused', 'canceled']),
  pageName: z.string().min(1).max(60),
  tierName: z.string().min(1).max(40),
  /** Formatted for the locale, e.g. «CHF 5.00». */
  amount: z.string().min(1).max(40),
  interval: z.enum(['month', 'year']),
  /**
   * joined: the next payment (with a trial, its end and the first payment);
   * trial_ending: the trial's end; gift: the next payment, moved;
   * changed: when the new tier applies;
   * paused: when it continues; canceled: when the access ends.
   */
  date: z.iso.datetime(),
  /** When a pause begins; only for paused. */
  from: z.iso.datetime().nullable(),
  /** The time zone the dates are shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  url: link,
  /**
   * joined only: the account has another membership at this page that will be
   * billed again, as when a guest joins with a member's address (F-65).
   */
  alsoMember: z.boolean().default(false),
  /** joined only: the membership starts with a trial (F-92, point 3). */
  trial: z.boolean().default(false),
});

/**
 * The e-mails of a payment recovery (section 21, F-66 point 4): the renewal
 * failed, the reminder before the deadline, and the end for want of payment.
 */
export const paymentRecoveryMail = z.object({
  kind: z.literal('payment_recovery'),
  to: address,
  locale: z.enum(locales),
  event: z.enum(['failed', 'reminder', 'ended']),
  pageName: z.string().min(1).max(60),
  tierName: z.string().min(1).max(40),
  /** Formatted for the locale, e.g. «CHF 5.00». */
  amount: z.string().min(1).max(40),
  /** End of the grace period. */
  deadline: z.iso.datetime(),
  /** Whole days left until then, as the studio counts them; for the reminder. */
  daysLeft: z.number().int().min(1).max(366),
  /** The member keeps access until the deadline (the invoice continues paid time). */
  keepsAccess: z.boolean(),
  /** The time zone the dates are shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  /**
   * failed and reminder: the page for a new payment method; contains a
   * secret, never logged. ended: the creator's page.
   */
  url: link,
});

/**
 * A page runs out (section 20a, F-13, F-69): the message to its members,
 * the platform's suggestion or the creator's own text, with what becomes of
 * the member's access; and, should the creator take it back after the
 * message went out, that the page stays online.
 */
export const pageClosingMail = z
  .object({
    kind: z.literal('page_closing'),
    to: address,
    locale: z.enum(locales),
    event: z.enum(['closing', 'withdrawn']),
    pageName: z.string().min(1).max(60),
    /** The creator's own text (CLOSURE_MESSAGE_MAX in @aera/domain); null for the suggestion. */
    message: z.string().min(1).max(2000).nullable(),
    /**
     * until: the access ends on `date`; ended: it has ended; renews: the
     * membership goes on, its next payment on `date` (only when withdrawn).
     */
    access: z.enum(['until', 'ended', 'renews']),
    date: z.iso.datetime().nullable(),
    /** The time zone the date is shown in, e.g. Europe/Zurich. */
    timeZone: z.string().min(1).max(64),
    /** The member's memberships in the fan area. */
    url: link,
  })
  // Only an ended membership goes without a date.
  .refine((mail) => mail.access === 'ended' || mail.date !== null, {
    path: ['date'],
    message: 'A running membership needs its date',
  })
  // Only a withdrawn closure tells of a membership that renews.
  .refine((mail) => mail.access !== 'renews' || mail.event === 'withdrawn', {
    path: ['access'],
    message: 'A membership renews only once the closure is withdrawn',
  });

/**
 * A paid tier deleted while memberships of it run (F-63): to a member, that
 * the tier ends with their paid period (or ended); to a member who planned
 * a change to it, that the change falls away and they stay where they are;
 * and, should the creator take the deletion back after the message went
 * out, that the tier stays.
 */
export const tierClosingMail = z
  .object({
    kind: z.literal('tier_closing'),
    to: address,
    locale: z.enum(locales),
    event: z.enum(['closing', 'change_dropped', 'withdrawn']),
    pageName: z.string().min(1).max(60),
    /** The deleted tier. */
    tierName: z.string().min(1).max(40),
    /**
     * until: the access ends on `date`; ended: it has ended; renews: the
     * membership goes on, its next payment on `date` (withdrawn, or when a
     * change falls away).
     */
    access: z.enum(['until', 'ended', 'renews']),
    date: z.iso.datetime().nullable(),
    /** The time zone the date is shown in, e.g. Europe/Zurich. */
    timeZone: z.string().min(1).max(64),
    /** The member's memberships in the fan area. */
    url: link,
  })
  .refine((mail) => mail.access === 'ended' || mail.date !== null, {
    path: ['date'],
    message: 'A running membership needs its date',
  })
  .refine((mail) => mail.access !== 'renews' || mail.event !== 'closing', {
    path: ['access'],
    message: 'A membership of a tier that ends does not renew',
  });

const receiptNumber = z.string().regex(/^[0-9]{4}-[0-9]{6,}$/);

/** What a payment was for, as a refund or a dispute names it. */
const paidItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('post'), title: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('product'), name: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('tip') }),
  z.object({ kind: z.literal('membership'), tierName: z.string().min(1).max(40) }),
  z.object({ kind: z.literal('message') }),
  z.object({ kind: z.literal('attachment') }),
]);

/**
 * A refund reached the fan (section 22, F-67 point 8): how much, of what,
 * whether it was all of the payment, what it ended, and the numbers of the
 * credit note and of the receipt it refers to. The credit note lies as PDF
 * where the receipt is: in the library, or with the memberships.
 */
export const refundNoticeMail = z.object({
  kind: z.literal('refund_notice'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  item: paidItem,
  /** The refunded amount, formatted for the locale, e.g. «CHF 15.00». */
  amount: z.string().min(1).max(40),
  /** All of what was paid (the last refund makes it whole), or a part. */
  full: z.boolean(),
  /** What ends with it: the purchase, the membership, or nothing. */
  ends: z.enum(['purchase', 'membership']).nullable(),
  creditNoteNumber: receiptNumber,
  /** The receipt of the payment; null if it never got a number. */
  receiptNumber: receiptNumber.nullable(),
  refundedAt: z.iso.datetime(),
  /** The time zone the date is shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  url: link,
});

/**
 * The bank of a payer took a payment back (section 22, F-67 point 8): the
 * creator learns what was paid and when, the share taken from them, and
 * the dispute's fee when the creator bears it (DISPUTE_FEE_BEARER).
 */
export const disputeNoticeMail = z.object({
  kind: z.literal('dispute_notice'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  item: paidItem,
  /** The disputed amount, formatted for the locale. */
  amount: z.string().min(1).max(40),
  /** The creator's share taken back, formatted for the locale. */
  share: z.string().min(1).max(40),
  /** The provider's fee for the dispute, if the creator bears it. */
  fee: z.string().min(1).max(40).nullable(),
  paidAt: z.iso.datetime(),
  /** The time zone the dates are shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  /** The studio's income. */
  url: link,
});

/**
 * A month's statement is ready (F-71, point 5): told to the page's owner,
 * with a link to the studio's income, where it lies as PDF. The PDF is not
 * attached, so that no money figures go by e-mail. The e-mail belongs to
 * the contract and cannot be unsubscribed.
 */
export const statementReadyMail = z.object({
  kind: z.literal('statement_ready'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** The month, as YYYY-MM. */
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  /** The studio's income. */
  url: link,
});

/**
 * The inbox (section 24, F-73 point 9). No text of a message goes by
 * e-mail: it stays in the inbox, behind sign-in, where the moderation can
 * act on it. Each kind can be ended with its own link (F-6).
 *
 * A new paid message, or the reminder before its deadline while it is
 * still open, to the page's owner: the amount and when the deadline ends.
 */
export const inboxPaidMail = z.object({
  kind: z.literal('inbox_paid'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** The reminder before the deadline, rather than the news of the message. */
  reminder: z.boolean(),
  /** Formatted for the locale, e.g. «CHF 5.00». */
  amount: z.string().min(1).max(40),
  deadlineAt: z.iso.datetime(),
  /** The time zone the deadline is shown in, e.g. Europe/Zurich. */
  timeZone: z.string().min(1).max(64),
  /** The studio's inbox. */
  url: link,
  unsubscribeUrl: link,
});

/** New free messages in a conversation, to the page's owner; at most one per interval. */
export const inboxFreeMail = z.object({
  kind: z.literal('inbox_free'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** The studio's inbox. */
  url: link,
  unsubscribeUrl: link,
});

/** The creator answered, to the fan; at most one per conversation and interval. */
export const inboxAnswerMail = z.object({
  kind: z.literal('inbox_answer'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** The fan's inbox. */
  url: link,
  unsubscribeUrl: link,
});

/**
 * New answers in a topic the person follows (F-96 point 2): at most one
 * e-mail per topic until they open it again. Only the title goes by
 * e-mail, never what was written.
 */
export const forumRepliesMail = z.object({
  kind: z.literal('forum_replies'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  topicTitle: z.string().min(1).max(200),
  /** The topic on the page (`/forum#thema-…`). */
  url: link,
  unsubscribeUrl: link,
});

/** Someone named the person with «@» in a forum (F-96 point 2): one e-mail per mention. */
export const forumMentionMail = z.object({
  kind: z.literal('forum_mention'),
  to: address,
  locale: z.enum(locales),
  pageName: z.string().min(1).max(60),
  /** Who wrote: their name, or the page's where the team wrote. */
  author: z.string().min(1).max(60),
  topicTitle: z.string().min(1).max(200),
  url: link,
  unsubscribeUrl: link,
});

/**
 * An alarm of the platform opened or closed (section 28; PRD section 12;
 * F-21), to one address of ALERT_EMAILS. The cron job `alerts` renders and
 * sends it itself, not through this queue: an alarm about a stuck worker
 * must not wait behind that worker.
 */
const count = z.number().int().min(0);
const basisPoints = z.number().int().min(0).max(10_000);

export const platformAlertReading = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('webhook_backlog'),
    waiting: count,
    /** Null when none waits. */
    oldestMinutes: count.nullable(),
    thresholdMinutes: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal('payment_failures'),
    windowMinutes: z.number().int().min(1),
    attempts: count,
    failures: count,
    /** Null without attempts. */
    rateBps: basisPoints.nullable(),
    baselineDays: z.number().int().min(1),
    baselineAttempts: count,
    baselineFailures: count,
    baselineRateBps: basisPoints.nullable(),
  }),
]);

export const platformAlertMail = z
  .object({
    kind: z.literal('platform_alert'),
    to: address,
    locale: z.enum(locales),
    action: z.enum(['opened', 'resolved']),
    openedAt: z.iso.datetime(),
    /** When it was resolved; null while it is open. */
    resolvedAt: z.iso.datetime().nullable(),
    /** The time zone of the times in the e-mail (ALERT_TIME_ZONE). */
    timeZone: z.string().min(1).max(64),
    /** The reading that opened the alarm, or the one that resolved it. */
    reading: platformAlertReading,
  })
  .refine((job) => (job.action === 'resolved') === (job.resolvedAt !== null), {
    message: 'a resolution has its time, an opening none',
    path: ['resolvedAt'],
  });

export const emailJob = z.discriminatedUnion('kind', [
  signInLinkMail,
  followLinkMail,
  guardianConsentMail,
  payoutSetupMail,
  newPostMail,
  broadcastMail,
  moderationNoticeMail,
  appealRejectedMail,
  reportClosedMail,
  forumRemovedMail,
  channelRemovedMail,
  payoutNoticeMail,
  dataExportReadyMail,
  purchaseReceiptMail,
  membershipNoticeMail,
  paymentRecoveryMail,
  refundNoticeMail,
  disputeNoticeMail,
  pageClosingMail,
  tierClosingMail,
  statementReadyMail,
  inboxPaidMail,
  inboxFreeMail,
  inboxAnswerMail,
  forumRepliesMail,
  forumMentionMail,
  platformAlertMail,
]);

export type EmailJob = z.infer<typeof emailJob>;
export type SignInLinkMail = z.infer<typeof signInLinkMail>;
export type FollowLinkMail = z.infer<typeof followLinkMail>;
export type GuardianConsentMail = z.infer<typeof guardianConsentMail>;
export type PayoutSetupMail = z.infer<typeof payoutSetupMail>;
export type NewPostMail = z.infer<typeof newPostMail>;
export type BroadcastMail = z.infer<typeof broadcastMail>;
export type ModerationNoticeMail = z.infer<typeof moderationNoticeMail>;
export type AppealRejectedMail = z.infer<typeof appealRejectedMail>;
export type ReportClosedMail = z.infer<typeof reportClosedMail>;
export type ForumRemovedMail = z.infer<typeof forumRemovedMail>;
export type ChannelRemovedMail = z.infer<typeof channelRemovedMail>;
export type PayoutNoticeMail = z.infer<typeof payoutNoticeMail>;
export type DataExportReadyMail = z.infer<typeof dataExportReadyMail>;
export type PurchaseReceiptMail = z.infer<typeof purchaseReceiptMail>;
export type MembershipNoticeMail = z.infer<typeof membershipNoticeMail>;
export type PaymentRecoveryMail = z.infer<typeof paymentRecoveryMail>;
export type RefundNoticeMail = z.infer<typeof refundNoticeMail>;
export type DisputeNoticeMail = z.infer<typeof disputeNoticeMail>;
export type PageClosingMail = z.infer<typeof pageClosingMail>;
export type TierClosingMail = z.infer<typeof tierClosingMail>;
export type StatementReadyMail = z.infer<typeof statementReadyMail>;
export type InboxPaidMail = z.infer<typeof inboxPaidMail>;
export type InboxFreeMail = z.infer<typeof inboxFreeMail>;
export type InboxAnswerMail = z.infer<typeof inboxAnswerMail>;
export type ForumRepliesMail = z.infer<typeof forumRepliesMail>;
export type ForumMentionMail = z.infer<typeof forumMentionMail>;
export type PlatformAlertMail = z.infer<typeof platformAlertMail>;
export type PlatformAlertReading = z.infer<typeof platformAlertReading>;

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
  /** A broadcast of a page (§31 part 5b, F-93), from the same worker. */
  z.object({ kind: z.literal('broadcast'), creatorId: uuid, broadcastId: uuid }),
  /** The bell's news of a post (F-97), at publication and when early access ends. */
  z.object({ kind: z.literal('notice'), creatorId: uuid, postId: uuid }),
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

/** One job per post and time, as for its e-mail. */
export function postNoticeJobId(postId: string, at: Date): string {
  return `notice_${postId}_${at.getTime()}`;
}

/** One job per broadcast: it is sent once. */
export function broadcastJobId(broadcastId: string): string {
  return `broadcast_${broadcastId}`;
}

/**
 * Exports of a person's own data (F-7, F-50) are written from this queue.
 * The API puts a job here when someone asks; an hourly sweep of the worker
 * puts one for any export that was lost or stopped, gives up those asked
 * for too long ago, and removes archives whose time is up.
 */
export const DATA_EXPORT_QUEUE = 'data-export';

export const dataExportJob = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('build'), exportId: uuid }),
  z.object({ kind: z.literal('sweep') }),
]);

export type DataExportJob = z.infer<typeof dataExportJob>;

/** Attempts per export before the worker fails it, and a day of history. */
export const DATA_EXPORT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: true,
  // The job carries an id only.
  removeOnFail: { age: 24 * 60 * 60 },
} as const;

/** One job per export: asking the API twice queues it once. */
export function dataExportJobId(exportId: string): string {
  return `build_${exportId}`;
}

/**
 * The payment provider's events and the transfers to creators (section 18)
 * are worked from this queue. The webhook keeps each event in the database
 * and puts a job here; the worker reads the event's object from the
 * provider, so the order in which events arrive does not matter. The cron
 * service puts a `transfers` job for the transfers that are due and a
 * `reconcile` job once a day; the hourly `sweep` puts a job for any event
 * whose job was lost.
 */
export const PAYMENTS_QUEUE = 'payments';

/** Event ids of the provider, e.g. evt_… (thin events of API v2). */
const providerEventId = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_]+$/);

export const paymentsJob = z.discriminatedUnion('kind', [
  /** An event the provider announced; the webhook stored it first. */
  z.object({ kind: z.literal('event'), eventId: providerEventId }),
  /** Finds the transfers that are due and queues one job each. */
  z.object({ kind: z.literal('transfers') }),
  /** Sends one transfer; one job per transfer at a time (its job id). */
  z.object({ kind: z.literal('transfer'), creatorId: uuid, transferId: uuid }),
  /** Compares Aera's records with the provider's, daily. */
  z.object({ kind: z.literal('reconcile') }),
  /** Queues events whose job was lost or failed. */
  z.object({ kind: z.literal('sweep') }),
  /** Payment recovery (section 21): e-mails that are due and grace periods that ran out. */
  z.object({ kind: z.literal('recoveries') }),
  /** Trials that end soon (F-92, point 3): the reminder before the first payment. */
  z.object({ kind: z.literal('trials') }),
  /**
   * Pays a recovery's invoice with the payment method a fan set up, if
   * nothing paid or tried it `since` then (section 21).
   */
  z.object({
    kind: z.literal('recovery_pay'),
    creatorId: uuid,
    recoveryId: uuid,
    checkoutId: z
      .string()
      .min(1)
      .max(255)
      .regex(/^cs_[A-Za-z0-9_]+$/),
    since: z.iso.datetime(),
  }),
  /** Refunds and transfer reversals still due (section 22): queues one job each. */
  z.object({ kind: z.literal('reversals') }),
  /** Sends one refund Aera asked for to the provider; one job per refund at a time. */
  z.object({ kind: z.literal('refund'), creatorId: uuid, refundId: uuid }),
  /** Takes a creator's share back with a transfer reversal; one job per recovery at a time. */
  z.object({ kind: z.literal('transfer_reversal'), creatorId: uuid, recoveryId: uuid }),
  /** Pages that run out (section 20a, F-13): queues one `closure` job for each with work left. */
  z.object({ kind: z.literal('closures') }),
  /**
   * Takes one closure a step on: cancels its memberships, sends its
   * message when due, takes the page offline once nobody pays; withdrawn,
   * lets them renew again. One job per closure at a time (its job id).
   */
  z.object({ kind: z.literal('closure'), creatorId: uuid, closureId: uuid }),
  /** Tiers deleted with members (F-63): queues one `tier_closure` job for each with work left. */
  z.object({ kind: z.literal('tier_closures') }),
  /**
   * Takes one tier closure a step on: cancels the memberships of the tier,
   * lets go of changes to it, sends the messages, completes it once nobody
   * holds the tier; withdrawn, lets them renew again. One job at a time.
   */
  z.object({ kind: z.literal('tier_closure'), creatorId: uuid, closureId: uuid }),
  /**
   * What deleted accounts leave at the provider (F-54): ends their
   * memberships that still renew, closes their pages' payout accounts.
   * Scheduled, and queued by the API right after a deletion.
   */
  z.object({ kind: z.literal('deleted_accounts') }),
]);

export type PaymentsJob = z.infer<typeof paymentsJob>;

/** Retries with backoff: the provider may be down for a while. */
export const PAYMENTS_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 15_000 },
  removeOnComplete: true,
  // Jobs carry ids only.
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/** One job per event: a second delivery of the same event queues none. */
export function paymentsEventJobId(eventId: string): string {
  return `event_${eventId}`;
}

/**
 * One job per transfer: while it waits or runs, queueing the transfer again
 * adds none, so no transfer is sent by two jobs at once.
 */
export function paymentsTransferJobId(transferId: string): string {
  return `transfer_${transferId}`;
}

/** One job per refund: while it waits or runs, the refund is not sent by another. */
export function paymentsRefundJobId(refundId: string): string {
  return `refund_${refundId}`;
}

/** One job per share recovery: its transfer reversal is not asked for twice at once. */
export function paymentsReversalJobId(recoveryId: string): string {
  return `transfer_reversal_${recoveryId}`;
}

/**
 * One job per closure: started, withdrawn or found by the scheduled run,
 * it never runs twice at once, and a job that waits takes the latest state.
 */
export function paymentsClosureJobId(closureId: string): string {
  return `closure_${closureId}`;
}

/** One job per tier closure, as for a page (F-63). */
export function paymentsTierClosureJobId(closureId: string): string {
  return `tier_closure_${closureId}`;
}

/** One run for deleted accounts at a time: one queued while another waits adds none (F-54). */
export const PAYMENTS_DELETED_ACCOUNTS_JOB_ID = 'deleted_accounts';

/**
 * A transfer job gives up soon and is removed, so the next run of
 * `transfers` (every few minutes) queues it again. Refund and transfer
 * reversal jobs do the same with the run of `reversals`, closure jobs with
 * the run of `closures`.
 */
export const PAYMENTS_TRANSFER_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 15_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

/**
 * The daily summaries of the studio's figures and the monthly statements
 * (section 23, F-70, F-71) are worked from this queue. An hourly
 * `summaries` run queues a `summarize` job for each creator whose summary
 * is behind, which catches up day by day; an hourly `statements` run makes
 * the statements of the month that is due ready and queues their e-mails.
 * Both runs find what is left to do, so a stop of the worker loses nothing.
 */
export const INCOME_QUEUE = 'income';

export const incomeJob = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('summaries') }),
  z.object({ kind: z.literal('summarize'), creatorId: uuid }),
  z.object({ kind: z.literal('statements') }),
]);

export type IncomeJob = z.infer<typeof incomeJob>;

/** Retries with backoff; the next run queues what is still left. */
export const INCOME_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: true,
  // Jobs carry ids only.
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/**
 * One summary job per creator and day it is to reach (YYYY-MM-DD): the
 * hourly sweep queues none while it waits or runs, and a job that failed
 * for good is followed by the next day's, which catches up both days.
 */
export function incomeSummarizeJobId(creatorId: string, through: string): string {
  return `summarize_${creatorId}_${through}`;
}

/** One e-mail per statement; the e-mail queue keeps the id a day, against doubles. */
export function statementMailJobId(creatorId: string, month: string): string {
  return `statement_ready_${creatorId}_${month}`;
}

/**
 * The inbox (section 24, F-73) is worked from this queue, with or without a
 * payment provider:
 * - `sweep`, every few minutes: queues an `expire` job for each paid
 *   message whose deadline passed, and tells the page's owner of each open
 *   one whose deadline is near (once per message);
 * - `expire`: the message expires with its full refund, which the payments
 *   queue sends;
 * - `notify`: an e-mail about a conversation to the page's owner (free
 *   messages) or the fan (an answer), at most one per conversation and
 *   interval; the API queues it after a message.
 * Every step finds itself done when it was, so a stop of the worker loses
 * nothing: the next sweep finds what is left.
 */
export const INBOX_QUEUE = 'inbox';

export const inboxJob = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sweep') }),
  z.object({ kind: z.literal('expire'), creatorId: uuid, messageId: uuid }),
  z.object({
    kind: z.literal('notify'),
    creatorId: uuid,
    conversationId: uuid,
    /** Whom the e-mail is for: the page's owner, or the fan of the conversation. */
    to: z.enum(['creator', 'fan']),
  }),
]);

export type InboxJob = z.infer<typeof inboxJob>;

/** Retries with backoff; the next sweep queues what is still due. */
export const INBOX_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  // Jobs carry ids only.
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/** One expiry job per message: the sweep queues none while one waits or runs. */
export function inboxExpireJobId(messageId: string): string {
  return `expire_${messageId}`;
}

/**
 * One notify job per conversation and side while it waits: further messages
 * in the meantime are told by the same e-mail.
 */
export function inboxNotifyJobId(conversationId: string, to: 'creator' | 'fan'): string {
  return `notify_${to}_${conversationId}`;
}

/** The e-mail of a new paid message, or of its reminder; the e-mail queue keeps the id a day. */
export function inboxPaidMailJobId(messageId: string, reminder: boolean): string {
  return `${reminder ? 'inbox_reminder' : 'inbox_paid'}_${messageId}`;
}

/** The e-mail a notify job claimed at this moment (claimConversationMail). */
export function inboxNoticeMailJobId(
  conversationId: string,
  to: 'creator' | 'fan',
  claimedAt: Date,
): string {
  return `inbox_${to}_${conversationId}_${claimedAt.getTime()}`;
}

/**
 * The e-mails of the forum (F-96 point 2, Teil 6c-4b). The API queues one
 * `written` job once a topic or an answer is out for the others to see:
 * written without a hold, or released by the team. The worker mails the
 * people it mentions, and for an answer the topic's followers, each only
 * where they may read the topic and did not end these e-mails. A job that
 * is lost (Redis down) loses these e-mails; the bell still has them.
 */
export const FORUM_MAIL_QUEUE = 'forum-mail';

export const forumMailJob = z.object({
  kind: z.literal('written'),
  creatorId: uuid,
  topicId: uuid,
  /** The answer; null for the topic itself. */
  replyId: uuid.nullable(),
  /**
   * When it came out for the others (written or released): the moment of
   * every claim the job makes, the same on each of its tries.
   */
  at: z.iso.datetime(),
});

export type ForumMailJob = z.infer<typeof forumMailJob>;

/** Retries with backoff; every e-mail is claimed before it is queued. */
export const FORUM_MAIL_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  // Jobs carry ids only.
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/** One job per topic or answer: releasing it twice queues it once. */
export function forumWrittenJobId(job: Pick<ForumMailJob, 'topicId' | 'replyId'>): string {
  return `written_${job.replyId ?? job.topicId}`;
}

/** The e-mail about new answers a follower's claim allowed at this moment. */
export function forumRepliesMailJobId(topicId: string, userId: string, claimedAt: Date): string {
  return `forum_replies_${topicId}_${userId}_${claimedAt.getTime()}`;
}

/** The e-mail of one mention to the person it names. */
export function forumMentionMailJobId(mentionId: string, userId: string): string {
  return `forum_mention_${mentionId}_${userId}`;
}
