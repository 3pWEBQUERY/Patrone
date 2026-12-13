'use client';

import { Button, Spinner, TextAreaField } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode, RefObject } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import styles from '../studio/Studio.module.css';
import { isAdminError, REASON_MAX_LENGTH, type ActionView, type PlatformRole } from './model';
import own from './Admin.module.css';

/** What every area of the admin gets from the shell. */
export interface AreaProps {
  heading: RefObject<HTMLHeadingElement | null>;
  /** What the signed-in person may do is the server's to decide; here it only hides buttons. */
  role: PlatformRole;
  /** The signed-in person: nobody locks their own account. */
  userId: string;
  csrfToken: string;
  platform: { domain: string; webOrigin: string };
}

/** The title of an area; it takes the focus when the area changes (as in the studio). */
export function Head({
  heading,
  title,
  action,
}: {
  heading: AreaProps['heading'];
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className={styles.head}>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {action}
    </div>
  );
}

/**
 * A table that may scroll sideways on a phone: its frame takes the focus, so
 * the keyboard can scroll it too, and it is named for screen readers.
 */
export function TableFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className={[styles.tableWrap, own.tableFrame].join(' ')}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      {children}
    </div>
  );
}

export function Lede({ children }: { children: ReactNode }) {
  return <p className={own.lede}>{children}</p>;
}

/** The empty state of a list (template: .none). */
export function None({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.none}>
      <b>{title}</b>
      {children}
    </div>
  );
}

/** Loading, or the failure with «Nochmals versuchen». */
export function Loading({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const t = useTranslations('admin');
  if (!failed) return <Spinner label={t('bar')} />;
  return (
    <p className={styles.none} role="alert">
      <b>{t('loadFailed')}</b>
      <Button variant="line" size="small" onClick={onRetry}>
        {t('retry')}
      </Button>
    </p>
  );
}

/** The text of an API error in the admin: its own codes, then the general ones. */
export function useAdminError(): (code: string) => string {
  const t = useTranslations('admin.errors');
  const general = useGeneralError();
  return (code: string) => (isAdminError(code) ? t(code) : general(code));
}

/** A date with its time, in the platform's time zone (as everywhere in Aera). */
export function useWhen(): (iso: string) => string {
  const format = useFormatter();
  return (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
}

/** The reason of a decision; it goes word for word to the person concerned. */
export function ReasonField({
  value,
  onChange,
  label,
  hint,
  error,
  disabled,
  maxLength = REASON_MAX_LENGTH,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  /** The API's limit for this reason; a decision's by default. */
  maxLength?: number;
}) {
  return (
    <TextAreaField
      label={label}
      hint={hint}
      error={error ?? undefined}
      value={value}
      rows={4}
      maxLength={maxLength}
      required
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** The decisions on something, newest first: who, when, why. */
export function History({ actions, empty }: { actions: readonly ActionView[]; empty: string }) {
  const t = useTranslations('admin.report');
  const when = useWhen();
  if (actions.length === 0) return <p className={own.quiet}>{empty}</p>;
  return (
    <ol className={own.history}>
      {actions.map((action) => (
        <li key={action.id}>
          <b>{t(`action.${action.kind}`)}</b>
          <small>
            {t('actionBy', { email: action.actor.email, date: when(action.createdAt) })}
          </small>
          <p>{action.reason}</p>
        </li>
      ))}
    </ol>
  );
}

/** A plain list of facts: a term and what it is. */
export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode] | null)[] }) {
  return (
    <dl className={own.facts}>
      {rows.flatMap((row) =>
        row === null
          ? []
          : [
              <div key={row[0]}>
                <dt>{row[0]}</dt>
                <dd>{row[1]}</dd>
              </div>,
            ],
      )}
    </dl>
  );
}
