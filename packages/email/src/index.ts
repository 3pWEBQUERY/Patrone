export {
  EMAIL_PATTERN,
  EMAIL_QUEUE,
  POST_MAIL_QUEUE,
  QUEUE_PREFIX,
  emailJob,
  guardianConsentMail,
  moderationNoticeMail,
  newPostMail,
  postMailJob,
  postMailJobId,
  signInLinkMail,
  type EmailJob,
  type GuardianConsentMail,
  type ModerationNoticeMail,
  type NewPostMail,
  type PostMailJob,
  type SignInLinkMail,
} from './jobs.js';
export { createMailer, type Mailer, type MailerOptions } from './mailer.js';
export { renderEmail, type RenderedEmail } from './render.js';
export {
  NOTIFICATION_KINDS,
  signUnsubscribe,
  verifyUnsubscribe,
  type NotificationKind,
  type UnsubscribeTarget,
} from './unsubscribe.js';
