import { expect } from '@playwright/test';

// Mailpit from Docker Compose catches every e-mail the worker sends.
const MAIL_UI = `http://127.0.0.1:${process.env.MAIL_UI_PORT ?? '8025'}`;
// With the target of a link asked for on «/anmelden» (F-50), or the page
// a visitor follows (F-41), if any.
const SIGN_IN = /https?:\/\/\S+\/anmelden\/link#token=[\w-]+(?:&(?:ziel=\w+|folgen=[\w-]+))?/g;
const CONSENT = /https?:\/\/\S+\/zustimmung#token=[\w-]+/g;

interface MailList {
  messages: { ID: string }[];
}

async function linksTo(address: string, pattern: RegExp): Promise<string[]> {
  const query = new URLSearchParams({ query: `to:"${address}"` });
  const list = (await (await fetch(`${MAIL_UI}/api/v1/search?${query}`)).json()) as MailList;
  const links: string[] = [];
  for (const { ID } of list.messages) {
    const message = (await (await fetch(`${MAIL_UI}/api/v1/message/${ID}`)).json()) as {
      Text: string;
    };
    links.push(...(message.Text.match(pattern) ?? []));
  }
  return links;
}

/**
 * Waits for the sign-in mail number `count` to `address` (Mailpit lists the
 * newest first) and returns its link.
 */
export function signInLink(address: string, count = 1): Promise<string> {
  return nthLink(address, SIGN_IN, 'sign-in', count);
}

/** The link of the request for consent to the person with parental responsibility. */
export function consentLink(address: string, count = 1): Promise<string> {
  return nthLink(address, CONSENT, 'consent', count);
}

async function nthLink(
  address: string,
  pattern: RegExp,
  kind: string,
  count: number,
): Promise<string> {
  let links: string[] = [];
  await expect
    .poll(async () => (links = await linksTo(address, pattern)).length, {
      message: `${kind} mail ${count} to ${address}`,
      timeout: 20_000,
    })
    .toBeGreaterThanOrEqual(count);
  const link = links[links.length - count];
  if (link === undefined) throw new Error(`no link in mail ${count} to ${address}`);
  return link;
}

/** An address no other test uses. */
export function freshAddress(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

/** Waits for a mail to `address` whose subject holds `subject`; returns its text. */
export async function mailText(address: string, subject: string): Promise<string> {
  const query = new URLSearchParams({ query: `to:"${address}" subject:"${subject}"` });
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const list = (await (await fetch(`${MAIL_UI}/api/v1/search?${query}`)).json()) as MailList;
        id = list.messages[0]?.ID;
        return id !== undefined;
      },
      { message: `mail «${subject}» to ${address}`, timeout: 20_000 },
    )
    .toBe(true);
  const message = (await (await fetch(`${MAIL_UI}/api/v1/message/${id}`)).json()) as {
    Text: string;
  };
  return message.Text;
}
