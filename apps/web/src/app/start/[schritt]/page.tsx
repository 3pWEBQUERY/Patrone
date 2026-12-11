import type { Metadata } from 'next';
import { NUMBERED_STEPS } from '@aera/domain';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { getOnboarding, requireSession } from '../../../auth/server';
import { LanguageSwitch } from '../../../components/LanguageSwitch';
import { canOpen, stepOfSegment, stepPath } from '../../../components/onboarding/model';
import { OnboardingFlow } from '../../../components/onboarding/OnboardingFlow';

interface StepPageProps {
  params: Promise<{ schritt: string }>;
}

export async function generateMetadata({ params }: StepPageProps): Promise<Metadata> {
  const step = stepOfSegment((await params).schritt);
  if (step === null) return {};
  const t = await getTranslations('onboarding');
  const numbered = NUMBERED_STEPS.find((id) => id === step);
  const title =
    numbered !== undefined
      ? t('pageTitle.step', {
          step: NUMBERED_STEPS.indexOf(numbered) + 1,
          total: NUMBERED_STEPS.length,
          label: t(`steps.${numbered}`),
        })
      : t(step === 'done' ? 'pageTitle.done' : 'pageTitle.consent');
  return { title: `${title} – Aera` };
}

/**
 * The onboarding after the account is open (ON-2 to ON-9). Every step has
 * its own address; one that is not reached yet leads to where the person
 * stopped.
 */
export default async function OnboardingStepPage({ params }: StepPageProps) {
  const step = stepOfSegment((await params).schritt);
  if (step === null) notFound();
  const session = await requireSession();
  const state = await getOnboarding();
  if (!canOpen(step, state)) redirect(stepPath(state.resume));
  return (
    <OnboardingFlow
      initial={state}
      initialStep={step}
      csrfToken={session.csrfToken}
      languageSwitch={<LanguageSwitch />}
    />
  );
}
