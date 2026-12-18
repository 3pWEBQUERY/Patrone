import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea } from './support/creator';
import { addMembers, makeFan } from './support/fans';
import { pngPicture } from './support/image';
import { personOn } from './support/inbox';
import { mailText } from './support/mail';
import { newPerson } from './support/staff';

/**
 * «Rundnachricht schreiben» (BAUPLAN §31 part 5b, PRD D-5, F-93, image 3 of
 * 16.12.2026): the team writes to all members, sees how many it reaches,
 * attaches a picture and finds the broadcast in «Community» with its
 * recipients. The fan reads it in Konto › Postfach under «Von deinen
 * Seiten», gets it by e-mail, and can stop those e-mails.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

test.describe('Rundnachricht', () => {
  test('reaches the members in the inbox and by e-mail, and stands in «Community»', async ({
    page,
    browser,
  }) => {
    test.slow();
    const creator = await openMyArea(page, 'rundnachricht');
    const tier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
      headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
      data: {
        kind: 'paid',
        name: 'Atelier',
        benefits: ['Rundnachrichten aus dem Atelier'],
        seatLimit: null,
        prices: [{ currency: 'CHF', interval: 'month', amount: 700, converted: false }],
      },
    });
    expect(tier.status(), 'POST tier Atelier').toBe(201);
    const tierId = ((await tier.json()) as { id: string }).id;

    // One member signs in later; two more only count.
    const person = await newPerson(browser, 'rundnachricht-fan', page.viewportSize());
    const fan = await personOn(person.page);
    await makeFan(fan.userId, creator.creatorId, tierId);
    await addMembers(creator.creatorId, tierId, [{ label: 'rund-a' }, { label: 'rund-b' }]);

    await page.goto('/studio/community');
    await expect(page.getByRole('heading', { level: 1, name: 'Community' })).toBeVisible();
    const history = page.getByRole('region', { name: 'Rundnachrichten' });
    await expect(history.getByText('Noch keine Rundnachrichten')).toBeVisible();
    await expect(history.getByText('Heute noch 3 von 3')).toBeVisible();

    await page.getByRole('button', { name: 'Rundnachricht schreiben' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rundnachricht schreiben' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Nachricht')).toBeFocused();
    const reach = dialog.locator('[data-reach]');
    await expect(reach).toHaveText('Erreicht 3 Personen.');

    // The followers are nobody yet; «Einzelne Stufen» asks for a tier first.
    await dialog.getByRole('radio', { name: /^Follower/ }).check();
    await expect(reach).toHaveText('Erreicht gerade niemanden.');
    await dialog.getByRole('radio', { name: /^Einzelne Stufen/ }).check();
    await expect(reach).toHaveText('Wähle mindestens eine Stufe.');
    await dialog.getByRole('checkbox', { name: /Atelier/ }).check();
    await expect(reach).toHaveText('Erreicht 3 Personen.');
    await dialog.getByRole('radio', { name: /^Alle Mitglieder/ }).check();
    await expect(reach).toHaveText('Erreicht 3 Personen.');

    // Sending without a text says what is missing.
    await dialog.getByRole('button', { name: 'Rundnachricht senden' }).click();
    await expect(dialog.getByText('Schreib zuerst eine Nachricht.')).toBeVisible();

    await dialog.getByLabel('Nachricht').fill('Morgen öffnen wir das Atelier für euch.');
    await dialog.getByLabel('Bild oder Datei anhängen').setInputFiles({
      name: 'atelier.png',
      mimeType: 'image/png',
      buffer: pngPicture(64, 48, [40, 90, 200]),
    });
    const attachment = dialog.getByRole('list', { name: 'Anhang' });
    await expect(attachment).toContainText('atelier.png');
    await expect(attachment.getByText(/geprüft/)).toHaveCount(0, { timeout: 20_000 });
    await expectNoBlockingFindings(page);

    await dialog.getByRole('button', { name: 'Rundnachricht senden' }).click();
    await expect(toast(page, 'Rundnachricht gesendet.')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(history.getByText('Heute noch 2 von 3')).toBeVisible();
    const row = history.getByRole('listitem').filter({ hasText: 'Morgen öffnen wir das Atelier' });
    await expect(row).toContainText('Alle Mitglieder');
    await expect(row).toContainText('Bild');

    // The worker sends it: «Unterwegs» becomes the number of recipients.
    await expect
      .poll(
        async () => {
          await page.reload();
          return (await row.textContent()) ?? '';
        },
        { message: 'the broadcast is sent', timeout: 30_000 },
      )
      .toContain('3 Empfänger');
    await expectNoBlockingFindings(page);

    // The fan finds it under «Von deinen Seiten».
    const mail = await mailText(person.email, `Nachricht von ${creator.name}`);
    expect(mail).toContain('Morgen öffnen wir das Atelier für euch.');
    const reader = person.page;
    await reader.goto('/konto/postfach');
    const senders = reader.getByRole('region', { name: 'Von deinen Seiten' });
    await expect(senders.getByText('1 neu')).toBeVisible();
    await senders.getByRole('button', { name: `Nachrichten von ${creator.name} öffnen` }).click();
    await expect(reader).toHaveURL(new RegExp(`von=${creator.creatorId}`));
    const messages = reader.getByRole('list', { name: `Von ${creator.name}` });
    await expect(messages).toContainText('Morgen öffnen wir das Atelier für euch.');
    const open = messages.getByRole('link', { name: 'Bild öffnen' });
    await expect(open).toBeVisible();
    const href = (await open.getAttribute('href')) ?? '';
    const picture = await reader.request.get(href, { maxRedirects: 0 });
    expect(picture.status(), 'the recipient may open the picture').toBeLessThan(400);
    await expectNoBlockingFindings(reader);

    // Read once opened.
    await reader.goto('/konto/postfach');
    await expect(senders.getByText('1 neu')).toHaveCount(0);

    // The e-mails of broadcasts can be stopped page by page; the inbox keeps them.
    await reader.goto('/konto/benachrichtigungen');
    const choices = reader.getByRole('region', { name: 'Rundnachrichten' });
    const choice = choices.getByRole('switch', { name: creator.name });
    await expect(choice).toBeChecked();
    await choice.click();
    await expect(
      toast(reader, `Keine Rundnachrichten mehr per E-Mail von ${creator.name}.`),
    ).toBeVisible();
    await expect(choice).not.toBeChecked();
    await expectNoBlockingFindings(reader);
    await reader.context().close();
  });
});
