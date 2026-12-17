'use client';

import {
  Button,
  Card,
  ChipGroup,
  Dialog,
  Spinner,
  TextButton,
  TextField,
  useToast,
} from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import type { TierEditorView } from '../page/model';
import { None, ReadTable } from './parts';
import {
  checkPromoForm,
  emptyPromoForm,
  lastDayParts,
  PROMO_FOREVER,
  promoFieldOf,
  type PromoCodeView,
  type PromoField,
  type PromoForm,
  type PromoKind,
  type PromoListView,
} from './promos';
import styles from './Studio.module.css';

/**
 * «Aktionen» under «Angebote» (images of 16.12.2026, F-92): the codes with
 * their discount or trial (F-92, point 3), how long they are valid and how
 * often they were redeemed;
 * «Aktion anlegen» makes one, «Beenden» ends one. The terms of a code never
 * change, so there is nothing to edit.
 */
export function PromosCard({
  creatorId,
  csrfToken,
  tiers,
}: {
  creatorId: string;
  csrfToken: string;
  tiers: readonly TierEditorView[];
}) {
  const t = useTranslations('studio.promos');
  const studio = useTranslations('studio');
  const common = useTranslations('common');
  const format = useFormatter();
  const toast = useToast();
  const general = useGeneralError();
  const base = `/v1/creators/${creatorId}/promo-codes`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; view: PromoListView | null } | null>(
    null,
  );
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState<PromoCodeView | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void callApi<PromoListView>(base).then((answer) => {
      if (current) setResult({ attempt, view: answer.ok ? answer.data : null });
    });
    return () => {
      current = false;
    };
  }, [base, attempt]);

  const view = result?.attempt === attempt ? result.view : undefined;
  const paidTiers = tiers.filter((tier) => tier.kind === 'paid');
  const tierName = (id: string) => paidTiers.find((tier) => tier.id === id)?.name ?? t('tierGone');
  const thisYear = new Date().getFullYear();

  function offerOf(code: PromoCodeView): string {
    if (code.kind === 'trial') {
      const days = code.trialDays ?? 0;
      return code.tierId === null
        ? t('offerTrialAll', { days })
        : t('offerTrialTier', { days, tier: tierName(code.tierId) });
    }
    return code.tierId === null
      ? t('offerAll', { percent: code.percent ?? 0 })
      : t('offerTier', { percent: code.percent ?? 0, tier: tierName(code.tierId) });
  }

  function termOf(code: PromoCodeView): string {
    if (code.kind === 'trial') return t('afterTrial');
    return code.months === null ? t('forever') : t('forMonths', { months: code.months });
  }

  function validOf(code: PromoCodeView): string {
    switch (code.state) {
      case 'ended':
        return t('ended');
      case 'expired':
        return t('expired');
      case 'used_up':
        return t('usedUp');
      case 'running': {
        if (code.lastDay === null) return t('running');
        const { date, withYear } = lastDayParts(code.lastDay, thisYear);
        return t('until', {
          date: format.dateTime(date, {
            day: 'numeric',
            month: 'numeric',
            ...(withYear ? { year: 'numeric' } : {}),
            timeZone: 'UTC',
          }),
        });
      }
    }
  }

  function redeemedOf(code: PromoCodeView): string {
    return code.maxRedemptions === null
      ? t('redemptions', { count: code.redemptions })
      : t('redemptionsOf', {
          count: format.number(code.redemptions),
          max: format.number(code.maxRedemptions),
        });
  }

  async function end() {
    if (ending === null || view == null || busy) return;
    setBusy(true);
    const answer = await callApi<PromoCodeView>(`${base}/${ending.id}/end`, {
      method: 'POST',
      csrfToken,
    });
    setBusy(false);
    if (answer.ok) {
      setResult({
        attempt,
        view: {
          ...view,
          codes: view.codes.map((code) => (code.id === answer.data.id ? answer.data : code)),
        },
      });
      toast.show(t('endedToast', { code: ending.code }));
      setEnding(null);
      return;
    }
    toast.show(general(answer.code));
  }

  return (
    <Card
      title={t('title')}
      sub={t('sub')}
      action={
        view == null ? undefined : (
          <TextButton data-create="promo" onClick={() => setCreating(true)}>
            {t('add')}
          </TextButton>
        )
      }
    >
      {view === undefined ? (
        <Spinner label={t('title')} />
      ) : view === null ? (
        <p className={styles.none} role="alert">
          <b>{t('loadFailed')}</b>
          <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
            {studio('retry')}
          </Button>
        </p>
      ) : view.codes.length === 0 ? (
        <None title={t('none')}>{t('noneText')}</None>
      ) : (
        <ReadTable title={t('title')}>
          <table className={`${styles.grid} ${styles.promos}`} data-promos>
            <thead className="sr-only">
              <tr>
                <th scope="col">{t('columnCode')}</th>
                <th scope="col">{t('columnOffer')}</th>
                <th scope="col">{t('columnUntil')}</th>
                <th scope="col" className={styles.num}>
                  {t('columnRedemptions')}
                </th>
                <th scope="col">{t('columnActions')}</th>
              </tr>
            </thead>
            <tbody>
              {view.codes.map((code) => (
                <tr key={code.id} data-promo={code.code} data-state={code.state}>
                  <td>
                    <code className={styles.promoCode}>{code.code}</code>
                  </td>
                  <td>
                    {offerOf(code)}
                    <small className={styles.promoTerm}>{termOf(code)}</small>
                  </td>
                  <td className={styles.promoValid}>{validOf(code)}</td>
                  <td className={styles.num}>{redeemedOf(code)}</td>
                  <td className={styles.num}>
                    {code.state === 'running' && (
                      <Button
                        variant="line"
                        size="small"
                        aria-label={t('endFor', { code: code.code })}
                        onClick={() => setEnding(code)}
                      >
                        {t('end')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ReadTable>
      )}
      {view != null && creating && (
        <NewPromoDialog
          base={base}
          csrfToken={csrfToken}
          view={view}
          tiers={paidTiers}
          onClose={() => setCreating(false)}
          onCreated={(code) => {
            setResult({ attempt, view: { ...view, codes: [code, ...view.codes] } });
            setCreating(false);
            toast.show(t('created', { code: code.code }));
          }}
        />
      )}
      <Dialog
        open={ending !== null}
        onClose={() => setEnding(null)}
        title={t('endTitle', { code: ending?.code ?? '' })}
        lede={t('endText')}
        closeLabel={common('close')}
        actions={
          <>
            <Button variant="line" onClick={() => setEnding(null)}>
              {common('cancel')}
            </Button>
            <Button variant="black" loading={busy} onClick={() => void end()}>
              {t('endConfirm')}
            </Button>
          </>
        }
      />
    </Card>
  );
}

function NewPromoDialog({
  base,
  csrfToken,
  view,
  tiers,
  onClose,
  onCreated,
}: {
  base: string;
  csrfToken: string;
  view: PromoListView;
  tiers: readonly TierEditorView[];
  onClose: () => void;
  onCreated: (code: PromoCodeView) => void;
}) {
  const t = useTranslations('studio.promos');
  const common = useTranslations('common');
  const toast = useToast();
  const general = useGeneralError();
  const formId = useId();
  const durationId = useId();
  const tierId = useId();
  const { bounds } = view;
  const [form, setForm] = useState<PromoForm>(() => emptyPromoForm(bounds));
  const [wrong, setWrong] = useState<PromoField | 'taken' | null>(null);
  const [saving, setSaving] = useState(false);
  const codeField = useRef<HTMLInputElement>(null);
  const percentField = useRef<HTMLInputElement>(null);
  const durationField = useRef<HTMLSelectElement>(null);
  const trialDaysField = useRef<HTMLInputElement>(null);
  const tierField = useRef<HTMLSelectElement>(null);
  const lastDayField = useRef<HTMLInputElement>(null);
  const maxField = useRef<HTMLInputElement>(null);

  function showWrong(field: PromoField | 'taken') {
    setWrong(field);
    const target = {
      code: codeField,
      taken: codeField,
      percent: percentField,
      duration: durationField,
      trialDays: trialDaysField,
      tierId: tierField,
      lastDay: lastDayField,
      max: maxField,
    }[field];
    target.current?.focus();
  }

  function set(patch: Partial<PromoForm>) {
    setForm({ ...form, ...patch });
    if (wrong !== null) setWrong(null);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const check = checkPromoForm(form, bounds);
    if (!check.ok) {
      showWrong(check.field);
      return;
    }
    setSaving(true);
    const answer = await callApi<PromoCodeView>(base, {
      method: 'POST',
      csrfToken,
      body: check.body,
    });
    setSaving(false);
    if (answer.ok) {
      onCreated(answer.data);
      return;
    }
    const field = promoFieldOf(answer.code);
    if (field === null) toast.show(general(answer.code));
    else showWrong(field);
  }

  const percentRange = { min: bounds.percentMin, max: bounds.percentMax };
  const trialRange = { min: bounds.trialDaysMin, max: bounds.trialDaysMax };
  const months = Array.from(
    { length: bounds.monthsMax - bounds.monthsMin + 1 },
    (_, index) => bounds.monthsMin + index,
  );
  const errorOf = (field: PromoField, text: string) => (wrong === field ? text : undefined);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialogTitle')}
      lede={t('dialogLede')}
      closeLabel={common('close')}
      initialFocusRef={codeField}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={saving}>
            {t('create')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.promoForm}
        noValidate
        onSubmit={(event) => void create(event)}
      >
        <TextField
          ref={codeField}
          label={t('code')}
          hint={t('codeHint')}
          error={wrong === 'taken' ? t('codeTaken') : errorOf('code', t('codeError'))}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
          data-promo-field="code"
          value={form.code}
          onChange={(event) => set({ code: event.target.value.toUpperCase() })}
        />
        <ChipGroup<PromoKind>
          legend={t('kind')}
          name={`${formId}-kind`}
          value={form.kind}
          onChange={(kind) => set({ kind })}
          options={[
            { value: 'percent', label: t('kindPercent') },
            { value: 'trial', label: t('kindTrial') },
          ]}
        />
        {form.kind === 'trial' ? (
          <TextField
            ref={trialDaysField}
            label={t('trialDays')}
            hint={t('trialDaysHint', trialRange)}
            error={errorOf('trialDays', t('trialDaysError', trialRange))}
            inputMode="numeric"
            autoComplete="off"
            suffix={t('trialDaysUnit')}
            data-promo-field="trialDays"
            value={form.trialDays}
            onChange={(event) => set({ trialDays: event.target.value })}
          />
        ) : (
          <div className={styles.discountFields}>
            <TextField
              ref={percentField}
              label={t('percent')}
              hint={t('percentHint', percentRange)}
              error={errorOf('percent', t('percentError', percentRange))}
              inputMode="numeric"
              autoComplete="off"
              suffix="%"
              data-promo-field="percent"
              value={form.percent}
              onChange={(event) => set({ percent: event.target.value })}
            />
            <SelectField
              id={durationId}
              ref={durationField}
              label={t('duration')}
              hint={t('durationHint')}
              error={errorOf('duration', t('durationError'))}
              value={form.duration}
              field="duration"
              onChange={(duration) => set({ duration })}
              options={[
                ...months.map((count) => ({
                  value: String(count),
                  label: t('durationMonths', { months: count }),
                })),
                { value: PROMO_FOREVER, label: t('durationForever') },
              ]}
            />
          </div>
        )}
        <SelectField
          id={tierId}
          ref={tierField}
          label={t('tier')}
          error={errorOf('tierId', t('tierError'))}
          value={form.tierId}
          field="tier"
          onChange={(tier) => set({ tierId: tier })}
          options={[
            { value: '', label: t('tierAll') },
            ...tiers.map((tier) => ({ value: tier.id, label: tier.name })),
          ]}
        />
        <div className={styles.discountFields}>
          <TextField
            ref={lastDayField}
            type="date"
            label={t('lastDay')}
            hint={t('lastDayHint')}
            error={errorOf('lastDay', t('lastDayError'))}
            data-promo-field="lastDay"
            value={form.lastDay}
            onChange={(event) => set({ lastDay: event.target.value })}
          />
          <TextField
            ref={maxField}
            label={t('max')}
            hint={t('maxHint')}
            error={errorOf('max', t('maxError'))}
            inputMode="numeric"
            autoComplete="off"
            data-promo-field="max"
            value={form.max}
            onChange={(event) => set({ max: event.target.value })}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** A labelled choice in the studio's style, with hint and error as the text fields have. */
function SelectField({
  id,
  ref,
  label,
  hint,
  error,
  value,
  field,
  options,
  onChange,
}: {
  id: string;
  ref: Ref<HTMLSelectElement>;
  label: string;
  hint?: string;
  error?: string | undefined;
  value: string;
  field: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const described = [
    error === undefined ? null : `${id}-error`,
    hint === undefined ? null : `${id}-hint`,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={styles.promoSelect}>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        ref={ref}
        className={styles.select}
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={described === '' ? undefined : described}
        data-promo-field={field}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error !== undefined && (
        <p id={`${id}-error`} className={styles.promoError}>
          {error}
        </p>
      )}
      {hint !== undefined && (
        <p id={`${id}-hint`} className={styles.promoHint}>
          {hint}
        </p>
      )}
    </div>
  );
}
