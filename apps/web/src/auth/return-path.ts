import { MY_AREA_PATH } from '../components/page/model';
import { areaOfPath } from '../components/studio/model';
import { SECURITY_PATH } from './session';

/**
 * The way back after setting up a second factor (F-77). A link to the
 * security page names where it came from; the page offers the way back once
 * a factor is added. Only «Mein Bereich» and the studio's own areas count,
 * so the parameter never leads to another site.
 */

export const RETURN_PARAM = 'zurueck';

export interface ReturnTarget {
  readonly href: string;
  readonly kind: 'myArea' | 'studio';
}

/** The security page with the way back to `from`. */
export function securityPathFrom(from: string): string {
  return `${SECURITY_PATH}?${RETURN_PARAM}=${encodeURIComponent(from)}`;
}

/** Where the security page leads back to, or null for anything else. */
export function returnTarget(value: string | string[] | undefined): ReturnTarget | null {
  if (typeof value !== 'string') return null;
  if (value === MY_AREA_PATH) return { href: MY_AREA_PATH, kind: 'myArea' };
  // A path of the studio exactly, as studioPath() writes it: no host, no
  // query, no second slash, nothing a browser would read as another site.
  if (!/^\/studio(\/[a-z]+)?$/.test(value) || areaOfPath(value) === null) return null;
  return { href: value, kind: 'studio' };
}
