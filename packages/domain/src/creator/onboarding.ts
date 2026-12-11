/**
 * The order of the onboarding (PRD ST-1, ON-1 to ON-9). Five numbered steps;
 * under 18 the consent follows right after step 1 (ON-9).
 */

export const ONBOARDING_STEPS = [
  'name',
  'consent',
  'types',
  'areas',
  'look',
  'offer',
  'done',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** The five steps the progress bar counts. */
export const NUMBERED_STEPS = ['name', 'types', 'areas', 'look', 'offer'] as const;
export type NumberedStep = (typeof NUMBERED_STEPS)[number];

export const PAGE_NAME_MIN_LENGTH = 2;
export const PAGE_NAME_MAX_LENGTH = 60;
export const GUARDIAN_NAME_MIN_LENGTH = 2;
export const GUARDIAN_NAME_MAX_LENGTH = 80;

export function isOnboardingStep(value: string): value is OnboardingStep {
  return (ONBOARDING_STEPS as readonly string[]).includes(value);
}

/** The steps someone goes through; the consent only under 18. */
export function onboardingFlow(options: { readonly minor: boolean }): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((step) => step !== 'consent' || options.minor);
}

export function stepAfter(
  step: OnboardingStep,
  options: { readonly minor: boolean },
): OnboardingStep {
  const flow = onboardingFlow(options);
  const index = flow.indexOf(step);
  if (index < 0) return stepAt(flow, positionIn(flow, step));
  return stepAt(flow, Math.min(index + 1, flow.length - 1));
}

/** The later of two steps in the order of ONBOARDING_STEPS. */
export function laterStep(a: OnboardingStep, b: OnboardingStep): OnboardingStep {
  return ONBOARDING_STEPS.indexOf(a) >= ONBOARDING_STEPS.indexOf(b) ? a : b;
}

/**
 * Where `step` stands in the flow. A step that is not part of it (the
 * consent for someone of 18) stands where the next step of the flow does.
 */
/** Every flow ends with «done», so a position found by positionIn always exists. */
function stepAt(flow: readonly OnboardingStep[], index: number): OnboardingStep {
  const step = flow[index];
  if (step === undefined) throw new Error(`The onboarding flow has no step at ${index}`);
  return step;
}

function positionIn(flow: readonly OnboardingStep[], step: OnboardingStep): number {
  const order = ONBOARDING_STEPS.indexOf(step);
  return flow.findIndex((entry) => ONBOARDING_STEPS.indexOf(entry) >= order);
}

/** Whether someone who got as far as `reached` may open `step`. */
export function canOpenStep(
  step: OnboardingStep,
  reached: OnboardingStep,
  options: { readonly minor: boolean },
): boolean {
  const flow = onboardingFlow(options);
  const target = flow.indexOf(step);
  return target >= 0 && target <= positionIn(flow, reached);
}

/** The step to show someone who got as far as `reached`. */
export function resumeStep(
  reached: OnboardingStep,
  options: { readonly minor: boolean },
): OnboardingStep {
  const flow = onboardingFlow(options);
  return stepAt(flow, positionIn(flow, reached));
}

export type PageNameProblem = 'missing' | 'too_short' | 'too_long';

export function pageNameProblem(name: string): PageNameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'missing';
  if ([...trimmed].length < PAGE_NAME_MIN_LENGTH) return 'too_short';
  if ([...trimmed].length > PAGE_NAME_MAX_LENGTH) return 'too_long';
  return null;
}

/** Up to two initials of the page name, for the profile picture placeholder. */
export function initialsOf(name: string, locale: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toLocaleUpperCase(locale);
}
