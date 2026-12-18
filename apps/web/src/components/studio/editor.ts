import {
  earlyAccessEnds,
  effectiveGlass,
  glassView,
  postRules,
  refusedBody,
  rulesInForce,
  type EarlyHours,
  type GlassSettings,
  type PostAccessChoice,
} from '@aera/domain';
import type { PageEditorView, PostFanMedia, PostFanView, TierEditView } from '../page/model';
import { readSalePrices } from '../page/offers';
import {
  bodyOf,
  chooseFront,
  fromLocalInput,
  hasEarlyAccess,
  purposeOf,
  type AccessForm,
  type PostForm,
  type PostFormSettings,
  type PostOffers,
} from '../page/posts';

/**
 * «Beitrag bearbeiten» in the studio (F-87, image 6): the choices of the
 * column «Verkauf und Zugang» and the column «So sehen es Nicht-Mitglieder».
 * The form and its checks are the dialog's (page/posts.ts); this only maps
 * the image's controls onto them, and builds the preview with the rules the
 * server uses for a fan without access.
 */

// ── Who may read: the four choices of the image ───────────────────────

/** «Öffentlich», «Für Mitglieder», «Einzelkauf», «Mitglieder oder Einzelkauf» (V-1). */
export const SALE_CHOICES = ['public', 'members', 'purchase', 'membersOrPurchase'] as const;
export type SaleChoice = (typeof SALE_CHOICES)[number];

export function saleChoiceOf(access: Pick<AccessForm, 'audience' | 'single'>): SaleChoice {
  if (access.audience === 'public' || access.audience === 'purchase') return access.audience;
  return access.single ? 'membersOrPurchase' : 'members';
}

/** Another of the four; «Mitglieder» keeps which members it was (chooseFront). */
export function withSaleChoice(
  access: AccessForm,
  choice: SaleChoice,
  offers: PostOffers,
): AccessForm {
  if (choice === 'public' || choice === 'purchase') {
    return { ...chooseFront(access, choice, offers), single: false };
  }
  return { ...chooseFront(access, 'members', offers), single: choice === 'membersOrPurchase' };
}

// ── «Ab Stufe» ─────────────────────────────────────────────────────────

/** A paid tier in the order fans see them: by monthly price, the cheapest first. */
export interface TierStep {
  readonly id: string;
  readonly name: string;
}

/**
 * The paid tiers by their monthly price in the main currency, as fans see
 * them (the tier's `position` is kept for the onboarding only). Tiers
 * without that price come last, in their order.
 */
export function tierSteps(tiers: readonly TierEditView[], main: string): TierStep[] {
  const monthly = (tier: TierEditView) =>
    tier.prices.find((price) => price.currency === main && price.interval === 'month')?.amount ??
    Number.POSITIVE_INFINITY;
  return tiers
    .filter((tier) => tier.kind === 'paid')
    .map((tier, index) => ({ tier, index, amount: monthly(tier) }))
    .sort((a, b) => a.amount - b.amount || a.index - b.index)
    .map(({ tier }) => ({ id: tier.id, name: tier.name }));
}

/**
 * The value of «Ab Stufe»: followers, every paid tier (now and later), a
 * tier and those above it, or tiers chosen one by one.
 */
export type FromTier = 'followers' | 'members' | `tier:${string}` | 'chosen';

/** The tiers from one on: it and every dearer one. */
function stepsFrom(steps: readonly TierStep[], id: string): string[] {
  const at = steps.findIndex((step) => step.id === id);
  return at === -1 ? [] : steps.slice(at).map((step) => step.id);
}

export function fromTierOf(access: AccessForm, steps: readonly TierStep[]): FromTier {
  if (access.audience === 'followers') return 'followers';
  if (access.audience !== 'tiers') return 'members';
  const chosen = new Set(access.tierIds);
  for (const step of steps) {
    const from = stepsFrom(steps, step.id);
    if (from.length === chosen.size && from.every((id) => chosen.has(id))) {
      return `tier:${step.id}`;
    }
  }
  return 'chosen';
}

/** «Ab Stufe» changed; «Einzeln wählen» starts from the tiers chosen so far. */
export function withFromTier(
  access: AccessForm,
  from: FromTier,
  steps: readonly TierStep[],
): AccessForm {
  if (from === 'followers' || from === 'members') return { ...access, audience: from, tierIds: [] };
  if (from === 'chosen') {
    return {
      ...access,
      audience: 'tiers',
      tierIds: access.audience === 'tiers' ? access.tierIds : [],
    };
  }
  return { ...access, audience: 'tiers', tierIds: stepsFrom(steps, from.slice('tier:'.length)) };
}

// ── «Früher Zugang für …» (V-10) ───────────────────────────────────────

/**
 * The tiers early access is for (image 6: «Ab Stufe Atelier», «Früher
 * Zugang für Studio-Pass»): the paid tiers the post is for, but the
 * cheapest, which waits; for followers, every paid tier. None for posts
 * everyone reads or that are sold on their own.
 */
export function earlyStepsOf(
  access: Pick<AccessForm, 'audience' | 'tierIds'>,
  steps: readonly TierStep[],
): TierStep[] {
  switch (access.audience) {
    case 'followers':
      return [...steps];
    case 'members':
      return steps.slice(1);
    case 'tiers':
      return steps.filter((step) => access.tierIds.includes(step.id)).slice(1);
    default:
      return [];
  }
}

/** Early access for these hours, or none; its tiers follow who may read. */
export function withEarlyHours(
  access: AccessForm,
  hours: EarlyHours | null,
  steps: readonly TierStep[],
): AccessForm {
  const tiers = earlyStepsOf(access, steps);
  if (hours === null || tiers.length === 0) return { ...access, early: null };
  return { ...access, early: { tierIds: tiers.map((step) => step.id), hours } };
}

/**
 * Who may read changed: early access keeps its hours and takes the tiers
 * that now come first, or goes where no tier can come first.
 */
export function withEarlyInStep(access: AccessForm, steps: readonly TierStep[]): AccessForm {
  return access.early === null ? access : withEarlyHours(access, access.early.hours, steps);
}

// ── The glass of this post ─────────────────────────────────────────────

/** The glass the post shows with: its own, else the page's (M-7). */
export function shownGlass(form: Pick<PostForm, 'glass'>, page: GlassSettings): GlassSettings {
  return effectiveGlass(page, form.glass);
}

/** A change to the post's glass makes it the post's own, starting from the page's. */
export function withOwnGlass(
  form: Pick<PostForm, 'glass'>,
  page: GlassSettings,
  change: Partial<GlassSettings>,
): GlassSettings {
  return { ...shownGlass(form, page), ...change };
}

// ── «So sehen es Nicht-Mitglieder» ─────────────────────────────────────

/** What a visitor without access finds: the post, or nothing at all (M-8). */
export type GuestPreview =
  { readonly kind: 'post'; readonly post: PostFanView } | { readonly kind: 'hidden' };

/** The id the preview's card carries; it is not saved and has no address. */
export const PREVIEW_ID = 'preview';

/**
 * The post as the server would hand it to a visitor who is signed out (V-5,
 * M-1 to M-9), from the form as it is now and at the time it goes live: the
 * same rules, the same glass and the same cut of the text. Only checked
 * uploads count, as for fans. What the glass hides is not taken from the
 * form at all, so the preview cannot show more than fans would get.
 */
export function guestPreview(
  form: PostForm,
  view: Pick<PageEditorView, 'glass' | 'tiers'>,
  settings: PostFormSettings,
  now: Date,
): GuestPreview {
  const at = fromLocalInput(form.schedule) ?? now;
  const { audience } = form.access;
  const laterOn = form.access.later.on && audience !== 'public';
  const laterAt = laterOn ? fromLocalInput(form.access.later.at) : null;
  const choice: PostAccessChoice = {
    audience,
    tierIds: audience === 'tiers' ? form.access.tierIds : [],
    single: form.access.single && audience !== 'public' && audience !== 'purchase',
    later: laterAt === null ? null : { audience: form.access.later.audience, from: laterAt },
    early: hasEarlyAccess(audience) ? form.access.early : null,
  };
  const { paidTierIds, freeTier } = settings.offers;
  // As fans see it right after it went live, early access included.
  const rules = postRules(choice);
  const inForce = rulesInForce(rules, paidTierIds, at, at);
  const earlyUntil = earlyAccessEnds(rules, at, at);
  const open = inForce.some((rule) => rule.kind === 'public');
  const glassSettings = shownGlass(form, view.glass);
  const glass = open ? null : glassView(form.visibility, glassSettings);
  if (glass?.listed === false) return { kind: 'hidden' };

  const body = bodyOf(form.text, audience, settings.mark);
  const refused = refusedBody(body, glassSettings.teaser);
  const purpose = purposeOf(form.kind);
  const ready = purpose === null ? [] : form.uploads.filter((upload) => upload.status === 'ready');
  const openUploads = ready.filter((upload) => !upload.locked);
  const lockedUploads = ready.filter((upload) => upload.locked);
  const shown = glass === null ? ready : glass.openMedia ? openUploads : [];
  const media: PostFanMedia[] =
    purpose === null
      ? []
      : shown.map((upload) => ({
          id: upload.id,
          purpose,
          fileName: upload.fileName,
          byteSize: upload.byteSize,
          // Not known before the check, and not used to show a file.
          contentType: 'application/octet-stream',
          width: null,
          height: null,
          // Without the worker's widths the picture shows in its original.
          variants: [],
          description: upload.description.trim() === '' ? null : upload.description.trim(),
        }));

  const followers = inForce.some((rule) => rule.kind === 'followers');
  const opening = new Set(
    followers
      ? paidTierIds
      : inForce.flatMap((rule) => (rule.kind === 'tiers' ? rule.tierIds : [])),
  );
  const cheapest = new Map<string, number>();
  for (const tier of view.tiers) {
    if (tier.kind !== 'paid' || !opening.has(tier.id)) continue;
    for (const price of tier.prices) {
      if (price.interval !== 'month') continue;
      const known = cheapest.get(price.currency);
      if (known === undefined || price.amount < known) cheapest.set(price.currency, price.amount);
    }
  }
  const sold = inForce.some((rule) => rule.kind === 'purchase');
  const prices = sold
    ? readSalePrices(form.sale.prices, form.sale.priceKind, settings.rates).prices
    : [];
  const title = form.title.trim();

  return {
    kind: 'post',
    post: {
      id: PREVIEW_ID,
      kind: form.kind,
      title: glass === null || glass.title ? title : null,
      publishedAt: glass === null || glass.date ? at.toISOString() : null,
      audience: choice.audience,
      tierIds: choice.tierIds.filter((id) => paidTierIds.includes(id)),
      single: choice.single,
      open,
      free: open,
      glass:
        glass === null
          ? null
          : {
              visibility: glass.teaser ? 'glass' : 'title',
              strength: glassSettings.strength,
              text: glassSettings.text.trim(),
            },
      body: {
        free: glass === null ? body.free : glass.teaser ? refused.free : '',
        locked: open ? body.locked : null,
      },
      lockedLength: glass?.teaser === true ? refused.lockedLength : 0,
      media,
      lockedMedia: glass === null ? 0 : glass.lockedMedia ? lockedUploads.length : null,
      lockedPreviews:
        glass?.lockedMedia === true && purpose !== null
          ? lockedUploads.map((upload) => ({
              purpose,
              picture:
                purpose === 'image'
                  ? { id: upload.id, variant: glass.blur, width: null, height: null }
                  : null,
              // The length is measured by the worker; the editor does not have it.
              durationMs: null,
              file:
                glass.fileDetails && purpose === 'file'
                  ? {
                      fileName: upload.fileName,
                      contentType: 'application/octet-stream',
                      byteSize: upload.byteSize,
                    }
                  : null,
            }))
          : [],
      // A poll's answers and a link open with the post only.
      poll: null,
      linkUrl: open && form.kind === 'link' && form.link.trim() !== '' ? form.link.trim() : null,
      tags: [],
      pinned: false,
      comments: null,
      hearts: null,
      series: null,
      unlock: open
        ? null
        : {
            tierPrices: [...cheapest].map(([currency, amount]) => ({ currency, amount })),
            followers: followers && freeTier,
            single: sold && prices.length > 0 ? { priceKind: form.sale.priceKind, prices } : null,
            later:
              choice.later !== null && choice.later.from.getTime() > at.getTime()
                ? { audience: choice.later.audience, from: choice.later.from.toISOString() }
                : null,
            early: earlyUntil === null ? null : { until: earlyUntil.toISOString() },
          },
    },
  };
}

/** A post saved from the editor: its id and what to tell, or the API's code. */
export type EditedPostSaved =
  | { readonly ok: true; readonly id: string; readonly message: string }
  | { readonly ok: false; readonly code: string };
