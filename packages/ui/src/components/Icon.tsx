import type { ReactElement, SVGProps } from 'react';
import styles from './Icon.module.css';

// Line icons from the prototypes (24 × 24, stroke only).
const paths = {
  tick: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  left: <path d="M15 5l-7 7 7 7" />,
  right: <path d="M9 5l7 7-7 7" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  chev: <path d="m6 9 6 6 6-6" />,
  cross: <path d="m6 6 12 12M18 6 6 18" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
    </>
  ),
  camera: (
    <>
      <path d="M3 8h4l2-3h6l2 3h4v12H3z" />
      <circle cx="12" cy="13.5" r="3.4" />
    </>
  ),
  pen: <path d="m4 20 4.5-1L20 7.5 16.5 4 5 15.5zM14 6.5l3.5 3.5" />,
  music: (
    <>
      <path d="M9 17V6l11-2v11M9 9l11-2" />
      <ellipse cx="6.5" cy="18" rx="2.5" ry="2" />
      <ellipse cx="17.5" cy="16" rx="2.5" ry="2" />
    </>
  ),
  doc: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />,
  monitor: <path d="M3.5 4.5h17v11.5h-17zM8.5 20h7M12 16v4" />,
  tag: <path d="M3.5 3.5h8.2l8.8 8.8-8.2 8.2-8.8-8.8zM8 8h.01" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />,
  box: <path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16zM3.5 8 12 12.5 20.5 8M12 12.5v8" />,
  live: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15" />
    </>
  ),
  talk: <path d="M4 5h16v11H9l-5 4z" />,
  file: <path d="M6 3h8l4 4v14H6zM14 3v4h4" />,
  home: <path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />,
  people: (
    <>
      <circle cx="9" cy="8.5" r="3.3" />
      <path d="M2.5 19.5c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5M16 5.4a3.3 3.3 0 0 1 0 6.2M18 14.9c1.8.7 3 2.2 3.5 4.6" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20.5c1-4 4-5.8 7.5-5.8s6.5 1.8 7.5 5.8" />
    </>
  ),
  picture: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4" />
    </>
  ),
  coin: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.8 9.2c-.5-1-1.5-1.6-2.8-1.6-1.7 0-2.9.9-2.9 2.2 0 3 5.8 1.4 5.8 4.4 0 1.3-1.2 2.2-2.9 2.2-1.3 0-2.4-.6-2.9-1.6M12 6v1.6M12 16.4V18" />
    </>
  ),
  chart: <path d="M4 20V4M4 20h16M8.5 16v-4M12.5 16V8M16.5 16v-6" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18.5" cy="12" r="1.2" />
    </>
  ),
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  // From the start page: the watch list, the menu, the search and the categories.
  bookmark: <path d="M6 4h12v17l-6-4-6 4z" />,
  link: (
    <path d="M10 14a4 4 0 0 0 5.7 0l3.2-3.2a4 4 0 0 0-5.7-5.7l-1.1 1.1M14 10a4 4 0 0 0-5.7 0l-3.2 3.2a4 4 0 0 0 5.7 5.7l1.1-1.1" />
  ),
  menu: <path d="M3 7h18M3 12h18M3 17h18" />,
  find: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m16 8-2.5 5.5L8 16l2.5-5.5z" />
    </>
  ),
  photo: (
    <>
      <path d="M3 7h4l2-3h6l2 3h4v13H3z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  art: <path d="m5 15 11-11 4 4L9 19l-6 2zM13.5 6.5l4 4M5 15l4 4" />,
  mic: (
    <>
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8" />
    </>
  ),
  heart: (
    <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />
  ),
  pin: <path d="M9 4h6l-1 6 3.5 3.5h-11L10 10zM12 13.5V21" />,
  // The sections of «Seite» (image 1 of 17.12.2026): drag, show and hide.
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.6" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <path d="M4 4l16 16M10.6 6.1A9 9 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-2.9 3.6M6.4 7.6A16 16 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 4-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  ),
  // The text tools of a post (studio image 6).
  bold: <path d="M7 4.5h6a3.75 3.75 0 0 1 0 7.5H7zM7 12h7a4 4 0 0 1 0 8H7z" />,
  italic: <path d="M10 4.5h8M6 19.5h8M15 4.5l-6 15" />,
  list: <path d="M10 7h10M10 12h10M10 17h10M4.5 7h.01M4.5 12h.01M4.5 17h.01" />,
  bell: <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof paths;
export const iconNames = Object.keys(paths) as IconName[];

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: IconName;
  /** Size in pixels; defaults to 20 as in the prototypes. */
  size?: number;
}

/** Decorative line icon. Always hidden from assistive technology. */
export function Icon({ name, size, className, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={[styles.icon, className].filter(Boolean).join(' ')}
      style={size === undefined ? undefined : { width: size, height: size }}
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
