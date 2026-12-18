import {
  EARLY_AUDIENCES,
  isEarlyHours,
  normalizeImageDescription,
  glassTextProblem,
  joinBody,
  linkUrlProblem,
  pollOptionsProblem,
  POST_MEDIA_PURPOSE,
  postAccessProblem,
  postBodyProblem,
  postMediaProblem,
  postTitleProblem,
  priceTemplateNameProblem,
  scheduleProblem,
  sellsSingly,
  singleLine,
  splitBody,
  tagsFromText,
  tagsProblem,
  wholeBody,
  type AccessProblem,
  type BodyProblem,
  type EarlyAccess,
  type GlassTextProblem,
  type LaterAudience,
  type LinkProblem,
  type MediaCountProblem,
  type PollProblem,
  type PostAccessChoice,
  type PostAudience,
  type PostBody,
  type PostKind,
  type PostStatus,
  type PriceKind,
  type ScheduleProblem,
  type TagProblem,
  type TitleProblem,
} from '@aera/domain';
import type {
  GlassSettings,
  LockedPreview,
  MediaFileStatus,
  PageEditorView,
  PostAccess,
  PostDefaults,
  PostEditView,
  PostFanMedia,
  PostFanView,
  PostMediaPurpose,
  PostUnlock,
  PostVisibility,
  Price,
  PriceTemplate,
  SalePrice,
} from './model';
import {
  hasErrors,
  readSalePrices,
  saleGrid,
  type FormResult,
  type OfferSettings,
  type PriceFieldProblem,
  type PriceGrid,
  type ProductSlot,
  type SalePriceBody,
} from './offers';

/**
 * The dialog «Beitrag» of «Mein Bereich» as plain data (template: postForm,
 * savePost), and what the post cards show (template: postCard). The
 * template's form holds title, text with the paywall mark, who may read and
 * the price; the rest of the PRD waits behind «Weitere Einstellungen» (F-06).
 */

/** Template: a post sold on its own starts at CHF 3. */
export const POST_PRICE_SUGGESTED_MAJOR = 3;

/** The three choices of the template; «Mitglieder» holds followers and chosen tiers. */
export type FrontAudience = 'public' | 'members' | 'purchase';

export function frontAudience(audience: PostAudience): FrontAudience {
  if (audience === 'public' || audience === 'purchase') return audience;
  return 'members';
}

/** The tiers a post can be for: paid ones by id, and whether there is a follower tier. */
export interface PostOffers {
  readonly paidTierIds: readonly string[];
  readonly freeTier: boolean;
}

export function postOffersOf(view: Pick<PageEditorView, 'tiers'>): PostOffers {
  return {
    paidTierIds: view.tiers.filter((tier) => tier.kind === 'paid').map((tier) => tier.id),
    freeTier: view.tiers.some((tier) => tier.kind === 'free'),
  };
}

/** Whether «Mitglieder» can be chosen: some tier must open it (template: «Lege zuerst eine Stufe an.»). */
export function membersPossible(offers: PostOffers): boolean {
  return offers.paidTierIds.length > 0 || offers.freeTier;
}

// ── The form ───────────────────────────────────────────────────────────

export interface PostUpload {
  readonly id: string;
  readonly fileName: string;
  readonly byteSize: number;
  readonly status: MediaFileStatus;
  /** V-4: opens only with the post. */
  readonly locked: boolean;
  /** F-43: the description as typed; only pictures have one. */
  readonly description: string;
}

export interface LaterForm {
  readonly on: boolean;
  readonly audience: LaterAudience;
  /** As a datetime-local field holds it, in the browser's time. */
  readonly at: string;
}

export interface AccessForm {
  readonly audience: PostAudience;
  readonly tierIds: readonly string[];
  readonly single: boolean;
  readonly later: LaterForm;
  /**
   * V-10: early access for these tiers, for some hours after the post went
   * live. Set in «Beitrag bearbeiten» in the studio, which keeps the tiers in
   * step with «Ab Stufe»; the dialog keeps it as it is.
   */
  readonly early: EarlyAccess | null;
}

export interface SaleForm {
  readonly priceKind: PriceKind;
  readonly prices: PriceGrid<ProductSlot>;
}

export interface PostForm {
  readonly kind: PostKind;
  readonly title: string;
  /** The text as typed, with the paywall mark. */
  readonly text: string;
  readonly uploads: readonly PostUpload[];
  /** The answers of a poll, one per field. */
  readonly answers: readonly string[];
  readonly link: string;
  readonly access: AccessForm;
  readonly sale: SaleForm;
  /** «Veröffentlichen am», as a datetime-local field holds it; empty: at once. */
  readonly schedule: string;
  /** What fans without access find (M-8). */
  readonly visibility: PostVisibility;
  /** The post's own glass (M-7); null shows the page's. */
  readonly glass: GlassSettings | null;
  /** Keywords as typed, separated by commas (I-5). */
  readonly tags: string;
  /** The collections the post is in (I-5). */
  readonly collectionIds: readonly string[];
  /** Sent to the fans as an e-mail once it is live (I-8). */
  readonly email: boolean;
}

export interface PostFormSettings extends OfferSettings {
  /** The paywall mark of the language typed in (V-3). */
  readonly mark: string;
  readonly offers: PostOffers;
}

const LATER_OFF: LaterForm = { on: false, audience: 'public', at: '' };

/** A time as a datetime-local field shows it: «2026-12-24T18:00» in the browser's time. */
export function toLocalInput(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '';
  const two = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}` +
    `T${two(date.getHours())}:${two(date.getMinutes())}`
  );
}

/** The time a datetime-local field holds, or null if it holds none. */
export function fromLocalInput(text: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text)) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The access of a post as the form holds it. */
export function accessForm(access: PostAccess): AccessForm {
  return {
    audience: access.audience,
    tierIds: access.tierIds,
    single: access.single,
    later:
      access.later === null
        ? LATER_OFF
        : { on: true, audience: access.later.audience, at: toLocalInput(access.later.from) },
    early:
      access.early !== null && isEarlyHours(access.early.hours)
        ? { tierIds: access.early.tierIds, hours: access.early.hours }
        : null,
  };
}

/**
 * What a new post starts with: the page's defaults (V-6), as long as the
 * tiers still allow them (template: without a tier, «Mitglieder» falls back).
 */
export function defaultAccess(defaults: PostDefaults, offers: PostOffers): AccessForm {
  const tierIds = defaults.tierIds.filter((id) => offers.paidTierIds.includes(id));
  let { audience } = defaults;
  if (audience === 'tiers' && tierIds.length === 0) audience = 'members';
  if (audience === 'members' && offers.paidTierIds.length === 0) {
    audience = offers.freeTier ? 'followers' : 'public';
  }
  if (audience === 'followers' && !membersPossible(offers)) audience = 'public';
  const single = defaults.single && audience !== 'public' && audience !== 'purchase';
  return {
    audience,
    tierIds: audience === 'tiers' ? tierIds : [],
    single,
    later: LATER_OFF,
    early: null,
  };
}

/** The price fields of a post: its prices, a template's, or the template's CHF 3. */
export function saleForm(
  prices: { readonly priceKind: PriceKind; readonly prices: readonly SalePrice[] } | null,
  settings: OfferSettings,
): SaleForm {
  if (prices === null || prices.prices.length === 0) {
    return { priceKind: 'fixed', prices: saleGrid(null, settings, POST_PRICE_SUGGESTED_MAJOR) };
  }
  return { priceKind: prices.priceKind, prices: saleGrid(prices.prices, settings, null) };
}

/** The dialog «Neuer Beitrag» or «Beitrag bearbeiten», filled in. */
export function postForm(
  post: PostEditView | null,
  view: Pick<PageEditorView, 'postDefaults' | 'priceTemplates'>,
  settings: PostFormSettings,
): PostForm {
  if (post === null) {
    const template = view.priceTemplates.find(
      (entry) => entry.id === view.postDefaults.priceTemplateId,
    );
    return {
      kind: 'text',
      title: '',
      text: '',
      uploads: [],
      answers: ['', ''],
      link: '',
      access: defaultAccess(view.postDefaults, settings.offers),
      sale: saleForm(template ?? null, settings),
      schedule: '',
      visibility: 'glass',
      glass: null,
      tags: '',
      collectionIds: [],
      // Mail is sent only when asked for (I-8).
      email: false,
    };
  }
  const answers = post.poll?.options.map((option) => option.label) ?? [];
  return {
    kind: post.kind,
    title: post.title,
    text:
      post.access.audience === 'public' ? wholeBody(post.body) : joinBody(post.body, settings.mark),
    uploads: post.media.map(({ id, fileName, byteSize, status, locked, description }) => ({
      id,
      fileName,
      byteSize,
      status,
      locked,
      description: description ?? '',
    })),
    answers: answers.length > 0 ? answers : ['', ''],
    link: post.linkUrl ?? '',
    access: accessForm(post.access),
    sale: saleForm(post, settings),
    schedule:
      post.status === 'scheduled' && post.publishAt !== null ? toLocalInput(post.publishAt) : '',
    visibility: post.visibility,
    glass: post.glass,
    tags: post.tags.join(', '),
    collectionIds: post.collectionIds,
    email: post.email !== null,
  };
}

/**
 * Whether the e-mail can still be switched: once it is going out or sent,
 * it stays (the API keeps it either way).
 */
export function emailSwitchable(post: Pick<PostEditView, 'email'> | null): boolean {
  return post?.email == null || post.email.state === 'pending';
}

/** A collection put in or taken out; the order of the page stays. */
export function withCollection(
  form: PostForm,
  collectionId: string,
  on: boolean,
  order: readonly string[],
  /** The series among them: a post is in one at most, a new one takes its place (F-47). */
  series: readonly string[] = [],
): PostForm {
  const chosen = new Set(form.collectionIds);
  if (on && series.includes(collectionId)) for (const id of series) chosen.delete(id);
  if (on) chosen.add(collectionId);
  else chosen.delete(collectionId);
  return { ...form, collectionIds: order.filter((id) => chosen.has(id)) };
}

/** The upload kind of a post kind; none for text, polls and links. */
export function purposeOf(kind: PostKind): PostMediaPurpose | null {
  return kind in POST_MEDIA_PURPOSE
    ? POST_MEDIA_PURPOSE[kind as keyof typeof POST_MEDIA_PURPOSE]
    : null;
}

/** Whether a post for this audience can give some tiers early access (V-10). */
export function hasEarlyAccess(audience: PostAudience): boolean {
  return (EARLY_AUDIENCES as readonly string[]).includes(audience);
}

/**
 * Who may read, changed in the dialog, which has no field for early access
 * (V-10): it stays while the audience and its tiers stay, and goes with them.
 */
export function earlyKept(before: AccessForm, next: AccessForm): AccessForm {
  if (next.early === null) return next;
  const same =
    before.audience === next.audience &&
    before.tierIds.length === next.tierIds.length &&
    before.tierIds.every((id) => next.tierIds.includes(id));
  return same ? next : { ...next, early: null };
}

/** Which note a locked card shows while early access runs (V-10); none where there is none. */
export function earlyNoteFor(audience: PostAudience): 'followers' | 'members' | 'tiers' | null {
  return audience === 'followers' || audience === 'members' || audience === 'tiers'
    ? audience
    : null;
}

/** «Mitglieder» keeps which members it was; otherwise paid tiers first, else followers. */
export function chooseFront(
  access: AccessForm,
  front: FrontAudience,
  offers: PostOffers,
): AccessForm {
  if (front !== 'members') return { ...access, audience: front };
  if (frontAudience(access.audience) === 'members') return access;
  return { ...access, audience: offers.paidTierIds.length > 0 ? 'members' : 'followers' };
}

/**
 * Who may read, changed. A post everyone read had nothing locked; closed
 * now, its uploads start locked, as in a bulk change (V-4).
 */
export function withAccess(form: PostForm, access: AccessForm): PostForm {
  const closes = form.access.audience === 'public' && access.audience !== 'public';
  return {
    ...form,
    access,
    uploads: closes ? form.uploads.map((upload) => ({ ...upload, locked: true })) : form.uploads,
  };
}

/** Another kind: uploads of another sort come off, answers and link stay for a way back. */
export function changeKind(form: PostForm, kind: PostKind): PostForm {
  if (kind === form.kind) return form;
  const keep = purposeOf(kind) !== null && purposeOf(kind) === purposeOf(form.kind);
  return { ...form, kind, uploads: keep ? form.uploads : [] };
}

/** The text in the two parts the API keeps; a public post is free to read as a whole. */
export function bodyOf(text: string, audience: PostAudience, mark: string): PostBody {
  const parts = splitBody(text, mark);
  if (audience !== 'public') return parts;
  return { free: wholeBody(parts), locked: '' };
}

/**
 * Puts the paywall mark where the cursor is, on a line of its own (template:
 * data-mark). Null when the text has it already: there is one mark (F-42).
 */
export function insertMark(
  text: string,
  start: number,
  end: number,
  mark: string,
): { text: string; caret: number } | null {
  if (text.includes(mark)) return null;
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end).replace(/^\s+/, '');
  const head = before === '' ? '' : `${before}\n\n`;
  return { text: `${head}${mark}\n\n${after}`, caret: head.length + mark.length + 2 };
}

// ── Reading the form ───────────────────────────────────────────────────

export interface AccessBody {
  readonly audience: PostAudience;
  readonly tierIds: readonly string[];
  readonly single: boolean;
  readonly later: { readonly audience: LaterAudience; readonly from: string } | null;
  readonly early: { readonly tierIds: readonly string[]; readonly hours: number } | null;
}

export interface PostBodyToSave {
  readonly kind: PostKind;
  readonly title: string;
  readonly body: PostBody;
  readonly media: readonly {
    readonly id: string;
    readonly locked: boolean;
    readonly description: string | null;
  }[];
  readonly pollOptions: readonly string[];
  readonly linkUrl: string | null;
  readonly access: AccessBody;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePriceBody[];
  readonly status: PostStatus;
  readonly publishAt: string | null;
  readonly visibility: PostVisibility;
  readonly glass: GlassSettings | null;
  readonly tags: readonly string[];
  readonly collectionIds: readonly string[];
  readonly email: boolean;
}

export type LaterProblem = AccessProblem | 'invalid';

export interface AccessErrors {
  readonly access: AccessProblem | null;
  readonly later: LaterProblem | null;
  readonly prices: Readonly<Record<string, PriceFieldProblem>>;
}

export interface PostFormErrors extends AccessErrors {
  readonly title: TitleProblem | null;
  readonly body: BodyProblem | null;
  readonly uploads: MediaCountProblem | null;
  readonly answers: PollProblem | null;
  readonly link: LinkProblem | null;
  readonly schedule: ScheduleProblem | 'invalid' | null;
  /** The text over the post's own glass. */
  readonly glassText: GlassTextProblem | null;
  readonly tags: TagProblem | null;
}

/** «Veröffentlichen» or «Als Entwurf speichern». */
export type SaveIntent = 'publish' | 'draft';

/** Who may read and what a single sale costs, checked from `from` on (when the post goes live). */
export function readAccess(
  access: AccessForm,
  sale: SaleForm,
  settings: PostFormSettings,
  from: Date,
): FormResult<
  { access: AccessBody; priceKind: PriceKind; prices: readonly SalePriceBody[] },
  AccessErrors
> {
  const { audience } = access;
  const single = access.single && audience !== 'public' && audience !== 'purchase';
  const tierIds = audience === 'tiers' ? access.tierIds : [];
  // A post everyone reads cannot open to more fans later.
  const laterOn = access.later.on && audience !== 'public';
  const at = laterOn ? fromLocalInput(access.later.at) : null;
  const choice: PostAccessChoice = {
    audience,
    tierIds,
    single,
    later: laterOn && at !== null ? { audience: access.later.audience, from: at } : null,
    // Public posts and single sales have no early access.
    early: hasEarlyAccess(audience) ? access.early : null,
  };
  const problem = postAccessProblem(choice, settings.offers, from);
  let later: LaterProblem | null = null;
  if (laterOn && at === null) later = 'invalid';
  else if (problem === 'later_not_wider' || problem === 'later_too_early') later = problem;
  const accessProblem = problem === later ? null : problem;

  const sells = sellsSingly(choice);
  const read = sells
    ? readSalePrices(sale.prices, sale.priceKind, settings.rates)
    : { prices: [], problems: {} };
  const errors: AccessErrors = { access: accessProblem, later, prices: read.problems };
  if (hasErrors(errors)) return { ok: false, errors };
  return {
    ok: true,
    body: {
      access: {
        audience,
        tierIds,
        single,
        later:
          choice.later === null ? null : { ...choice.later, from: choice.later.from.toISOString() },
        early: choice.early,
      },
      priceKind: sells ? sale.priceKind : 'fixed',
      prices: read.prices,
    },
  };
}

/** The post as the API takes it, or what is wrong with the fields. */
export function readPostForm(
  form: PostForm,
  settings: PostFormSettings,
  intent: SaveIntent,
  now: Date,
): FormResult<PostBodyToSave, PostFormErrors> {
  const title = singleLine(form.title);
  const { audience } = form.access;
  const body = bodyOf(form.text, audience, settings.mark);
  const kind = form.kind;

  const uploads = purposeOf(kind) === null ? [] : form.uploads;
  const uploadsProblem = postMediaProblem(kind, uploads.length);

  const answers = kind === 'poll' ? form.answers.map(singleLine).filter((text) => text !== '') : [];
  const link = kind === 'link' ? form.link.trim() : '';

  let status: PostStatus = intent === 'draft' ? 'draft' : 'published';
  let publishAt: Date | null = null;
  let schedule: PostFormErrors['schedule'] = null;
  if (intent === 'publish' && form.schedule.trim() !== '') {
    publishAt = fromLocalInput(form.schedule);
    schedule = publishAt === null ? 'invalid' : scheduleProblem(publishAt, now);
    status = 'scheduled';
  }

  const access = readAccess(form.access, form.sale, settings, publishAt ?? now);
  const tags = tagsFromText(form.tags);
  const errors: PostFormErrors = {
    title: postTitleProblem(title),
    body: postBodyProblem(body, kind),
    uploads: uploadsProblem,
    answers: kind === 'poll' ? pollOptionsProblem(answers) : null,
    link: kind === 'link' ? linkUrlProblem(link) : null,
    schedule,
    glassText: form.glass === null ? null : glassTextProblem(form.glass.text),
    tags: tagsProblem(tags),
    ...(access.ok ? { access: null, later: null, prices: {} } : access.errors),
  };
  if (hasErrors(errors) || !access.ok) return { ok: false, errors };
  return {
    ok: true,
    body: {
      kind,
      title,
      body,
      media: uploads.map((upload) => ({
        id: upload.id,
        // On a post everyone reads there is nothing to lock.
        locked: audience !== 'public' && upload.locked,
        description:
          purposeOf(kind) === 'image' ? normalizeImageDescription(upload.description) : null,
      })),
      pollOptions: answers,
      linkUrl: kind === 'link' ? link : null,
      ...access.body,
      status,
      publishAt: publishAt === null ? null : publishAt.toISOString(),
      visibility: form.visibility,
      glass: form.glass === null ? null : { ...form.glass, text: singleLine(form.glass.text) },
      tags,
      collectionIds: form.collectionIds,
      email: form.email,
    },
  };
}

/**
 * The fields in the order the dialog shows them, to focus the first one
 * that is wrong. Prices of the main currency come before the others.
 */
export function firstPostProblem(
  errors: PostFormErrors | AccessErrors,
  main: string,
): string | null {
  const ordered: [string, unknown][] =
    'title' in errors
      ? [
          ['title', errors.title],
          ['body', errors.body],
          ['uploads', errors.uploads],
          ['answers', errors.answers],
          ['link', errors.link],
        ]
      : [];
  for (const [key, problem] of ordered) if (problem !== null) return key;
  if (errors.access !== null) return 'audience';
  const keys = Object.keys(errors.prices);
  const mainKey = keys.find((key) => key.startsWith(`${main}:`));
  if (mainKey !== undefined) return mainKey;
  if (errors.later !== null) return 'later';
  if (keys[0] !== undefined) return keys[0];
  if ('schedule' in errors && errors.schedule !== null) return 'schedule';
  if ('glassText' in errors && errors.glassText !== null) return 'glassText';
  if ('tags' in errors && errors.tags !== null) return 'tags';
  return null;
}

/** A name for a price template, or why it does not fit. */
export function readTemplateName(
  name: string,
): { ok: true; name: string } | { ok: false; problem: TitleProblem } {
  const trimmed = singleLine(name);
  const problem = priceTemplateNameProblem(trimmed);
  return problem === null ? { ok: true, name: trimmed } : { ok: false, problem };
}

/** The prices of a template as the form takes them. */
export function templateSale(template: PriceTemplate, settings: OfferSettings): SaleForm {
  return saleForm(template, settings);
}

// ── What the cards show ────────────────────────────────────────────────

/** The price shown for a currency: that one, else the main one, else any. */
export function priceIn<P extends Price>(
  prices: readonly P[],
  currency: string,
  main: string,
): P | null {
  return (
    prices.find((price) => price.currency === currency) ??
    prices.find((price) => price.currency === main) ??
    prices[0] ??
    null
  );
}

/** The label of who may read (template: accessLabel). */
export type AccessLabel =
  | { readonly kind: 'public' }
  | { readonly kind: 'purchase'; readonly price: Price | null }
  | { readonly kind: 'members' | 'followers'; readonly single: Price | null }
  | { readonly kind: 'tiers'; readonly names: readonly string[]; readonly single: Price | null };

export function accessLabel(
  access: Pick<PostAccess, 'audience' | 'tierIds' | 'single'>,
  prices: readonly Price[],
  options: {
    readonly main: string;
    readonly currency?: string;
    readonly tierNames: ReadonlyMap<string, string>;
  },
): AccessLabel {
  const price = priceIn(prices, options.currency ?? options.main, options.main);
  switch (access.audience) {
    case 'public':
      return { kind: 'public' };
    case 'purchase':
      return { kind: 'purchase', price };
    case 'members':
    case 'followers':
      return { kind: access.audience, single: access.single ? price : null };
    case 'tiers':
      return {
        kind: 'tiers',
        names: access.tierIds.flatMap((id) => {
          const name = options.tierNames.get(id);
          return name === undefined ? [] : [name];
        }),
        single: access.single ? price : null,
      };
  }
}

/** The way a closed post opens that the glass names (template: postCard). */
export type UnlockOffer =
  | { readonly via: 'followers' }
  | { readonly via: 'tier'; readonly price: Price }
  | { readonly via: 'single'; readonly price: Price; readonly flexible: boolean }
  | { readonly via: 'none' };

/**
 * Template: a membership is named when it costs no more than the single
 * purchase; following, which costs nothing, comes first.
 */
export function unlockOffer(unlock: PostUnlock, currency: string, main: string): UnlockOffer {
  if (unlock.followers) return { via: 'followers' };
  const tier = priceIn(unlock.tierPrices, currency, main);
  const single = unlock.single === null ? null : priceIn(unlock.single.prices, currency, main);
  const flexible = unlock.single?.priceKind === 'flexible';
  if (tier !== null) {
    const cheaper =
      single === null || single.currency !== tier.currency || tier.amount <= single.amount;
    if (cheaper) return { via: 'tier', price: tier };
  }
  if (single !== null) return { via: 'single', price: single, flexible };
  return { via: 'none' };
}

/** Placeholder lines in the length of the locked part; the text itself never arrives. */
export function glassLines(lockedLength: number): number {
  return Math.min(9, Math.max(3, Math.ceil(lockedLength / 90)));
}

/** The widths of the placeholder lines, as in the template. */
export const GLASS_WIDTHS = [100, 94, 98, 88, 96, 91, 99, 86, 72] as const;

/** The widths the worker scales pictures of posts to (packages/media). */
const IMAGE_WIDTHS = [480, 960, 1600] as const;

/** A picture of a post in the widths it has; the original when none was made. */
export function imageSources(
  media: Pick<PostFanMedia, 'variants'>,
  source: (variant: string) => string,
): { src: string; srcSet?: string } {
  const widths = IMAGE_WIDTHS.filter((width) => media.variants.includes(`w${width}`));
  if (widths.length === 0) return { src: source('original') };
  const middle = widths.includes(960) ? 960 : (widths.at(-1) ?? 960);
  return {
    src: source(`w${middle}`),
    srcSet: widths.map((width) => `${source(`w${width}`)} ${width}w`).join(', '),
  };
}

/** The date a card shows: when it went or goes live, else when it was last changed. */
export function postDate(
  post: Pick<PostEditView, 'publishedAt' | 'publishAt' | 'updatedAt'>,
): string {
  return post.publishAt ?? post.publishedAt ?? post.updatedAt;
}

/** The poll answers with their share of the votes, in whole percent. */
export function pollShares(
  options: readonly { readonly id: string; readonly votes: number | null }[],
): Map<string, number> {
  const total = options.reduce((sum, option) => sum + (option.votes ?? 0), 0);
  return new Map(
    options.map((option) => [
      option.id,
      total === 0 ? 0 : Math.round(((option.votes ?? 0) / total) * 100),
    ]),
  );
}

// ── Finding posts (I-5) ────────────────────────────────────────────────

/** What a fan narrows the posts of a page to; each part narrows further. */
export interface PostFilter {
  /** Words as typed; empty for no search. */
  readonly q: string;
  /** A keyword as a card shows it. */
  readonly tag: string | null;
  readonly collection: string | null;
}

export const NO_POST_FILTER: PostFilter = { q: '', tag: null, collection: null };

export function filtering(filter: PostFilter): boolean {
  return filter.q.trim() !== '' || filter.tag !== null || filter.collection !== null;
}

/** GET /v1/pages/:address/posts with the filter, the next page and «Ansehen als». */
export function postsPath(
  address: string,
  options: { readonly filter: PostFilter; readonly cursor?: string | null; readonly as?: string },
): string {
  const query = new URLSearchParams();
  if (options.cursor != null) query.set('cursor', options.cursor);
  if (options.as !== undefined) query.set('as', options.as);
  const q = options.filter.q.trim();
  if (q !== '') query.set('q', q);
  if (options.filter.tag !== null) query.set('tag', options.filter.tag);
  if (options.filter.collection !== null) query.set('collection', options.filter.collection);
  const search = query.toString();
  return `/v1/pages/${encodeURIComponent(address)}/posts${search === '' ? '' : `?${search}`}`;
}

/** One live post of a page as this visitor may read it, e.g. once it is bought. */
export function pagePostPath(address: string, postId: string): string {
  return `/v1/pages/${encodeURIComponent(address)}/posts/${encodeURIComponent(postId)}`;
}

/** The anchor of a post on its page; the post e-mail links there (I-8). */
export function postAnchor(postId: string): string {
  return `beitrag-${postId}`;
}

// ── The frosted glass (M-1 to M-12) ────────────────────────────────────

/** The glass of the page as the dialog «Milchglas» saves it, or what is wrong. */
export function readGlass(
  form: GlassSettings,
): FormResult<GlassSettings, { readonly text: GlassTextProblem | null }> {
  const text = glassTextProblem(form.text);
  if (text !== null) return { ok: false, errors: { text } };
  return { ok: true, body: { ...form, text: singleLine(form.text) } };
}

/** How long a video or audio runs: «1:30», «1:02:03». */
export function durationText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** The tiles a gallery shows behind the glass: three at most, the last with what is left (M-5). */
export const GLASS_TILES = 3;

export interface GlassTiles {
  readonly tiles: readonly LockedPreview[];
  /** Locked pictures, videos and audio beyond the tiles, for «+N». */
  readonly more: number;
  /** Locked files, listed by name where the glass shows it (M-6). */
  readonly files: readonly LockedPreview[];
}

export function glassTiles(previews: readonly LockedPreview[]): GlassTiles {
  const media = previews.filter((preview) => preview.purpose !== 'file');
  return {
    tiles: media.slice(0, GLASS_TILES),
    more: Math.max(0, media.length - GLASS_TILES),
    files: previews.filter((preview) => preview.purpose === 'file'),
  };
}

/** Whether a closed post shows the glass: only over what it keeps back. */
export function showsGlass(
  post: Pick<
    PostFanView,
    'open' | 'kind' | 'glass' | 'lockedLength' | 'lockedMedia' | 'lockedPreviews' | 'unlock'
  >,
): boolean {
  if (post.open || post.unlock === null) return false;
  return (
    post.glass?.visibility === 'title' ||
    post.lockedLength > 0 ||
    post.lockedMedia !== 0 ||
    post.lockedPreviews.length > 0 ||
    post.kind === 'poll' ||
    post.kind === 'link'
  );
}

/**
 * What search engines learn of the posts on a page (M-11): which are free,
 * and where a paid one keeps its part behind the glass. Only what the page
 * shows anyway goes in; nothing of the locked part.
 */
export function structuredData(
  page: {
    readonly name: string;
    readonly url: string;
    readonly description?: string;
    readonly image?: string | null;
  },
  posts: readonly PostFanView[],
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    name: page.name,
    url: page.url,
    ...(page.description === undefined || page.description === ''
      ? {}
      : { description: page.description }),
    ...(page.image === undefined || page.image === null
      ? {}
      : { primaryImageOfPage: { '@type': 'ImageObject', url: page.image } }),
    isAccessibleForFree: posts.every((post) => post.free),
    hasPart: posts.map((post) => ({
      '@type': 'SocialMediaPosting',
      ...(post.title === null ? {} : { headline: post.title }),
      ...(post.publishedAt === null ? {} : { datePublished: post.publishedAt }),
      isAccessibleForFree: post.free,
      // Only where the glass stands: the selector has to find it.
      ...(post.free || !showsGlass(post)
        ? {}
        : {
            hasPart: {
              '@type': 'WebPageElement',
              isAccessibleForFree: false,
              cssSelector: paywallSelector(post.id),
            },
          }),
    })),
  };
}

/** The class the glass of every closed post carries, for search engines. */
export const PAYWALL_CLASS = 'paywall';

export function paywallSelector(postId: string): string {
  return `[data-post="${postId}"] .${PAYWALL_CLASS}`;
}

/** JSON for a script element: no «</script>» can close it early. */
export function scriptJson(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// ── «Neueste Beiträge» on «Start» (F-91) ─────────────────────────────

/** The picture on a post's card on «Start». */
export type TeaserPicture =
  | { readonly kind: 'open'; readonly media: PostFanMedia }
  /** A locked picture as the glass shows it: blurred by the server, never the picture itself. */
  | { readonly kind: 'blurred'; readonly id: string; readonly variant: string }
  | { readonly kind: 'none' };

/** The sign over a locked post's card: how it opens. */
export type TeaserLock =
  | { readonly kind: 'single'; readonly price: Price; readonly flexible: boolean }
  | { readonly kind: 'join' }
  | { readonly kind: 'locked' };

/**
 * A post's card on «Start» (image 3 of 17.12.2026): its first picture when
 * the viewer may see it, else the first locked picture the glass shows, and
 * over a locked post what opens it.
 */
export function postTeaser(
  post: Pick<PostFanView, 'open' | 'media' | 'lockedPreviews' | 'unlock'>,
  currency: string,
  main: string,
): { picture: TeaserPicture; lock: TeaserLock | null } {
  if (post.open) {
    const media = post.media.find((item) => item.purpose === 'image');
    return {
      picture: media === undefined ? { kind: 'none' } : { kind: 'open', media },
      lock: null,
    };
  }
  const blurred = post.lockedPreviews.find((preview) => preview.picture !== null)?.picture ?? null;
  const picture: TeaserPicture =
    blurred === null
      ? { kind: 'none' }
      : { kind: 'blurred', id: blurred.id, variant: blurred.variant };
  if (post.unlock === null) return { picture, lock: { kind: 'locked' } };
  const offer = unlockOffer(post.unlock, currency, main);
  switch (offer.via) {
    case 'single':
      return { picture, lock: { kind: 'single', price: offer.price, flexible: offer.flexible } };
    case 'tier':
    case 'followers':
      return { picture, lock: { kind: 'join' } };
    case 'none':
      return { picture, lock: { kind: 'locked' } };
  }
}
