import nodemailer from 'nodemailer';
import type { RenderedEmail } from './render.js';

export interface MailerOptions {
  readonly host: string;
  readonly port: number;
  /** Sender, e.g. `Aera <hallo@example.ch>`. */
  readonly from: string;
  readonly user?: string;
  readonly password?: string;
  /** Refuse to send without TLS; on in production. */
  readonly requireTls: boolean;
}

export interface SendOptions {
  /**
   * The same key for every attempt of one e-mail: a service that knows it
   * (Resend) sends the e-mail once, however often a lost answer makes the
   * worker try again. SMTP has no such thing and ignores it.
   */
  readonly idempotencyKey?: string;
}

export interface Mailer {
  send(to: string, email: RenderedEmail, options?: SendOptions): Promise<{ messageId: string }>;
  close(): void;
}

/**
 * The service refused this e-mail itself (an invalid address, a sender it
 * does not accept): sending it again would be refused again. Every other
 * failure is thrown as a plain Error, for the queue to try again.
 *
 * The message names the service's reason, never the recipient or content.
 */
export class MailRefusedError extends Error {
  constructor(
    readonly reason: string,
    readonly status: number,
  ) {
    super(`e-mail refused: ${reason} (${status})`);
    this.name = 'MailRefusedError';
  }
}

/** Sends over SMTP: locally to Mailpit, in production to any SMTP service. */
export function createMailer(options: MailerOptions): Mailer {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.port === 465,
    requireTLS: options.requireTls,
    ...(options.user ? { auth: { user: options.user, pass: options.password ?? '' } } : {}),
  });
  return {
    async send(to, email) {
      const info = await transport.sendMail({
        from: options.from,
        to,
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(email.headers === undefined ? {} : { headers: { ...email.headers } }),
      });
      return { messageId: info.messageId };
    },
    close: () => transport.close(),
  };
}
