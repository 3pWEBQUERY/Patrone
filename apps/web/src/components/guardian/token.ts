/** The token from the link of an e-mail: /zustimmung#token=…, /abmelden#token=… */
export function tokenOf(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token === null || token === '' ? null : token;
}
