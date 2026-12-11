'use client';

import { CREATOR_TYPES, type CreatorType } from '@aera/domain';
import { Button, Icon } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { Dock, SaveProblem, StepTitle, useGeneralError } from './common';

/** Step 2: what the creator makes, several answers (ON-3). Each pick is saved at once. */
export function TypesStep({
  drafts,
  setDrafts,
  submit,
  autosave,
  autosaveError,
  back,
}: StepContext) {
  const t = useTranslations('onboarding.types');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [missing, setMissing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  function toggle(type: CreatorType, on: boolean) {
    const types = CREATOR_TYPES.filter((entry) =>
      entry === type ? on : drafts.types.includes(entry),
    );
    setDrafts((previous) => ({ ...previous, types }));
    setMissing(false);
    if (types.length > 0) autosave('types', { types });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    if (drafts.types.length === 0) {
      setMissing(true);
      first.current?.focus();
      return;
    }
    setBusy(true);
    const result = await submit('types', { types: drafts.types });
    setBusy(false);
    if (!result.ok) setFormError(general(result.code));
  }

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)}>
      <StepTitle first={t('title')} second={t('titleSecond')} />
      <p className={styles.lede}>{t('lede')}</p>
      <fieldset>
        <legend className="sr-only">{t('legend')}</legend>
        <div className={styles.picks}>
          {CREATOR_TYPES.map((type, index) => (
            <label key={type} className={styles.pick}>
              <input
                ref={index === 0 ? first : undefined}
                type="checkbox"
                name="type"
                value={type}
                checked={drafts.types.includes(type)}
                onChange={(event) => toggle(type, event.target.checked)}
              />
              <span className={styles.pickBox}>
                <b>{t(`${type}.name`)}</b>
                <small>{t(`${type}.text`)}</small>
                <span className={styles.tick} aria-hidden="true">
                  <Icon name="tick" />
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {missing && (
        <p className={styles.errorBlock} role="alert">
          {t('missing')}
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
