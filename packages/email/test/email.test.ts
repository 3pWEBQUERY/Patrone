import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createMailer, emailJob, renderEmail, type EmailJob } from '../src/index.js';

const job = (overrides: Partial<EmailJob> = {}): EmailJob => ({
  kind: 'sign_in_link',
  to: 'lea@example.test',
  locale: 'de-CH',
  url: 'http://aera.localhost:3000/anmelden/link#token=abc',
  validMinutes: 15,
  ...overrides,
});

describe('sign-in e-mail', () => {
  it('speaks Swiss German with the validity and the link', () => {
    const email = renderEmail(job());
    expect(email.subject).toBe('Dein Link zum Anmelden');
    expect(email.text).toContain('Er gilt 15 Minuten und nur einmal.');
    expect(email.text).toContain(
      'Jetzt anmelden: http://aera.localhost:3000/anmelden/link#token=abc',
    );
    expect(email.html).toContain('<html lang="de-CH">');
    expect(email.html).toContain('href="http://aera.localhost:3000/anmelden/link#token=abc"');
    expect(email.text).not.toContain('ß');
  });

  it('speaks English', () => {
    const email = renderEmail(job({ locale: 'en', validMinutes: 10 }));
    expect(email.subject).toBe('Your sign-in link');
    expect(email.text).toContain('expires in 10 minutes');
    expect(email.html).toContain('Sign in now');
  });

  it('escapes what goes into the HTML', () => {
    const email = renderEmail(job({ url: 'https://example.test/?a=1&b="<x>"' }));
    expect(email.html).toContain('href="https://example.test/?a=1&amp;b=&quot;&lt;x&gt;&quot;"');
    expect(email.html).not.toContain('"<x>"');
  });
});

describe('e-mail jobs', () => {
  it('accept only complete jobs with a web link', () => {
    expect(emailJob.safeParse(job()).success).toBe(true);
    expect(emailJob.safeParse(job({ to: 'nicht-gueltig' })).success).toBe(false);
    expect(emailJob.safeParse(job({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse({ ...job(), locale: 'fr' }).success).toBe(false);
    expect(emailJob.safeParse({ ...job(), kind: 'other' }).success).toBe(false);
  });
});

describe('mailer', () => {
  const mailpit = `http://127.0.0.1:${process.env.MAIL_UI_PORT ?? '8025'}`;

  it('delivers over SMTP (Mailpit locally)', async () => {
    const to = `probe-${randomUUID()}@example.test`;
    const mailer = createMailer({
      host: process.env.SMTP_HOST ?? '127.0.0.1',
      port: Number(process.env.SMTP_PORT ?? 1025),
      from: process.env.MAIL_FROM ?? 'Aera <hallo@aera.localhost>',
      requireTls: false,
    });
    try {
      const { messageId } = await mailer.send(to, renderEmail(job({ to })));
      expect(messageId).toBeTruthy();
    } finally {
      mailer.close();
    }
    const found = (await (
      await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    ).json()) as {
      messages: { ID: string; Subject: string; From: { Address: string } }[];
    };
    expect(found.messages).toHaveLength(1);
    expect(found.messages[0]).toMatchObject({
      Subject: 'Dein Link zum Anmelden',
      From: { Address: 'hallo@aera.localhost' },
    });
  });

  it('refuses to send without TLS when TLS is required, as in production', async () => {
    const mailer = createMailer({
      host: process.env.SMTP_HOST ?? '127.0.0.1',
      port: Number(process.env.SMTP_PORT ?? 1025),
      from: 'Aera <hallo@aera.localhost>',
      user: 'aera',
      requireTls: true,
    });
    try {
      await expect(mailer.send('lea@example.test', renderEmail(job()))).rejects.toThrow(
        /STARTTLS|TLS/i,
      );
    } finally {
      mailer.close();
    }
  });
});
