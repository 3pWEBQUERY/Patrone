import { IntlMessageFormat } from 'intl-messageformat';
import { parseText, plainText, type Inline } from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';
import type { EmailJob } from './jobs.js';

export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Further header lines, such as List-Unsubscribe. */
  readonly headers?: Readonly<Record<string, string>>;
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

function layout(locale: Locale, preview: string, body: string, footer: string, after = ''): string {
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
<tr><td style="border-top:1px solid ${LINE};padding-top:16px;margin-top:24px;font-size:13px;line-height:1.5;color:${MUTED}">${escapeHtml(footer)}${after}</td></tr>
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

function followLink(job: Extract<EmailJob, { kind: 'follow_link' }>, t: Catalog): RenderedEmail {
  const values = { minutes: job.validMinutes, pageName: job.pageName };
  const texts = t.followLink;
  const body = format(job.locale, texts.body, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
      `<p style="margin:0 0 16px">${escapeHtml(texts.leave)}</p>`,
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
    texts.leave,
    '',
    texts.notYou,
    '',
    '—',
    t.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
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

function payoutSetup(job: Extract<EmailJob, { kind: 'payout_setup' }>, t: Catalog): RenderedEmail {
  const values = { pageName: job.pageName, requester: job.requester, days: job.validDays };
  const texts = t.payoutSetup;
  const body = format(job.locale, texts.body, values);
  const valid = format(job.locale, texts.valid, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
      `<p style="margin:0 0 16px">${escapeHtml(valid)}</p>`,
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
    valid,
    '',
    texts.notYou,
    '',
    '—',
    t.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

/** Paragraphs of a text: blank lines part them, single breaks stay. */
function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * A post's text with its marks (§31 part 3c) as e-mail HTML: every part is
 * escaped, a link only leads to the http or https address the domain read.
 */
function postTextHtml(text: string): string[] {
  const inline = (nodes: readonly Inline[]): string =>
    nodes
      .map((node) => {
        if (node.kind === 'text') return escapeHtml(node.text);
        const inner = inline(node.children);
        if (node.kind === 'strong') return `<strong>${inner}</strong>`;
        if (node.kind === 'em') return `<em>${inner}</em>`;
        return `<a href="${escapeHtml(node.href)}" style="color:${INK}">${inner}</a>`;
      })
      .join('');
  return parseText(text).map((block) =>
    block.kind === 'paragraph'
      ? `<p style="margin:0 0 16px">${block.lines.map(inline).join('<br>')}</p>`
      : `<ul style="margin:0 0 16px;padding-left:22px">${block.items
          .map((item) => `<li style="margin:0 0 4px">${inline(item)}</li>`)
          .join('')}</ul>`,
  );
}

function newPost(job: Extract<EmailJob, { kind: 'new_post' }>, t: Catalog): RenderedEmail {
  const texts = t.newPost;
  const values = { pageName: job.pageName, title: job.title ?? '' };
  const parts = postTextHtml(job.text);
  const plain = plainText(job.text, { withAddress: true });
  const button = `<p style="margin:0 0 24px"><a href="${escapeHtml(job.postUrl)}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`;
  const unsubscribe = format(job.locale, texts.unsubscribe, values);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px;color:${MUTED}">${escapeHtml(format(job.locale, texts.intro, values))}</p>`,
      job.title === null
        ? ''
        : `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;font-weight:600">${escapeHtml(job.title)}</h1>`,
      ...parts,
      job.whole
        ? ''
        : `<p style="margin:8px 0 24px;color:${MUTED}">${escapeHtml(texts.locked)}</p>`,
      button,
    ]
      .filter((line) => line !== '')
      .join('\n'),
    format(job.locale, texts.footer, values),
    ` <a href="${escapeHtml(job.unsubscribeUrl)}" style="color:${MUTED}">${escapeHtml(unsubscribe)}</a>`,
  );
  const text = [
    format(job.locale, texts.intro, values),
    '',
    ...(job.title === null ? [] : [job.title, '']),
    ...(plain === '' ? [] : [plain, '']),
    ...(job.whole ? [] : [texts.locked, '']),
    `${texts.button}: ${job.postUrl}`,
    '',
    '—',
    format(job.locale, texts.footer, values),
    `${unsubscribe}: ${job.unsubscribeUrl}`,
  ].join('\n');
  return {
    subject:
      job.title === null
        ? format(job.locale, texts.subjectUntitled, values)
        : format(job.locale, texts.subject, values),
    text,
    html,
    // One click in the mail program ends these e-mails (RFC 8058).
    headers: {
      'List-Unsubscribe': `<${job.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/** A broadcast of a page (F-93 point 1): its text, no answer, the way to the inbox. */
function broadcast(job: Extract<EmailJob, { kind: 'broadcast' }>, t: Catalog): RenderedEmail {
  const texts = t.broadcast;
  const values = { pageName: job.pageName };
  const unsubscribe = format(job.locale, texts.unsubscribe, values);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px;color:${MUTED}">${escapeHtml(format(job.locale, texts.intro, values))}</p>`,
      // The text is plain: every part is escaped, a line break stays one.
      ...paragraphs(job.text).map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
      `<p style="margin:8px 0 24px;color:${MUTED}">${escapeHtml(texts.noReply)}</p>`,
      button(job.inboxUrl, texts.button),
    ].join('\n'),
    format(job.locale, texts.footer, values),
    ` <a href="${escapeHtml(job.unsubscribeUrl)}" style="color:${MUTED}">${escapeHtml(unsubscribe)}</a>`,
  );
  const text = [
    format(job.locale, texts.intro, values),
    '',
    job.text,
    '',
    texts.noReply,
    '',
    `${texts.button}: ${job.inboxUrl}`,
    '',
    '—',
    format(job.locale, texts.footer, values),
    `${unsubscribe}: ${job.unsubscribeUrl}`,
  ].join('\n');
  return {
    subject: format(job.locale, texts.subject, values),
    text,
    html,
    // One click in the mail program ends these e-mails (RFC 8058).
    headers: {
      'List-Unsubscribe': `<${job.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

function moderationNotice(
  job: Extract<EmailJob, { kind: 'moderation_notice' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.moderationNotice;
  const { type } = job.concerns;
  const values = { name: job.concerns.type === 'account' ? '' : job.concerns.name };
  const body = format(job.locale, texts.body[job.action][type], values);
  const reason = paragraphs(job.reason);
  // Only a lock can be appealed (F-49, point 5).
  const appeal =
    job.action === 'lock' && job.appeal !== undefined
      ? {
          url: job.appeal.url,
          text: format(job.locale, texts.appeal.text, {
            date: new Intl.DateTimeFormat(job.locale, {
              dateStyle: 'long',
              timeZone: job.appeal.timeZone,
            }).format(new Date(job.appeal.expiresAt)),
          }),
        }
      : null;
  const html = layout(
    job.locale,
    body,
    [
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 8px;font-weight:600">${escapeHtml(texts.reason)}</p>`,
      ...reason.map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
      ...(appeal === null
        ? []
        : [
            `<p style="margin:8px 0 16px">${escapeHtml(appeal.text)}</p>`,
            button(appeal.url, texts.appeal.button),
          ]),
    ].join('\n'),
    texts.footer,
  );
  const text = [
    body,
    '',
    `${texts.reason}:`,
    ...reason.flatMap((part) => [part, '']),
    ...(appeal === null ? [] : [appeal.text, `${texts.appeal.button}: ${appeal.url}`, '']),
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject[job.action][type], values), text, html };
}

function appealRejected(
  job: Extract<EmailJob, { kind: 'appeal_rejected' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.appealRejected;
  const values = {
    type: job.concerns.type,
    name: job.concerns.type === 'account' ? '' : job.concerns.name,
  };
  const body = format(job.locale, texts.body, values);
  const reason = paragraphs(job.reason);
  const html = layout(
    job.locale,
    body,
    [
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 8px;font-weight:600">${escapeHtml(texts.reason)}</p>`,
      ...reason.map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
    ].join('\n'),
    t.moderationNotice.footer,
  );
  const text = [
    body,
    '',
    `${texts.reason}:`,
    ...reason.flatMap((part) => [part, '']),
    '—',
    t.moderationNotice.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function reportClosed(
  job: Extract<EmailJob, { kind: 'report_closed' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.reportClosed;
  const values = {
    type: job.concerns.type,
    named: job.concerns.name === null ? 'no' : 'yes',
    name: job.concerns.name ?? '',
  };
  const body = format(job.locale, texts.body[job.outcome], values);
  const html = layout(
    job.locale,
    body,
    [
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.private)}</p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [body, '', texts.private, '', '—', texts.footer].join('\n');
  return { subject: texts.subject, text, html };
}

function forumRemoved(
  job: Extract<EmailJob, { kind: 'forum_removed' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.forumRemoved;
  const values = {
    type: job.concerns.type,
    name: job.concerns.name,
    page: job.pageName,
    outcome: job.outcome,
  };
  const body = format(job.locale, texts.body, values);
  const reason = paragraphs(job.reason);
  const footer = format(job.locale, texts.footer, values);
  const html = layout(
    job.locale,
    body,
    [
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 8px;font-weight:600">${escapeHtml(texts.reason)}</p>`,
      ...reason.map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
    ].join('\n'),
    footer,
  );
  const text = [
    body,
    '',
    `${texts.reason}:`,
    ...reason.flatMap((part) => [part, '']),
    '—',
    footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function channelRemoved(
  job: Extract<EmailJob, { kind: 'channel_removed' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.channelRemoved;
  const values = {
    page: job.pageName,
    channel: job.channelName,
    excerpt: job.excerpt ?? '',
    named: job.excerpt === null ? 'no' : 'yes',
    outcome: job.outcome,
  };
  const body = format(job.locale, texts.body, values);
  const reason = paragraphs(job.reason);
  const footer = format(job.locale, texts.footer, values);
  const html = layout(
    job.locale,
    body,
    [
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 8px;font-weight:600">${escapeHtml(texts.reason)}</p>`,
      ...reason.map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
    ].join('\n'),
    footer,
  );
  const text = [
    body,
    '',
    `${texts.reason}:`,
    ...reason.flatMap((part) => [part, '']),
    '—',
    footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function payoutNotice(
  job: Extract<EmailJob, { kind: 'payout_notice' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.payoutNotice;
  const page = format(job.locale, texts.page, {
    recipient: job.recipient,
    named: job.pageName === null ? 'no' : 'yes',
    name: job.pageName ?? '',
  });
  const values = { page, recipient: job.recipient };
  const lines = [format(job.locale, texts.body[job.action], values)];
  if (job.action === 'release') {
    lines.push(format(job.locale, texts.released[job.stillLocked ? 'locked' : 'go'], values));
  }
  const reason = paragraphs(job.reason);
  const footer = texts.footer[job.recipient];
  const html = layout(
    job.locale,
    lines[0] ?? '',
    [
      ...lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`),
      `<p style="margin:8px 0 8px;font-weight:600">${escapeHtml(texts.reason)}</p>`,
      ...reason.map(
        (part) => `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
      ),
    ].join('\n'),
    footer,
  );
  const text = [
    ...lines.flatMap((line) => [line, '']),
    `${texts.reason}:`,
    ...reason.flatMap((part) => [part, '']),
    '—',
    footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject[job.action], values), text, html };
}

function dataExportReady(
  job: Extract<EmailJob, { kind: 'data_export_ready' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.dataExportReady;
  const date = new Intl.DateTimeFormat(job.locale, {
    dateStyle: 'long',
    timeZone: job.timeZone,
  }).format(new Date(job.expiresAt));
  const values = { date };
  const body = format(job.locale, texts.body, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
      `<p style="margin:0 0 16px">${escapeHtml(texts.signIn)}</p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.notYou)}</p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    `${texts.button}: ${job.url}`,
    '',
    texts.signIn,
    '',
    texts.notYou,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: texts.subject, text, html };
}

function purchaseReceipt(
  job: Extract<EmailJob, { kind: 'purchase_receipt' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.purchaseReceipt;
  const date = new Intl.DateTimeFormat(job.locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: job.timeZone,
  }).format(new Date(job.paidAt));
  const item =
    job.item.kind === 'post' ? job.item.title : job.item.kind === 'product' ? job.item.name : '';
  const values = {
    kind: job.item.kind,
    page: job.pageName,
    item,
    amount: job.amount,
    number: job.receiptNumber,
    date,
  };
  const body = format(job.locale, texts.body, values);
  const facts = [
    format(job.locale, texts.amount, values),
    format(job.locale, texts.number, values),
    format(job.locale, texts.date, values),
  ];
  const label = format(job.locale, texts.button, values);
  const signIn = format(job.locale, texts.signIn, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px">${facts.map(escapeHtml).join('<br>')}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(label)}</a></p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(signIn)}</p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    ...facts,
    '',
    `${label}: ${job.url}`,
    '',
    signIn,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function membershipNotice(
  job: Extract<EmailJob, { kind: 'membership_notice' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.membershipNotice;
  const day = (at: string) =>
    new Intl.DateTimeFormat(job.locale, { dateStyle: 'long', timeZone: job.timeZone }).format(
      new Date(at),
    );
  const price = format(job.locale, texts.price, { amount: job.amount, interval: job.interval });
  const values = {
    event: job.event,
    page: job.pageName,
    tier: job.tierName,
    price,
    date: day(job.date),
    from: job.from === null ? '' : day(job.from),
    trial: job.event === 'joined' && job.trial ? 'yes' : 'no',
  };
  const body = format(job.locale, texts.body, values);
  const fact = format(job.locale, texts.fact, values);
  // F-65: only the e-mail about joining warns of a second billed membership.
  const twice =
    job.event === 'joined' && job.alsoMember ? format(job.locale, texts.alsoMember, values) : null;
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(fact)}</p>`,
      ...(twice === null
        ? []
        : [`<p style="margin:0 0 24px;font-weight:600">${escapeHtml(twice)}</p>`]),
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.signIn)}</p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    fact,
    '',
    ...(twice === null ? [] : [twice, '']),
    `${texts.button}: ${job.url}`,
    '',
    texts.signIn,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function paymentRecovery(
  job: Extract<EmailJob, { kind: 'payment_recovery' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.paymentRecovery;
  const values = {
    event: job.event,
    page: job.pageName,
    tier: job.tierName,
    amount: job.amount,
    days: job.daysLeft,
    date: new Intl.DateTimeFormat(job.locale, {
      dateStyle: 'long',
      timeZone: job.timeZone,
    }).format(new Date(job.deadline)),
  };
  const open = job.event !== 'ended';
  const body = format(job.locale, texts.body, values);
  const fact = [
    format(job.locale, texts.fact, values),
    ...(open && job.keepsAccess ? [texts.access] : []),
  ].join(' ');
  const button = format(job.locale, texts.button, values);
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(fact)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(button)}</a></p>`,
      ...(open ? [`<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.note)}</p>`] : []),
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    fact,
    '',
    `${button}: ${job.url}`,
    ...(open ? ['', texts.note] : []),
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

/**
 * The name a refund or a dispute gives what was paid for: the title, the
 * product, or the tier; a tip, a message or an attachment has none.
 */
function paidItemName(item: Extract<EmailJob, { kind: 'refund_notice' }>['item']): string {
  switch (item.kind) {
    case 'post':
      return item.title;
    case 'product':
      return item.name;
    case 'membership':
      return item.tierName;
    case 'tip':
    case 'message':
    case 'attachment':
      return '';
  }
}

function button(url: string, label: string): string {
  return `<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(label)}</a></p>`;
}

function refundNotice(
  job: Extract<EmailJob, { kind: 'refund_notice' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.refundNotice;
  const values = {
    kind: job.item.kind,
    page: job.pageName,
    item: paidItemName(job.item),
    amount: job.amount,
    number: job.creditNoteNumber,
    receipt: job.receiptNumber ?? '',
    ends: job.ends ?? 'none',
    date: new Intl.DateTimeFormat(job.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: job.timeZone,
    }).format(new Date(job.refundedAt)),
  };
  const body = format(job.locale, texts.body, values);
  const outcome = [
    job.full ? texts.full : texts.part,
    ...(job.ends === null ? [] : [format(job.locale, texts.ends, values)]),
  ].join(' ');
  const facts = [
    format(job.locale, texts.amount, values),
    format(job.locale, texts.number, values),
    ...(job.receiptNumber === null ? [] : [format(job.locale, texts.receipt, values)]),
    format(job.locale, texts.date, values),
  ];
  const label = format(job.locale, texts.button, values);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)} ${escapeHtml(outcome)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(texts.money)}</p>`,
      `<p style="margin:0 0 24px">${facts.map(escapeHtml).join('<br>')}</p>`,
      button(job.url, label),
      `<p style="margin:0 0 24px;color:${MUTED}">${escapeHtml(texts.signIn)}</p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    `${body} ${outcome}`,
    '',
    texts.money,
    '',
    ...facts,
    '',
    `${label}: ${job.url}`,
    '',
    texts.signIn,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

/** «November 2026» for `2026-11`. */
function monthName(locale: Locale, month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year ?? 0, (number ?? 1) - 1, 1)));
}

function statementReady(
  job: Extract<EmailJob, { kind: 'statement_ready' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.statementReady;
  const values = { page: job.pageName, month: monthName(job.locale, job.month) };
  const body = format(job.locale, texts.body, values);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(texts.where)}</p>`,
      button(job.url, texts.button),
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    texts.where,
    '',
    `${texts.button}: ${job.url}`,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function disputeNotice(
  job: Extract<EmailJob, { kind: 'dispute_notice' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.disputeNotice;
  const values = {
    kind: job.item.kind,
    page: job.pageName,
    item: paidItemName(job.item),
    amount: job.amount,
    share: job.share,
    fee: job.fee ?? '',
    paid: new Intl.DateTimeFormat(job.locale, {
      dateStyle: 'long',
      timeZone: job.timeZone,
    }).format(new Date(job.paidAt)),
  };
  const body = format(job.locale, texts.body, values);
  const taken = [
    format(job.locale, texts.share, values),
    ...(job.fee === null ? [] : [format(job.locale, texts.fee, values)]),
    // A tip or a message gave no access, so nothing ends with it.
    ...(job.item.kind === 'tip' || job.item.kind === 'message'
      ? []
      : [format(job.locale, texts.ends, values)]),
  ].join(' ');
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(taken)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(texts.contest)}</p>`,
      button(job.url, texts.button),
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    body,
    '',
    taken,
    '',
    texts.contest,
    '',
    `${texts.button}: ${job.url}`,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function tierClosing(job: Extract<EmailJob, { kind: 'tier_closing' }>, t: Catalog): RenderedEmail {
  const texts = t.tierClosing;
  const values = {
    event: job.event,
    page: job.pageName,
    tier: job.tierName,
    access: job.access,
    date:
      job.date === null
        ? ''
        : new Intl.DateTimeFormat(job.locale, {
            dateStyle: 'long',
            timeZone: job.timeZone,
          }).format(new Date(job.date)),
  };
  const lead = format(
    job.locale,
    job.event === 'closing'
      ? texts.closing
      : job.event === 'change_dropped'
        ? texts.changeDropped
        : texts.withdrawn,
    values,
  );
  const fact = [
    format(job.locale, texts.fact, values),
    ...(job.event === 'closing' && job.access !== 'ended' ? [texts.noCharge] : []),
  ].join(' ');
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(lead)}</p>`,
      `<p style="margin:0 0 24px">${escapeHtml(fact)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    lead,
    '',
    fact,
    '',
    `${texts.button}: ${job.url}`,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

function pageClosing(job: Extract<EmailJob, { kind: 'page_closing' }>, t: Catalog): RenderedEmail {
  const texts = t.pageClosing;
  const values = {
    event: job.event,
    page: job.pageName,
    access: job.access,
    date:
      job.date === null
        ? ''
        : new Intl.DateTimeFormat(job.locale, {
            dateStyle: 'long',
            timeZone: job.timeZone,
          }).format(new Date(job.date)),
  };
  const closing = job.event === 'closing';
  const own = closing && job.message !== null;
  const lead = format(
    job.locale,
    closing ? (own ? texts.own : texts.suggested) : texts.withdrawn,
    values,
  );
  const message = own && job.message !== null ? job.message : null;
  const fact = [
    format(job.locale, texts.fact, values),
    ...(closing && job.access !== 'ended' ? [texts.noCharge] : []),
  ].join(' ');
  const quoted =
    message === null
      ? []
      : [
          `<blockquote style="margin:0 0 16px;padding:12px 16px;border-left:3px solid ${LINE};white-space:pre-line">${escapeHtml(message)}</blockquote>`,
        ];
  const url = escapeHtml(job.url);
  const html = layout(
    job.locale,
    format(job.locale, texts.preview, values),
    [
      `<p style="margin:0 0 16px">${escapeHtml(texts.greeting)}</p>`,
      `<p style="margin:0 0 16px">${escapeHtml(lead)}</p>`,
      ...quoted,
      `<p style="margin:0 0 24px">${escapeHtml(fact)}</p>`,
      `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${escapeHtml(texts.button)}</a></p>`,
    ].join('\n'),
    texts.footer,
  );
  const text = [
    texts.greeting,
    '',
    lead,
    ...(message === null ? [] : ['', ...message.split('\n').map((line) => `> ${line}`)]),
    '',
    fact,
    '',
    `${texts.button}: ${job.url}`,
    '',
    '—',
    texts.footer,
  ].join('\n');
  return { subject: format(job.locale, texts.subject, values), text, html };
}

/** A moment in the job's language and time zone, e.g. «15. Dezember 2026 um 14:30». */
function momentIn(locale: Locale, at: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(at));
}

/**
 * An e-mail of the inbox (F-73 point 9): a few lines, one button, and the
 * link that ends this kind of e-mail from this page (RFC 8058).
 */
function inboxEmail(
  job: { readonly locale: Locale; readonly url: string; readonly unsubscribeUrl: string },
  parts: {
    readonly subject: string;
    readonly preview: string;
    readonly greeting: string;
    readonly lines: readonly string[];
    readonly button: string;
    readonly footer: string;
    readonly unsubscribe: string;
  },
): RenderedEmail {
  const html = layout(
    job.locale,
    parts.preview,
    [
      `<p style="margin:0 0 16px">${escapeHtml(parts.greeting)}</p>`,
      ...parts.lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`),
      button(job.url, parts.button),
    ].join('\n'),
    parts.footer,
    ` <a href="${escapeHtml(job.unsubscribeUrl)}" style="color:${MUTED}">${escapeHtml(parts.unsubscribe)}</a>`,
  );
  const text = [
    parts.greeting,
    '',
    ...parts.lines.flatMap((line) => [line, '']),
    `${parts.button}: ${job.url}`,
    '',
    '—',
    parts.footer,
    `${parts.unsubscribe}: ${job.unsubscribeUrl}`,
  ].join('\n');
  return {
    subject: parts.subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${job.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

function inboxPaid(job: Extract<EmailJob, { kind: 'inbox_paid' }>, t: Catalog): RenderedEmail {
  const texts = t.inboxPaid;
  const values = {
    page: job.pageName,
    amount: job.amount,
    deadline: momentIn(job.locale, job.deadlineAt, job.timeZone),
  };
  return inboxEmail(job, {
    subject: format(job.locale, job.reminder ? texts.subjectReminder : texts.subject, values),
    preview: format(job.locale, texts.preview, values),
    greeting: texts.greeting,
    lines: [format(job.locale, job.reminder ? texts.bodyReminder : texts.body, values)],
    button: texts.button,
    footer: format(job.locale, texts.footer, values),
    unsubscribe: texts.unsubscribe,
  });
}

function inboxFree(job: Extract<EmailJob, { kind: 'inbox_free' }>, t: Catalog): RenderedEmail {
  const texts = t.inboxFree;
  const values = { page: job.pageName };
  return inboxEmail(job, {
    subject: format(job.locale, texts.subject, values),
    preview: texts.preview,
    greeting: texts.greeting,
    lines: [format(job.locale, texts.body, values)],
    button: texts.button,
    footer: format(job.locale, texts.footer, values),
    unsubscribe: texts.unsubscribe,
  });
}

function inboxAnswer(job: Extract<EmailJob, { kind: 'inbox_answer' }>, t: Catalog): RenderedEmail {
  const texts = t.inboxAnswer;
  const values = { page: job.pageName };
  return inboxEmail(job, {
    subject: format(job.locale, texts.subject, values),
    preview: texts.preview,
    greeting: texts.greeting,
    lines: [format(job.locale, texts.body, values), texts.signIn],
    button: texts.button,
    footer: format(job.locale, texts.footer, values),
    unsubscribe: format(job.locale, texts.unsubscribe, values),
  });
}

function forumReplies(
  job: Extract<EmailJob, { kind: 'forum_replies' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.forumReplies;
  const values = { page: job.pageName, title: job.topicTitle };
  return inboxEmail(job, {
    subject: format(job.locale, texts.subject, values),
    preview: format(job.locale, texts.preview, values),
    greeting: texts.greeting,
    lines: [format(job.locale, texts.body, values), texts.once],
    button: texts.button,
    footer: format(job.locale, texts.footer, values),
    unsubscribe: format(job.locale, texts.unsubscribe, values),
  });
}

function forumMention(
  job: Extract<EmailJob, { kind: 'forum_mention' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.forumMention;
  const values = { page: job.pageName, title: job.topicTitle, author: job.author };
  return inboxEmail(job, {
    subject: format(job.locale, texts.subject, values),
    preview: format(job.locale, texts.preview, values),
    greeting: texts.greeting,
    lines: [format(job.locale, texts.body, values)],
    button: texts.button,
    footer: format(job.locale, texts.footer, values),
    unsubscribe: format(job.locale, texts.unsubscribe, values),
  });
}

/**
 * An alarm of the platform to the people who run it (section 28, F-21): what
 * was measured, since when, and where to look first. Times carry their zone,
 * as the readers may sit elsewhere.
 */
function platformAlert(
  job: Extract<EmailJob, { kind: 'platform_alert' }>,
  t: Catalog,
): RenderedEmail {
  const texts = t.platformAlert;
  const { locale, reading } = job;
  const percent = (bps: number | null) =>
    bps === null
      ? ''
      : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
          bps / 10_000,
        );
  const moment = (at: string) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: job.timeZone,
      timeZoneName: 'short',
    }).format(new Date(at));

  let when: string;
  if (job.action === 'opened') {
    when = format(locale, texts.opened, { at: moment(job.openedAt) });
  } else {
    if (job.resolvedAt === null) throw new Error('a resolved alarm needs its time');
    when = format(locale, texts.resolved, {
      openedAt: moment(job.openedAt),
      resolvedAt: moment(job.resolvedAt),
    });
  }
  let facts: string[];
  let subjectValues: Record<string, string | number>;
  if (reading.kind === 'webhook_backlog') {
    const oldest = reading.oldestMinutes ?? 0;
    facts = [
      format(locale, texts.webhookBacklog, {
        waiting: reading.waiting,
        oldest,
        threshold: reading.thresholdMinutes,
      }),
    ];
    subjectValues = { oldest };
  } else {
    facts = [
      format(locale, texts.paymentFailures, {
        period: format(locale, texts.windowPeriod, { minutes: reading.windowMinutes }),
        attempts: reading.attempts,
        failures: reading.failures,
        rate: percent(reading.rateBps),
      }),
      format(locale, texts.paymentBaseline, {
        period: format(locale, texts.baselinePeriod, { days: reading.baselineDays }),
        attempts: reading.baselineAttempts,
        failures: reading.baselineFailures,
        rate: percent(reading.baselineRateBps),
      }),
    ];
    subjectValues = { rate: percent(reading.rateBps) };
  }
  const lines = [when, ...facts, ...(job.action === 'opened' ? [texts.check[reading.kind]] : [])];
  const html = layout(
    locale,
    facts[0] ?? when,
    lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`).join('\n'),
    texts.footer,
  );
  const text = [...lines.flatMap((line) => [line, '']), '—', texts.footer].join('\n');
  return {
    subject: format(locale, texts.subject[job.action][reading.kind], subjectValues),
    text,
    html,
  };
}

/** Subject, plain text and HTML of an e-mail, in the language of the job. */
export function renderEmail(job: EmailJob): RenderedEmail {
  const t = messages[job.locale].email;
  switch (job.kind) {
    case 'sign_in_link':
      return signInLink(job, t);
    case 'follow_link':
      return followLink(job, t);
    case 'guardian_consent':
      return guardianConsent(job, t);
    case 'payout_setup':
      return payoutSetup(job, t);
    case 'new_post':
      return newPost(job, t);
    case 'broadcast':
      return broadcast(job, t);
    case 'moderation_notice':
      return moderationNotice(job, t);
    case 'appeal_rejected':
      return appealRejected(job, t);
    case 'report_closed':
      return reportClosed(job, t);
    case 'forum_removed':
      return forumRemoved(job, t);
    case 'channel_removed':
      return channelRemoved(job, t);
    case 'payout_notice':
      return payoutNotice(job, t);
    case 'data_export_ready':
      return dataExportReady(job, t);
    case 'purchase_receipt':
      return purchaseReceipt(job, t);
    case 'membership_notice':
      return membershipNotice(job, t);
    case 'payment_recovery':
      return paymentRecovery(job, t);
    case 'refund_notice':
      return refundNotice(job, t);
    case 'dispute_notice':
      return disputeNotice(job, t);
    case 'page_closing':
      return pageClosing(job, t);
    case 'tier_closing':
      return tierClosing(job, t);
    case 'statement_ready':
      return statementReady(job, t);
    case 'inbox_paid':
      return inboxPaid(job, t);
    case 'inbox_free':
      return inboxFree(job, t);
    case 'inbox_answer':
      return inboxAnswer(job, t);
    case 'forum_replies':
      return forumReplies(job, t);
    case 'forum_mention':
      return forumMention(job, t);
    case 'platform_alert':
      return platformAlert(job, t);
  }
}
