/**
 * The look of a page from the onboarding (PRD ON-5): six colours from the
 * template, or one of the creator's own.
 */

export const PAGE_COLORS = [
  { id: 'peach', hex: '#ffb38c' },
  { id: 'cobalt', hex: '#2c46b8' },
  { id: 'sage', hex: '#8fa36b' },
  { id: 'plum', hex: '#6b4a7a' },
  { id: 'brick', hex: '#c8553a' },
  { id: 'ink', hex: '#242333' },
] as const;

export const DEFAULT_PAGE_COLOR = PAGE_COLORS[0].hex;

const HEX = /^#[0-9a-f]{6}$/;

/** A colour as stored: #rrggbb in lower case; null if it is none. */
export function normalizeColor(value: string): string | null {
  const lower = value.trim().toLowerCase();
  return HEX.test(lower) ? lower : null;
}

export function presetColor(hex: string): (typeof PAGE_COLORS)[number] | undefined {
  return PAGE_COLORS.find((color) => color.hex === hex.toLowerCase());
}

function luminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/** The WCAG contrast ratio of two colours (#rrggbb), from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const INK = '#242333';
const WHITE = '#ffffff';

/**
 * Ink or white, whichever reads better on the colour: the template's rule,
 * which prefers ink as soon as it contrasts at least as well as white.
 */
export function readableOn(hex: string): typeof INK | typeof WHITE {
  const l = luminance(hex);
  return (l + 0.05) / (luminance(INK) + 0.05) >= 1.05 / (l + 0.05) ? INK : WHITE;
}
