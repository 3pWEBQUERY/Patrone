/**
 * Criterion 16 (section 28): every page of the web app and its states, each
 * with the browser test that checks it with axe (expectNoBlockingFindings).
 * src/abnahme.test.ts fails when a page has no entry, when a test named here
 * does not exist or when it runs no axe check.
 *
 * Plain data: no Playwright here, so the unit test can read it.
 *
 * Not here: app/error.tsx, the page for a render that failed. The browser
 * tests cannot make a page fail without a route only for tests, so
 * src/components/system/ErrorView.test.ts checks its markup instead.
 */

export interface CheckedState {
  /** What the page shows in this state. */
  readonly state: string;
  /** The spec file under e2e/. */
  readonly spec: string;
  /** The test's title, exactly as in the spec. */
  readonly test: string;
}

export interface PageEntry {
  /** The page's file under src/app/. */
  readonly page: string;
  /** The states that a browser test checks with axe. */
  readonly states: readonly CheckedState[];
  /**
   * Only for a page that renders nothing and sends on at once: the test
   * that follows it to where it leads. The page it leads to has its own entry.
   */
  readonly sendsOn?: { readonly spec: string; readonly test: string };
}

const A11Y = 'abnahme/barrierefreiheit.spec.ts';

const EMPTY_PERSON = 'the own area of a new person, before anything is there';
const BROKEN_LINKS = 'links that are incomplete or broken say so';

export const PAGES: readonly PageEntry[] = [
  {
    page: 'page.tsx',
    states: [
      {
        state: 'the bell open and empty: «Noch nichts Neues.» (F-96)',
        spec: 'glocke.spec.ts',
        test: 'answers, mentions and new posts ring; opening and marking read them',
      },
      {
        state: 'home page with the feed',
        spec: 'entdecken.spec.ts',
        test: 'the home page shows the feed and leads on to /entdecken',
      },
      {
        state: 'bars closed, all sections, German and English',
        spec: 'startseite.spec.ts',
        test: 'says what Aera is, names the five ways and leads into the onboarding',
      },
      {
        state: 'example profile in its dialog',
        spec: 'startseite.spec.ts',
        test: 'an example profile opens from its bar and is marked as made up',
      },
      {
        state: 'wall of films open, frosted glass wiped off',
        spec: 'startseite.spec.ts',
        test: 'scrolling opens the wall of films and wipes the frosted glass off',
      },
      {
        state: 'every scene at rest with reduced motion',
        spec: 'startseite.spec.ts',
        test: 'with reduced motion every scene rests and no film loads until asked for',
      },
    ],
  },
  {
    page: 'not-found.tsx',
    states: [
      {
        state: 'unknown address and unknown page host, German and English',
        spec: A11Y,
        test: 'an address that leads nowhere shows its own page, in both languages',
      },
    ],
  },
  {
    page: 'abmelden/page.tsx',
    states: [
      {
        state: 'valid link, e-mails ended; broken token',
        spec: 'sammlungen.spec.ts',
        test: 'ends the e-mails of a creator from the link and in the account',
      },
      {
        state: 'the link of a forum e-mail, e-mails about answers ended',
        spec: 'forum-mail.spec.ts',
        test: 'a mention and new answers by e-mail, ended from the e-mail and in the account',
      },
      { state: 'link without a token', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
  {
    page: 'admin/[[...bereich]]/page.tsx',
    states: [
      {
        state: 'queue, report and lock',
        spec: 'moderation.spec.ts',
        test: 'a fan reports a post, the moderation locks it and the team learns why',
      },
      {
        state: 'support, system message and audit log',
        spec: 'moderation.spec.ts',
        test: 'the admin looks up an account, shows a system message and reads the log',
      },
      {
        state: 'support resets a lost second factor (F-34)',
        spec: 'auth.spec.ts',
        test: 'signs in with a recovery code once both factors are lost (F-34)',
      },
      {
        state: 'review before the first payout',
        spec: 'auszahlungskontrolle.spec.ts',
        test: 'the moderation looks at a page before its first payout and releases it (A-1)',
      },
      {
        state: 'payments with their tabs and the key figures',
        spec: 'auszahlungskontrolle.spec.ts',
        test: 'the admin sees disputes, refunds and the platform figures across pages (A-6, A-8)',
      },
      {
        state: 'payment found and the refund dialog',
        spec: 'erstattungen.spec.ts',
        test: 'criterion 9: a purchase refunded in full loses access and gives the share back',
      },
    ],
  },
  {
    page: 'alerts/page.tsx',
    states: [
      {
        state: 'browser source showing an alert',
        spec: 'stream-alerts.spec.ts',
        test: 'F-74 point 2: paid tips from the minimum, new members and purchases reach the source; «Stream» off ends it',
      },
    ],
  },
  {
    page: 'anmelden/bestaetigen/page.tsx',
    states: [
      {
        state: 'second factor asked after a link',
        spec: 'auth.spec.ts',
        test: 'asks for the app code after a link',
      },
      {
        state: 'a recovery code, wrong and right (F-34)',
        spec: 'auth.spec.ts',
        test: 'signs in with a recovery code once both factors are lost (F-34)',
      },
    ],
  },
  {
    page: 'anmelden/link/page.tsx',
    states: [
      {
        state: 'opened in another browser: «Als … anmelden?» (F-33)',
        spec: 'auth.spec.ts',
        test: 'uses a link once, and asks first in another browser (F-33)',
      },
      { state: 'broken token', spec: 'auth.spec.ts', test: 'shows a broken link as broken' },
      { state: 'link without a token', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
  {
    page: 'anmelden/page.tsx',
    states: [
      {
        state: 'the form, then the link sent',
        spec: A11Y,
        test: 'signs in by keyboard alone, with the focus always drawn',
      },
      {
        state: 'after a signed-out visit to the account',
        spec: 'auth.spec.ts',
        test: 'keeps signed-out visitors out of the account',
      },
      {
        state: 'Google sign-in cancelled',
        spec: 'auth.spec.ts',
        test: 'says so when the Google sign-in is cancelled',
      },
    ],
  },
  {
    page: 'anmelden/weiter/page.tsx',
    states: [],
    sendsOn: { spec: 'mein-bereich.spec.ts', test: 'leads a finished onboarding there' },
  },
  {
    page: 'bauteile/page.tsx',
    states: [
      {
        state: 'every component',
        spec: 'gallery.spec.ts',
        test: 'has no serious or critical accessibility findings',
      },
    ],
  },
  {
    page: 'bibliothek/page.tsx',
    states: [
      { state: 'empty', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'posts, audio to pick up where it stopped',
        spec: 'bibliothek.spec.ts',
        test: 'lists what a fan holds and picks audio up where it stopped',
      },
      {
        state: 'a product with its file',
        spec: 'kauf.spec.ts',
        test: 'a fan buys a product with TWINT and finds it in the library',
      },
      {
        state: 'a purchase refunded, with its credit note',
        spec: 'erstattungen.spec.ts',
        test: 'criterion 9: a purchase refunded in full loses access and gives the share back',
      },
      {
        state: 'a paid message refunded',
        spec: 'postfach.spec.ts',
        test: 'criterion 7: a paid message without an answer in time is refunded in full',
      },
      {
        state: 'a post and a product the creator deleted (F-59)',
        spec: 'geloescht.spec.ts',
        test: 'the buyer keeps a deleted post and product in the library',
      },
    ],
  },
  {
    page: 'bibliothek/beitrag/[creatorId]/[postId]/page.tsx',
    states: [
      {
        state: 'a bought post the creator deleted, read in full (F-59)',
        spec: 'geloescht.spec.ts',
        test: 'the buyer keeps a deleted post and product in the library',
      },
    ],
  },
  {
    page: 'entdecken/page.tsx',
    states: [
      {
        state: 'hits, a profile, the saved list',
        spec: 'entdecken.spec.ts',
        test: 'a visitor finds a page, looks at its profile and keeps it on the device, then in the account',
      },
      { state: 'no hit', spec: A11Y, test: 'the discovery feed without a hit' },
    ],
  },
  {
    page: 'konto/benachrichtigungen/page.tsx',
    states: [
      { state: 'empty', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'pages followed, e-mails switched off',
        spec: 'sammlungen.spec.ts',
        test: 'ends the e-mails of a creator from the link and in the account',
      },
      {
        state: 'the card «Forum» with its two switches per page',
        spec: 'forum-mail.spec.ts',
        test: 'a mention and new answers by e-mail, ended from the e-mail and in the account',
      },
    ],
  },
  {
    page: 'konto/daten/page.tsx',
    states: [
      { state: 'empty', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'export written and ready',
        spec: 'bibliothek.spec.ts',
        test: 'writes the export, sends an e-mail and hands out the archive',
      },
      {
        state: 'personal recommendation and its history',
        spec: 'entdecken.spec.ts',
        test: 'the personal recommendation is switched on, learns, forgets and is switched off',
      },
      {
        state: 'the dialog to delete the account',
        spec: 'konto-loeschen.spec.ts',
        test: 'deletes a fan’s account after the address is typed again',
      },
      {
        state: 'deletion blocked, with the reasons',
        spec: 'konto-loeschen.spec.ts',
        test: 'waits while money is on its way, then closes the payout account at Stripe (F-54)',
      },
    ],
  },
  {
    page: 'konto/geloescht/page.tsx',
    states: [
      {
        state: 'account deleted',
        spec: 'konto-loeschen.spec.ts',
        test: 'deletes a fan’s account after the address is typed again',
      },
    ],
  },
  {
    page: 'konto/mitgliedschaften/page.tsx',
    states: [
      {
        state: 'the bell in the head, open with a new post, a mention and new answers (F-96, F-97)',
        spec: 'glocke.spec.ts',
        test: 'answers, mentions and new posts ring; opening and marking read them',
      },
      { state: 'empty', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'an active membership',
        spec: 'mitgliedschaften.spec.ts',
        test: 'a fan joins with a card; the member post opens without a reload',
      },
      {
        state: 'two memberships paid by one TWINT mandate',
        spec: 'mitgliedschaften.spec.ts',
        test: 'TWINT: the mandate of the first membership pays a second one at another creator',
      },
      {
        state: 'paused',
        spec: 'mitgliedschaften.spec.ts',
        test: 'a pause of one month costs nothing, then the membership runs on by itself',
      },
      {
        state: 'changing the tier',
        spec: 'mitgliedschaften.spec.ts',
        test: 'a change up is paid at once after 3-D Secure; a change down waits for the period end',
      },
      {
        state: 'cancelling with the discount, cancelled',
        spec: 'mitgliedschaften.spec.ts',
        test: 'cancelling asks why, offers the discount the creator set, and can be taken back',
      },
      {
        state: 'payment failed, then ended',
        spec: 'zahlungsrettung.spec.ts',
        test: 'the grace period runs out: reminder, the end, access gone, e-mail',
      },
      {
        state: 'refunded and ended',
        spec: 'erstattungen.spec.ts',
        test: 'a membership refunded in full ends at once',
      },
      {
        state: 'the page runs out',
        spec: 'auslaufen.spec.ts',
        test: 'F-13: the page runs out for its members, with the own message; taken back, it stays',
      },
    ],
  },
  {
    page: 'konto/postfach/page.tsx',
    states: [
      { state: 'empty', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'a paid message refunded after the deadline',
        spec: 'postfach.spec.ts',
        test: 'criterion 7: a paid message without an answer in time is refunded in full',
      },
      {
        state: 'a message answered',
        spec: 'postfach.spec.ts',
        test: 'an answer in time plans the creator’s share',
      },
    ],
  },
  {
    page: 'konto/sicherheit/page.tsx',
    states: [
      {
        state: 'the bell in the head: «{Seite} hat dir im Postfach geantwortet» (F-96)',
        spec: 'glocke.spec.ts',
        test: 'a broadcast and an answer in the inbox ring the fan',
      },
      { state: 'a new account', spec: A11Y, test: EMPTY_PERSON },
      {
        state: 'signed in by link, no second factor',
        spec: 'auth.spec.ts',
        test: 'opens a studio with a link by e-mail',
      },
      {
        state: 'setting up the authenticator app',
        spec: 'auth.spec.ts',
        test: 'asks for the app code after a link',
      },
      {
        state: 'the recovery codes, shown once (F-34)',
        spec: 'auth.spec.ts',
        test: 'signs in with a recovery code once both factors are lost (F-34)',
      },
      {
        state: 'a passkey and the dialog to remove it',
        spec: 'auth.spec.ts',
        test: 'signs in with a passkey in one step',
      },
    ],
  },
  {
    page: 'mein-bereich/page.tsx',
    states: [
      {
        state: 'the bell of the team: a mention of the page under its name (F-96)',
        spec: 'glocke.spec.ts',
        test: 'answers, mentions and new posts ring; opening and marking read them',
      },
      {
        state: 'editing on the page',
        spec: 'mein-bereich.spec.ts',
        test: 'edits the page where it stands and keeps it',
      },
      {
        state: 'as fans see it',
        spec: 'mein-bereich.spec.ts',
        test: 'shows the page as fans see it',
      },
      {
        state: 'a section hidden from fans, with the side column (F-91)',
        spec: 'mein-bereich.spec.ts',
        test: 'hides a section from fans and shows it again (F-91)',
      },
      {
        state: 'the tier dialog',
        spec: 'mein-bereich.spec.ts',
        test: 'creates, edits, deletes and restores tiers',
      },
      {
        state: 'the product dialog',
        spec: 'mein-bereich.spec.ts',
        test: 'sells a file and changes the main currency',
      },
      {
        state: 'onboarding not finished',
        spec: 'mein-bereich.spec.ts',
        test: 'asks to finish the onboarding first',
      },
      {
        state: 'the post dialog',
        spec: 'beitraege.spec.ts',
        test: 'writes a post with a paywall mark and opens it to members only',
      },
      {
        state: 'blurred pictures and the glass dialog',
        spec: 'milchglas.spec.ts',
        test: 'shows locked pictures only blurred and follows the page’s glass',
      },
      {
        state: 'the checklist and publishing',
        spec: 'veroeffentlichen.spec.ts',
        test: 'leads through the checklist to a live page and back',
      },
      {
        state: 'the payout dialog from the checklist',
        spec: 'auszahlung.spec.ts',
        test: 'sets up the payout from the checklist at Stripe and comes back',
      },
      {
        state: 'taking the page offline',
        spec: 'auslaufen.spec.ts',
        test: 'F-13: the page runs out for its members, with the own message; taken back, it stays',
      },
      {
        state: 'the «Erstellen» menu and a dialog by keyboard',
        spec: A11Y,
        test: 'keeps the focus inside a dialog of the product and gives it back',
      },
    ],
  },
  {
    page: 'seite/[adresse]/[reiter]/page.tsx',
    states: [
      {
        state: '«Forum» with the bell open after the topic was read, one row still new (F-96)',
        spec: 'glocke.spec.ts',
        test: 'answers, mentions and new posts ring; opening and marking read them',
      },
      {
        state: '«Beiträge» and «Mitgliedschaft» as views of their own (F-91)',
        spec: 'reiter.spec.ts',
        test: 'the tabs are views with their own address',
      },
      {
        state:
          '«Kanäle»: a locked channel for visitors and fans, a message, a thread on a phone beside or in place of the channel, a deleted message (F-98)',
        spec: 'kanaele.spec.ts',
        test: 'the team sets up channels, fans chat in them and answer in threads',
      },
      {
        state: '«Forum»: areas, a closed area, a topic with answers (F-94)',
        spec: 'forum.spec.ts',
        test: 'the team sets up areas, fans read what they may and answer',
      },
      {
        state:
          '«Forum»: rules in «Thema erstellen», a chosen answer, a topic closed for answers, the filter by label (F-95)',
        spec: 'forum.spec.ts',
        test: 'labels, rules, pins, closing and the chosen answer (Teil 6b-1, F-95)',
      },
      {
        state:
          '«Forum»: «Melden» on a topic and an answer, the sign-in for visitors, a report sent twice (F-95)',
        spec: 'forum.spec.ts',
        test: 'fans report to the team, which removes or dismisses (Teil 6b-2a, F-95)',
      },
      {
        state:
          '«Forum»: «Wird geprüft» on a waiting topic and answer, seen by their author alone (F-95)',
        spec: 'forum.spec.ts',
        test: 'the filter and the first post wait for the team, which releases or declines (Teil 6b-2b, F-95)',
      },
      {
        state:
          '«Forum»: a muted fan and a blocked fan read on, with the note why they write no more (F-95)',
        spec: 'forum.spec.ts',
        test: 'the team mutes a fan for days or blocks them; they read on (Teil 6b-2c, F-95)',
      },
      {
        state:
          '«Forum»: «Gefolgt» and «Gespeichert», empty and with «1 neue Antwort», «Folgen» and «Speichern» in a topic (F-96)',
        spec: 'forum.spec.ts',
        test: 'fans follow and save topics and see the new answers (Teil 6c-1, F-96)',
      },
      {
        state:
          '«Forum»: the search with hits, nothing found in a locked area, «Suche löschen» (F-96)',
        spec: 'forum.spec.ts',
        test: 'fans search the forum, only where they may read (Teil 6c-2, F-96)',
      },
      {
        state:
          '«Forum»: the «@» suggestions in the answer and in a new topic, «Niemand mit diesem Namen gefunden.», the highlighted mention (F-96)',
        spec: 'forum.spec.ts',
        test: 'fans mention members and the team with «@» (Teil 6c-3, F-96)',
      },
    ],
  },
  {
    page: 'seite/[adresse]/links/page.tsx',
    states: [
      {
        state: 'the links of a live page',
        spec: 'veroeffentlichen.spec.ts',
        test: 'shows the page, its links, sitemap and robots',
      },
    ],
  },
  {
    page: 'seite/[adresse]/page.tsx',
    states: [
      {
        state: 'the bell of a signed-in fan: «{Seite} hat dir eine Nachricht geschickt» (F-96)',
        spec: 'glocke.spec.ts',
        test: 'a broadcast and an answer in the inbox ring the fan',
      },
      {
        state: 'a live page',
        spec: 'veroeffentlichen.spec.ts',
        test: 'shows the page, its links, sitemap and robots',
      },
      {
        state: 'the head with figures, «Beliebt» and the visitor bar (F-91)',
        spec: 'seitenkopf.spec.ts',
        test: 'members, posts and «Beliebt» in the head; the creator hides the count (F-91)',
      },
      {
        state: 'the tiers by the year (F-91)',
        spec: 'seitenkopf.spec.ts',
        test: '«Jährlich» shows the yearly prices and joins for a year',
      },
      {
        state: '«Start» with the posts in short (F-91)',
        spec: 'reiter.spec.ts',
        test: 'the tabs are views with their own address',
      },
      {
        state: 'the draft, for its team',
        spec: 'mein-bereich.spec.ts',
        test: 'shows the draft only to its team',
      },
      {
        state: 'pictures and a poll',
        spec: 'beitraege.spec.ts',
        test: 'shows pictures and a poll on the page itself',
      },
      {
        state: 'a guest buying a post',
        spec: 'kauf.spec.ts',
        test: 'a guest unlocks a post with a card, without reloading',
      },
      {
        state: 'joining as a member',
        spec: 'mitgliedschaften.spec.ts',
        test: 'a fan joins with a card; the member post opens without a reload',
      },
      {
        state: 'a purchase locked by a dispute',
        spec: 'erstattungen.spec.ts',
        test: 'a dispute locks the purchase; lost it stays locked, won it opens again',
      },
      {
        state: 'the page running out, for a member',
        spec: 'auslaufen.spec.ts',
        test: 'F-13: the page runs out for its members, with the own message; taken back, it stays',
      },
    ],
  },
  {
    page: 'start/[schritt]/page.tsx',
    states: [
      {
        state: 'every step from the name to the draft',
        spec: 'onboarding.spec.ts',
        test: 'goes from the name to the draft as in the template',
      },
      {
        state: 'the consent step under 18',
        spec: 'onboarding.spec.ts',
        test: 'asks a parent to consent under 18',
      },
    ],
  },
  {
    page: 'start/page.tsx',
    states: [
      {
        state: 'the start, then the link sent',
        spec: 'auth.spec.ts',
        test: 'opens a studio with a link by e-mail',
      },
    ],
  },
  {
    page: 'studio/[[...bereich]]/page.tsx',
    states: [
      {
        state: 'every area of a new page, empty',
        spec: A11Y,
        test: 'the studio of a new page, area by area, before anything is there',
      },
      {
        state: 'the areas and an unknown area',
        spec: 'studio.spec.ts',
        test: 'opens as the third mode and goes through its areas',
      },
      {
        state: 'members found, noted, exported',
        spec: 'studio.spec.ts',
        test: 'lists, finds and notes the members and exports them',
      },
      {
        state: 'a post in the editor: preview, draft, glass',
        spec: 'beitrag-editor.spec.ts',
        test: 'writes a post with the guests’ preview, keeps the draft and publishes it',
      },
      {
        state: 'a post with a picture in the editor',
        spec: 'beitrag-editor.spec.ts',
        test: 'plans a post, discards changes on leaving and takes pictures',
      },
      {
        state: 'posts and offers',
        spec: 'studio.spec.ts',
        test: 'shows the posts and offers and opens them for editing',
      },
      {
        state: 'income as the ledger booked it',
        spec: 'einnahmen.spec.ts',
        test: 'criterion 8: the studio shows each payment as the ledger booked it',
      },
      {
        state: 'the payout and its rhythm',
        spec: 'auszahlung.spec.ts',
        test: 'sets up the payout from the Studio and changes the rhythm',
      },
      {
        state: 'payouts held, with the reason',
        spec: 'auszahlungskontrolle.spec.ts',
        test: 'an admin holds payouts with a reason the owner reads, and releases them (A-4)',
      },
      {
        state: 'stream alerts',
        spec: 'stream-alerts.spec.ts',
        test: 'F-74: set, test, link and show in the browser source; a new link ends the old one',
      },
      {
        state: 'the inbox and an answer',
        spec: 'postfach.spec.ts',
        test: 'an answer in time plans the creator’s share',
      },
      {
        state: '«Community» › «Kanäle»: the channel dialog, a message of the team, a thread (F-98)',
        spec: 'kanaele.spec.ts',
        test: 'the team sets up channels, fans chat in them and answer in threads',
      },
      {
        state: '«Community» › «Forum»: areas, the area dialog, a poll (F-94)',
        spec: 'forum.spec.ts',
        test: 'the team sets up areas, fans read what they may and answer',
      },
      {
        state:
          '«Community» › «Forum»: «Regeln» and «Kennzeichen» with their dialogs, an announcement, «Thema verwalten» (F-95)',
        spec: 'forum.spec.ts',
        test: 'labels, rules, pins, closing and the chosen answer (Teil 6b-1, F-95)',
      },
      {
        state:
          '«Community» › «Forum»: «Moderation» with open reports, «Gemeldet», the queue, «Entfernen» with a reason (F-95)',
        spec: 'forum.spec.ts',
        test: 'fans report to the team, which removes or dismisses (Teil 6b-2a, F-95)',
      },
      {
        state:
          '«Community» › «Forum»: the two switches, «Wörter bearbeiten», «Beiträge freigeben» with «Freigeben» and «Ablehnen» (F-95)',
        spec: 'forum.spec.ts',
        test: 'the filter and the first post wait for the team, which releases or declines (Teil 6b-2b, F-95)',
      },
      {
        state:
          '«Community» › «Forum»: «Stummschalten» with 1, 7 or 30 days or «Sperren», the list with «Aufheben» (F-95)',
        spec: 'forum.spec.ts',
        test: 'the team mutes a fan for days or blocks them; they read on (Teil 6b-2c, F-95)',
      },
      {
        state: 'a failed payment of a member',
        spec: 'zahlungsrettung.spec.ts',
        test: 'criterion 5: a new card through the link, without signing in; no break in access',
      },
      {
        state: 'a deleted member',
        spec: 'konto-loeschen.spec.ts',
        test: 'takes a creator’s page down, and the studio shows a deleted member',
      },
    ],
  },
  {
    page: 'zahlung/page.tsx',
    states: [
      {
        state: 'a new card through the link',
        spec: 'zahlungsrettung.spec.ts',
        test: 'criterion 5: a new card through the link, without signing in; no break in access',
      },
      {
        state: 'the payment no longer open',
        spec: 'zahlungsrettung.spec.ts',
        test: 'the grace period runs out: reminder, the end, access gone, e-mail',
      },
      { state: 'link without a token, broken token', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
  {
    page: 'auszahlung-einrichten/page.tsx',
    states: [
      {
        state: 'the guardian sets up the payout account with their link (F-53)',
        spec: 'auszahlung-link.spec.ts',
        test: 'lets the guardian set up the account on their own device',
      },
      { state: 'link incomplete or unknown', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
  {
    page: 'widerspruch/page.tsx',
    states: [
      {
        state: 'the appeal against a lock with the link of its e-mail, filed and answered (F-49)',
        spec: 'moderation.spec.ts',
        test: 'a fan reports a post, the moderation locks it and the team learns why',
      },
      { state: 'link incomplete or unknown', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
  {
    page: 'zustimmung/page.tsx',
    states: [
      {
        state: 'the consent of a parent',
        spec: 'onboarding.spec.ts',
        test: 'asks a parent to consent under 18',
      },
      { state: 'link incomplete or unknown', spec: A11Y, test: BROKEN_LINKS },
    ],
  },
];
