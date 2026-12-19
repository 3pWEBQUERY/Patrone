import type { Messages } from '@aera/i18n';

type Namespace = keyof Messages;

/**
 * The message namespaces the browser needs on a creator's page, the host
 * <address>.<domain>: what the client components of its routes read with
 * useTranslations. The whole catalogue is about 150 KB and went into every
 * page; the page needs about a third of it, and the rest made its HTML twice
 * as large (section 28, part 4: LCP of the creator page).
 *
 * client-messages.test.ts checks this list against the client components of
 * the routes the page host serves: a namespace they read and this list lacks,
 * or one it names and nothing reads, fails the test.
 */
export const PAGE_HOST_NAMESPACES = [
  'auth',
  'bell',
  'channels',
  'checkout',
  'collections',
  'comments',
  'common',
  'errorPage',
  'follow',
  'forum',
  'glass',
  'join',
  'moderation',
  'offers',
  'onboarding',
  'page',
  'posts',
] as const satisfies readonly Namespace[];

/** The given namespaces of a catalogue, for NextIntlClientProvider. */
export function pickMessages(
  messages: Messages,
  namespaces: readonly Namespace[],
): Partial<Messages> {
  return Object.fromEntries(namespaces.map((namespace) => [namespace, messages[namespace]]));
}
