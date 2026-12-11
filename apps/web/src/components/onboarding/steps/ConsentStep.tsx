'use client';

import { GUARDIAN_NAME_MAX_LENGTH, GUARDIAN_NAME_MIN_LENGTH } from '@aera/domain';
import { Button, TextField } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { EMAIL_PATTERN } from '../../../auth/session';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { Dock, StepTitle, typedEarly, useEarlyInput, useGeneralError } from './common';

type NameProblem = 'nameMissing';
type EmailProblem = 'emailMissing' | 'emailInvalid' | 'emailOwn';

/** Under 18: who consents (ON-9, F-09). «Weiter» sends them the link. */
export function ConsentStep({ state, drafts, setDrafts, submit, back }: StepContext) {
  const t = useTranslations('onboarding.consent');
  const common = useTranslations('common');
  const format = useFormatter();
  const locale = useLocale();
  const general = useGeneralError();
  const draft = drafts.consent;
  const guardian = state.creator?.guardian ?? null;
  const [nameError, setNameError] = useState<NameProblem | null>(null);
  const [emailError, setEmailError] = useState<EmailProblem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  const update = (change: Partial<typeof draft>) =>
    setDrafts((previous) => ({ ...previous, consent: { ...previous.consent, ...change } }));

  useEarlyInput(() => {
    const guardianName = typedEarly(nameRef, draft.guardianName);
    const guardianEmail = typedEarly(emailRef, draft.guardianEmail);
    if (guardianName !== null) update({ guardianName });
    if (guardianEmail !== null) update({ guardianEmail });
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const name = draft.guardianName.trim();
    const email = draft.guardianEmail.trim();
    const nameIssue: NameProblem | null =
      [...name].length < GUARDIAN_NAME_MIN_LENGTH ? 'nameMissing' : null;
    const emailIssue: EmailProblem | null =
      email === ''
        ? 'emailMissing'
        : !EMAIL_PATTERN.test(email)
          ? 'emailInvalid'
          : email.toLowerCase() === state.person.email.toLowerCase()
            ? 'emailOwn'
            : null;
    setNameError(nameIssue);
    setEmailError(emailIssue);
    if (nameIssue !== null) return nameRef.current?.focus();
    if (emailIssue !== null) return emailRef.current?.focus();

    setBusy(true);
    const result = await submit('consent', { guardianName: name, guardianEmail: email, locale });
    setBusy(false);
    if (result.ok) return;
    if (result.code === 'guardian_name_invalid') {
      setNameError('nameMissing');
      nameRef.current?.focus();
    } else if (result.code === 'guardian_email_invalid' || result.code === 'guardian_email_own') {
      setEmailError(result.code === 'guardian_email_own' ? 'emailOwn' : 'emailInvalid');
      emailRef.current?.focus();
    } else {
      setFormError(general(result.code));
    }
  }

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });
  let status: string | null = null;
  if (guardian !== null) {
    if (guardian.status === 'given' && guardian.givenAt !== null) {
      status = t('given', { name: guardian.name, date: date(guardian.givenAt) });
    } else if (guardian.status === 'revoked' && guardian.revokedAt !== null) {
      status = t('revoked', { name: guardian.name, date: date(guardian.revokedAt) });
    } else {
      status = t('requested', { email: guardian.email, date: date(guardian.requestedAt) });
    }
  }

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('title')} second={t('titleSecond')} />
      <p className={styles.lede}>{t('lede')}</p>
      <div className={styles.fields}>
        <TextField
          ref={nameRef}
          size="large"
          label={t('guardianName')}
          value={draft.guardianName}
          maxLength={GUARDIAN_NAME_MAX_LENGTH}
          autoComplete="off"
          error={nameError === null ? undefined : t(nameError)}
          onChange={(event) => {
            setNameError(null);
            update({ guardianName: event.target.value });
          }}
        />
        <TextField
          ref={emailRef}
          size="large"
          type="email"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          label={t('guardianEmail')}
          value={draft.guardianEmail}
          hint={t('hint')}
          error={emailError === null ? undefined : t(emailError)}
          onChange={(event) => {
            setEmailError(null);
            update({ guardianEmail: event.target.value });
          }}
        />
      </div>
      {status !== null && <p className={styles.note}>{status}</p>}
      {formError !== null && (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      )}
      <Dock onBack={back}>
        <Button type="submit" size="large" loading={busy} className={styles.primary}>
          {common('next')}
        </Button>
      </Dock>
    </form>
  );
}
