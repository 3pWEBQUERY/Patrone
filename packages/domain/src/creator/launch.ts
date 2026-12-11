import type { Area } from './areas';

/**
 * The checklist until a page goes live (PRD MB-5, MB-6, MB-8), in the order
 * and with the logic of the template «Mein Bereich»: required items block
 * publishing; items marked `later` lead nowhere yet.
 */
export const CHECKLIST_ITEMS = [
  'setup',
  'look',
  'consent',
  'payout',
  'post',
  'tiers',
  'patreon',
  'channel',
] as const;
export type ChecklistItemId = (typeof CHECKLIST_ITEMS)[number];

export type ConsentState = 'requested' | 'given' | 'revoked';

export interface ChecklistItem {
  readonly id: ChecklistItemId;
  /** Publishing waits for it (MB-8). */
  readonly required: boolean;
  readonly done: boolean;
  /** Shown with «Kommt später»: what it leads to is not built yet. */
  readonly later: boolean;
}

/** What the checklist of one page is made of; the API gathers it. */
export interface LaunchFacts {
  /** The creator is under 18 today. */
  readonly minor: boolean;
  /** The current request for consent, if any (ON-9). */
  readonly consent: ConsentState | null;
  /** A profile or cover picture is set. */
  readonly look: boolean;
  /** The areas switched on (ON-4). */
  readonly areas: readonly Area[];
  /** Anything is or may be paid for (see {@link hasPaidOffers}). */
  readonly paidOffers: boolean;
  /** Whether payouts can be set up at all yet (section 18). */
  readonly payoutAvailable: boolean;
  /** Payouts are set up, with the identity checked. */
  readonly payoutReady: boolean;
  /** Posts that fans can see now. */
  readonly livePosts: number;
  /** Benefits of each tier of the page. */
  readonly tierBenefits: readonly number[];
  /** «Von Patreon umziehen» was noted in the onboarding (ON-2). */
  readonly patreonPlanned: boolean;
  /** The creator streams; linking channels comes with stage 2 (MB-10). */
  readonly streamer: boolean;
}

/** What a page offers, as far as payouts depend on it. */
export interface OfferFacts {
  readonly areas: readonly Area[];
  readonly paidTiers: number;
  readonly products: number;
  /** Posts for members, for some tiers or to buy, drafts included. */
  readonly paidPosts: number;
}

/**
 * Whether the page sells anything, so payouts are required (template:
 * hasPaidOffers): paid tiers, tips, products, paid messages or posts that
 * are not free. Courses come later.
 */
export function hasPaidOffers(facts: OfferFacts): boolean {
  const on = (area: Area) => facts.areas.includes(area);
  return (
    (on('membership') && facts.paidTiers > 0) ||
    on('tips') ||
    on('inbox') ||
    (on('shop') && facts.products > 0) ||
    facts.paidPosts > 0
  );
}

/** The items of the checklist, in the template's order. */
export function checklist(facts: LaunchFacts): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { id: 'setup', required: false, done: true, later: false },
    { id: 'look', required: false, done: facts.look, later: false },
  ];
  if (facts.minor) {
    items.push({ id: 'consent', required: true, done: facts.consent === 'given', later: false });
  }
  // Under 18 the payout is always required: the person with parental
  // responsibility is identified through it (F-09).
  items.push({
    id: 'payout',
    required: facts.paidOffers || facts.minor,
    done: facts.payoutReady,
    later: !facts.payoutAvailable && !facts.payoutReady,
  });
  if (facts.areas.includes('posts')) {
    items.push({ id: 'post', required: true, done: facts.livePosts > 0, later: false });
  }
  if (facts.areas.includes('membership')) {
    const complete =
      facts.tierBenefits.length > 0 && facts.tierBenefits.every((benefits) => benefits > 0);
    items.push({ id: 'tiers', required: false, done: complete, later: false });
  }
  // The move from Patreon is built in section 26 (W-1).
  if (facts.patreonPlanned) {
    items.push({ id: 'patreon', required: false, done: false, later: true });
  }
  if (facts.streamer) {
    items.push({ id: 'channel', required: false, done: false, later: true });
  }
  return items;
}

/** The required items still open: publishing waits for them (MB-8). */
export function missingForLaunch(items: readonly ChecklistItem[]): ChecklistItemId[] {
  return items.filter((item) => item.required && !item.done).map((item) => item.id);
}

/** Items that count towards «x von n erledigt»: all but those for later. */
export function progressOf(items: readonly ChecklistItem[]): { done: number; total: number } {
  const counted = items.filter((item) => !item.later);
  return { done: counted.filter((item) => item.done).length, total: counted.length };
}
