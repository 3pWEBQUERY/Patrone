'use client';

import {
  ADDRESS_MAX_LENGTH,
  addressFromName,
  addressProblem,
  isOldEnough,
  PAGE_NAME_MAX_LENGTH,
  pageNameProblem,
  parseBirthDate,
  PLATFORM_TIME_ZONE,
  todayIn,
  toAddress,
  type AddressProblem,
} from '@aera/domain';
import { Button, Dialog, DialogSpacer, Icon, Spinner, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiResult } from '../../../auth/api';
import type { NameDraft, TypedDate } from '../model';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { Dock, StepTitle, typedEarly, useEarlyInput, useGeneralError } from './common';

type AddressCheck =
  | { readonly kind: 'idle' }
  | { readonly kind: 'invalid'; readonly problem: AddressProblem }
  | {
      readonly kind: 'checking';
      readonly address: string;
      readonly delay: number;
      readonly number: number;
    }
  | { readonly kind: 'free'; readonly address: string }
  | { readonly kind: 'taken'; readonly alternatives: readonly string[] }
  | { readonly kind: 'failed'; readonly code: string };

interface AddressView {
  status: 'free' | 'taken' | 'reserved' | 'invalid';
  problem: AddressProblem | null;
  alternatives: string[];
}

/** Waits this long after the last keystroke before asking, as the template does. */
const CHECK_DELAY_MS = 320;
/** Gives up on an answer after this long, so the status never hangs at «checking». */
const CHECK_TIMEOUT_MS = 10_000;

function resultOf(answer: ApiResult<AddressView>, address: string): AddressCheck {
  if (!answer.ok) return { kind: 'failed', code: answer.code };
  if (answer.data.status === 'free') return { kind: 'free', address };
  if (answer.data.status === 'invalid') {
    return { kind: 'invalid', problem: answer.data.problem ?? 'invalid' };
  }
  return { kind: 'taken', alternatives: answer.data.alternatives };
}

/**
 * Asks the API whether an address is free (template: checkSlug with
 * lookupAddress). Only the answer to the latest question counts.
 *
 * The question itself is state, and an effect asks it: a timer that lived
 * outside React's lifecycle got lost when React mounted the step again
 * (an input replayed while hydrating, then StrictMode's second mount).
 */
function useAddressCheck() {
  const [check, setCheck] = useState<AddressCheck>({ kind: 'idle' });
  const sequence = useRef(0);
  const waiting = useRef<{ number: number; resolve: (result: AddressCheck) => void } | null>(null);
  const latest = useRef<Promise<AddressCheck>>(Promise.resolve({ kind: 'idle' }));

  useEffect(() => {
    if (check.kind !== 'checking') return;
    const { address, delay, number } = check;
    const controller = new AbortController();
    let cancelled = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      limit = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
      void callApi<AddressView>(`/v1/onboarding/addresses?address=${encodeURIComponent(address)}`, {
        signal: controller.signal,
      }).then((answer) => {
        clearTimeout(limit);
        if (cancelled) return;
        const result = resultOf(answer, address);
        setCheck(result);
        if (waiting.current?.number === number) {
          waiting.current.resolve(result);
          waiting.current = null;
        }
      });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(limit);
      controller.abort();
    };
  }, [check]);

  const run = useCallback(
    (address: string, options: { strict?: boolean; immediate?: boolean } = {}) => {
      const number = ++sequence.current;
      waiting.current?.resolve({ kind: 'idle' });
      waiting.current = null;
      const settled = (result: AddressCheck) => {
        setCheck(result);
        latest.current = Promise.resolve(result);
        return latest.current;
      };
      if (address === '' && options.strict !== true) return settled({ kind: 'idle' });
      const problem = addressProblem(address);
      if (problem !== null) return settled({ kind: 'invalid', problem });
      latest.current = new Promise<AddressCheck>((resolve) => {
        waiting.current = { number, resolve };
      });
      setCheck({
        kind: 'checking',
        address,
        delay: options.immediate === true ? 0 : CHECK_DELAY_MS,
        number,
      });
      return latest.current;
    },
    [],
  );

  return {
    check,
    run,
    /** The answer to the latest question, once it is there. */
    settled: () => latest.current,
  };
}

type BirthProblem = 'birthDateMissing' | 'birthDateInvalid' | 'tooYoung';

function birthProblem(date: TypedDate): BirthProblem | null {
  const today = todayIn(PLATFORM_TIME_ZONE, new Date());
  const birth = parseBirthDate(date.day, date.month, date.year, today);
  if (!birth.ok) return birth.problem === 'missing' ? 'birthDateMissing' : 'birthDateInvalid';
  return isOldEnough(birth.date, today) ? null : 'tooYoung';
}

type NameProblem = 'missing' | 'tooShort';

function nameProblem(name: string): NameProblem | null {
  const problem = pageNameProblem(name);
  if (problem === 'missing') return 'missing';
  // Longer names cannot be typed: the field stops at the limit.
  return problem === null ? null : 'tooShort';
}

/** Step 1: name, address and birth date (ON-2, ON-9), with the consent to measure (F-08). */
export function NameStep({ state, drafts, setDrafts, submit, announce }: StepContext) {
  const t = useTranslations('onboarding');
  const common = useTranslations('common');
  const general = useGeneralError();
  const draft = drafts.name;
  // F-37: once the payout is set up, the date stays as it is.
  const locked = state.person.birthDateLocked;
  const supportEmail = state.settings.supportEmail;
  const domain = state.settings.domain;
  const address = useAddressCheck();
  const [nameError, setNameError] = useState<NameProblem | null>(null);
  const [birthError, setBirthError] = useState<BirthProblem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [patreonOpen, setPatreonOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLInputElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);
  const patreonYes = useRef<HTMLButtonElement>(null);
  const id = useId();

  const update = (change: Partial<NameDraft>) =>
    setDrafts((previous) => ({ ...previous, name: { ...previous.name, ...change } }));

  // An address that is already there is checked right away (template: fill).
  const initialAddress = useRef(draft.address);
  const runCheck = address.run;
  useEffect(() => {
    if (initialAddress.current !== '') void runCheck(initialAddress.current, { immediate: true });
  }, [runCheck]);

  useEarlyInput(() => {
    const name = typedEarly(nameRef, draft.name);
    if (name !== null) onName(name);
    // An address typed by hand wins over the one that follows the name.
    const typedAddress = typedEarly(addressRef, draft.address);
    if (typedAddress !== null) {
      const clean = toAddress(typedAddress);
      setAddress(clean, clean !== '');
    }
    const parts = { day: dayRef, month: monthRef, year: yearRef } as const;
    const birthDate = { ...draft.birthDate };
    let typedBirth = false;
    for (const part of ['day', 'month', 'year'] as const) {
      const typed = typedEarly(parts[part], draft.birthDate[part]);
      if (typed !== null) {
        birthDate[part] = typed.replace(/\D/g, '');
        typedBirth = true;
      }
    }
    if (typedBirth) update({ birthDate });
  });

  function setAddress(value: string, edited?: boolean) {
    update(edited === undefined ? { address: value } : { address: value, addressEdited: edited });
    void address.run(value);
  }

  function onName(value: string) {
    setNameError(null);
    if (draft.addressEdited) update({ name: value });
    else {
      const next = addressFromName(value);
      update({ name: value, address: next });
      void address.run(next);
    }
  }

  function onBirth(part: keyof TypedDate, value: string, inserting: boolean) {
    const digits = value.replace(/\D/g, '');
    setBirthError(null);
    update({ birthDate: { ...draft.birthDate, [part]: digits } });
    if (inserting && digits.length === 2 && part !== 'year') {
      (part === 'day' ? monthRef : yearRef).current?.focus();
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    let firstBad: HTMLInputElement | null = null;
    const nameIssue = nameProblem(draft.name);
    setNameError(nameIssue);
    if (nameIssue !== null) firstBad = nameRef.current;

    let checked = address.check;
    if (checked.kind === 'idle' || checked.kind === 'invalid' || checked.kind === 'failed') {
      checked = await address.run(draft.address, { strict: true, immediate: true });
    } else if (checked.kind === 'checking') {
      checked = await address.settled();
    }
    if (checked.kind !== 'free') firstBad ??= addressRef.current;

    const birthIssue = locked ? null : birthProblem(draft.birthDate);
    setBirthError(birthIssue);
    if (birthIssue !== null) {
      const empty = [dayRef, monthRef, yearRef].find((ref) => ref.current?.value === '');
      firstBad ??= (empty ?? dayRef).current;
    }
    if (firstBad !== null) {
      firstBad.focus();
      return;
    }

    setBusy(true);
    const result = await submit('name', {
      name: draft.name.trim(),
      address: draft.address,
      birthDate: draft.birthDate,
      measurementConsent: draft.measurementConsent,
      patreonMovePlanned: draft.patreon,
    });
    setBusy(false);
    if (result.ok) return;
    const code = result.code;
    if (code === 'name_missing' || code === 'name_too_short' || code === 'name_too_long') {
      setNameError(code === 'name_missing' ? 'missing' : 'tooShort');
      nameRef.current?.focus();
    } else if (code === 'address_taken') {
      void address.run(draft.address, { immediate: true });
      addressRef.current?.focus();
    } else if (code.startsWith('address_')) {
      void address.run(draft.address, { strict: true, immediate: true });
      addressRef.current?.focus();
    } else if (code === 'birth_date_locked') {
      setFormError(t('name.birthDateLocked'));
    } else if (
      code === 'birth_date_missing' ||
      code === 'birth_date_invalid' ||
      code === 'too_young'
    ) {
      setBirthError(
        code === 'too_young'
          ? 'tooYoung'
          : code === 'birth_date_missing'
            ? 'birthDateMissing'
            : 'birthDateInvalid',
      );
      dayRef.current?.focus();
    } else {
      setFormError(general(code));
    }
  }

  function setPatreon(planned: boolean) {
    update({ patreon: planned });
    setPatreonOpen(false);
    announce(planned ? t('patreon.planned') : t('patreon.unplanned'));
  }

  const statusId = `${id}-address-status`;
  const birthErrorId = `${id}-birth-error`;
  const birthHintId = `${id}-birth-hint`;
  const check = address.check;
  const addressBad = check.kind === 'invalid' || check.kind === 'taken' || check.kind === 'failed';

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('name.title')} second={t('name.titleSecond')} />
      <p className={styles.lede}>{t('name.lede')}</p>
      <div className={styles.fields}>
        <TextField
          ref={nameRef}
          size="large"
          label={t('name.label')}
          value={draft.name}
          maxLength={PAGE_NAME_MAX_LENGTH}
          autoComplete="off"
          error={nameError === null ? undefined : t(`name.${nameError}`)}
          onChange={(event) => onName(event.target.value)}
        />
        <div className={styles.field}>
          <label htmlFor={`${id}-address`}>{t('name.address')}</label>
          <div className={addressBad ? `${styles.addr} ${styles.bad}` : styles.addr}>
            <input
              ref={addressRef}
              id={`${id}-address`}
              type="text"
              value={draft.address}
              maxLength={ADDRESS_MAX_LENGTH}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={statusId}
              aria-invalid={addressBad || undefined}
              onChange={(event) => {
                const clean = toAddress(event.target.value);
                setAddress(clean, clean !== '');
              }}
            />
            <span>.{domain}</span>
          </div>
          <p
            id={statusId}
            className={styles.slugStatus}
            role="status"
            data-kind={
              check.kind === 'free'
                ? 'ok'
                : addressBad
                  ? 'bad'
                  : check.kind === 'checking'
                    ? 'wait'
                    : ''
            }
          >
            <AddressStatus
              check={check}
              domain={domain}
              onPick={(value) => {
                setAddress(value, true);
                addressRef.current?.focus();
              }}
            />
          </p>
        </div>
        <fieldset className={styles.field}>
          <legend>{t('name.birthDate')}</legend>
          <div className={styles.bday}>
            {(
              [
                ['day', dayRef, 2, 'bday-day'],
                ['month', monthRef, 2, 'bday-month'],
                ['year', yearRef, 4, 'bday-year'],
              ] as const
            ).map(([part, ref, length, autoComplete]) => (
              <label key={part}>
                {t(`name.${part}`)}
                <input
                  ref={ref}
                  className={styles.input}
                  type="text"
                  inputMode="numeric"
                  maxLength={length}
                  placeholder={t(`name.${part}Placeholder`)}
                  autoComplete={locked ? 'off' : autoComplete}
                  readOnly={locked}
                  value={draft.birthDate[part]}
                  aria-invalid={birthError !== null || undefined}
                  aria-describedby={
                    birthError === null ? birthHintId : `${birthErrorId} ${birthHintId}`
                  }
                  onChange={(event) =>
                    onBirth(
                      part,
                      event.target.value,
                      (event.nativeEvent as InputEvent).inputType?.startsWith('insert') ?? false,
                    )
                  }
                />
              </label>
            ))}
          </div>
          {birthError !== null && (
            <p id={birthErrorId} className={styles.error}>
              {t(`name.${birthError}`)}
            </p>
          )}
          <p id={birthHintId} className={styles.hint}>
            {!locked
              ? t('name.birthDateHint')
              : supportEmail === null
                ? t('name.birthDateFixed')
                : t.rich('name.birthDateFixedMail', {
                    email: supportEmail,
                    mail: (chunks) => <a href={`mailto:${supportEmail}`}>{chunks}</a>,
                  })}
          </p>
        </fieldset>
        <label className={styles.tickRow}>
          <input
            type="checkbox"
            checked={draft.measurementConsent}
            aria-describedby={`${id}-measurement-hint`}
            onChange={(event) => update({ measurementConsent: event.target.checked })}
          />
          <span>{t('name.measurement')}</span>
          <small id={`${id}-measurement-hint`}>{t('name.measurementHint')}</small>
        </label>
      </div>
      <p className={styles.asideLink}>
        <TextButton onClick={() => setPatreonOpen(true)}>{t('name.patreon')}</TextButton>
        {draft.patreon && (
          <span className={styles.tag}>
            <Icon name="tick" />
            {t('name.patreonPlanned')}
          </span>
        )}
      </p>
      {formError !== null && (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      )}
      <Dock>
        <Button type="submit" size="large" loading={busy} className={styles.primary}>
          {common('next')}
        </Button>
      </Dock>
      <Dialog
        open={patreonOpen}
        onClose={() => setPatreonOpen(false)}
        title={t('patreon.title')}
        lede={t('patreon.text')}
        closeLabel={common('close')}
        initialFocusRef={patreonYes}
        actions={
          <>
            <Button ref={patreonYes} size="large" onClick={() => setPatreon(!draft.patreon)}>
              {draft.patreon ? t('patreon.unplan') : t('patreon.plan')}
            </Button>
            <TextButton onClick={() => setPatreonOpen(false)}>
              {draft.patreon ? common('close') : t('patreon.cancel')}
            </TextButton>
            <DialogSpacer />
          </>
        }
      >
        <p className={styles.hint}>{t('patreon.note')}</p>
      </Dialog>
    </form>
  );
}

function AddressStatus({
  check,
  domain,
  onPick,
}: {
  check: AddressCheck;
  domain: string;
  onPick: (address: string) => void;
}) {
  const t = useTranslations('onboarding.name');
  const general = useGeneralError();
  switch (check.kind) {
    case 'idle':
      return null;
    case 'checking':
      return (
        <>
          <Spinner />
          {t('addressChecking')}
        </>
      );
    case 'free':
      return (
        <>
          <Icon name="tick" />
          <span>{t('addressFree', { address: `${check.address}.${domain}` })}</span>
        </>
      );
    case 'invalid':
      if (check.problem === 'missing') return <>{t('addressMissing')}</>;
      if (check.problem === 'too_short') return <>{t('addressTooShort')}</>;
      if (check.problem === 'trailing_hyphen') return <>{t('addressTrailingHyphen')}</>;
      return <>{general('unknown')}</>;
    case 'taken':
      return (
        <>
          {t('addressTaken')}
          {check.alternatives.length > 0 && (
            <>
              {` ${t('addressAlternatives')}`}
              {check.alternatives.map((value) => (
                <button key={value} type="button" onClick={() => onPick(value)}>
                  {value}
                </button>
              ))}
            </>
          )}
        </>
      );
    case 'failed':
      return <>{general(check.code)}</>;
  }
}
