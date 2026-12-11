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

export interface Mailer {
  send(to: string, email: RenderedEmail): Promise<{ messageId: string }>;
  close(): void;
}

/** Sends over SMTP: locally to Mailpit, in production to the service of F-18. */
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
