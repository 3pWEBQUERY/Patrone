import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './Badge.module.css';

export type BadgeTone = 'default' | 'draft' | 'live' | 'warn' | 'off';

export interface BadgeProps {
  tone?: BadgeTone;
  icon?: IconName;
  children: ReactNode;
}

/** Small status label: draft, live, payment open, cancelled … */
export function Badge({ tone = 'default', icon, children }: BadgeProps) {
  return (
    <span className={[styles.badge, tone !== 'default' && styles[tone]].filter(Boolean).join(' ')}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

export interface StatusDotProps {
  live: boolean;
  children: ReactNode;
}

/** Page status in the top bar: peach dot for a draft, green ring when live. */
export function StatusDot({ live, children }: StatusDotProps) {
  return (
    <p className={styles.status} data-live={live}>
      <i aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
