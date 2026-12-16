'use client';

import { Button, ButtonLink, Dialog, Icon, TextAreaField, TextButton, TextField } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { securityPathFrom } from '../../auth/return-path';
import { useGeneralError } from '../onboarding/steps/common';
import {
  canPlanClosure,
  closureBody,
  closureFormProblems,
  closureProblemField,
  closureTextLength,
  closureTextOver,
  EMPTY_CLOSURE_FORM,
  hasClosureProblems,
  type ClosureForm,
  type ClosureFormProblems,
  type ClosureStart,
  type ClosureView,
} from './closure';
import { MY_AREA_PATH } from './model';
import { toLocalInput } from './posts';
import styles from './LaunchRail.module.css';
import offerStyles from './OfferDialogs.module.css';
import postStyles from './PostDialog.module.css';

/** What a closure is started with, as POST …/page/closure takes it. */
export type ClosureBody = ReturnType<typeof closureBody>;

/** A code the API answers with, as the field it belongs to. */
function serverProblems(code: string): ClosureFormProblems | null {
  const field = closureProblemField(code);
  if (field === 'text') return { text: code === 'message_empty' ? 'empty' : 'too_long', at: null };
  if (field === 'at') {
    return { text: null, at: code === 'send_at_in_past' ? 'in_past' : 'too_late' };
  }
  return null;
}

/**
 * «Seite offline nehmen?» while fans pay (section 20a; F-13, F-69): the
 * page runs out instead of going offline at once, and the members get a
 * message, Aera's suggestion or the creator's own words, now or at a
 * planned time before the first paid period ends.
 */
export function ClosureDialog({
  pageName,
  start,
  secondFactor,
  onStart,
  onClosed,
}: {
  pageName: string;
  start: ClosureStart;
  /** Starting needs a passkey or an authenticator app (F-07, F-69). */
  secondFactor: boolean;
  /** Null once the page runs out (or the dialog has nothing left to do), else the API's code. */
  onStart: (body: ClosureBody) => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('page.closure');
  const l = useTranslations('page.launch');
  const mail = useTranslations('email.pageClosing');
  const common = useTranslations('common');
  const format = useFormatter();
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [form, setForm] = useState<ClosureForm>(EMPTY_CLOSURE_FORM);
  // «Now» for the limits of the date field and the checks; it moves on with each attempt.
  const [now, setNow] = useState(() => new Date());
  const [submitted, setSubmitted] = useState(false);
  const [fromServer, setFromServer] = useState<ClosureFormProblems | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsFactor, setNeedsFactor] = useState(!secondFactor);
  const [problem, setProblem] = useState<string | null>(null);
  const formId = useId();
  const ids = (name: string) => `${formId}-${name}`;
  const first = useRef<HTMLInputElement>(null);
  const setUp = useRef<HTMLAnchorElement>(null);

  const canPlan = canPlanClosure(start, now);
  const latest = format.dateTime(new Date(start.latestSendAt), {
    dateStyle: 'long',
    timeStyle: 'short',
  });
  const own = submitted ? closureFormProblems(form, start, now) : null;
  const shown: ClosureFormProblems = {
    text: own?.text ?? fromServer?.text ?? null,
    at: own?.at ?? fromServer?.at ?? null,
  };
  const length = closureTextLength(form.text);

  function change(next: Partial<ClosureForm>) {
    setForm((current) => ({ ...current, ...next }));
    setFromServer(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const at = new Date();
    setNow(at);
    setSubmitted(true);
    setFromServer(null);
    setProblem(null);
    if (hasClosureProblems(closureFormProblems(form, start, at))) {
      const formElement = event.currentTarget;
      // The field that is wrong says so once rendered; it gets the focus.
      requestAnimationFrame(() =>
        formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    setBusy(true);
    void onStart(closureBody(form)).then((code) => {
      setBusy(false);
      if (code === null) {
        setOpen(false);
        return;
      }
      if (code === 'second_factor_setup_required' || code === 'second_factor_required') {
        setNeedsFactor(true);
        return;
      }
      const field = serverProblems(code);
      if (field === null) setProblem(general(code));
      else setFromServer(field);
    });
  }

  const textError =
    shown.text === 'empty'
      ? t('errors.empty')
      : shown.text === 'too_long'
        ? t('errors.tooLong', {
            count: Math.max(1, closureTextOver(form.text, start.messageMaxLength)),
          })
        : undefined;
  const atError =
    shown.at === 'invalid'
      ? t('errors.timeInvalid')
      : shown.at === 'in_past'
        ? t('errors.inPast')
        : shown.at === 'too_late'
          ? t('errors.tooLate', { date: latest })
          : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={needsFactor ? setUp : first}
      actions={
        <>
          {needsFactor ? (
            <ButtonLink ref={setUp} href={securityPathFrom(MY_AREA_PATH)}>
              {l('secondFactorAction')}
            </ButtonLink>
          ) : (
            <Button type="submit" form={formId} loading={busy}>
              {t('confirm')}
            </Button>
          )}
          <TextButton onClick={() => setOpen(false)}>{t('cancel')}</TextButton>
        </>
      }
    >
      <ul className={styles.plain}>
        <li>
          <Icon name="lock" />
          <span>{t('factMembers')}</span>
        </li>
        <li>
          <Icon name="tick" />
          <span>{t('factRenew')}</span>
        </li>
        <li>
          <Icon name="tick" />
          <span>{t('factWithdraw')}</span>
        </li>
      </ul>
      {needsFactor && <p className={styles.note}>{t('secondFactor')}</p>}
      <form id={formId} className={offerStyles.form} onSubmit={submit} noValidate>
        <fieldset className={postStyles.fieldset}>
          <legend>{t('messageLegend')}</legend>
          <div className={postStyles.choices}>
            <label className={postStyles.choice}>
              <input
                ref={first}
                type="radio"
                name={ids('message')}
                value="suggested"
                checked={form.message === 'suggested'}
                onChange={() => change({ message: 'suggested' })}
              />
              <i aria-hidden="true" />
              <b>{t('suggested')}</b>
              <small>{mail('suggested', { page: pageName })}</small>
            </label>
            <label className={postStyles.choice}>
              <input
                type="radio"
                name={ids('message')}
                value="custom"
                checked={form.message === 'custom'}
                onChange={() => change({ message: 'custom' })}
              />
              <i aria-hidden="true" />
              <b>{t('custom')}</b>
            </label>
          </div>
          {form.message === 'suggested' ? (
            <p className={offerStyles.hint}>{t('previewFacts')}</p>
          ) : (
            <TextAreaField
              id={ids('text')}
              label={t('textLabel')}
              hint={
                <>
                  {t('textHint', { intro: mail('own', { page: pageName }) })}{' '}
                  {t('textCount', { count: length, max: start.messageMaxLength })}
                </>
              }
              error={textError}
              rows={5}
              value={form.text}
              onChange={(event) => change({ text: event.target.value })}
            />
          )}
        </fieldset>
        <fieldset className={postStyles.fieldset}>
          <legend>{t('whenLegend')}</legend>
          {canPlan ? (
            <>
              <div className={postStyles.choices}>
                <label className={postStyles.choice}>
                  <input
                    type="radio"
                    name={ids('when')}
                    value="now"
                    checked={form.when === 'now'}
                    onChange={() => change({ when: 'now' })}
                  />
                  <i aria-hidden="true" />
                  <b>{t('now')}</b>
                </label>
                <label className={postStyles.choice}>
                  <input
                    type="radio"
                    name={ids('when')}
                    value="planned"
                    checked={form.when === 'planned'}
                    onChange={() => change({ when: 'planned' })}
                  />
                  <i aria-hidden="true" />
                  <b>{t('planned')}</b>
                </label>
              </div>
              {form.when === 'planned' && (
                <TextField
                  id={ids('at')}
                  label={t('atLabel')}
                  hint={t('atHint', { date: latest })}
                  type="datetime-local"
                  className={postStyles.dateInput}
                  min={toLocalInput(now)}
                  max={toLocalInput(start.latestSendAt)}
                  value={form.at}
                  error={atError}
                  onChange={(event) => change({ at: event.target.value })}
                />
              )}
            </>
          ) : (
            <p className={offerStyles.hint}>{t('onlyNow')}</p>
          )}
        </fieldset>
        {problem !== null && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * «Seite online lassen?»: withdraws the closure (F-69). Memberships it
 * ended renew again; members who were told get an e-mail that the page
 * stays online.
 */
export function WithdrawClosureDialog({
  closure,
  secondFactor,
  onWithdraw,
  onClosed,
}: {
  closure: ClosureView;
  secondFactor: boolean;
  /** Null once withdrawn (or nothing is left to withdraw), else the API's code. */
  onWithdraw: () => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('page.closure');
  const l = useTranslations('page.launch');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [needsFactor, setNeedsFactor] = useState(!secondFactor);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const setUp = useRef<HTMLAnchorElement>(null);

  function withdraw() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    void onWithdraw().then((code) => {
      setBusy(false);
      if (code === null) setOpen(false);
      else if (code === 'second_factor_setup_required' || code === 'second_factor_required') {
        setNeedsFactor(true);
      } else setProblem(general(code));
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('withdrawTitle')}
      lede={t('withdrawLede')}
      closeLabel={common('close')}
      initialFocusRef={needsFactor ? setUp : confirm}
      actions={
        <>
          {needsFactor ? (
            <ButtonLink ref={setUp} href={securityPathFrom(MY_AREA_PATH)}>
              {l('secondFactorAction')}
            </ButtonLink>
          ) : (
            <Button ref={confirm} loading={busy} onClick={withdraw}>
              {t('withdrawConfirm')}
            </Button>
          )}
          <TextButton onClick={() => setOpen(false)}>{t('cancel')}</TextButton>
        </>
      }
    >
      <ul className={styles.plain}>
        <li>
          <Icon name="tick" />
          <span>{t('withdrawResume')}</span>
        </li>
        <li>
          <Icon name="talk" />
          <span>{closure.sentAt === null ? t('withdrawUnsent') : t('withdrawMailed')}</span>
        </li>
      </ul>
      {needsFactor && <p className={styles.note}>{t('withdrawSecondFactor')}</p>}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}
