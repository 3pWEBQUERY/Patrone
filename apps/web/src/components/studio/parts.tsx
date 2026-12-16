'use client';

import { ButtonLink, useToast } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode, RefObject } from 'react';
import { exportPath, type ExportKind } from './model';
import styles from './Studio.module.css';

/** A figure that is not there (yet), as in the template's tables: «–». */
export const NO_FIGURE = '–';

// ── Building blocks (template: head, kpi, none) ──────────────────────────

/**
 * The head of an area (images of 16.12.2026, F-87): the title with a full
 * stop, a second line in the italic serif and the area's main action. The
 * full stop is set apart from the heading's name, which stays the area's.
 */
export function Head({
  heading,
  title,
  sub,
  action,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  title: string;
  sub?: string;
  action?: ReactNode;
}) {
  return (
    <div className={styles.head}>
      <div className={styles.title}>
        <h1 ref={heading} tabIndex={-1}>
          {title}
          <span aria-hidden="true">.</span>
        </h1>
        {sub !== undefined && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/**
 * A key figure. `also` stands small under the value: another currency of
 * the balance (F-70, point 5); `busy` while the value is still on its way.
 */
export function Kpi({
  label,
  value,
  also,
  note,
  trend,
  busy = false,
}: {
  label: string;
  value: string;
  also?: string | undefined;
  note?: string;
  /** A change shown as a badge, e.g. «+18 % gegenüber gestern» (F-87). */
  trend?: { readonly text: string; readonly tone: 'up' | 'down' | 'flat' } | undefined;
  busy?: boolean;
}) {
  return (
    <div className={styles.kpi} aria-busy={busy || undefined}>
      <span>{label}</span>
      <b>{value}</b>
      {also !== undefined && <small>{also}</small>}
      {trend !== undefined && (
        <small className={styles.trend} data-tone={trend.tone}>
          {trend.text}
        </small>
      )}
      {note !== undefined && <small>{note}</small>}
    </div>
  );
}

export function None({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={styles.none}>
      <b>{title}</b>
      {children}
      {action !== undefined && <div>{action}</div>}
    </div>
  );
}

/**
 * A table without buttons or links that may scroll sideways on a phone: its
 * frame takes the focus, so the keyboard can scroll it too, and it is named
 * for screen readers (as `TableFrame` in the admin area).
 */
export function ReadTable({ title, children }: { title: string; children: ReactNode }) {
  const t = useTranslations('studio');
  return (
    <div className={styles.tableWrap} role="region" aria-label={t('table', { title })} tabIndex={0}>
      {children}
    </div>
  );
}

/**
 * Downloads an export (ST-6): the server writes the file and names it. It
 * needs a second factor; `nothing` says why there is nothing to export yet.
 */
export function ExportLink({
  kind,
  creatorId,
  nothing,
  secondFactor,
  label,
  subject,
}: {
  kind: ExportKind;
  creatorId: string;
  nothing: string | null;
  secondFactor: boolean;
  label: string;
  /** What the link exports, when the label alone repeats in a list. */
  subject?: string | undefined;
}) {
  const t = useTranslations('studio.settings');
  const locale = useLocale();
  const toast = useToast();
  return (
    <ButtonLink
      variant="line"
      size="small"
      icon="download"
      href={exportPath(creatorId, kind, locale)}
      download
      aria-label={subject === undefined ? undefined : `${label}: ${subject}`}
      data-export={kind}
      onClick={(event) => {
        if (!secondFactor) {
          event.preventDefault();
          toast.show(t('secondFactor'));
        } else if (nothing !== null) {
          event.preventDefault();
          toast.show(nothing);
        } else toast.show(t('exportStarted'));
      }}
    >
      {label}
    </ButtonLink>
  );
}
