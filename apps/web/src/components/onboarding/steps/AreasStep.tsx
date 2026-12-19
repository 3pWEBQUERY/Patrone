'use client';

import { ADULT_AREAS, LATER_AREAS, ONBOARDING_AREAS, presetSources, type Area } from '@aera/domain';
import { Button, SwitchList, SwitchRow } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { areaChoicesOf, areaOn, areasOnOf } from '../model';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { Dock, SaveProblem, StepTitle, useGeneralError } from './common';

/**
 * Step 3: areas and features (ON-4). Switched on by the chosen types until
 * the creator decides otherwise; the inbox from 18 only, courses and forum
 * later (F-03). Each switch is saved at once.
 */
export function AreasStep({
  drafts,
  setDrafts,
  minor,
  submit,
  autosave,
  autosaveError,
  back,
}: StepContext) {
  const t = useTranslations('onboarding');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [missing, setMissing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  function toggle(area: Area, on: boolean) {
    const choices = { ...drafts.areas, [area]: on };
    const next = { ...drafts, areas: choices };
    setDrafts((previous) => ({ ...previous, areas: { ...previous.areas, [area]: on } }));
    setMissing(false);
    if (areasOnOf(next, minor).length > 0) autosave('areas', areaChoicesOf(choices, minor));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    if (areasOnOf(drafts, minor).length === 0) {
      setMissing(true);
      form.current?.querySelector<HTMLInputElement>('[role="switch"]:not(:disabled)')?.focus();
      return;
    }
    setBusy(true);
    const result = await submit('areas', areaChoicesOf(drafts.areas, minor));
    setBusy(false);
    if (!result.ok) setFormError(general(result.code));
  }

  function suggestion(area: Area): string | undefined {
    if (drafts.areas[area] !== undefined) return undefined;
    const sources = presetSources(area, drafts.types).map((type) => t(`types.${type}.name`));
    if (sources.length === 0) return undefined;
    if (sources.length < 3) return t('areas.suggestedFor', { types: sources.join(', ') });
    return t('areas.suggestedForMore', { first: sources[0] ?? '', count: sources.length - 1 });
  }

  return (
    <form ref={form} noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('areas.title')} second={t('areas.titleSecond')} />
      <p className={styles.lede}>{t('areas.lede')}</p>
      <div className={styles.rows}>
        <SwitchList>
          {ONBOARDING_AREAS.map((area) => {
            const blocked = minor && ADULT_AREAS.has(area);
            const later = LATER_AREAS.has(area);
            const text = t(`areas.${area}Text`);
            const suggested = suggestion(area);
            const note = blocked ? t('areas.adultOnly') : later ? t('areas.later') : suggested;
            return (
              <SwitchRow
                key={area}
                label={t(`areas.${area}Name`)}
                description={later ? t('areas.laterText', { text }) : text}
                checked={areaOn(area, drafts, minor)}
                disabled={blocked || later}
                onChange={(event) => toggle(area, event.target.checked)}
                {...(note === undefined
                  ? {}
                  : {
                      note,
                      noteTone: blocked || later ? ('later' as const) : ('suggestion' as const),
                    })}
              />
            );
          })}
        </SwitchList>
      </div>
      {missing && (
        <p className={styles.errorBlock} role="alert">
          {t('areas.missing')}
        </p>
      )}
      {formError !== null ? (
        <p className={styles.errorBlock} role="alert">
          {formError}
        </p>
      ) : (
        <SaveProblem code={autosaveError} />
      )}
      <Dock onBack={back}>
        <Button type="submit" size="large" loading={busy} className={styles.primary}>
          {common('next')}
        </Button>
      </Dock>
    </form>
  );
}
