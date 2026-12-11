export {
  EMAIL_PATTERN,
  EMAIL_QUEUE,
  QUEUE_PREFIX,
  emailJob,
  guardianConsentMail,
  signInLinkMail,
  type EmailJob,
  type GuardianConsentMail,
  type SignInLinkMail,
} from './jobs.js';
export { createMailer, type Mailer, type MailerOptions } from './mailer.js';
export { renderEmail, type RenderedEmail } from './render.js';
