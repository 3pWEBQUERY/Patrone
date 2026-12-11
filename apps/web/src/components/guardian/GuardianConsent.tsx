'use client';

import {
  ADULT_AGE,
  ageOn,
  GUARDIAN_NAME_MAX_LENGTH,
  GUARDIAN_NAME_MIN_LENGTH,
  parseBirthDate,
  PLATFORM_TIME_ZONE,
  todayIn,
} from '@aera/domain';
import { Button, Display, Spinner, TextButton, TextField } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
  useSyncExternalStore,
} from 'react';
import { callApi } from '../../auth/api';
import type { TypedDate } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import styles from '../onboarding/Onboarding.module.css';
import { tokenOf } from './token';

/** GET /v1/guardian-consents/:token; dates as ISO strings. */
export interface GuardianLinkView {
  readonly status: 'requested' | 'given' | 'revoked' | 'replaced';
  readonly guardianName: string;
  readonly pageName: string;
  readonly pageHost: string;
  readonly requestedAt: string;
  readonly givenAt: string | null;
  readonly revokedAt: string | null;
  readonly textVersion: string;
}

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'link'; readonly link: GuardianLinkView };

const linkPath = (token: string) => `/v1/guardian-consents/${encodeURIComponent(token)}`;

function subscribeToHash(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

/**
 * The page of the person with parental responsibility (ON-9, F-09): they
 * read what the person under 18 asks, give their name and birth date,
 * declare their authority and consent; the same link withdraws it later.
 */
export function GuardianConsent({ csrfToken }: { csrfToken: string | undefined }) {
  const t = useTranslations('guardian');
  const general = useGeneralError();
  // The token is in the fragment, which only the browser sees; on the
  // server it is not known yet (undefined).
  const token = useSyncExternalStore(
    subscribeToHash,
    () => tokenOf(window.location.hash),
    () => undefined,
  );
  const [answer, setAnswer] = useState<{ token: string; loaded: Loaded } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof token !== 'string') return;
    let current = true;
    void callApi<GuardianLinkView>(linkPath(token)).then((result) => {
      if (!current) return;
      const loaded: Loaded = result.ok
        ? { kind: 'link', link: result.data }
        : result.status === 404
          ? { kind: 'notFound' }
          : { kind: 'failed', code: result.code };
      setAnswer({ token, loaded });
    });
    return () => {
      current = false;
    };
  }, [token]);

  const loaded: Loaded =
    token === null
      ? { kind: 'missing' }
      : answer !== null && answer.token === token
        ? answer.loaded
        : { kind: 'loading' };
  const setLoaded = (next: Loaded) => {
    if (typeof token === 'string') setAnswer({ token, loaded: next });
  };

  if (loaded.kind === 'loading') {
    return (
      <p className={styles.lede}>
        <Spinner label={t('loading')} />
      </p>
    );
  }
  if (loaded.kind !== 'link' || typeof token !== 'string') {
    const message =
      loaded.kind === 'missing'
        ? t('missing')
        : loaded.kind === 'notFound'
          ? t('notFound')
          : general(loaded.kind === 'failed' ? loaded.code : 'unknown');
    return (
      <>
        <Display>{t('title')}</Display>
        <p className={styles.errorBlock} role="alert">
          {message}
        </p>
      </>
    );
  }

  const { link } = loaded;
  const changed = (next: GuardianLinkView, message: string | null = null) => {
    setNotice(message);
    setLoaded({ kind: 'link', link: next });
  };

  return (
    <>
      <Display second={t('titleSecond', { pageName: link.pageName })}>{t('title')}</Display>
      <p className={styles.lede}>
        {t('lede', {
          pageName: link.pageName,
          pageHost: link.pageHost,
          guardianName: link.guardianName,
        })}
      </p>
      {notice !== null && (
        <p className={styles.errorBlock} role="alert">
          {notice}
        </p>
      )}
      {link.status === 'replaced' && (
        <p className={styles.errorBlock} role="alert">
          {t('replaced')}
        </p>
      )}
      {link.status === 'requested' && (
        <GiveForm
          token={token}
          link={link}
          csrfToken={csrfToken}
          onChanged={changed}
          onGone={() => setLoaded({ kind: 'notFound' })}
          reload={async (message) => {
            const result = await callApi<GuardianLinkView>(linkPath(token));
            if (result.ok) changed(result.data, message);
            else if (result.status === 404) setLoaded({ kind: 'notFound' });
          }}
        />
      )}
      {link.status === 'given' && (
        <Given token={token} link={link} csrfToken={csrfToken} onChanged={changed} />
      )}
      {link.status === 'revoked' && link.revokedAt !== null && <Revoked at={link.revokedAt} />}
    </>
  );
}

function useDate(): (iso: string) => string {
  const format = useFormatter();
  return (iso) => format.dateTime(new Date(iso), { dateStyle: 'long' });
}

type FieldProblem =
  | 'nameMissing'
  | 'birthDateMissing'
  | 'birthDateInvalid'
  | 'notAdult'
  | 'authorityMissing'
  | 'agreeMissing';

function GiveForm({
  token,
  link,
  csrfToken,
  onChanged,
  onGone,
  reload,
}: {
  token: string;
  link: GuardianLinkView;
  csrfToken: string | undefined;
  onChanged: (link: GuardianLinkView) => void;
  onGone: () => void;
  reload: (message: string | null) => Promise<void>;
}) {
  const t = useTranslations('guardian');
  const dates = useTranslations('onboarding.name');
  const general = useGeneralError();
  const id = useId();
  const [name, setName] = useState('');
  const [birth, setBirth] = useState<TypedDate>({ day: '', month: '', year: '' });
  const [authority, setAuthority] = useState(false);
  const [agree, setAgree] = useState(false);
  const [problems, setProblems] = useState<ReadonlySet<FieldProblem>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLInputElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);
  const authorityRef = useRef<HTMLInputElement>(null);
  const agreeRef = useRef<HTMLInputElement>(null);

  const birthProblem = (['birthDateMissing', 'birthDateInvalid', 'notAdult'] as const).find(
    (problem) => problems.has(problem),
  );
  const clear = (...cleared: FieldProblem[]) =>
    setProblems((previous) => new Set([...previous].filter((p) => !cleared.includes(p))));

  function check(): FieldProblem[] {
    const found: FieldProblem[] = [];
    if ([...name.trim()].length < GUARDIAN_NAME_MIN_LENGTH) found.push('nameMissing');
    const today = todayIn(PLATFORM_TIME_ZONE, new Date());
    const date = parseBirthDate(birth.day, birth.month, birth.year, today);
    if (!date.ok) found.push(date.problem === 'missing' ? 'birthDateMissing' : 'birthDateInvalid');
    else if (ageOn(date.date, today) < ADULT_AGE) found.push('notAdult');
    if (!authority) found.push('authorityMissing');
    if (!agree) found.push('agreeMissing');
    return found;
  }

  function focusFirst(found: readonly FieldProblem[]) {
    const first = found[0];
    if (first === 'nameMissing') nameRef.current?.focus();
    else if (first === 'authorityMissing') authorityRef.current?.focus();
    else if (first === 'agreeMissing') agreeRef.current?.focus();
    else if (first !== undefined) {
      const empty = [dayRef, monthRef, yearRef].find((ref) => ref.current?.value === '');
      (empty ?? dayRef).current?.focus();
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const found = check();
    setProblems(new Set(found));
    if (found.length > 0) {
      focusFirst(found);
      return;
    }
    setBusy(true);
    const result = await callApi<GuardianLinkView>(`${linkPath(token)}/give`, {
      method: 'POST',
      csrfToken,
      body: {
        name: name.trim(),
        birthDate: birth,
        authority: true,
        agree: true,
        textVersion: link.textVersion,
      },
    });
    setBusy(false);
    if (result.ok) {
      onChanged(result.data);
      return;
    }
    const answer: Partial<Record<string, FieldProblem>> = {
      name_invalid: 'nameMissing',
      birth_date_missing: 'birthDateMissing',
      birth_date_invalid: 'birthDateInvalid',
      not_adult: 'notAdult',
    };
    const problem = answer[result.code];
    if (problem !== undefined) {
      setProblems(new Set([problem]));
      focusFirst([problem]);
    } else if (result.code === 'text_changed') {
      await reload(t('textChanged'));
    } else if (
      result.code === 'already_given' ||
      result.code === 'already_revoked' ||
      result.code === 'link_replaced'
    ) {
      await reload(null);
    } else if (result.status === 404) {
      onGone();
    } else {
      setFormError(general(result.code));
    }
  }

  const birthErrorId = `${id}-birth-error`;
  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <p className={styles.note}>{t('about')}</p>
      <div className={styles.fields}>
        <TextField
          ref={nameRef}
          label={t('name')}
          size="large"
          value={name}
          maxLength={GUARDIAN_NAME_MAX_LENGTH}
          autoComplete="name"
          error={problems.has('nameMissing') ? t('nameMissing') : undefined}
          onChange={(event) => {
            setName(event.target.value);
            clear('nameMissing');
          }}
        />
        <fieldset className={styles.field}>
          <legend>{t('birthDate')}</legend>
          <div className={styles.bday}>
            {(
              [
                ['day', dayRef, 2, 'bday-day'],
                ['month', monthRef, 2, 'bday-month'],
                ['year', yearRef, 4, 'bday-year'],
              ] as const
            ).map(([part, ref, length, autoComplete]) => (
              <label key={part}>
                {dates(part)}
                <input
                  ref={ref}
                  className={styles.input}
                  type="text"
                  inputMode="numeric"
                  maxLength={length}
                  placeholder={dates(`${part}Placeholder`)}
                  autoComplete={autoComplete}
                  value={birth[part]}
                  aria-invalid={birthProblem !== undefined || undefined}
                  aria-describedby={birthProblem !== undefined ? birthErrorId : undefined}
                  onChange={(event) => {
                    const digits = event.target.value.replace(/\D/g, '');
                    setBirth((previous) => ({ ...previous, [part]: digits }));
                    clear('birthDateMissing', 'birthDateInvalid', 'notAdult');
                    const inserting =
                      (event.nativeEvent as InputEvent).inputType?.startsWith('insert') ?? false;
                    if (inserting && digits.length === 2 && part !== 'year') {
                      (part === 'day' ? monthRef : yearRef).current?.focus();
                    }
                  }}
                />
              </label>
            ))}
          </div>
          {birthProblem !== undefined && (
            <p id={birthErrorId} className={styles.error}>
              {birthProblem === 'notAdult' ? t('notAdult') : dates(birthProblem)}
            </p>
          )}
        </fieldset>
        <Tick
          inputRef={authorityRef}
          checked={authority}
          label={t('authority')}
          error={problems.has('authorityMissing') ? t('authorityMissing') : null}
          onChange={(value) => {
            setAuthority(value);
            clear('authorityMissing');
          }}
        />
        <Tick
          inputRef={agreeRef}
          checked={agree}
          label={t('agree')}
          error={problems.has('agreeMissing') ? t('agreeMissing') : null}
          onChange={(value) => {
            setAgree(value);
            clear('agreeMissing');
          }}
        />
      </div>
      {formError !== null && (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" size="large" loading={busy} className={styles.primary}>
          {t('give')}
        </Button>
      </div>
    </form>
  );
}

function Tick({
  inputRef,
  checked,
  label,
  error,
  onChange,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  checked: boolean;
  label: string;
  error: string | null;
  onChange: (checked: boolean) => void;
}) {
  const errorId = useId();
  return (
    <div>
      <label className={styles.tickRow} data-invalid={error !== null || undefined}>
        <input
          ref={inputRef}
          type="checkbox"
          checked={checked}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {error !== null && (
        <p id={errorId} className={styles.tickError}>
          {error}
        </p>
      )}
    </div>
  );
}

function Given({
  token,
  link,
  csrfToken,
  onChanged,
}: {
  token: string;
  link: GuardianLinkView;
  csrfToken: string | undefined;
  onChanged: (link: GuardianLinkView, message?: string | null) => void;
}) {
  const t = useTranslations('guardian');
  const common = useTranslations('common');
  const general = useGeneralError();
  const date = useDate();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const revokeRef = useRef<HTMLButtonElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) yesRef.current?.focus();
  }, [asking]);

  async function revoke() {
    setBusy(true);
    setError(null);
    const result = await callApi<GuardianLinkView>(`${linkPath(token)}/revoke`, {
      method: 'POST',
      csrfToken,
    });
    setBusy(false);
    if (result.ok) onChanged(result.data);
    else if (result.code === 'not_given' || result.code === 'link_replaced') {
      const fresh = await callApi<GuardianLinkView>(linkPath(token));
      if (fresh.ok) onChanged(fresh.data);
      else setError(general(fresh.code));
    } else setError(general(result.code));
  }

  return (
    <>
      <p className={styles.note} role="status">
        {link.givenAt !== null && t('given', { date: date(link.givenAt) })} {t('givenNext')}
      </p>
      <p className={styles.hint}>{t('revokeNote')}</p>
      <div className={styles.revoke}>
        {asking ? (
          <>
            <span>{t('revokeAsk')}</span>
            <Button ref={yesRef} loading={busy} onClick={() => void revoke()}>
              {t('revokeYes')}
            </Button>
            <TextButton
              onClick={() => {
                setAsking(false);
                requestAnimationFrame(() => revokeRef.current?.focus());
              }}
            >
              {common('cancel')}
            </TextButton>
          </>
        ) : (
          <TextButton ref={revokeRef} danger onClick={() => setAsking(true)}>
            {t('revoke')}
          </TextButton>
        )}
      </div>
      {error !== null && (
        <p className={styles.errorBlock} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Revoked({ at }: { at: string }) {
  const t = useTranslations('guardian');
  const date = useDate();
  return (
    <p className={styles.note} role="status">
      {t('revoked', { date: date(at) })}
    </p>
  );
}
