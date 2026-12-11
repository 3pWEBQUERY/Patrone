/**
 * The address of a creator's page: the subdomain on the platform domain
 * (PRD S-1). Rules as in the onboarding template: 3 to 30 characters of
 * a–z, 0–9 and hyphens, no hyphen at the end. The template's input never
 * produces a leading or a doubled hyphen, so neither is a valid address.
 */

export const ADDRESS_MIN_LENGTH = 3;
export const ADDRESS_MAX_LENGTH = 30;

/**
 * Names nobody may take. The first ten are the ones the template already
 * keeps back; the rest are subdomains the platform itself may need for
 * mail, files and its own environments.
 */
export const RESERVED_ADDRESSES: ReadonlySet<string> = new Set([
  'aera',
  'www',
  'admin',
  'studio',
  'api',
  'app',
  'hilfe',
  'support',
  'login',
  'blog',
  'mail',
  'cdn',
  'static',
  'status',
  'staging',
  'preview',
]);

export type AddressProblem = 'missing' | 'too_short' | 'trailing_hyphen' | 'invalid';

const SHAPE = /^[a-z0-9](?:[a-z0-9]|-(?!-))*$/;

/** What is wrong with the form of an address; null when it may be checked for availability. */
export function addressProblem(address: string): AddressProblem | null {
  if (address === '') return 'missing';
  if (address.length < ADDRESS_MIN_LENGTH) return 'too_short';
  if (address.endsWith('-')) return 'trailing_hyphen';
  if (address.length > ADDRESS_MAX_LENGTH || !SHAPE.test(address)) return 'invalid';
  return null;
}

export function isReservedAddress(address: string): boolean {
  return RESERVED_ADDRESSES.has(address);
}

/**
 * Turns what someone types into an address, as the template does while
 * typing: umlauts spelt out, accents dropped, every other character run
 * becomes one hyphen, no leading hyphen, at most 30 characters. A hyphen at
 * the end stays, so typing «mira-» still works.
 */
export function toAddress(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, ADDRESS_MAX_LENGTH);
}

/** The address proposed from the page name: like toAddress, without a hyphen at the end. */
export function addressFromName(name: string): string {
  return toAddress(name).replace(/-+$/, '');
}

/** Alternatives the template offers for a taken address, in this order. */
export function addressAlternatives(address: string): string[] {
  return ['studio', 'live', 'original']
    .map((suffix) => `${address}-${suffix}`.slice(0, ADDRESS_MAX_LENGTH))
    .filter((candidate) => addressProblem(candidate) === null);
}
