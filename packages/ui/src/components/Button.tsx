import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';
import styles from './Button.module.css';

export type ButtonVariant = 'black' | 'peach' | 'line' | 'white';
export type ButtonSize = 'small' | 'medium' | 'large';

interface CommonProps {
  variant?: ButtonVariant;
  /** small 40 px, medium 48 px (studio, page), large 52 px (onboarding). */
  size?: ButtonSize;
  wide?: boolean;
  icon?: IconName;
  children: ReactNode;
}

export type ButtonProps = CommonProps &
  ComponentPropsWithRef<'button'> & {
    /** Shows a spinner, keeps the width and blocks clicks. */
    loading?: boolean;
  };

export type ButtonLinkProps = CommonProps & ComponentPropsWithRef<'a'> & { href: string };

function pillClass(variant: ButtonVariant, size: ButtonSize, wide: boolean, extra?: string) {
  return [styles.pill, styles[variant], styles[size], wide && styles.wide, extra]
    .filter(Boolean)
    .join(' ');
}

/** Pill-shaped button from the prototypes. Labels start with a verb. */
export function Button({
  variant = 'black',
  size = 'medium',
  wide = false,
  icon,
  loading = false,
  disabled,
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={pillClass(variant, size, wide, className)}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** A link that looks like a pill button. */
export function ButtonLink({
  variant = 'black',
  size = 'medium',
  wide = false,
  icon,
  className,
  children,
  ...rest
}: ButtonLinkProps) {
  return (
    <a className={pillClass(variant, size, wide, className)} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </a>
  );
}

export interface TextButtonProps extends ComponentPropsWithRef<'button'> {
  danger?: boolean;
}

/** Underlined text action for secondary actions. */
export function TextButton({
  danger = false,
  type = 'button',
  className,
  ...rest
}: TextButtonProps) {
  return (
    <button
      type={type}
      className={[styles.textButton, danger && styles.danger, className].filter(Boolean).join(' ')}
      {...rest}
    />
  );
}

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  icon: IconName;
  /** Required: an icon alone has no accessible name. */
  label: string;
  bordered?: boolean;
}

/** Round icon-only button (38 px), e.g. the close button of a dialog. */
export function IconButton({
  icon,
  label,
  bordered = false,
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={[styles.round, bordered && styles.bordered, className].filter(Boolean).join(' ')}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}
