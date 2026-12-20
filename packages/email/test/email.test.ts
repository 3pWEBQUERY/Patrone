import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  broadcastJobId,
  createMailer,
  DATA_EXPORT_JOB_OPTIONS,
  dataExportJob,
  dataExportJobId,
  decodeInboxChanged,
  emailJob,
  encodeInboxChanged,
  FAN_NOTIFICATION_KINDS,
  forumMailJob,
  forumMentionMailJobId,
  forumRepliesMailJobId,
  forumWrittenJobId,
  INBOX_EVENTS_CHANNEL,
  inboxExpireJobId,
  inboxJob,
  inboxNoticeMailJobId,
  inboxNotifyJobId,
  inboxPaidMailJobId,
  membershipNoticeMail,
  NOTIFICATION_KINDS,
  PAYMENTS_TRANSFER_JOB_OPTIONS,
  paymentsClosureJobId,
  paymentsEventJobId,
  paymentsJob,
  paymentsRefundJobId,
  paymentsReversalJobId,
  paymentsTransferJobId,
  postMailJob,
  postMailJobId,
  recoveryLinkUrl,
  renderEmail,
  signRecoveryLink,
  signUnsubscribe,
  TEAM_NOTIFICATION_KINDS,
  verifyRecoveryLink,
  verifyUnsubscribe,
  type EmailJob,
} from '../src/index.js';

const job = (overrides: Partial<Extract<EmailJob, { kind: 'sign_in_link' }>> = {}): EmailJob => ({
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

describe('consent e-mail', () => {
  const consent = (locale: 'de-CH' | 'en' = 'de-CH'): EmailJob => ({
    kind: 'guardian_consent',
    to: 'eva@example.test',
    locale,
    url: 'http://aera.localhost:3000/zustimmung#token=abc',
    pageName: 'Mara <Lindqvist>',
    pageHost: 'mara.aera.localhost',
    requester: 'mara@example.test',
  });

  it('says who asks, for which page, and that the link also withdraws', () => {
    const email = renderEmail(consent());
    expect(email.subject).toBe('Bitte um deine Zustimmung für «Mara <Lindqvist>»');
    expect(email.text).toContain(
      'mara@example.test möchte auf Aera die Seite «Mara <Lindqvist>» unter mara.aera.localhost eröffnen.',
    );
    expect(email.text).toContain(
      'Anfrage ansehen: http://aera.localhost:3000/zustimmung#token=abc',
    );
    expect(email.text).toContain('widerrufen');
    expect(email.html).toContain('Mara &lt;Lindqvist&gt;');
    expect(email.html).not.toContain('<Lindqvist>');
    expect(email.text).not.toContain('ß');
  });

  it('speaks English', () => {
    const email = renderEmail(consent('en'));
    expect(email.subject).toBe('Your consent is requested for “Mara <Lindqvist>”');
    expect(email.html).toContain('View the request');
  });
});

describe('payout setup e-mail (F-53)', () => {
  const setup = (locale: 'de-CH' | 'en' = 'de-CH'): EmailJob => ({
    kind: 'payout_setup',
    to: 'eva@example.test',
    locale,
    url: 'http://aera.localhost:3000/auszahlung-einrichten#token=abc',
    pageName: 'Mara <Lindqvist>',
    requester: 'mara@example.test',
    validDays: 7,
  });

  it('says for which page, that the account is in their name, and how long the link works', () => {
    const email = renderEmail(setup());
    expect(email.subject).toBe('Auszahlung für «Mara <Lindqvist>» einrichten');
    expect(email.text).toContain(
      'Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.',
    );
    expect(email.text).toContain(
      'Auszahlung einrichten: http://aera.localhost:3000/auszahlung-einrichten#token=abc',
    );
    expect(email.text).toContain('Der Link gilt 7 Tage.');
    expect(email.html).toContain('Mara &lt;Lindqvist&gt;');
    expect(email.html).not.toContain('<Lindqvist>');
    expect(email.text).not.toContain('ß');
  });

  it('speaks English', () => {
    const email = renderEmail(setup('en'));
    expect(email.subject).toBe('Set up payouts for “Mara <Lindqvist>”');
    expect(email.html).toContain('Set up payouts');
    expect(email.text).toContain('valid for 7 days');
  });
});

describe('post e-mail', () => {
  const mail = (
    overrides: Partial<Extract<EmailJob, { kind: 'new_post' }>> = {},
  ): Extract<EmailJob, { kind: 'new_post' }> => ({
    kind: 'new_post',
    to: 'lea@example.test',
    locale: 'de-CH',
    pageName: 'Mara <Lindqvist>',
    title: 'Neue Demo',
    text: 'Heute im Studio.\nMit Band.\n\nDie Spuren im Detail.',
    whole: true,
    postUrl: 'http://mara.aera.localhost:3000/#beitrag-1',
    unsubscribeUrl: 'http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc',
    ...overrides,
  });

  it('carries the whole text to a reader, with the link and a way out', () => {
    const email = renderEmail(mail());
    expect(email.subject).toBe('Mara <Lindqvist>: Neue Demo');
    expect(email.text).toContain('Mara <Lindqvist> hat einen neuen Beitrag veröffentlicht.');
    expect(email.text).toContain('Heute im Studio.\nMit Band.\n\nDie Spuren im Detail.');
    expect(email.text).toContain('Beitrag ansehen: http://mara.aera.localhost:3000/#beitrag-1');
    expect(email.text).toContain(
      'Keine E-Mails mehr von Mara <Lindqvist>: http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc',
    );
    expect(email.text).not.toContain('Mitglieder');
    expect(email.html).toContain('<p style="margin:0 0 16px">Heute im Studio.<br>Mit Band.</p>');
    expect(email.html).toContain('Mara &lt;Lindqvist&gt;');
    expect(email.html).not.toContain('<Lindqvist>');
    expect(email.headers).toEqual({
      'List-Unsubscribe': '<http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('carries bold, italic, links and lists, escaped, and only safe addresses (§31 part 3c)', () => {
    const email = renderEmail(
      mail({
        text:
          '**Neu** und *frisch* <b>roh</b>: [der Shop](https://mara.ch/shop?a=1&b=2)\n\n' +
          '- eins\n- [böse](javascript:alert(1))',
      }),
    );
    expect(email.html).toContain(
      '<p style="margin:0 0 16px"><strong>Neu</strong> und <em>frisch</em> &lt;b&gt;roh&lt;/b&gt;: ' +
        '<a href="https://mara.ch/shop?a=1&amp;b=2" style="color:#242333">der Shop</a></p>',
    );
    expect(email.html).toContain(
      '<ul style="margin:0 0 16px;padding-left:22px"><li style="margin:0 0 4px">eins</li>' +
        '<li style="margin:0 0 4px">[böse](javascript:alert(1))</li></ul>',
    );
    expect(email.html).not.toContain('href="javascript');
    expect(email.text).toContain(
      'Neu und frisch <b>roh</b>: der Shop (https://mara.ch/shop?a=1&b=2)\n\n• eins\n• [böse](javascript:alert(1))',
    );
  });

  it('tells a fan who may not read it how it opens, without a title the glass hides', () => {
    const email = renderEmail(mail({ title: null, text: 'Nur der Anriss.', whole: false }));
    expect(email.subject).toBe('Neuer Beitrag von Mara <Lindqvist>');
    expect(email.text).toContain('Nur der Anriss.');
    expect(email.text).toContain('Den ganzen Beitrag lesen Mitglieder.');
    expect(email.html).not.toContain('<h1');
    const empty = renderEmail(mail({ text: '', whole: false }));
    expect(empty.text).not.toContain('\n\n\n');
  });

  it('speaks English', () => {
    const email = renderEmail(mail({ locale: 'en', whole: false }));
    expect(email.subject).toBe('Mara <Lindqvist>: Neue Demo');
    expect(email.text).toContain('Members read the whole post.');
    expect(email.text).toContain('No more emails from Mara <Lindqvist>');
  });

  it('is a job only with web links', () => {
    expect(emailJob.safeParse(mail()).success).toBe(true);
    expect(emailJob.safeParse(mail({ postUrl: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse(mail({ unsubscribeUrl: 'mailto:x@example.test' })).success).toBe(
      false,
    );
  });
});

describe('broadcast e-mail (F-93)', () => {
  const mail = (
    overrides: Partial<Extract<EmailJob, { kind: 'broadcast' }>> = {},
  ): Extract<EmailJob, { kind: 'broadcast' }> => ({
    kind: 'broadcast',
    to: 'lea@example.test',
    locale: 'de-CH',
    pageName: 'Mara <Lindqvist>',
    text: 'Morgen um 20 Uhr live.\nBis dann!\n\n<b>Neu</b>: [Shop](https://mara.ch)',
    inboxUrl: 'http://aera.localhost:3000/konto/postfach?von=mara',
    unsubscribeUrl: 'http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc',
    ...overrides,
  });

  it('carries the whole text, says it has no answer and leads to the inbox', () => {
    const email = renderEmail(mail());
    expect(email.subject).toBe('Nachricht von Mara <Lindqvist>');
    expect(email.text).toContain('Mara <Lindqvist> hat dir eine Nachricht geschickt:');
    expect(email.text).toContain(
      'Morgen um 20 Uhr live.\nBis dann!\n\n<b>Neu</b>: [Shop](https://mara.ch)',
    );
    expect(email.text).toContain('Auf diese Nachricht kannst du nicht antworten.');
    expect(email.text).toContain(
      'Im Postfach ansehen: http://aera.localhost:3000/konto/postfach?von=mara',
    );
    expect(email.text).toContain(
      'Keine Rundnachrichten mehr von Mara <Lindqvist>: http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc',
    );
    expect(email.headers).toEqual({
      'List-Unsubscribe': '<http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('keeps the text plain and escaped in HTML', () => {
    const email = renderEmail(mail());
    expect(email.html).toContain(
      '<p style="margin:0 0 16px">Morgen um 20 Uhr live.<br>Bis dann!</p>',
    );
    expect(email.html).toContain('&lt;b&gt;Neu&lt;/b&gt;: [Shop](https://mara.ch)');
    expect(email.html).not.toContain('<b>Neu</b>');
    expect(email.html).not.toContain('href="https://mara.ch"');
    expect(email.html).toContain('Mara &lt;Lindqvist&gt;');
    expect(email.html).not.toContain('<Lindqvist>');
    expect(email.html).toContain('href="http://aera.localhost:3000/konto/postfach?von=mara"');
  });

  it('speaks English', () => {
    const email = renderEmail(mail({ locale: 'en' }));
    expect(email.subject).toBe('Message from Mara <Lindqvist>');
    expect(email.text).toContain("You can't reply to this message.");
    expect(email.text).toContain('No more broadcasts from Mara <Lindqvist>');
  });

  it('is a job only with web links and a text of 1 to 2000 characters', () => {
    expect(emailJob.safeParse(mail()).success).toBe(true);
    expect(emailJob.safeParse(mail({ text: 'x'.repeat(2000) })).success).toBe(true);
    expect(emailJob.safeParse(mail({ text: 'x'.repeat(2001) })).success).toBe(false);
    expect(emailJob.safeParse(mail({ text: '' })).success).toBe(false);
    expect(emailJob.safeParse(mail({ inboxUrl: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse(mail({ unsubscribeUrl: 'mailto:x@example.test' })).success).toBe(
      false,
    );
  });
});

describe('moderation e-mail (A-4)', () => {
  type Notice = Extract<EmailJob, { kind: 'moderation_notice' }>;
  const notice = (overrides: Partial<Notice> = {}): Notice => ({
    kind: 'moderation_notice',
    to: 'mara@example.test',
    locale: 'de-CH',
    action: 'lock',
    concerns: { type: 'post', name: 'Neue <Demo>' },
    reason: 'Der Beitrag zeigt fremde Musik ohne Rechte.\n\nBitte lade nur eigene Spuren hoch.',
    ...overrides,
  });

  it('says what is locked and why, in the words of the moderation', () => {
    const email = renderEmail(notice());
    expect(email.subject).toBe('Dein Beitrag «Neue <Demo>» ist gesperrt');
    expect(email.text).toContain('Niemand sieht ihn mehr, auch du nicht.');
    expect(email.text).toContain(
      'Begründung der Moderation:\nDer Beitrag zeigt fremde Musik ohne Rechte.\n\nBitte lade nur eigene Spuren hoch.',
    );
    expect(email.html).toContain('Neue &lt;Demo&gt;');
    expect(email.html).not.toContain('<Demo>');
    expect(email.html).toContain(
      '<p style="margin:0 0 16px">Bitte lade nur eigene Spuren hoch.</p>',
    );
    expect(email.headers).toBeUndefined();
  });

  it('names pages, products and accounts, and tells of an unlock', () => {
    expect(renderEmail(notice({ concerns: { type: 'page', name: 'Mara' } })).subject).toBe(
      'Deine Seite «Mara» ist gesperrt',
    );
    expect(renderEmail(notice({ concerns: { type: 'product', name: 'Presets' } })).text).toContain(
      'Es wird nicht mehr angeboten',
    );
    const account = renderEmail(notice({ concerns: { type: 'account' } }));
    expect(account.subject).toBe('Dein Konto bei Aera ist gesperrt');
    expect(account.text).toContain('Du kannst dich nicht mehr anmelden.');
    const back = renderEmail(notice({ action: 'unlock', concerns: { type: 'account' } }));
    expect(back.subject).toBe('Dein Konto bei Aera ist wieder freigegeben');
    expect(back.text).toContain('Du kannst dich wieder anmelden.');
  });

  it('tells the writer of a message of the inbox (section 24, F-73 point 11)', () => {
    const locked = renderEmail(notice({ concerns: { type: 'message', name: 'Hallo Mara, …' } }));
    expect(locked.subject).toBe('Deine Nachricht «Hallo Mara, …» ist gesperrt');
    expect(locked.text).toContain(
      'Die Moderation von Aera hat deine Nachricht «Hallo Mara, …» gesperrt. Niemand sieht sie mehr, auch nicht ein Anhang, der zu ihr gehört.',
    );
    const back = renderEmail(
      notice({ action: 'unlock', locale: 'en', concerns: { type: 'message', name: 'Hi' } }),
    );
    expect(back.subject).toBe('Your message “Hi” is unlocked');
    expect(back.text).toContain('It shows again as it did before.');
  });

  it('speaks English', () => {
    const email = renderEmail(notice({ locale: 'en', action: 'unlock' }));
    expect(email.subject).toBe('Your post “Neue <Demo>” is unlocked');
    expect(email.text).toContain('The moderation’s reason:');
  });

  it('is a job only with a reason and, for content, its name', () => {
    expect(emailJob.safeParse(notice()).success).toBe(true);
    expect(emailJob.safeParse(notice({ reason: '' })).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), concerns: { type: 'post' } }).success).toBe(false);
    expect(
      emailJob.safeParse({ ...notice(), concerns: { type: 'account', name: 'x' } }).success,
    ).toBe(true);
    expect(emailJob.safeParse({ ...notice(), action: 'warn' }).success).toBe(false);
  });
});

describe('payout e-mail (A-4; F-75, point 2)', () => {
  type Notice = Extract<EmailJob, { kind: 'payout_notice' }>;
  const notice = (overrides: Partial<Notice> = {}): Notice => ({
    kind: 'payout_notice',
    to: 'mara@example.test',
    locale: 'de-CH',
    action: 'hold',
    recipient: 'owner',
    pageName: 'Mara <Live>',
    stillLocked: false,
    reason: 'Wir prüfen zwei Rückbuchungen.\n\nBitte schick uns die Belege der Käufe.',
    ...overrides,
  });

  it('tells the owner that payouts are held, what that means and why', () => {
    const email = renderEmail(notice());
    expect(email.subject).toBe('Die Auszahlungen deiner Seite «Mara <Live>» sind angehalten');
    expect(email.text).toContain(
      'Aera hat die Auszahlungen deiner Seite «Mara <Live>» angehalten. Solange sie angehalten sind, überweist Aera deinen Anteil nicht auf das Stripe-Konto; er bleibt bei Aera.',
    );
    expect(email.text).toContain('zahlt Stripe weiter im gewählten Rhythmus auf die Bank aus.');
    expect(email.text).toContain(
      'Begründung:\nWir prüfen zwei Rückbuchungen.\n\nBitte schick uns die Belege der Käufe.',
    );
    expect(email.text).toContain('weil Aera über die Auszahlungen deiner Seite entschieden hat.');
    expect(email.html).toContain('Mara &lt;Live&gt;');
    expect(email.html).not.toContain('<Live>');
    expect(email.html).toContain(
      '<p style="margin:0 0 16px">Bitte schick uns die Belege der Käufe.</p>',
    );
    expect(email.headers).toBeUndefined();
  });

  it('tells the guardian who holds the payout account, in their own words', () => {
    const email = renderEmail(notice({ recipient: 'guardian', to: 'eltern@example.test' }));
    expect(email.subject).toBe('Die Auszahlungen der Seite «Mara <Live>» sind angehalten');
    expect(email.text).toContain('überweist Aera den Anteil der Seite nicht auf das Stripe-Konto');
    expect(email.text).toContain('weil das Auszahlungskonto der Seite auf dich lautet.');
    expect(email.text).not.toContain('deine');
  });

  it('tells of a release, and that a lock still keeps the transfers waiting', () => {
    const back = renderEmail(notice({ action: 'release' }));
    expect(back.subject).toBe(
      'Die Auszahlungen deiner Seite «Mara <Live>» sind wieder freigegeben',
    );
    expect(back.text).toContain(
      'Aera hat das Anhalten der Auszahlungen deiner Seite «Mara <Live>» aufgehoben.\n\nWas gewartet hat, überweist Aera beim nächsten Lauf auf das Stripe-Konto.',
    );
    const locked = renderEmail(notice({ action: 'release', stillLocked: true }));
    expect(locked.text).toContain(
      'Weil deine Seite oder dein Konto gesperrt ist, warten die Überweisungen weiter, bis die Sperre aufgehoben ist.',
    );
    expect(locked.text).not.toContain('beim nächsten Lauf');
    const guardian = renderEmail(
      notice({ action: 'release', stillLocked: true, recipient: 'guardian' }),
    );
    expect(guardian.text).toContain(
      'Weil die Seite oder das Konto der Person, der sie gehört, gesperrt ist,',
    );
    // A hold says nothing of a lock: only the release tells whether one remains.
    expect(renderEmail(notice({ stillLocked: true })).text).not.toContain('gesperrt');
  });

  it('names a page without a name plainly', () => {
    const email = renderEmail(notice({ pageName: null }));
    expect(email.subject).toBe('Die Auszahlungen deiner Seite sind angehalten');
    expect(email.text).toContain('Aera hat die Auszahlungen deiner Seite angehalten.');
  });

  it('speaks English', () => {
    const held = renderEmail(notice({ locale: 'en', recipient: 'guardian' }));
    expect(held.subject).toBe('Payouts of the page “Mara <Live>” are on hold');
    expect(held.text).toContain('Aera does not transfer the page’s share to the Stripe account');
    expect(held.text).toContain('Reason:');
    expect(held.text).toContain('because the page’s payout account is in your name.');
    const back = renderEmail(notice({ locale: 'en', action: 'release', stillLocked: true }));
    expect(back.subject).toBe('Payouts of your page “Mara <Live>” are released again');
    expect(back.text).toContain('Because your page or your account is locked, the transfers keep');
  });

  it('is a job only with a reason, an action and a recipient', () => {
    expect(emailJob.safeParse(notice()).success).toBe(true);
    expect(emailJob.safeParse(notice({ reason: '' })).success).toBe(false);
    expect(emailJob.safeParse(notice({ reason: 'x'.repeat(2001) })).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), action: 'lock' }).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), recipient: 'fan' }).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), pageName: '' }).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), stillLocked: undefined }).success).toBe(false);
  });
});

describe('data export e-mail (F-50)', () => {
  type Ready = Extract<EmailJob, { kind: 'data_export_ready' }>;
  const ready = (overrides: Partial<Ready> = {}): Ready => ({
    kind: 'data_export_ready',
    to: 'mara@example.test',
    locale: 'de-CH',
    url: 'https://aera.test/konto/daten',
    // Late evening in Zurich, already the next day in UTC.
    expiresAt: '2026-12-18T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    ...overrides,
  });

  it('says until when the export can be downloaded, in the platform’s time zone', () => {
    const email = renderEmail(ready());
    expect(email.subject).toBe('Deine Daten sind bereit');
    expect(email.text).toContain('Du kannst ihn bis zum 19. Dezember 2026 unter «Daten»');
    expect(email.text).toContain('Export herunterladen: https://aera.test/konto/daten');
    expect(email.html).toContain('href="https://aera.test/konto/daten"');
    expect(email.html).toContain('Ohne Anmeldung kommt niemand an deine Daten.');
    expect(email.headers).toBeUndefined();
    const utc = renderEmail(ready({ timeZone: 'UTC' }));
    expect(utc.text).toContain('bis zum 18. Dezember 2026');
  });

  it('speaks English', () => {
    const email = renderEmail(ready({ locale: 'en' }));
    expect(email.subject).toBe('Your data is ready');
    expect(email.text).toContain('until December 19, 2026 under “Data”');
  });

  it('is a job only with a link and a time', () => {
    expect(emailJob.safeParse(ready()).success).toBe(true);
    expect(emailJob.safeParse(ready({ expiresAt: 'bald' })).success).toBe(false);
    expect(emailJob.safeParse(ready({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse(ready({ timeZone: '' })).success).toBe(false);
  });
});

describe('data export jobs', () => {
  it('name an export, or the sweep', () => {
    expect(dataExportJob.safeParse({ kind: 'build', exportId: randomUUID() }).success).toBe(true);
    expect(dataExportJob.safeParse({ kind: 'sweep' }).success).toBe(true);
    expect(dataExportJob.safeParse({ kind: 'build', exportId: 'x' }).success).toBe(false);
    expect(dataExportJobId('e')).toBe('build_e');
    expect(DATA_EXPORT_JOB_OPTIONS.attempts).toBeGreaterThan(1);
  });
});

describe('payments jobs (section 18)', () => {
  it('name an event, a transfer, or a run over all of them', () => {
    const ids = { creatorId: randomUUID(), transferId: randomUUID() };
    expect(paymentsJob.safeParse({ kind: 'event', eventId: 'evt_test_61Sa' }).success).toBe(true);
    expect(paymentsJob.safeParse({ kind: 'transfer', ...ids }).success).toBe(true);
    for (const kind of ['transfers', 'reconcile', 'sweep']) {
      expect(paymentsJob.safeParse({ kind }).success).toBe(true);
    }
    // An id from outside never reaches Redis keys or logs unchecked.
    expect(paymentsJob.safeParse({ kind: 'event', eventId: 'evt/../x' }).success).toBe(false);
    expect(paymentsJob.safeParse({ kind: 'transfer', ...ids, transferId: 'x' }).success).toBe(
      false,
    );
  });

  it('name a refund to send and a share to take back (section 22)', () => {
    const creatorId = randomUUID();
    expect(paymentsJob.safeParse({ kind: 'reversals' }).success).toBe(true);
    expect(
      paymentsJob.safeParse({ kind: 'refund', creatorId, refundId: randomUUID() }).success,
    ).toBe(true);
    expect(
      paymentsJob.safeParse({ kind: 'transfer_reversal', creatorId, recoveryId: randomUUID() })
        .success,
    ).toBe(true);
    expect(paymentsJob.safeParse({ kind: 'refund', creatorId, refundId: 'r' }).success).toBe(false);
    expect(
      paymentsJob.safeParse({ kind: 'transfer_reversal', creatorId: 'c', recoveryId: randomUUID() })
        .success,
    ).toBe(false);
    expect(paymentsRefundJobId('r')).toBe('refund_r');
    expect(paymentsReversalJobId('s')).toBe('transfer_reversal_s');
  });

  it('take a page that runs out a step on, one job per closure (section 20a)', () => {
    const creatorId = randomUUID();
    const closureId = randomUUID();
    expect(paymentsJob.safeParse({ kind: 'closures' }).success).toBe(true);
    expect(paymentsJob.safeParse({ kind: 'closure', creatorId, closureId }).success).toBe(true);
    expect(paymentsJob.safeParse({ kind: 'closure', creatorId, closureId: 'x' }).success).toBe(
      false,
    );
    expect(paymentsClosureJobId(closureId)).toBe(`closure_${closureId}`);
  });

  it('are one per event and one per transfer', () => {
    expect(paymentsEventJobId('evt_1')).toBe('event_evt_1');
    expect(paymentsTransferJobId('t')).toBe('transfer_t');
    // A transfer job is removed when it gives up, so the next run queues it again.
    expect(PAYMENTS_TRANSFER_JOB_OPTIONS.removeOnFail).toBe(true);
  });
});

describe('post mailing jobs', () => {
  it('name a creator and a mailing, or the sweep', () => {
    const ids = { creatorId: randomUUID(), mailingId: randomUUID() };
    expect(postMailJob.safeParse({ kind: 'send', ...ids }).success).toBe(true);
    expect(postMailJob.safeParse({ kind: 'sweep' }).success).toBe(true);
    expect(postMailJob.safeParse({ kind: 'send', ...ids, creatorId: 'a' }).success).toBe(false);
  });

  it('name a creator and a broadcast, one job each (F-93)', () => {
    const ids = { creatorId: randomUUID(), broadcastId: randomUUID() };
    expect(postMailJob.safeParse({ kind: 'broadcast', ...ids }).success).toBe(true);
    expect(postMailJob.safeParse({ kind: 'broadcast', ...ids, broadcastId: 'a' }).success).toBe(
      false,
    );
    expect(broadcastJobId(ids.broadcastId)).toBe(`broadcast_${ids.broadcastId}`);
  });

  it('are one per mailing and time', () => {
    const at = new Date('2026-12-11T10:00:00Z');
    expect(postMailJobId('m', at)).toBe(postMailJobId('m', new Date(at)));
    expect(postMailJobId('m', at)).not.toBe(postMailJobId('m', new Date(at.getTime() + 1)));
  });
});

describe('unsubscribe link', () => {
  const key = Buffer.alloc(32, 7);
  const target = {
    userId: '0193a4b2-7c11-7d2e-9f00-1a2b3c4d5e6f',
    creatorId: '0193a4b2-7c11-7d2e-9f00-aabbccddeeff',
    kind: 'new_post' as const,
  };

  it('names the fan, the creator and the kind, signed', () => {
    const token = signUnsubscribe(key, target);
    expect(token).toMatch(/^[A-Za-z0-9_.-]+$/);
    expect(token.length).toBeLessThan(110);
    expect(verifyUnsubscribe(key, token)).toEqual(target);
    expect(signUnsubscribe(key, { ...target, userId: target.userId.toUpperCase() })).toBe(token);
  });

  it('is refused when changed, made with another key or malformed', () => {
    const token = signUnsubscribe(key, target);
    const [user, creator, kind, mac] = token.split('.');
    const other = signUnsubscribe(key, { ...target, userId: target.creatorId });
    const otherUser = other.split('.')[0];
    expect(verifyUnsubscribe(Buffer.alloc(32, 8), token)).toBeNull();
    expect(verifyUnsubscribe(key, [otherUser, creator, kind, mac].join('.'))).toBeNull();
    expect(verifyUnsubscribe(key, [user, creator, 'other', mac].join('.'))).toBeNull();
    expect(verifyUnsubscribe(key, [user, creator, kind, `${mac}A`].join('.'))).toBeNull();
    expect(verifyUnsubscribe(key, [user, creator, kind, mac?.slice(1)].join('.'))).toBeNull();
    expect(verifyUnsubscribe(key, [user, 'kurz', kind, mac].join('.'))).toBeNull();
    expect(verifyUnsubscribe(key, `${token}.mehr`)).toBeNull();
    expect(verifyUnsubscribe(key, '')).toBeNull();
    // 22 characters of base64url hold 132 bits; only the spelling of 128 counts.
    const loose = `${user?.slice(0, 21)}${user?.at(21) === 'A' ? 'B' : 'A'}`;
    expect(verifyUnsubscribe(key, [loose, creator, kind, mac].join('.'))).toBeNull();
    expect(() => signUnsubscribe(key, { ...target, userId: 'jemand' })).toThrow(RangeError);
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

  it('sends the header lines for leaving with one click', async () => {
    const to = `probe-${randomUUID()}@example.test`;
    const mailer = createMailer({
      host: process.env.SMTP_HOST ?? '127.0.0.1',
      port: Number(process.env.SMTP_PORT ?? 1025),
      from: process.env.MAIL_FROM ?? 'Aera <hallo@aera.localhost>',
      requireTls: false,
    });
    const unsubscribeUrl = 'http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc';
    try {
      await mailer.send(
        to,
        renderEmail({
          kind: 'new_post',
          to,
          locale: 'de-CH',
          pageName: 'Mara',
          title: 'Neue Demo',
          text: 'Heute im Studio.',
          whole: true,
          postUrl: 'http://mara.aera.localhost:3000/',
          unsubscribeUrl,
        }),
      );
    } finally {
      mailer.close();
    }
    const found = (await (
      await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    ).json()) as { messages: { ID: string }[] };
    const id = found.messages[0]?.ID ?? '';
    const headers = (await (
      await fetch(`${mailpit}/api/v1/message/${id}/headers`)
    ).json()) as Record<string, string[]>;
    expect(headers['List-Unsubscribe']).toEqual([`<${unsubscribeUrl}>`]);
    expect(headers['List-Unsubscribe-Post']).toEqual(['List-Unsubscribe=One-Click']);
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

describe('purchase receipt e-mail (section 19, F-57)', () => {
  type Receipt = Extract<EmailJob, { kind: 'purchase_receipt' }>;
  const receipt = (overrides: Partial<Receipt> = {}): Receipt => ({
    kind: 'purchase_receipt',
    to: 'fan@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    item: { kind: 'product', name: 'Sample-Paket Vol. 1' },
    amount: 'CHF 15.00',
    receiptNumber: '2026-000042',
    // Late evening in Zurich, already the next day in UTC.
    paidAt: '2026-12-12T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/bibliothek',
    ...overrides,
  });

  it('names what was bought, the amount, the number and the day in Zurich', () => {
    const email = renderEmail(receipt());
    expect(email.subject).toBe('Dein Kauf bei Mara Lindqvist');
    expect(email.text).toContain(
      'Danke! Du hast «Sample-Paket Vol. 1» von Mara Lindqvist gekauft.',
    );
    expect(email.text).toContain('Betrag: CHF 15.00');
    expect(email.text).toContain('Belegnummer: 2026-000042');
    expect(email.text).toContain('Bezahlt am 13. Dezember 2026 um 00:30');
    expect(email.text).toContain('Zur Bibliothek: https://aera.test/bibliothek');
    expect(email.html).toContain('href="https://aera.test/bibliothek"');
    expect(email.html).toContain('Betrag: CHF 15.00<br>Belegnummer: 2026-000042');
    expect(email.headers).toBeUndefined();
  });

  it('opens a bought post and thanks for a tip', () => {
    const post = renderEmail(receipt({ item: { kind: 'post', title: 'Die Spuren im Detail' } }));
    expect(post.text).toContain('Der Beitrag ist jetzt für dich offen.');
    const tip = renderEmail(receipt({ item: { kind: 'tip' } }));
    expect(tip.subject).toBe('Dein Trinkgeld für Mara Lindqvist');
    expect(tip.text).toContain('Danke für dein Trinkgeld an Mara Lindqvist!');
  });

  it('confirms a paid message and an unlocked attachment, and leads to the inbox (section 24)', () => {
    const inbox = 'https://aera.test/konto/postfach';
    const message = renderEmail(receipt({ item: { kind: 'message' }, url: inbox }));
    expect(message.subject).toBe('Deine Nachricht an Mara Lindqvist');
    expect(message.text).toContain(
      'Danke! Deine Nachricht an Mara Lindqvist ist bezahlt und angekommen. Antwortet Mara Lindqvist nicht innert der Frist, bekommst du den ganzen Betrag automatisch zurück.',
    );
    expect(message.text).toContain(`Zum Postfach: ${inbox}`);
    expect(message.text).toContain(
      'Die Antwort findest du in deinem Postfach, den Beleg in deiner Bibliothek.',
    );
    expect(message.html).toContain('>Zum Postfach</a>');

    const attachment = renderEmail(receipt({ item: { kind: 'attachment' }, url: inbox }));
    expect(attachment.subject).toBe('Dein Anhang von Mara Lindqvist');
    expect(attachment.text).toContain(
      'Danke! Du hast einen Anhang von Mara Lindqvist freigeschaltet.',
    );
    expect(attachment.text).toContain('Den Anhang findest du in deinem Postfach');

    const english = renderEmail(receipt({ locale: 'en', item: { kind: 'message' }, url: inbox }));
    expect(english.subject).toBe('Your message to Mara Lindqvist');
    expect(english.text).toContain(`Go to your inbox: ${inbox}`);
    expect(english.text).toContain('you get the whole amount back automatically.');
  });

  it('keeps markup of a title out of the HTML', () => {
    const email = renderEmail(receipt({ item: { kind: 'post', title: '<b>Fett</b> & «so»' } }));
    expect(email.html).toContain('&lt;b&gt;Fett&lt;/b&gt; &amp; «so»');
    expect(email.html).not.toContain('<b>Fett</b>');
  });

  it('speaks English', () => {
    const email = renderEmail(receipt({ locale: 'en', amount: 'CHF 15.00' }));
    expect(email.subject).toBe('Your purchase from Mara Lindqvist');
    expect(email.text).toContain(
      'Thank you! You bought “Sample-Paket Vol. 1” from Mara Lindqvist.',
    );
    expect(email.text).toContain('Paid on December 13, 2026');
    expect(renderEmail(receipt({ locale: 'en', item: { kind: 'tip' } })).subject).toBe(
      'Your tip for Mara Lindqvist',
    );
  });

  it('is a job only with a receipt number and a time', () => {
    expect(emailJob.safeParse(receipt()).success).toBe(true);
    expect(emailJob.safeParse(receipt({ receiptNumber: '42' })).success).toBe(false);
    expect(emailJob.safeParse(receipt({ paidAt: 'gestern' })).success).toBe(false);
  });
});

describe('membership e-mails (section 20, F-64)', () => {
  type Notice = Extract<EmailJob, { kind: 'membership_notice' }>;
  const notice = (overrides: Partial<Notice> = {}): Notice => ({
    kind: 'membership_notice',
    to: 'fan@example.test',
    locale: 'de-CH',
    event: 'joined',
    pageName: 'Mara Lindqvist',
    tierName: 'Unterstützer',
    amount: 'CHF 5.00',
    interval: 'month',
    // Late evening in Zurich, already the next day in UTC.
    date: '2027-01-12T23:30:00.000Z',
    from: null,
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/konto/mitgliedschaften',
    alsoMember: false,
    trial: false,
    ...overrides,
  });

  it('tells of a trial when joining and reminds of its end (F-92, point 3)', () => {
    const joined = renderEmail(notice({ trial: true }));
    expect(joined.subject).toBe('Willkommen bei Mara Lindqvist');
    expect(joined.text).toContain('Deine Probezeit läuft bis 13. Januar 2027.');
    expect(joined.text).toContain(
      'Erste Zahlung am 13. Januar 2027: CHF 5.00 im Monat. Kündigst du vorher, bezahlst du nichts.',
    );
    expect(joined.text).not.toContain('Nächste Zahlung');
    expect(renderEmail(notice()).text).not.toContain('Probezeit');
    // Only the e-mail about joining tells of a trial.
    expect(renderEmail(notice({ event: 'changed', trial: true })).text).not.toContain('Probezeit');
    const ending = renderEmail(notice({ event: 'trial_ending' }));
    expect(ending.subject).toBe('Deine Probezeit bei Mara Lindqvist endet bald');
    expect(ending.text).toContain(
      'Deine Probezeit bei Mara Lindqvist in der Stufe «Unterstützer» endet am 13. Januar 2027.',
    );
    expect(ending.text).toContain(
      'Am 13. Januar 2027 bezahlst du CHF 5.00 im Monat. Willst du nicht weitermachen, kündige vorher.',
    );
    expect(ending.html).toContain('href="https://aera.test/konto/mitgliedschaften"');
    const english = renderEmail(notice({ event: 'trial_ending', locale: 'en' }));
    expect(english.subject).toBe('Your trial with Mara Lindqvist ends soon');
    expect(english.text).toContain('On January 13, 2027 you pay CHF 5.00 a month.');
    expect(renderEmail(notice({ trial: true, locale: 'en' })).text).toContain(
      'Your trial runs until January 13, 2027.',
    );
  });

  it('tells of a month the creator gave and the moved payment (F-92, point 4)', () => {
    const gift = renderEmail(notice({ event: 'gift', date: '2027-02-13T12:00:00.000Z' }));
    expect(gift.subject).toBe('Mara Lindqvist schenkt dir einen Monat');
    expect(gift.text).toContain(
      'Mara Lindqvist schenkt dir einen Monat deiner Mitgliedschaft in der Stufe «Unterstützer». Alles bleibt für dich offen, und deine nächste Zahlung verschiebt sich auf den 13. Februar 2027.',
    );
    expect(gift.text).toContain('Nächste Zahlung am 13. Februar 2027: CHF 5.00 im Monat');
    expect(gift.html).toContain('href="https://aera.test/konto/mitgliedschaften"');
    const english = renderEmail(
      notice({ event: 'gift', date: '2027-02-13T12:00:00.000Z', locale: 'en' }),
    );
    expect(english.subject).toBe('Mara Lindqvist gives you a month');
    expect(english.text).toContain('your next payment moves to February 13, 2027.');
    expect(english.text).toContain('Next payment on February 13, 2027: CHF 5.00 a month');
  });

  it('welcomes a new member with the next payment', () => {
    const email = renderEmail(notice());
    expect(email.subject).toBe('Willkommen bei Mara Lindqvist');
    expect(email.text).toContain(
      'Danke! Du bist jetzt Mitglied von Mara Lindqvist in der Stufe «Unterstützer».',
    );
    expect(email.text).toContain('Nächste Zahlung am 13. Januar 2027: CHF 5.00 im Monat');
    expect(email.text).toContain(
      'Mitgliedschaft verwalten: https://aera.test/konto/mitgliedschaften',
    );
    expect(email.html).toContain('href="https://aera.test/konto/mitgliedschaften"');
    expect(email.html).toContain('Unterstützer, CHF 5.00 im Monat');
    expect(email.headers).toBeUndefined();
  });

  it('warns of a second membership at the page when the account has one (F-65)', () => {
    const warning =
      'Dein Konto hat bei Mara Lindqvist schon eine andere Mitgliedschaft. Beide werden belastet.';
    expect(renderEmail(notice()).text).not.toContain(warning);
    const email = renderEmail(notice({ alsoMember: true }));
    expect(email.text).toContain(warning);
    expect(email.text).toContain(
      'kündige eine der beiden unter «Mitgliedschaften» in deinem Konto.',
    );
    expect(email.html).toContain('Beide werden belastet.');
    const english = renderEmail(notice({ alsoMember: true, locale: 'en' }));
    expect(english.text).toContain(
      'Your account already has another membership with Mara Lindqvist. Both will be charged.',
    );
    // Only the e-mail about joining warns.
    expect(renderEmail(notice({ alsoMember: true, event: 'changed' })).text).not.toContain(
      'Beide werden belastet.',
    );
  });

  it('reads an older job without the warning as none (F-65)', () => {
    const older: Record<string, unknown> = { ...notice() };
    delete older.alsoMember;
    expect(membershipNoticeMail.parse(older).alsoMember).toBe(false);
  });

  it('names the new tier, the pause and the end of a cancelled membership', () => {
    const changed = renderEmail(notice({ event: 'changed', tierName: 'Gold', interval: 'year' }));
    expect(changed.subject).toBe('Deine Mitgliedschaft bei Mara Lindqvist ändert sich');
    expect(changed.text).toContain('wechselt in die Stufe «Gold».');
    expect(changed.text).toContain('Ab 13. Januar 2027: CHF 5.00 im Jahr');
    const paused = renderEmail(notice({ event: 'paused', from: '2026-12-12T09:00:00.000Z' }));
    expect(paused.subject).toBe('Deine Mitgliedschaft bei Mara Lindqvist pausiert');
    expect(paused.text).toContain(
      'pausiert vom 12. Dezember 2026 bis 13. Januar 2027. In dieser Zeit bezahlst du nichts.',
    );
    const canceled = renderEmail(notice({ event: 'canceled' }));
    expect(canceled.subject).toBe('Deine Mitgliedschaft bei Mara Lindqvist ist gekündigt');
    expect(canceled.text).toContain(
      'Bis 13. Januar 2027 bleibt alles für dich offen. Bis dahin kannst du die Kündigung zurücknehmen.',
    );
  });

  it('keeps markup of a name out of the HTML', () => {
    const email = renderEmail(notice({ tierName: '<i>Gold</i>' }));
    expect(email.html).toContain('&lt;i&gt;Gold&lt;/i&gt;');
    expect(email.html).not.toContain('<i>Gold</i>');
  });

  it('speaks English', () => {
    const email = renderEmail(notice({ locale: 'en' }));
    expect(email.subject).toBe('Welcome to Mara Lindqvist');
    expect(email.text).toContain('Next payment on January 13, 2027: CHF 5.00 a month');
    expect(renderEmail(notice({ locale: 'en', event: 'canceled' })).subject).toBe(
      'Your membership with Mara Lindqvist is cancelled',
    );
  });

  it('is a job only with a known event and real dates', () => {
    expect(emailJob.safeParse(notice()).success).toBe(true);
    expect(emailJob.safeParse(notice({ date: 'bald' })).success).toBe(false);
    expect(emailJob.safeParse({ ...notice(), event: 'renewed' as Notice['event'] }).success).toBe(
      false,
    );
  });
});

describe('payment recovery e-mails (section 21, F-66)', () => {
  type Recovery = Extract<EmailJob, { kind: 'payment_recovery' }>;
  const recovery = (overrides: Partial<Recovery> = {}): Recovery => ({
    kind: 'payment_recovery',
    to: 'fan@example.test',
    locale: 'de-CH',
    event: 'failed',
    pageName: 'Mara Lindqvist',
    tierName: 'Unterstützer',
    amount: 'CHF 5.00',
    // Late evening in Zurich, already the next day in UTC.
    deadline: '2026-12-19T23:30:00.000Z',
    daysLeft: 7,
    keepsAccess: true,
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/zahlung#token=abc',
    ...overrides,
  });

  it('says the payment failed, until when to update it, and that access stays', () => {
    const email = renderEmail(recovery());
    expect(email.subject).toBe('Deine Zahlung an Mara Lindqvist ist fehlgeschlagen');
    expect(email.text).toContain(
      'Wir konnten CHF 5.00 für deine Mitgliedschaft bei Mara Lindqvist in der Stufe «Unterstützer» nicht abbuchen. Wir versuchen es in den nächsten Tagen erneut.',
    );
    expect(email.text).toContain(
      'Damit deine Mitgliedschaft weiterläuft, aktualisiere deine Zahlungsart bis 20. Dezember 2026. Sonst endet die Mitgliedschaft. Bis dahin bleibt alles für dich offen.',
    );
    expect(email.text).toContain('Zahlungsart aktualisieren: https://aera.test/zahlung#token=abc');
    expect(email.text).toContain('Der Link gilt, bis die Zahlung erledigt ist.');
    expect(email.html).toContain('href="https://aera.test/zahlung#token=abc"');
    expect(email.html).toContain('Unterstützer, CHF 5.00');
  });

  it('promises no access when the member has none during the recovery', () => {
    const email = renderEmail(recovery({ keepsAccess: false }));
    expect(email.text).not.toContain('Bis dahin bleibt alles für dich offen.');
  });

  it('reminds with the days left, and tells of the end', () => {
    const reminder = renderEmail(recovery({ event: 'reminder', daysLeft: 2 }));
    expect(reminder.subject).toBe(
      'Noch 2 Tage: Deine Mitgliedschaft bei Mara Lindqvist endet am 20. Dezember 2026',
    );
    expect(reminder.text).toContain('ist noch offen.');
    expect(renderEmail(recovery({ event: 'reminder', daysLeft: 1 })).subject).toMatch(
      /^Noch 1 Tag: /,
    );
    const ended = renderEmail(
      recovery({ event: 'ended', url: 'https://mara.aera.test/', keepsAccess: true }),
    );
    expect(ended.subject).toBe('Deine Mitgliedschaft bei Mara Lindqvist ist beendet');
    expect(ended.text).toContain('Deshalb ist die Mitgliedschaft beendet.');
    expect(ended.text).toContain('Du kannst jederzeit wieder Mitglied werden.');
    expect(ended.text).toContain('Seite öffnen: https://mara.aera.test/');
    expect(ended.text).not.toContain('Bis dahin bleibt alles');
    expect(ended.text).not.toContain('Der Link gilt');
  });

  it('keeps markup of a name out of the HTML and speaks English', () => {
    expect(renderEmail(recovery({ pageName: '<b>Mara</b>' })).html).toContain(
      '&lt;b&gt;Mara&lt;/b&gt;',
    );
    const email = renderEmail(recovery({ locale: 'en', event: 'reminder', daysLeft: 1 }));
    expect(email.subject).toBe(
      '1 day left: your membership with Mara Lindqvist ends on December 20, 2026',
    );
    expect(email.text).toContain('Update payment method: https://aera.test/zahlung#token=abc');
  });

  it('is a job only with a known event, a date and whole days', () => {
    expect(emailJob.safeParse(recovery()).success).toBe(true);
    expect(emailJob.safeParse(recovery({ deadline: 'bald' })).success).toBe(false);
    expect(emailJob.safeParse(recovery({ daysLeft: 0 })).success).toBe(false);
    expect(emailJob.safeParse({ ...recovery(), event: 'paid' as Recovery['event'] }).success).toBe(
      false,
    );
  });
});

describe('refund e-mail (section 22, F-67 point 8)', () => {
  type Refund = Extract<EmailJob, { kind: 'refund_notice' }>;
  const refund = (overrides: Partial<Refund> = {}): Refund => ({
    kind: 'refund_notice',
    to: 'fan@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    item: { kind: 'post', title: 'Skizzenbuch März' },
    amount: 'CHF 15.00',
    full: true,
    ends: 'purchase',
    creditNoteNumber: '2026-000042',
    receiptNumber: '2026-000017',
    // Late evening in Zurich, already the next day in UTC.
    refundedAt: '2026-12-19T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/bibliothek',
    ...overrides,
  });

  it('names what was refunded, that it was all, what ended, and both numbers', () => {
    const email = renderEmail(refund());
    expect(email.subject).toBe('Deine Erstattung von Mara Lindqvist');
    expect(email.text).toContain(
      'Wir haben dir CHF 15.00 für «Skizzenbuch März» von Mara Lindqvist erstattet. Damit ist die ganze Zahlung erstattet. Der Kauf ist deshalb nicht mehr für dich offen.',
    );
    expect(email.text).toContain('Das Geld geht auf die Zahlungsart zurück');
    expect(email.text).toContain('Betrag: CHF 15.00');
    expect(email.text).toContain('Gutschrift-Nummer: 2026-000042');
    expect(email.text).toContain('Zum Beleg: 2026-000017');
    expect(email.text).toContain('Erstattet am 20. Dezember 2026');
    expect(email.text).toContain('Zur Bibliothek: https://aera.test/bibliothek');
    expect(email.text).toContain('Die Gutschrift findest du dort als PDF.');
    expect(email.html).toContain('href="https://aera.test/bibliothek"');
    expect(email.html).toContain('CHF 15.00, Gutschrift 2026-000042');
  });

  it('tells of a part, a tip and an ended membership, and leaves out a missing receipt', () => {
    const part = renderEmail(refund({ full: false, ends: null, amount: 'CHF 5.00' }));
    expect(part.text).toContain('erstattet. Damit ist ein Teil der Zahlung erstattet.\n');
    expect(part.text).not.toContain('nicht mehr für dich offen');

    const tip = renderEmail(refund({ item: { kind: 'tip' }, ends: null, receiptNumber: null }));
    expect(tip.text).toContain(
      'Wir haben dir CHF 15.00 für dein Trinkgeld an Mara Lindqvist erstattet.',
    );
    expect(tip.text).not.toContain('Zum Beleg');

    const member = renderEmail(
      refund({
        item: { kind: 'membership', tierName: 'Unterstützer' },
        ends: 'membership',
        url: 'https://aera.test/konto/mitgliedschaften',
      }),
    );
    expect(member.text).toContain(
      'Wir haben dir CHF 15.00 für deine Mitgliedschaft bei Mara Lindqvist in der Stufe «Unterstützer» erstattet. Damit ist die ganze Zahlung erstattet. Deine Mitgliedschaft ist deshalb beendet, und es wird nichts mehr abgebucht.',
    );
    expect(member.text).toContain(
      'Zu deinen Mitgliedschaften: https://aera.test/konto/mitgliedschaften',
    );

    const product = renderEmail(refund({ item: { kind: 'product', name: 'Preset-Paket' } }));
    expect(product.text).toContain('für «Preset-Paket» von Mara Lindqvist erstattet.');
  });

  it('names a paid message and an attachment (section 24)', () => {
    const message = renderEmail(refund({ item: { kind: 'message' }, ends: null }));
    expect(message.text).toContain(
      'Wir haben dir CHF 15.00 für deine Nachricht an Mara Lindqvist erstattet. Damit ist die ganze Zahlung erstattet.\n',
    );
    const attachment = renderEmail(refund({ item: { kind: 'attachment' } }));
    expect(attachment.text).toContain(
      'Wir haben dir CHF 15.00 für einen Anhang von Mara Lindqvist erstattet. Damit ist die ganze Zahlung erstattet. Der Kauf ist deshalb nicht mehr für dich offen.',
    );
    const english = renderEmail(refund({ locale: 'en', item: { kind: 'message' }, ends: null }));
    expect(english.text).toContain('We’ve refunded CHF 15.00 for your message to Mara Lindqvist.');
  });

  it('keeps markup of a title out of the HTML and speaks English', () => {
    const email = renderEmail(refund({ item: { kind: 'post', title: '<b>Neu</b>' } }));
    expect(email.html).toContain('&lt;b&gt;Neu&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Neu</b>');

    const english = renderEmail(refund({ locale: 'en', full: false, ends: null }));
    expect(english.subject).toBe('Your refund from Mara Lindqvist');
    expect(english.text).toContain(
      'We’ve refunded CHF 15.00 for “Skizzenbuch März” from Mara Lindqvist. That refunds part of the payment.',
    );
    expect(english.text).toContain('Credit note number: 2026-000042');
    expect(english.text).toContain('Refunded on December 20, 2026');
  });

  it('is a job only with numbers in the form of a receipt and a time', () => {
    expect(emailJob.safeParse(refund()).success).toBe(true);
    expect(emailJob.safeParse(refund({ creditNoteNumber: '42' })).success).toBe(false);
    expect(emailJob.safeParse(refund({ receiptNumber: 'B-1' })).success).toBe(false);
    expect(emailJob.safeParse(refund({ refundedAt: 'gestern' })).success).toBe(false);
    expect(
      emailJob.safeParse({ ...refund(), ends: 'tip' as unknown as Refund['ends'] }).success,
    ).toBe(false);
  });
});

describe('dispute e-mail to the creator (section 22, F-67 point 8)', () => {
  type Dispute = Extract<EmailJob, { kind: 'dispute_notice' }>;
  const dispute = (overrides: Partial<Dispute> = {}): Dispute => ({
    kind: 'dispute_notice',
    to: 'mara@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    item: { kind: 'product', name: 'Preset-Paket' },
    amount: 'CHF 20.00',
    share: 'CHF 15.70',
    fee: null,
    paidAt: '2026-11-30T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/studio/einnahmen',
    ...overrides,
  });

  it('says what was paid and when, the share taken, and that Aera can contest it', () => {
    const email = renderEmail(dispute());
    expect(email.subject).toBe('Eine Zahlung an Mara Lindqvist wurde zurückgebucht');
    expect(email.text).toContain(
      'Eine Zahlung über CHF 20.00 an Mara Lindqvist wurde von der Bank der zahlenden Person zurückgebucht. Sie war für «Preset-Paket» und wurde am 1. Dezember 2026 bezahlt.',
    );
    expect(email.text).toContain(
      'Dein Anteil von CHF 15.70 wird dir deshalb abgezogen. Der Kauf ist für die Person gesperrt.',
    );
    expect(email.text).not.toContain('Gebühr');
    expect(email.text).toContain('Gewinnt Aera, bekommst du deinen Anteil zurück.');
    expect(email.text).toContain('Einnahmen ansehen: https://aera.test/studio/einnahmen');
    expect(email.html).toContain('CHF 15.70 von deinem Anteil');
  });

  it('adds the fee the creator bears, ends a membership and says nothing of access for a tip', () => {
    const member = renderEmail(
      dispute({ item: { kind: 'membership', tierName: 'Unterstützer' }, fee: 'CHF 15.00' }),
    );
    expect(member.text).toContain('Sie war für die Mitgliedschaft in der Stufe «Unterstützer»');
    expect(member.text).toContain(
      'Dein Anteil von CHF 15.70 wird dir deshalb abgezogen. Dazu kommt die Gebühr der Rückbuchung von CHF 15.00. Die Mitgliedschaft ist beendet.',
    );
    const tip = renderEmail(dispute({ item: { kind: 'tip' } }));
    expect(tip.text).toContain('Sie war ein Trinkgeld und');
    expect(tip.text).toContain('Dein Anteil von CHF 15.70 wird dir deshalb abgezogen.\n');
    const post = renderEmail(dispute({ item: { kind: 'post', title: 'Skizzenbuch' } }));
    expect(post.text).toContain('Sie war für «Skizzenbuch»');
  });

  it('names a paid message without an end of access, and an attachment with it (section 24)', () => {
    const message = renderEmail(dispute({ item: { kind: 'message' } }));
    expect(message.text).toContain('Sie war für eine bezahlte Nachricht und');
    expect(message.text).toContain('Dein Anteil von CHF 15.70 wird dir deshalb abgezogen.\n');
    const attachment = renderEmail(dispute({ item: { kind: 'attachment' } }));
    expect(attachment.text).toContain('Sie war für einen Anhang und');
    expect(attachment.text).toContain('Der Kauf ist für die Person gesperrt.');
    expect(renderEmail(dispute({ locale: 'en', item: { kind: 'message' } })).text).toContain(
      'It was for a paid message and',
    );
  });

  it('keeps markup of a name out of the HTML and speaks English', () => {
    const email = renderEmail(dispute({ pageName: 'Mara <i>L</i>' }));
    expect(email.html).toContain('Mara &lt;i&gt;L&lt;/i&gt;');
    const english = renderEmail(dispute({ locale: 'en', fee: 'CHF 15.00' }));
    expect(english.subject).toBe('A payment to Mara Lindqvist was charged back');
    expect(english.text).toContain(
      'Your share of CHF 15.70 is therefore deducted. On top of that comes the chargeback fee of CHF 15.00. The purchase is locked for that person.',
    );
    expect(english.text).toContain('and was paid on December 1, 2026.');
  });

  it('is a job only with a share and a time', () => {
    expect(emailJob.safeParse(dispute()).success).toBe(true);
    expect(emailJob.safeParse(dispute({ share: '' })).success).toBe(false);
    expect(emailJob.safeParse(dispute({ paidAt: 'neulich' })).success).toBe(false);
  });
});

describe('statement e-mail to the creator (section 23, F-71 point 5)', () => {
  type Statement = Extract<EmailJob, { kind: 'statement_ready' }>;
  const statement = (overrides: Partial<Statement> = {}): Statement => ({
    kind: 'statement_ready',
    to: 'mara@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    month: '2026-11',
    url: 'https://aera.test/studio/einnahmen',
    ...overrides,
  });

  it('names the month and the page, and leads to the income without figures', () => {
    const email = renderEmail(statement());
    expect(email.subject).toBe('Deine Abrechnung für November 2026 ist bereit');
    expect(email.text).toContain('Die Abrechnung von Mara Lindqvist für November 2026 ist bereit.');
    expect(email.text).toContain('im Studio unter «Einnahmen» als PDF');
    expect(email.text).toContain('Abrechnung ansehen: https://aera.test/studio/einnahmen');
    expect(email.text).toContain('lässt sich nicht abbestellen');
    expect(email.text).not.toMatch(/CHF|EUR|USD/);
    expect(email.html).toContain('href="https://aera.test/studio/einnahmen"');
  });

  it('speaks English, keeps markup out and takes January of the next year', () => {
    const english = renderEmail(statement({ locale: 'en', month: '2027-01' }));
    expect(english.subject).toBe('Your statement for January 2027 is ready');
    expect(english.text).toContain('You find it as a PDF in the studio under “Income”.');
    const marked = renderEmail(statement({ pageName: 'Mara <b>L</b>' }));
    expect(marked.html).toContain('Mara &lt;b&gt;L&lt;/b&gt;');
  });

  it('is a job only with a month as YYYY-MM', () => {
    expect(emailJob.safeParse(statement()).success).toBe(true);
    expect(emailJob.safeParse(statement({ month: '2026-13' })).success).toBe(false);
    expect(emailJob.safeParse(statement({ month: 'November' })).success).toBe(false);
    expect(emailJob.safeParse(statement({ url: 'javascript:alert(1)' })).success).toBe(false);
  });
});

describe('inbox e-mails (section 24, F-73 point 9)', () => {
  type Paid = Extract<EmailJob, { kind: 'inbox_paid' }>;
  type Free = Extract<EmailJob, { kind: 'inbox_free' }>;
  type Answer = Extract<EmailJob, { kind: 'inbox_answer' }>;
  const unsubscribeUrl = 'https://aera.test/v1/notifications/unsubscribe?t=abc';
  const paid = (overrides: Partial<Paid> = {}): Paid => ({
    kind: 'inbox_paid',
    to: 'mara@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    reminder: false,
    amount: 'CHF 5.00',
    deadlineAt: '2026-12-15T13:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/studio/community',
    unsubscribeUrl,
    ...overrides,
  });
  const free = (overrides: Partial<Free> = {}): Free => ({
    kind: 'inbox_free',
    to: 'mara@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    url: 'https://aera.test/studio/community',
    unsubscribeUrl,
    ...overrides,
  });
  const answer = (overrides: Partial<Answer> = {}): Answer => ({
    kind: 'inbox_answer',
    to: 'lea@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    url: 'https://aera.test/konto/postfach',
    unsubscribeUrl,
    ...overrides,
  });
  const headers = {
    'List-Unsubscribe': `<${unsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };

  it('tells the owner of a paid message, the amount and the deadline in Zurich', () => {
    const email = renderEmail(paid());
    expect(email.subject).toBe('Neue bezahlte Nachricht an Mara Lindqvist');
    expect(email.text).toContain(
      'Ein Fan hat Mara Lindqvist eine Nachricht geschrieben und CHF 5.00 bezahlt.',
    );
    expect(email.text).toContain('Antworte bis 15. Dezember 2026 um 14:30.');
    expect(email.text).toContain('ohne Antwort erstattet Aera dem Fan den vollen Betrag.');
    expect(email.text).toContain('Postfach öffnen: https://aera.test/studio/community');
    expect(email.text).toContain(`Keine E-Mails mehr zu bezahlten Nachrichten: ${unsubscribeUrl}`);
    expect(email.html).toContain('href="https://aera.test/studio/community"');
    expect(email.html).toContain(`href="${unsubscribeUrl}"`);
    expect(email.headers).toEqual(headers);
  });

  it('reminds of an open paid message before its deadline', () => {
    const email = renderEmail(paid({ reminder: true }));
    expect(email.subject).toBe('Noch offen: bezahlte Nachricht an Mara Lindqvist');
    expect(email.text).toContain(
      'Eine bezahlte Nachricht an Mara Lindqvist (CHF 5.00) wartet noch auf deine Antwort. Die Frist endet am 15. Dezember 2026 um 14:30.',
    );
    expect(email.text).not.toContain('bezahlt. Antworte');
  });

  it('tells the owner of free messages, and a fan of an answer, without any text of a message', () => {
    const notice = renderEmail(free());
    expect(notice.subject).toBe('Neue Nachricht an Mara Lindqvist');
    expect(notice.text).toContain('Ein Fan hat Mara Lindqvist geschrieben.');
    expect(notice.text).toContain(
      `Keine E-Mails mehr zu kostenlosen Nachrichten: ${unsubscribeUrl}`,
    );
    expect(notice.headers).toEqual(headers);
    const answered = renderEmail(answer());
    expect(answered.subject).toBe('Mara Lindqvist hat dir geantwortet');
    expect(answered.text).toContain('Mara Lindqvist hat auf deine Nachricht geantwortet.');
    expect(answered.text).toContain('Melde dich mit dieser E-Mail-Adresse an, um sie zu lesen.');
    expect(answered.text).toContain('Antwort lesen: https://aera.test/konto/postfach');
    expect(answered.text).toContain(
      `Keine E-Mails mehr zu Antworten von Mara Lindqvist: ${unsubscribeUrl}`,
    );
    expect(answered.headers).toEqual(headers);
    // The jobs carry no text of a message at all.
    expect(Object.keys(answer())).not.toContain('text');
    expect(Object.keys(free())).not.toContain('text');
  });

  it('keeps markup of a name out of the HTML', () => {
    for (const email of [
      renderEmail(paid({ pageName: 'Mara <b>L</b>' })),
      renderEmail(free({ pageName: 'Mara <b>L</b>' })),
      renderEmail(answer({ pageName: 'Mara <b>L</b>' })),
    ]) {
      expect(email.html).toContain('Mara &lt;b&gt;L&lt;/b&gt;');
      expect(email.html).not.toContain('<b>L</b>');
    }
  });

  it('speaks English', () => {
    const english = renderEmail(paid({ locale: 'en', amount: 'CHF 5.00' }));
    expect(english.subject).toBe('New paid message to Mara Lindqvist');
    expect(english.text).toContain('Answer by December 15, 2026 at 2:30');
    const reminder = renderEmail(paid({ locale: 'en', reminder: true, timeZone: 'UTC' }));
    expect(reminder.subject).toBe('Still open: paid message to Mara Lindqvist');
    expect(reminder.text).toContain('The deadline ends on December 15, 2026 at 1:30');
    expect(renderEmail(free({ locale: 'en' })).text).toContain(
      'No more emails about free messages',
    );
    const answered = renderEmail(answer({ locale: 'en' }));
    expect(answered.subject).toBe('Mara Lindqvist answered you');
    expect(answered.text).toContain('No more emails about answers from Mara Lindqvist');
  });

  it('are jobs only with web links, a real deadline and a way out', () => {
    expect(emailJob.safeParse(paid()).success).toBe(true);
    expect(emailJob.safeParse(free()).success).toBe(true);
    expect(emailJob.safeParse(answer()).success).toBe(true);
    expect(emailJob.safeParse(paid({ deadlineAt: 'morgen' })).success).toBe(false);
    expect(emailJob.safeParse({ ...paid(), reminder: undefined }).success).toBe(false);
    expect(emailJob.safeParse(free({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse(answer({ unsubscribeUrl: 'javascript:alert(1)' })).success).toBe(
      false,
    );
    expect(emailJob.safeParse({ ...answer(), unsubscribeUrl: undefined }).success).toBe(false);
    expect(emailJob.safeParse(answer({ pageName: '' })).success).toBe(false);
  });
});

describe('forum e-mails (F-96 point 2, Teil 6c-4b)', () => {
  type Replies = Extract<EmailJob, { kind: 'forum_replies' }>;
  type Mention = Extract<EmailJob, { kind: 'forum_mention' }>;
  const unsubscribeUrl = 'https://aera.test/v1/notifications/unsubscribe?t=abc';
  const url = 'https://mara.aera.test/forum#thema-01';
  const replies = (overrides: Partial<Replies> = {}): Replies => ({
    kind: 'forum_replies',
    to: 'lea@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    topicTitle: 'Welches Licht?',
    url,
    unsubscribeUrl,
    ...overrides,
  });
  const mention = (overrides: Partial<Mention> = {}): Mention => ({
    kind: 'forum_mention',
    to: 'lea@example.test',
    locale: 'de-CH',
    pageName: 'Mara Lindqvist',
    author: 'Ben Keller',
    topicTitle: 'Welches Licht?',
    url,
    unsubscribeUrl,
    ...overrides,
  });

  it('tells a follower of new answers once, until they open the topic', () => {
    const email = renderEmail(replies());
    expect(email.subject).toBe('Neue Antworten in «Welches Licht?»');
    expect(email.text).toContain(
      'Im Forum von Mara Lindqvist gibt es neue Antworten im Thema «Welches Licht?», dem du folgst.',
    );
    expect(email.text).toContain(
      'Bis du das Thema wieder öffnest, bekommst du dazu keine weitere E-Mail.',
    );
    expect(email.text).toContain(`Thema öffnen: ${url}`);
    expect(email.text).toContain(
      `Keine E-Mails mehr zu Antworten im Forum von Mara Lindqvist: ${unsubscribeUrl}`,
    );
    expect(email.html).toContain(`href="${url}"`);
    expect(email.html).toContain(`href="${unsubscribeUrl}"`);
    expect(email.headers).toEqual({
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    const english = renderEmail(replies({ locale: 'en' }));
    expect(english.subject).toBe('New replies in “Welches Licht?”');
    expect(english.text).toContain('No more emails about replies in the forum of Mara Lindqvist');
  });

  it('tells a person who named them, and where', () => {
    const email = renderEmail(mention());
    expect(email.subject).toBe('Ben Keller hat dich in «Welches Licht?» erwähnt');
    expect(email.text).toContain(
      'Ben Keller hat dich im Forum von Mara Lindqvist im Thema «Welches Licht?» erwähnt.',
    );
    expect(email.text).toContain(`Erwähnung ansehen: ${url}`);
    expect(email.text).toContain(
      `Keine E-Mails mehr zu Erwähnungen im Forum von Mara Lindqvist: ${unsubscribeUrl}`,
    );
    // Names and titles are text, never markup.
    const marked = renderEmail(mention({ author: '<b>Ben</b>', topicTitle: 'A & B' }));
    expect(marked.html).toContain('&lt;b&gt;Ben&lt;/b&gt;');
    expect(marked.html).not.toContain('<b>Ben</b>');
    expect(renderEmail(mention({ locale: 'en' })).subject).toBe(
      'Ben Keller mentioned you in “Welches Licht?”',
    );
  });

  it('are jobs only with web links, a title and a way out', () => {
    expect(emailJob.safeParse(replies()).success).toBe(true);
    expect(emailJob.safeParse(mention()).success).toBe(true);
    expect(emailJob.safeParse(replies({ topicTitle: '' })).success).toBe(false);
    expect(emailJob.safeParse(mention({ author: '' })).success).toBe(false);
    expect(emailJob.safeParse(replies({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse({ ...mention(), unsubscribeUrl: undefined }).success).toBe(false);
  });

  it('can be ended per page, and run as one job per topic or answer', () => {
    expect(FAN_NOTIFICATION_KINDS).toEqual(
      expect.arrayContaining(['forum_reply', 'forum_mention']),
    );
    const topicId = randomUUID();
    const replyId = randomUUID();
    expect(forumWrittenJobId({ topicId, replyId: null })).toBe(`written_${topicId}`);
    expect(forumWrittenJobId({ topicId, replyId })).toBe(`written_${replyId}`);
    const creatorId = randomUUID();
    const at = new Date(5).toISOString();
    expect(
      forumMailJob.safeParse({ kind: 'written', creatorId, topicId, replyId, at }).success,
    ).toBe(true);
    expect(
      forumMailJob.safeParse({ kind: 'written', creatorId, topicId: 'x', replyId: null, at })
        .success,
    ).toBe(false);
    expect(
      forumMailJob.safeParse({ kind: 'written', creatorId, topicId, replyId, at: 'now' }).success,
    ).toBe(false);
    expect(forumRepliesMailJobId(topicId, creatorId, new Date(5))).toBe(
      `forum_replies_${topicId}_${creatorId}_5`,
    );
    expect(forumMentionMailJobId(replyId, creatorId)).toBe(`forum_mention_${replyId}_${creatorId}`);
  });
});

describe('inbox jobs (section 24)', () => {
  const creatorId = randomUUID();
  const messageId = randomUUID();
  const conversationId = randomUUID();

  it('name the sweep, a message that expires, or a conversation and its side', () => {
    expect(inboxJob.safeParse({ kind: 'sweep' }).success).toBe(true);
    expect(inboxJob.safeParse({ kind: 'expire', creatorId, messageId }).success).toBe(true);
    expect(
      inboxJob.safeParse({ kind: 'notify', creatorId, conversationId, to: 'creator' }).success,
    ).toBe(true);
    expect(
      inboxJob.safeParse({ kind: 'notify', creatorId, conversationId, to: 'fan' }).success,
    ).toBe(true);
    expect(
      inboxJob.safeParse({ kind: 'notify', creatorId, conversationId, to: 'team' }).success,
    ).toBe(false);
    expect(inboxJob.safeParse({ kind: 'expire', creatorId, messageId: 'm1' }).success).toBe(false);
    expect(inboxJob.safeParse({ kind: 'expire', messageId }).success).toBe(false);
    expect(inboxJob.safeParse({ kind: 'other' }).success).toBe(false);
  });

  it('are one per message, per conversation and side, and per claimed moment', () => {
    expect(inboxExpireJobId(messageId)).toBe(`expire_${messageId}`);
    expect(inboxNotifyJobId(conversationId, 'creator')).not.toBe(
      inboxNotifyJobId(conversationId, 'fan'),
    );
    expect(inboxPaidMailJobId(messageId, false)).toBe(`inbox_paid_${messageId}`);
    expect(inboxPaidMailJobId(messageId, true)).toBe(`inbox_reminder_${messageId}`);
    const at = new Date('2026-12-13T10:00:00Z');
    expect(inboxNoticeMailJobId(conversationId, 'fan', at)).toBe(
      inboxNoticeMailJobId(conversationId, 'fan', new Date(at)),
    );
    expect(inboxNoticeMailJobId(conversationId, 'fan', at)).not.toBe(
      inboxNoticeMailJobId(conversationId, 'fan', new Date(at.getTime() + 1)),
    );
    expect(inboxNoticeMailJobId(conversationId, 'fan', at)).not.toBe(
      inboxNoticeMailJobId(conversationId, 'creator', at),
    );
    // BullMQ refuses a custom id with a colon.
    for (const id of [
      inboxExpireJobId(messageId),
      inboxNotifyJobId(conversationId, 'fan'),
      inboxPaidMailJobId(messageId, true),
      inboxNoticeMailJobId(conversationId, 'creator', at),
    ]) {
      expect(id).not.toContain(':');
    }
  });
});

describe('inbox events (section 24, F-73 point 10)', () => {
  const event = { creatorId: randomUUID(), conversationId: randomUUID(), fanId: randomUUID() };

  it('name the conversation and its two sides, and nothing more', () => {
    expect(INBOX_EVENTS_CHANNEL).toBe('aera:inbox:changed');
    const message = encodeInboxChanged({ ...event, body: 'geheim' } as typeof event);
    expect(message).not.toContain('geheim');
    expect(decodeInboxChanged(message)).toEqual(event);
  });

  it('refuse a message that is not one', () => {
    expect(decodeInboxChanged('kein json')).toBeNull();
    expect(decodeInboxChanged('null')).toBeNull();
    expect(decodeInboxChanged('"text"')).toBeNull();
    expect(decodeInboxChanged(JSON.stringify({ ...event, fanId: 'jemand' }))).toBeNull();
    expect(decodeInboxChanged(JSON.stringify({ ...event, creatorId: 7 }))).toBeNull();
    expect(
      decodeInboxChanged(JSON.stringify({ creatorId: event.creatorId, fanId: event.fanId })),
    ).toBeNull();
  });
});

describe('appeals and the answer to reports (F-49, points 5 and 6)', () => {
  type Notice = Extract<EmailJob, { kind: 'moderation_notice' }>;
  const lock = (overrides: Partial<Notice> = {}): Notice => ({
    kind: 'moderation_notice',
    to: 'mara@example.test',
    locale: 'de-CH',
    action: 'lock',
    concerns: { type: 'post', name: 'Neue Demo' },
    reason: 'Fremde Musik ohne Rechte.',
    appeal: {
      url: 'https://aera.localhost/widerspruch#abc',
      expiresAt: '2027-06-15T12:00:00.000Z',
      timeZone: 'Europe/Zurich',
    },
    ...overrides,
  });

  it('offers the appeal with a lock, and until when', () => {
    const email = renderEmail(lock());
    expect(email.text).toContain(
      'Bist du nicht einverstanden? Dann lege bis am 15. Juni 2027 Widerspruch ein. Eine andere Person der Moderation prüft ihn und antwortet dir per E-Mail.',
    );
    expect(email.text).toContain('Widerspruch einlegen: https://aera.localhost/widerspruch#abc');
    expect(email.html).toContain('href="https://aera.localhost/widerspruch#abc"');
    const en = renderEmail(lock({ locale: 'en' }));
    expect(en.text).toContain('Then appeal by June 15, 2027.');
    // An unlock has nothing to appeal.
    expect(renderEmail(lock({ action: 'unlock' })).text).not.toContain('Widerspruch');
    expect(renderEmail(lock({ appeal: undefined })).text).not.toContain('Widerspruch');
    expect(emailJob.safeParse(lock()).success).toBe(true);
    const appeal = { ...(lock().appeal as NonNullable<Notice['appeal']>) };
    expect(
      emailJob.safeParse(lock({ appeal: { ...appeal, url: 'javascript:alert(1)' } })).success,
    ).toBe(false);
  });

  it('tells the person concerned that the lock stays, with the reason', () => {
    const job = {
      kind: 'appeal_rejected' as const,
      to: 'mara@example.test',
      locale: 'de-CH' as const,
      concerns: { type: 'post' as const, name: 'Neue <Demo>' },
      reason: 'Die Rechte liegen beim Label.',
    };
    expect(emailJob.safeParse(job).success).toBe(true);
    const email = renderEmail(job);
    expect(email.subject).toBe('Dein Widerspruch: dein Beitrag bleibt gesperrt');
    expect(email.text).toContain(
      'Die Moderation von Aera hat deinen Widerspruch geprüft. Dein Beitrag «Neue <Demo>» bleibt gesperrt.',
    );
    expect(email.text).toContain('Begründung der Moderation:\nDie Rechte liegen beim Label.');
    expect(email.html).toContain('Neue &lt;Demo&gt;');
    const account = renderEmail({ ...job, locale: 'en', concerns: { type: 'account' } });
    expect(account.subject).toBe('Your appeal: your account stays locked');
    expect(account.text).toContain('Your account stays locked.');
  });

  it('answers the person who reported, without the reason', () => {
    const job = {
      kind: 'report_closed' as const,
      to: 'fan@example.test',
      locale: 'de-CH' as const,
      outcome: 'locked' as const,
      concerns: { type: 'post' as const, name: 'Neue Demo' },
    };
    expect(emailJob.safeParse(job).success).toBe(true);
    const locked = renderEmail(job);
    expect(locked.subject).toBe('Deine Meldung ist bearbeitet');
    expect(locked.text).toContain(
      'Danke für deine Meldung. Die Moderation von Aera hat den Beitrag «Neue Demo» gesperrt.',
    );
    expect(locked.text).toContain('Die Begründung erfährt nur, wen die Entscheidung betrifft.');
    expect(
      renderEmail({ ...job, outcome: 'dismissed', concerns: { type: 'comment', name: null } }).text,
    ).toContain('Die Moderation von Aera hat den Kommentar geprüft und nichts gesperrt.');
    const en = renderEmail({
      ...job,
      locale: 'en',
      outcome: 'dismissed',
      concerns: { type: 'page', name: 'Mara' },
    });
    expect(en.subject).toBe('Your report has been dealt with');
    expect(en.text).toContain(
      'The moderation of Aera reviewed the page “Mara” and locked nothing.',
    );
    expect(emailJob.safeParse({ ...job, outcome: 'open' }).success).toBe(false);
  });

  it('tells the author that the team removed a topic or an answer, with its reason (F-95)', () => {
    const job = {
      kind: 'forum_removed' as const,
      to: 'fan@example.test',
      locale: 'de-CH' as const,
      pageName: 'Mira Vale',
      concerns: { type: 'topic' as const, name: 'Preset-Paket' },
      outcome: 'removed' as const,
      reason: 'Werbung ist im Forum nicht erlaubt.\n\nSiehe Regel 2.',
    };
    expect(emailJob.safeParse(job).success).toBe(true);
    // Jobs queued before part 6b-2b name no outcome: they were removals.
    const before: Partial<typeof job> = { ...job };
    delete before.outcome;
    expect(emailJob.parse(before)).toMatchObject({ outcome: 'removed' });
    const topic = renderEmail(job);
    expect(topic.subject).toBe('Dein Thema im Forum von Mira Vale wurde entfernt');
    expect(topic.text).toContain(
      'Das Team von Mira Vale hat dein Thema «Preset-Paket» aus dem Forum entfernt, weil es gegen die Regeln der Seite verstösst.',
    );
    expect(topic.text).toContain('Begründung des Teams:\nWerbung ist im Forum nicht erlaubt.');
    expect(topic.html).toContain('Siehe Regel 2.');
    const en = renderEmail({
      ...job,
      locale: 'en',
      concerns: { type: 'reply', name: 'Buy <b>now</b>' },
    });
    expect(en.subject).toBe('Your answer in the forum of Mira Vale was removed');
    expect(en.text).toContain('removed your answer “Buy <b>now</b>” from the forum');
    expect(en.html).not.toContain('<b>now</b>');
    expect(emailJob.safeParse({ ...job, reason: '' }).success).toBe(false);
    expect(emailJob.safeParse({ ...job, outcome: 'kept' }).success).toBe(false);
  });

  it('tells the author that the team did not release what waited (F-95)', () => {
    const job = {
      kind: 'forum_removed' as const,
      to: 'fan@example.test',
      locale: 'de-CH' as const,
      pageName: 'Mira Vale',
      concerns: { type: 'reply' as const, name: 'Kauf hier billig' },
      outcome: 'declined' as const,
      reason: 'Keine Werbung.',
    };
    const de = renderEmail(job);
    expect(de.subject).toBe('Deine Antwort im Forum von Mira Vale wurde nicht freigegeben');
    expect(de.text).toContain(
      'Das Team von Mira Vale hat deine Antwort «Kauf hier billig» nicht freigegeben, weil es gegen die Regeln der Seite verstösst.',
    );
    const en = renderEmail({ ...job, locale: 'en', concerns: { type: 'topic', name: 'Deal' } });
    expect(en.subject).toBe('Your topic in the forum of Mira Vale was not released');
    expect(en.text).toContain(
      'The team of Mira Vale did not release your topic “Deal” because it breaks the rules of the page.',
    );
  });

  it('tells the author that the team removed a channel message (F-98)', () => {
    const job = {
      kind: 'channel_removed' as const,
      to: 'fan@example.test',
      locale: 'de-CH' as const,
      pageName: 'Mira Vale',
      channelName: 'Allgemein',
      excerpt: 'Kauf hier billig',
      outcome: 'removed' as const,
      reason: 'Keine Werbung im Kanal.\n\nSiehe Regel 2.',
    };
    expect(emailJob.safeParse(job).success).toBe(true);
    const de = renderEmail(job);
    expect(de.subject).toBe('Deine Nachricht in #Allgemein bei Mira Vale wurde entfernt');
    expect(de.text).toContain(
      'Das Team von Mira Vale hat deine Nachricht «Kauf hier billig» aus dem Kanal #Allgemein entfernt, weil sie gegen die Regeln der Seite verstösst.',
    );
    expect(de.text).toContain('Begründung des Teams:\nKeine Werbung im Kanal.');
    expect(de.html).toContain('Siehe Regel 2.');
    // A message of pictures only is named by its channel alone.
    const pictures = renderEmail({ ...job, excerpt: null });
    expect(pictures.text).toContain(
      'Das Team von Mira Vale hat deine Nachricht aus dem Kanal #Allgemein entfernt,',
    );
    const declined = renderEmail({ ...job, outcome: 'declined' });
    expect(declined.subject).toBe(
      'Deine Nachricht in #Allgemein bei Mira Vale wurde nicht freigegeben',
    );
    expect(declined.text).toContain('«Kauf hier billig» im Kanal #Allgemein nicht freigegeben');
    const en = renderEmail({ ...job, locale: 'en', excerpt: 'Buy <b>now</b>' });
    expect(en.subject).toBe('Your message in #Allgemein on Mira Vale was removed');
    expect(en.text).toContain(
      'The team of Mira Vale removed your message “Buy <b>now</b>” from the channel #Allgemein',
    );
    expect(en.html).not.toContain('<b>now</b>');
    const enDeclined = renderEmail({ ...job, locale: 'en', outcome: 'declined' });
    expect(enDeclined.text).toContain(
      'did not release your message “Kauf hier billig” in the channel #Allgemein',
    );
    expect(emailJob.safeParse({ ...job, reason: '' }).success).toBe(false);
    expect(emailJob.safeParse({ ...job, channelName: '' }).success).toBe(false);
  });
});

describe('the kinds of e-mail one can end (F-6, section 24)', () => {
  it('are the fan’s and the team’s, each once', () => {
    expect([...FAN_NOTIFICATION_KINDS, ...TEAM_NOTIFICATION_KINDS].sort()).toEqual(
      [...NOTIFICATION_KINDS].sort(),
    );
  });

  it('are signed and read back for each kind of the inbox', () => {
    const key = Buffer.alloc(32, 7);
    for (const kind of NOTIFICATION_KINDS) {
      const target = { userId: randomUUID(), creatorId: randomUUID(), kind };
      const token = signUnsubscribe(key, target);
      expect(verifyUnsubscribe(key, token)).toEqual(target);
      const swapped = kind === 'inbox_paid' ? 'inbox_free' : 'inbox_paid';
      const parts = token.split('.');
      expect(verifyUnsubscribe(key, [parts[0], parts[1], swapped, parts[3]].join('.'))).toBeNull();
    }
  });
});

describe('the link of a payment recovery', () => {
  const key = Buffer.alloc(32, 7);
  const target = { recoveryId: randomUUID(), creatorId: randomUUID() };

  it('names the recovery and its creator, signed', () => {
    const token = signRecoveryLink(key, target);
    expect(verifyRecoveryLink(key, token)).toEqual(target);
    expect(verifyRecoveryLink(Buffer.alloc(32, 8), token)).toBeNull();
    const upper = signRecoveryLink(key, {
      recoveryId: target.recoveryId.toUpperCase(),
      creatorId: target.creatorId,
    });
    expect(upper).toBe(token);
  });

  it('refuses anything else', () => {
    const token = signRecoveryLink(key, target);
    const [recovery = '', creator = '', signature = ''] = token.split('.');
    const other = signRecoveryLink(key, { ...target, creatorId: randomUUID() });
    for (const wrong of [
      '',
      'a.b.c',
      `${recovery}.${creator}`,
      `${recovery}.${creator}.${signature}.x`,
      `${creator}.${recovery}.${signature}`,
      `${recovery}.${other.split('.')[1]}.${signature}`,
      `${recovery}.${creator}.${signature.slice(0, -1)}`,
      `${recovery}.${creator}.${signature}=`,
      'x'.repeat(201),
    ]) {
      expect(verifyRecoveryLink(key, wrong)).toBeNull();
    }
    // An unsubscribe token is no recovery link.
    expect(
      verifyRecoveryLink(
        key,
        signUnsubscribe(key, {
          userId: target.recoveryId,
          creatorId: target.creatorId,
          kind: 'new_post',
        }),
      ),
    ).toBeNull();
    expect(() => signRecoveryLink(key, { recoveryId: 'x', creatorId: target.creatorId })).toThrow(
      RangeError,
    );
  });

  it('leads to /zahlung with the token in the fragment', () => {
    expect(recoveryLinkUrl('https://aera.test', 'abc.def.ghi')).toBe(
      'https://aera.test/zahlung#token=abc.def.ghi',
    );
  });
});

describe('page closing e-mails (section 20a, F-13, F-69)', () => {
  type Closing = Extract<EmailJob, { kind: 'page_closing' }>;
  const closing = (overrides: Partial<Closing> = {}): Closing => ({
    kind: 'page_closing',
    to: 'fan@example.test',
    locale: 'de-CH',
    event: 'closing',
    pageName: 'Mara Lindqvist',
    message: null,
    access: 'until',
    // Late evening in Zurich, already the next day in UTC.
    date: '2026-12-19T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/konto/mitgliedschaften',
    ...overrides,
  });

  it('sends the suggestion with the end of the access and no further charge', () => {
    const email = renderEmail(closing());
    expect(email.subject).toBe('Mara Lindqvist geht offline');
    expect(email.text).toContain(
      'Mara Lindqvist geht offline. Danke, dass du die Seite als Mitglied unterstützt hast!',
    );
    expect(email.text).toContain(
      'Bis 20. Dezember 2026 bleibt alles für dich offen. Deine Mitgliedschaft verlängert sich nicht mehr, und dir wird nichts mehr abgebucht.',
    );
    expect(email.text).toContain(
      'Mitgliedschaft ansehen: https://aera.test/konto/mitgliedschaften',
    );
    expect(email.html).toContain('Eine Nachricht an die Mitglieder von Mara Lindqvist');
  });

  it('quotes the creator’s own text, escaped and with its lines', () => {
    const email = renderEmail(
      closing({
        message: 'Danke für alles!\nIhr findet mich <bald> wieder.',
        access: 'ended',
        date: null,
      }),
    );
    expect(email.text).toContain('Mara Lindqvist geht offline und schreibt dir:');
    expect(email.text).toContain('> Danke für alles!\n> Ihr findet mich <bald> wieder.');
    expect(email.text).toContain('Deine Mitgliedschaft ist beendet.');
    expect(email.text).not.toContain('abgebucht');
    expect(email.html).toContain('Ihr findet mich &lt;bald&gt; wieder.');
    expect(email.html).not.toContain('<bald>');
  });

  it('tells that the page stays online, and what becomes of the membership', () => {
    const renews = renderEmail(closing({ event: 'withdrawn', access: 'renews' }));
    expect(renews.subject).toBe('Mara Lindqvist bleibt online');
    expect(renews.text).toContain('Mara Lindqvist bleibt doch online.');
    expect(renews.text).toContain(
      'Deine Mitgliedschaft läuft wie bisher weiter. Nächste Zahlung am 20. Dezember 2026.',
    );
    // A withdrawn closure never quotes the message of the closing.
    const kept = renderEmail(closing({ event: 'withdrawn', message: 'Tschüss', access: 'until' }));
    expect(kept.text).not.toContain('Tschüss');
    expect(kept.text).toContain('Bis 20. Dezember 2026 bleibt alles für dich offen.');
    expect(kept.text).not.toContain('abgebucht');
  });

  it('speaks English', () => {
    const email = renderEmail(closing({ locale: 'en' }));
    expect(email.subject).toBe('Mara Lindqvist is going offline');
    expect(email.text).toContain('Everything stays open to you until December 20, 2026.');
    expect(email.text).toContain('Your membership won’t renew, and you won’t be charged again.');
  });

  it('is a job only with a text within its limit and a web link', () => {
    expect(emailJob.safeParse(closing()).success).toBe(true);
    expect(emailJob.safeParse(closing({ message: 'x'.repeat(2001) })).success).toBe(false);
    expect(emailJob.safeParse(closing({ message: '' })).success).toBe(false);
    expect(emailJob.safeParse(closing({ url: 'javascript:alert(1)' })).success).toBe(false);
    // A running membership names its date; only an ended one goes without.
    expect(emailJob.safeParse(closing({ access: 'until', date: null })).success).toBe(false);
    expect(emailJob.safeParse(closing({ access: 'ended', date: null })).success).toBe(true);
    // Renewing again is told only once the closure is withdrawn.
    expect(emailJob.safeParse(closing({ access: 'renews' })).success).toBe(false);
    expect(emailJob.safeParse(closing({ event: 'withdrawn', access: 'renews' })).success).toBe(
      true,
    );
  });
});

describe('tier closing e-mails (F-63)', () => {
  type Closing = Extract<EmailJob, { kind: 'tier_closing' }>;
  const closing = (overrides: Partial<Closing> = {}): Closing => ({
    kind: 'tier_closing',
    to: 'fan@example.test',
    locale: 'de-CH',
    event: 'closing',
    pageName: 'Mara Lindqvist',
    tierName: 'Backstage',
    access: 'until',
    // Late evening in Zurich, already the next day in UTC.
    date: '2026-12-19T23:30:00.000Z',
    timeZone: 'Europe/Zurich',
    url: 'https://aera.test/konto/mitgliedschaften',
    ...overrides,
  });

  it('tells a member that the tier ends with the paid period, and nothing more is charged', () => {
    const email = renderEmail(closing());
    expect(email.subject).toBe('Die Stufe «Backstage» bei Mara Lindqvist endet');
    expect(email.text).toContain(
      'Mara Lindqvist hat die Stufe «Backstage» gelöscht. Danke, dass du sie als Mitglied unterstützt hast!',
    );
    expect(email.text).toContain(
      'Bis 20. Dezember 2026 bleibt alles für dich offen. Deine Mitgliedschaft verlängert sich nicht mehr, und dir wird dafür nichts mehr abgebucht.',
    );
    expect(email.text).toContain(
      'Mitgliedschaft ansehen: https://aera.test/konto/mitgliedschaften',
    );
    expect(email.html).toContain('Eine Nachricht zu deiner Mitgliedschaft bei Mara Lindqvist');
    const ended = renderEmail(closing({ access: 'ended', date: null }));
    expect(ended.text).toContain('Deine Mitgliedschaft ist beendet.');
    expect(ended.text).not.toContain('abgebucht');
  });

  it('tells a member with a planned change that it falls away, and that the tier stays', () => {
    const dropped = renderEmail(closing({ event: 'change_dropped', access: 'renews' }));
    expect(dropped.subject).toBe('Dein Wechsel zu «Backstage» bei Mara Lindqvist fällt weg');
    expect(dropped.text).toContain('du bleibst in deiner bisherigen Stufe.');
    expect(dropped.text).toContain(
      'Deine Mitgliedschaft läuft wie bisher weiter. Nächste Zahlung am 20. Dezember 2026.',
    );
    const kept = renderEmail(closing({ event: 'withdrawn', access: 'renews' }));
    expect(kept.subject).toBe('Die Stufe «Backstage» bei Mara Lindqvist bleibt');
    expect(kept.text).toContain('Mara Lindqvist behält die Stufe «Backstage» doch.');
    expect(kept.text).not.toContain('abgebucht');
  });

  it('speaks English and escapes the names', () => {
    const email = renderEmail(closing({ locale: 'en', tierName: '<b>VIP</b>' }));
    expect(email.subject).toBe('The “<b>VIP</b>” tier at Mara Lindqvist is ending');
    expect(email.text).toContain('Everything stays open to you until December 20, 2026.');
    expect(email.html).toContain('&lt;b&gt;VIP&lt;/b&gt;');
    expect(email.html).not.toContain('<b>VIP</b>');
  });

  it('is a job only with its date, a web link, and no renewal for a tier that ends', () => {
    expect(emailJob.safeParse(closing()).success).toBe(true);
    expect(emailJob.safeParse(closing({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect(emailJob.safeParse(closing({ tierName: '' })).success).toBe(false);
    expect(emailJob.safeParse(closing({ access: 'until', date: null })).success).toBe(false);
    expect(emailJob.safeParse(closing({ access: 'renews' })).success).toBe(false);
    expect(emailJob.safeParse(closing({ event: 'withdrawn', access: 'renews' })).success).toBe(
      true,
    );
  });
});

describe('alarm e-mail (section 28, F-21)', () => {
  type Alarm = Extract<EmailJob, { kind: 'platform_alert' }>;
  const backlog: Alarm['reading'] = {
    kind: 'webhook_backlog',
    waiting: 12,
    oldestMinutes: 23,
    thresholdMinutes: 15,
  };
  const failures: Alarm['reading'] = {
    kind: 'payment_failures',
    windowMinutes: 60,
    attempts: 40,
    failures: 9,
    rateBps: 2250,
    baselineDays: 7,
    baselineAttempts: 3100,
    baselineFailures: 124,
    baselineRateBps: 400,
  };
  const alarm = (overrides: Partial<Alarm> = {}): Alarm => ({
    kind: 'platform_alert',
    to: 'betrieb@example.test',
    locale: 'de-CH',
    action: 'opened',
    openedAt: '2026-12-13T13:05:00.000Z',
    resolvedAt: null,
    timeZone: 'Europe/Zurich',
    reading: backlog,
    ...overrides,
  });

  it('tells of waiting provider events, since when, and where to look', () => {
    const email = renderEmail(alarm());
    expect(email.subject).toBe('Alarm: Stripe-Ereignisse warten seit 23 Minuten');
    expect(email.text).toContain('Der Alarm ist seit 13. Dezember 2026 um 14:05 MEZ offen.');
    expect(email.text).toContain(
      '12 Ereignisse von Stripe warten auf die Verarbeitung, das älteste seit 23 Minuten. Der Alarm gilt, sobald eines länger als 15 Minuten wartet.',
    );
    expect(email.text).toContain('Prüfe, ob der Worker läuft');
    expect(email.text).toContain('(ALERT_EMAILS)');
    expect(email.html).toContain('<html lang="de-CH">');
    expect(email.html).toContain('das älteste seit 23 Minuten');
    expect(email.headers).toBeUndefined();
    expect(
      renderEmail(alarm({ reading: { ...backlog, waiting: 1, oldestMinutes: 1 } })).text,
    ).toContain('1 Ereignis von Stripe wartet auf die Verarbeitung, seit 1 Minute.');
  });

  it('tells of failed payments with the rate of the window and of the days before', () => {
    const email = renderEmail(alarm({ reading: failures }));
    expect(email.subject).toBe('Alarm: 22.5% der Zahlungen sind fehlgeschlagen');
    expect(email.text).toContain(
      'In den letzten 60 Minuten sind 9 von 40 Zahlungen fehlgeschlagen (22.5%).',
    );
    expect(email.text).toContain('In den 7 Tagen davor waren es 124 von 3100 (4%).');
    expect(email.text).toContain('Prüfe im Stripe-Dashboard');
    const quiet = renderEmail(
      alarm({
        reading: {
          ...failures,
          windowMinutes: 1,
          attempts: 1,
          failures: 1,
          rateBps: 10_000,
          baselineDays: 1,
          baselineAttempts: 0,
          baselineFailures: 0,
          baselineRateBps: null,
        },
      }),
    );
    expect(quiet.text).toContain(
      'In der letzten Minute ist 1 von 1 Zahlungen fehlgeschlagen (100%).',
    );
    expect(quiet.text).toContain('Am Tag davor gab es keine Zahlungen.');
  });

  it('tells of a resolution with how long the alarm was open, without the hint', () => {
    const email = renderEmail(
      alarm({
        action: 'resolved',
        resolvedAt: '2026-12-13T14:40:00.000Z',
        reading: { ...backlog, waiting: 0, oldestMinutes: null },
      }),
    );
    expect(email.subject).toBe(
      'Behoben: Der Alarm wegen wartender Stripe-Ereignisse ist geschlossen',
    );
    expect(email.text).toContain(
      'Der Alarm war vom 13. Dezember 2026 um 14:05 MEZ bis zum 13. Dezember 2026 um 15:40 MEZ offen.',
    );
    expect(email.text).toContain('Kein Ereignis von Stripe wartet auf die Verarbeitung.');
    expect(email.text).not.toContain('Prüfe');
    const payments = renderEmail(
      alarm({
        action: 'resolved',
        resolvedAt: '2026-12-13T14:40:00.000Z',
        reading: { ...failures, attempts: 0, failures: 0, rateBps: null },
      }),
    );
    expect(payments.subject).toBe(
      'Behoben: Der Alarm wegen fehlgeschlagener Zahlungen ist geschlossen',
    );
    expect(payments.text).toContain('In den letzten 60 Minuten gab es keine Zahlungen.');
    expect(() => renderEmail(alarm({ action: 'resolved' }))).toThrow(/needs its time/);
  });

  it('speaks English, in the configured time zone', () => {
    const email = renderEmail(
      alarm({ locale: 'en', timeZone: 'America/New_York', reading: failures }),
    );
    expect(email.subject).toBe('Alarm: 22.5% of payments failed');
    expect(email.text).toContain(
      'The alarm has been open since December 13, 2026 at 08:05 AM EST.',
    );
    expect(email.text).toContain('In the last 60 minutes, 9 of 40 payments failed (22.5%).');
    expect(email.text).toContain('In the 7 days before, it was 124 of 3100 (4%).');
    expect(email.text).toContain('Check in the Stripe Dashboard');
    const resolved = renderEmail(
      alarm({ locale: 'en', action: 'resolved', resolvedAt: '2026-12-13T14:40:00.000Z' }),
    );
    expect(resolved.subject).toBe('Resolved: the alarm about waiting Stripe events is closed');
    expect(resolved.text).toContain('It is closed because its condition no longer held');
  });

  it('accepts only a job with the numbers of its kind and a time when resolved', () => {
    expect(emailJob.safeParse(alarm()).success).toBe(true);
    expect(emailJob.safeParse(alarm({ reading: failures })).success).toBe(true);
    expect(
      emailJob.safeParse(alarm({ action: 'resolved', resolvedAt: '2026-12-13T14:40:00.000Z' }))
        .success,
    ).toBe(true);
    expect(emailJob.safeParse(alarm({ action: 'resolved' })).success).toBe(false);
    expect(emailJob.safeParse(alarm({ resolvedAt: '2026-12-13T14:40:00.000Z' })).success).toBe(
      false,
    );
    expect(emailJob.safeParse(alarm({ openedAt: 'heute' })).success).toBe(false);
    expect(emailJob.safeParse(alarm({ timeZone: '' })).success).toBe(false);
    expect(
      emailJob.safeParse({ ...alarm(), reading: { ...backlog, kind: 'payment_failures' } }).success,
    ).toBe(false);
    expect(emailJob.safeParse(alarm({ reading: { ...backlog, waiting: -1 } })).success).toBe(false);
    expect(emailJob.safeParse(alarm({ reading: { ...failures, rateBps: 10_001 } })).success).toBe(
      false,
    );
    expect(
      emailJob.safeParse(alarm({ reading: { ...backlog, thresholdMinutes: 0 } })).success,
    ).toBe(false);
  });
});
