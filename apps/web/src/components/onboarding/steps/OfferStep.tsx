'use client';

import {
  formatMoney,
  money,
  netOfPlatformFee,
  stepTierPrice,
  TIER_NAME_MAX_LENGTH,
  TIER_PRICE_SUGGESTED,
  TIP_SETS,
  type PriceProblem,
  type TipSetId,
} from '@aera/domain';
import { Button, SegmentedControl, TextButton, TextField } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { priceText, readPrice, tipAmountsText, type OfferDraft } from '../model';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { Dock, SaveProblem, StepTitle, typedEarly, useEarlyInput, useGeneralError } from './common';

/** Typing in the name or price is saved once it rests this long. */
const TYPING_SAVE_DELAY_MS = 600;

type Kind = 'tier' | 'tip';

/** Step 5: the first offer, a membership tier or a set of tip amounts (ON-6). */
export function OfferStep({
  state,
  drafts,
  setDrafts,
  submit,
  autosave,
  autosaveError,
  back,
}: StepContext) {
  const t = useTranslations('onboarding.offer');
  const general = useGeneralError();
  const locale = useLocale();
  const { settings } = state;
  const offer = drafts.offer;
  const kind: Kind = offer.kind ?? 'tier';
  const [nameError, setNameError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'submit' | 'skip' | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const priceInput = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const priceHintId = useId();
  const priceErrorId = useId();
  useEffect(() => () => clearTimeout(typingTimer.current), []);

  // Opening the step shows a membership, as the template does; it is saved
  // only once something is chosen or typed.
  useEffect(() => {
    if (offer.kind === null) {
      setDrafts((previous) => ({ ...previous, offer: { ...previous.offer, kind: 'tier' } }));
    }
  }, [offer.kind, setDrafts]);

  const show = (amount: number) =>
    formatMoney(money(BigInt(amount), settings.currency), locale, { style: 'price' });

  function priceProblemText(problem: PriceProblem): string {
    switch (problem) {
      case 'invalid':
        return t('priceInvalid');
      case 'too_low':
        return t('priceTooLow', { price: show(settings.priceMin) });
      case 'too_high':
        return t('priceTooHigh', { price: show(settings.priceMax) });
    }
  }

  /** The body that saves this draft, or null while it cannot be saved. */
  function bodyOf(draft: OfferDraft): object | null {
    if ((draft.kind ?? 'tier') === 'tip') return { kind: 'tip', tipSet: draft.tipSet };
    const price = readPrice(draft.priceText);
    if (draft.tierName.trim() === '' || !price.ok) return null;
    return { kind: 'tier', name: draft.tierName.trim(), amount: price.amount };
  }

  function change(update: Partial<OfferDraft>, when: 'now' | 'soon') {
    const next: OfferDraft = { ...offer, kind, ...update };
    setDrafts((previous) => ({ ...previous, offer: next }));
    clearTimeout(typingTimer.current);
    const body = bodyOf(next);
    if (body === null) return;
    if (when === 'now') autosave('offer', body);
    else typingTimer.current = setTimeout(() => autosave('offer', body), TYPING_SAVE_DELAY_MS);
  }

  useEarlyInput(() => {
    const tierName = typedEarly(nameInput, offer.tierName);
    const typedPrice = typedEarly(priceInput, offer.priceText);
    if (tierName === null && typedPrice === null) return;
    change(
      {
        ...(tierName === null ? {} : { tierName }),
        ...(typedPrice === null ? {} : { priceText: typedPrice }),
      },
      'soon',
    );
  });

  function stepPrice(direction: 1 | -1) {
    const current = readPrice(offer.priceText);
    const amount = stepTierPrice(current.ok ? current.amount : null, direction);
    setPriceError(null);
    change({ priceText: priceText(amount) }, 'now');
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    clearTimeout(typingTimer.current);
    let body: object;
    if (kind === 'tier') {
      const name = offer.tierName.trim();
      const price = readPrice(offer.priceText);
      const nameProblem = name === '' ? t('tierNameMissing') : null;
      const priceProblem = price.ok ? null : priceProblemText(price.problem);
      setNameError(nameProblem);
      setPriceError(priceProblem);
      if (nameProblem !== null) nameInput.current?.focus();
      else if (priceProblem !== null) priceInput.current?.focus();
      if (!price.ok || nameProblem !== null) return;
      setDrafts((previous) => ({
        ...previous,
        offer: { ...previous.offer, kind: 'tier', priceText: priceText(price.amount) },
      }));
      body = { kind: 'tier', name, amount: price.amount };
    } else {
      body = { kind: 'tip', tipSet: offer.tipSet };
    }
    await send('submit', body);
  }

  async function send(which: 'submit' | 'skip', body: object) {
    setBusy(which);
    const result = await submit('offer', body);
    setBusy(null);
    if (result.ok) return;
    switch (result.code) {
      case 'tier_name_missing':
        setNameError(t('tierNameMissing'));
        nameInput.current?.focus();
        return;
      case 'price_invalid':
      case 'price_too_low':
      case 'price_too_high':
        setPriceError(priceProblemText(result.code.slice('price_'.length) as PriceProblem));
        priceInput.current?.focus();
        return;
      default:
        setFormError(general(result.code));
    }
  }

  const price = readPrice(offer.priceText);
  const net = price.ok
    ? netOfPlatformFee(money(BigInt(price.amount), settings.currency), settings.feeBasisPoints)
    : null;

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('title')} second={t('titleSecond')} />
      <p className={styles.lede}>{t('lede')}</p>
      <div className={styles.offerKind}>
        <SegmentedControl<Kind>
          legend={<span className="sr-only">{t('kindLegend')}</span>}
          options={[
            { value: 'tier', label: t('kindTier') },
            { value: 'tip', label: t('kindTip') },
          ]}
          value={kind}
          onChange={(value) => change({ kind: value }, 'now')}
        />
      </div>

      {kind === 'tier' ? (
        <div className={styles.offerFields}>
          <TextField
            ref={nameInput}
            label={t('tierName')}
            size="large"
            value={offer.tierName}
            maxLength={TIER_NAME_MAX_LENGTH}
            autoComplete="off"
            error={nameError ?? undefined}
            onChange={(event) => {
              setNameError(null);
              change({ tierName: event.target.value }, 'soon');
            }}
          />
          <div className={styles.field}>
            <label htmlFor={`${priceHintId}-input`}>{t('price')}</label>
            <div className={styles.price}>
              <button
                className={styles.stepper}
                type="button"
                aria-label={t('priceDown')}
                onClick={() => stepPrice(-1)}
              >
                −
              </button>
              <div className={styles.money}>
                <span aria-hidden="true">{settings.currency}</span>
                <input
                  ref={priceInput}
                  id={`${priceHintId}-input`}
                  className={styles.input}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={offer.priceText}
                  aria-invalid={priceError !== null || undefined}
                  aria-describedby={
                    priceError !== null ? `${priceErrorId} ${priceHintId}` : priceHintId
                  }
                  onChange={(event) => {
                    setPriceError(null);
                    change({ priceText: event.target.value }, 'soon');
                  }}
                  onBlur={() => {
                    // A valid price is written the way the template shows it.
                    const reading = readPrice(offer.priceText);
                    if (reading.ok && priceText(reading.amount) !== offer.priceText) {
                      setDrafts((previous) => ({
                        ...previous,
                        offer: { ...previous.offer, priceText: priceText(reading.amount) },
                      }));
                    }
                  }}
                />
              </div>
              <button
                className={styles.stepper}
                type="button"
                aria-label={t('priceUp')}
                onClick={() => stepPrice(1)}
              >
                +
              </button>
              <span className={styles.per}>{t('perMonth')}</span>
            </div>
            {priceError !== null && (
              <p className={styles.error} id={priceErrorId}>
                {priceError}
              </p>
            )}
            <p className={styles.hint} id={priceHintId}>
              {t('priceHint', { price: show(TIER_PRICE_SUGGESTED) })}
            </p>
          </div>
          <p className={styles.payout} aria-live="polite">
            {price.ok && net !== null
              ? t.rich('payout', {
                  price: formatMoney(money(BigInt(price.amount), settings.currency), locale),
                  net: formatMoney(net, locale),
                  b: (chunks) => <b>{chunks}</b>,
                })
              : null}
          </p>
        </div>
      ) : (
        <fieldset className={`${styles.field} ${styles.offerFields}`}>
          <legend>{t('tipLegend')}</legend>
          <div className={styles.sets}>
            {TIP_SETS.map((set) => (
              <label key={set.id} className={styles.set}>
                <input
                  type="radio"
                  name="tip-set"
                  value={set.id}
                  checked={offer.tipSet === set.id}
                  onChange={() => change({ tipSet: set.id as TipSetId }, 'now')}
                />
                <i aria-hidden="true" />
                {tipAmountsText(set.amounts, settings.currency)}
                {set.suggested && <small>{t('tipSuggested')}</small>}
              </label>
            ))}
          </div>
          <p className={styles.hint}>{t('tipHint')}</p>
        </fieldset>
      )}

      <p className={styles.laterNote}>{t('laterNote')}</p>
      {formError !== null ? (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      ) : (
        <SaveProblem code={autosaveError} />
      )}
      <Dock onBack={back}>
        <TextButton
          type="button"
          disabled={busy !== null}
          onClick={() => {
            clearTimeout(typingTimer.current);
            void send('skip', { kind: 'none' });
          }}
        >
          {t('skip')}
        </TextButton>
        <Button
          type="submit"
          size="large"
          loading={busy === 'submit'}
          disabled={busy === 'skip'}
          className={styles.primary}
        >
          {t('submit')}
        </Button>
      </Dock>
    </form>
  );
}
