import { IntlMessageFormat } from 'intl-messageformat';
import { messages, type Locale } from '@aera/i18n';
import type { EmailJob } from './jobs.js';

export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

type Catalog = (typeof messages)['de-CH']['email'];

function format(locale: Locale, text: string, values: Record<string, string | number> = {}) {
  return String(new IntlMessageFormat(text, locale).format(values));
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

// Colours of the templates (packages/ui tokens); fonts fall back to the
// system, as mail programs do not load web fonts.
const INK = '#242333';
const PAPER = '#fbf7ef';
const MUTED = '#5c5966';
const LINE = '#d9d2c5';
const FONT = "'Helvetica Neue', Arial, sans-serif";

function layout(locale: Locale, preview: string, body: string, footer: string): string {
  return `<!DOCTYPE html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${PAPER};color:${INK};font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="font-size:20px;font-weight:600;letter-spacing:-0.01em;padding-bottom:24px">Aera</td></tr>
<tr><td style="font-size:16px;line-height:1.5">${body}</td></tr>
<tr><td style="border-top:1px solid ${LINE};padding-top:16px;margin-top:24px;font-size:13px;line-height:1.5;color:${MUTED}">${escapeHtml(footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function signInLink(job: Extract<EmailJob, { kind: 'sign_in_link' }>, t: Catalog): RenderedEmail {
  const values = { minutes: job.validMinutes };
  const body = format(job.locale, t.signInLink.body, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, t.signInLink.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(t.signInLink.greeting)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(t.signInLink.button)}</a></p>`,
      `<p style="margin:0 0 16px">${escapeHtml(t.signInLink.sameBrowser)}</p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(t.signInLink.notYou)}</p>`,
    ].join('\n'),
    t.footer,
  );
  const text = [
    t.signInLink.greeting,
    '',
    body,
    '',
    `${t.signInLink.button}: ${job.url}`,
    '',
    t.signInLink.sameBrowser,
    '',
    t.signInLink.notYou,
    '',
    '—',
    t.footer,
  ].join('\n');
  return { subject: t.signInLink.subject, text, html };
}

function guardianConsent(
  job: Extract<EmailJob, { kind: 'guardian_consent' }>,
  t: Catalog,
): RenderedEmail {
  const values = { pageName: job.pageName, pageHost: job.pageHost, requester: job.requester };
  const texts = t.guardianConsent;
  const body = format(job.locale, texts.body, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
      `<p style="margin:0 0 16px">${escapeHtml(texts.keep)}</p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.notYou)}</p>`,
    ].join('\n'),
    t.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    `${texts.button}: ${job.url}`,
    '',
    texts.keep,
    '',
    texts.notYou,
    '',
    '—',
    t.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

/** Subject, plain text and HTML of an e-mail, in the language of the job. */
export function renderEmail(job: EmailJob): RenderedEmail {
  const t = messages[job.locale].email;
  switch (job.kind) {
    case 'sign_in_link':
      return signInLink(job, t);
    case 'guardian_consent':
      return guardianConsent(job, t);
  }
}
