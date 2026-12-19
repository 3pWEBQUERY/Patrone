import {
  ONBOARDING_AREAS,
  canOpenStep,
  DEFAULT_PAGE_COLOR,
  isAreaOn,
  isAreaOpen,
  money,
  NUMBERED_STEPS,
  ONBOARDING_CURRENCY,
  onboardingFlow,
  parseTierPrice,
  stepAfter,
  TIER_PRICE_SUGGESTED,
  TIP_SETS,
  toDecimalString,
  toMinorUnitsNumber,
  type Area,
  type CreatorType,
  type OnboardingStep,
  type PriceProblem,
  type TipSetId,
} from '@aera/domain';

/**
 * The onboarding as the API describes it (GET /v1/onboarding,
 * apps/api/src/routes/onboarding.ts), with dates as ISO strings, and what
 * the browser derives from it: paths, progress, the drafts of the steps and
 * the checklist of the last step.
 */

export interface CalendarDateJson {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export type MediaStatus = 'awaiting_upload' | 'processing' | 'ready' | 'rejected';

export interface MediaRef {
  readonly id: string;
  readonly status: MediaStatus;
}

export type OfferView =
  | {
      readonly kind: 'tier';
      readonly tierId: string;
      readonly name: string;
      readonly price: { readonly amount: number; readonly currency: string };
    }
  | {
      readonly kind: 'tip';
      readonly tipSet: TipSetId | null;
      readonly amounts: readonly number[];
      readonly currency: string;
    }
  | { readonly kind: 'none' };

export type ConsentStatus = 'requested' | 'given' | 'revoked';

export interface GuardianView {
  readonly name: string;
  readonly email: string;
  readonly status: ConsentStatus;
  readonly requestedAt: string;
  readonly givenAt: string | null;
  readonly revokedAt: string | null;
}

export interface CreatorView {
  readonly id: string;
  readonly address: string;
  readonly name: string;
  readonly accentColor: string;
  readonly avatar: MediaRef | null;
  readonly cover: MediaRef | null;
  readonly types: readonly CreatorType[];
  readonly areaChoices: { readonly on: readonly Area[]; readonly off: readonly Area[] };
  readonly areasOn: readonly Area[];
  readonly patreonMovePlanned: boolean;
  readonly offer: OfferView | null;
  readonly guardian: GuardianView | null;
  readonly stepReached: OnboardingStep;
  readonly completedAt: string | null;
}

export interface OnboardingSettings {
  readonly domain: string;
  readonly currency: string;
  readonly feeBasisPoints: number;
  readonly priceMin: number;
  readonly priceMax: number;
  readonly pictureMaxBytes: number;
  readonly measurementConsentVersion: string;
  /** Where to write for a change of a fixed birth date (F-37); null if not set. */
  readonly supportEmail: string | null;
}

export interface OnboardingState {
  readonly person: {
    readonly email: string;
    readonly birthDate: CalendarDateJson | null;
    /** The payout is set up: the birth date stays as it is (F-37). */
    readonly birthDateLocked: boolean;
    readonly minor: boolean | null;
    readonly measurementConsent: boolean;
  };
  readonly creator: CreatorView | null;
  readonly resume: OnboardingStep;
  readonly settings: OnboardingSettings;
}

// ── Paths ──────────────────────────────────────────────────────────────

export const ONBOARDING_PATH = '/start';

/** The address of each step, with the names the template uses in its hash. */
export const STEP_SEGMENTS: Readonly<Record<OnboardingStep, string>> = {
  name: 'name',
  consent: 'zustimmung',
  types: 'typ',
  areas: 'bereiche',
  look: 'aussehen',
  offer: 'angebot',
  done: 'fertig',
};

export function stepPath(step: OnboardingStep): string {
  return `${ONBOARDING_PATH}/${STEP_SEGMENTS[step]}`;
}

export function stepOfSegment(segment: string): OnboardingStep | null {
  const entry = Object.entries(STEP_SEGMENTS).find(([, value]) => value === segment);
  return entry === undefined ? null : (entry[0] as OnboardingStep);
}

export function stepOfPathname(pathname: string): OnboardingStep | null {
  const prefix = `${ONBOARDING_PATH}/`;
  if (!pathname.startsWith(prefix)) return null;
  return stepOfSegment(pathname.slice(prefix.length).replace(/\/$/, ''));
}

// ── Flow and progress ─────────────────────────────────────────────────

export function isMinor(state: OnboardingState): boolean {
  return state.person.minor === true;
}

/** Whether the person may open this step: before step 1 only step 1. */
export function canOpen(step: OnboardingStep, state: OnboardingState): boolean {
  if (state.creator === null) return step === 'name';
  return canOpenStep(step, state.creator.stepReached, { minor: isMinor(state) });
}

export function nextStep(step: OnboardingStep, state: OnboardingState): OnboardingStep {
  return stepAfter(step, { minor: isMinor(state) });
}

/** The step before this one, never before step 1. */
export function previousStep(step: OnboardingStep, state: OnboardingState): OnboardingStep {
  const flow = onboardingFlow({ minor: isMinor(state) });
  const index = flow.indexOf(step);
  return flow[Math.max(index - 1, 0)] ?? 'name';
}

export interface Progress {
  /** Index into NUMBERED_STEPS; -1 on the consent and on the last step. */
  readonly current: number;
  /** Highest segment shown as filled. */
  readonly filled: number;
  /** Highest segment that can be opened. */
  readonly reached: number;
}

/** The progress bar of the template: five segments; consent and done sit between them. */
export function progressOf(step: OnboardingStep, state: OnboardingState): Progress {
  const current = (NUMBERED_STEPS as readonly OnboardingStep[]).indexOf(step);
  const filled = step === 'done' ? NUMBERED_STEPS.length - 1 : step === 'consent' ? 0 : current;
  let reached = 0;
  NUMBERED_STEPS.forEach((numbered, index) => {
    if (canOpen(numbered, state)) reached = index;
  });
  return { current, filled, reached };
}

// ── Stage ──────────────────────────────────────────────────────────────

/** Background of the stage per step (TONES in the template); on «look» the chosen colour. */
const STAGE_TONES: Readonly<Record<Exclude<OnboardingStep, 'look'>, string>> = {
  name: '#383248',
  consent: '#383248',
  types: '#cddbe7',
  areas: '#c8d0b2',
  offer: '#f6ae88',
  done: '#242333',
};

export function stageTone(step: OnboardingStep, color: string): string {
  return step === 'look' ? color : STAGE_TONES[step];
}

/** The public variant of a profile or cover picture that the page shows. */
export function pictureUrl(
  creatorId: string,
  purpose: 'avatar' | 'cover',
  mediaId: string,
): string {
  const variant = purpose === 'avatar' ? 's400' : 'w900';
  return `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`;
}

/** A picture counts once the page refers to it and it was not refused. */
export function hasPicture(ref: MediaRef | null): ref is MediaRef {
  return ref !== null && ref.status !== 'rejected';
}

// ── Drafts ────────────────────────────────────────────────────────────

export interface TypedDate {
  readonly day: string;
  readonly month: string;
  readonly year: string;
}

export interface NameDraft {
  readonly name: string;
  readonly address: string;
  /** Once the address was typed, it no longer follows the name. */
  readonly addressEdited: boolean;
  readonly birthDate: TypedDate;
  readonly measurementConsent: boolean;
  readonly patreon: boolean;
}

export interface ConsentDraft {
  readonly guardianName: string;
  readonly guardianEmail: string;
}

export interface OfferDraft {
  /** null until the step is opened or an offer was saved. */
  readonly kind: 'tier' | 'tip' | null;
  readonly tierName: string;
  readonly priceText: string;
  readonly tipSet: TipSetId;
}

export interface Drafts {
  readonly name: NameDraft;
  readonly consent: ConsentDraft;
  readonly types: readonly CreatorType[];
  readonly areas: Readonly<Partial<Record<Area, boolean>>>;
  readonly color: string;
  readonly offer: OfferDraft;
}

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** A price in minor units as typed in the field: «5» or «7.50». */
export function priceText(amount: number): string {
  const decimal = toDecimalString(money(BigInt(amount), ONBOARDING_CURRENCY));
  return decimal.endsWith('.00') ? decimal.slice(0, -3) : decimal;
}

/** Tip amounts as the template lists them: «CHF 3, 5, 10». */
export function tipAmountsText(amounts: readonly number[], currency: string): string {
  return `${currency} ${amounts.map(priceText).join(', ')}`;
}

export type PriceReading =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly problem: PriceProblem };

/** The price field read as the template does: in francs, rounded to 0.05. */
export function readPrice(text: string): PriceReading {
  const result = parseTierPrice(text);
  return result.ok ? { ok: true, amount: toMinorUnitsNumber(result.price) } : result;
}

const DEFAULT_TIP_SET: TipSetId = TIP_SETS[0].id;

export function offerDraftFrom(offer: OfferView | null, suggestedTierName: string): OfferDraft {
  const base: OfferDraft = {
    kind: null,
    tierName: suggestedTierName,
    priceText: priceText(TIER_PRICE_SUGGESTED),
    tipSet: DEFAULT_TIP_SET,
  };
  if (offer === null || offer.kind === 'none') return base;
  if (offer.kind === 'tier') {
    return {
      ...base,
      kind: 'tier',
      tierName: offer.name,
      priceText: priceText(offer.price.amount),
    };
  }
  return { ...base, kind: 'tip', tipSet: offer.tipSet ?? DEFAULT_TIP_SET };
}

export function draftsFrom(state: OnboardingState, suggestedTierName: string): Drafts {
  const { person, creator } = state;
  const birth = person.birthDate;
  const areas: Partial<Record<Area, boolean>> = {};
  for (const area of creator?.areaChoices.on ?? []) areas[area] = true;
  for (const area of creator?.areaChoices.off ?? []) areas[area] = false;
  return {
    name: {
      name: creator?.name ?? '',
      address: creator?.address ?? '',
      addressEdited: creator !== null,
      birthDate:
        birth === null
          ? { day: '', month: '', year: '' }
          : { day: twoDigits(birth.day), month: twoDigits(birth.month), year: String(birth.year) },
      measurementConsent: person.measurementConsent,
      patreon: creator?.patreonMovePlanned ?? false,
    },
    consent: {
      guardianName: creator?.guardian?.name ?? '',
      guardianEmail: creator?.guardian?.email ?? '',
    },
    types: creator?.types ?? [],
    areas,
    color: creator?.accentColor ?? DEFAULT_PAGE_COLOR,
    offer: offerDraftFrom(creator?.offer ?? null, suggestedTierName),
  };
}

/**
 * The drafts after a save: the steps that only change through their own
 * form (name and consent) and the step just saved keep what was typed;
 * the others follow the server, which may have changed them (the offer
 * switches its area on, a birth date under 18 switches the inbox off).
 */
export function draftsAfterSave(
  previous: Drafts,
  state: OnboardingState,
  saved: OnboardingStep,
  suggestedTierName: string,
): Drafts {
  const fresh = draftsFrom(state, suggestedTierName);
  return {
    name: previous.name,
    consent: previous.consent,
    types: saved === 'types' ? previous.types : fresh.types,
    areas: saved === 'areas' ? previous.areas : fresh.areas,
    color: saved === 'look' ? previous.color : fresh.color,
    offer: saved === 'offer' ? previous.offer : fresh.offer,
  };
}

// ── Areas ─────────────────────────────────────────────────────────────

export function areaOn(area: Area, drafts: Drafts, minor: boolean): boolean {
  return isAreaOn(area, drafts.types, drafts.areas, { minor });
}

export function areasOnOf(drafts: Drafts, minor: boolean): Area[] {
  return ONBOARDING_AREAS.filter((area) => areaOn(area, drafts, minor));
}

/** The choices as the API takes them; a closed area is never sent as on. */
export function areaChoicesOf(
  choices: Readonly<Partial<Record<Area, boolean>>>,
  minor: boolean,
): { on: Area[]; off: Area[] } {
  const on = ONBOARDING_AREAS.filter(
    (area) => choices[area] === true && isAreaOpen(area, { minor }),
  );
  const off = ONBOARDING_AREAS.filter((area) => choices[area] === false);
  return { on, off };
}

// ── Checklist of the last step (template: renderDone) ─────────────────

export type ChecklistItem =
  | { readonly id: 'nameAddress'; readonly done: true; readonly host: string }
  | { readonly id: 'areas'; readonly done: true; readonly areas: readonly Area[] }
  | { readonly id: 'look'; readonly done: true; readonly avatar: boolean; readonly cover: boolean }
  | {
      readonly id: 'offerTier';
      readonly done: true;
      readonly name: string;
      readonly amount: number;
      readonly currency: string;
    }
  | {
      readonly id: 'offerTip';
      readonly done: true;
      readonly amounts: readonly number[];
      readonly currency: string;
    }
  | { readonly id: 'consent'; readonly done: boolean; readonly guardian: GuardianView }
  | { readonly id: 'pictures'; readonly done: false }
  | { readonly id: 'tiers'; readonly done: false }
  | { readonly id: 'firstOffer'; readonly done: false }
  | { readonly id: 'payout'; readonly done: false; readonly minor: boolean }
  | { readonly id: 'patreon'; readonly done: false }
  | { readonly id: 'firstPost'; readonly done: false }
  | { readonly id: 'publish'; readonly done: false };

export function checklistOf(state: OnboardingState): ChecklistItem[] {
  const { creator } = state;
  if (creator === null) return [];
  const minor = isMinor(state);
  const avatar = hasPicture(creator.avatar);
  const cover = hasPicture(creator.cover);
  const offer = creator.offer;
  const items: ChecklistItem[] = [
    { id: 'nameAddress', done: true, host: `${creator.address}.${state.settings.domain}` },
    { id: 'areas', done: true, areas: creator.areasOn },
  ];
  if (avatar || cover) items.push({ id: 'look', done: true, avatar, cover });
  if (offer?.kind === 'tier') {
    items.push({
      id: 'offerTier',
      done: true,
      name: offer.name,
      amount: offer.price.amount,
      currency: offer.price.currency,
    });
  }
  if (offer?.kind === 'tip') {
    items.push({ id: 'offerTip', done: true, amounts: offer.amounts, currency: offer.currency });
  }
  if (minor && creator.guardian !== null) {
    items.push({
      id: 'consent',
      done: creator.guardian.status === 'given',
      guardian: creator.guardian,
    });
  }
  if (!avatar && !cover) items.push({ id: 'pictures', done: false });
  if (offer?.kind === 'tier') items.push({ id: 'tiers', done: false });
  else if (offer?.kind !== 'tip') items.push({ id: 'firstOffer', done: false });
  items.push({ id: 'payout', done: false, minor });
  if (creator.patreonMovePlanned) items.push({ id: 'patreon', done: false });
  if (creator.areasOn.includes('posts')) items.push({ id: 'firstPost', done: false });
  items.push({ id: 'publish', done: false });
  return items;
}
