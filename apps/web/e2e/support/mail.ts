import { expect } from '@playwright/test';

// Mailpit from Docker Compose catches every e-mail the worker sends.
const MAIL_UI = `http://127.0.0.1:${process.env.MAIL_UI_PORT ?? '8025'}`;
const LINK = /https?:\/\/\S+\/anmelden\/link#token=[\w-]+/g;

interface MailList {
  messages: { ID: string }[];
}

async function linksTo(address: string): Promise<string[]> {
  const query = new URLSearchParams({ query: `to:"${address}"` });
  const list = (await (await fetch(`${MAIL_UI}/api/v1/search?${query}`)).json()) as MailList;
  const links: string[] = [];
  for (const { ID } of list.messages) {
    const message = (await (await fetch(`${MAIL_UI}/api/v1/message/${ID}`)).json()) as {
      Text: string;
    };
    links.push(...(message.Text.match(LINK) ?? []));
  }
  return links;
}

/**
 * Waits for the sign-in mail number `count` to `address` (Mailpit lists the
 * newest first) and returns its link.
 */
export async function signInLink(address: string, count = 1): Promise<string> {
  let links: string[] = [];
  await expect
    .poll(async () => (links = await linksTo(address)).length, {
      message: `sign-in mail ${count} to ${address}`,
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
