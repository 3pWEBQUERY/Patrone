'use client';

import { ProgressSegments } from '@aera/ui';
import { useTranslations } from 'next-intl';

const STEPS = ['name', 'types', 'areas', 'look', 'offer'] as const;

/** The progress of the onboarding before its first step: five open segments. */
export function StartProgress() {
  const t = useTranslations('onboarding');
  const start = useTranslations('auth.start');
  const steps = STEPS.map((id) => ({ id, label: t(`steps.${id}`) }));
  return (
    <ProgressSegments
      navLabel={t('progress.nav')}
      steps={steps}
      current={-1}
      reached={-1}
      statusText={start('progress')}
      describe={(step, index, state) =>
        t('progress.segment', { step: index + 1, label: step.label, state })
      }
      onSelect={() => undefined}
    />
  );
}
