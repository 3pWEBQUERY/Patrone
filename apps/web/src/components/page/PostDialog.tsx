'use client';

import {
  IMAGE_DESCRIPTION_MAX_LENGTH,
  LINK_MAX_LENGTH,
  LINK_URL_MAX_LENGTH,
  POLL_OPTION_MAX_LENGTH,
  POLL_OPTIONS_MAX,
  POLL_OPTIONS_MIN,
  POST_BODY_MAX_LENGTH,
  POST_KINDS,
  POST_MEDIA_LIMITS,
  POST_TITLE_MAX_LENGTH,
  PRICE_TEMPLATE_NAME_MAX_LENGTH,
  SCHEDULE_MAX_DAYS,
  sellsSingly,
  TAG_MAX_LENGTH,
  TAGS_PER_POST_MAX,
  widerAudiences,
  type GlassTextProblem,
  type PostAudience,
  type PriceKind,
  type TagProblem,
} from '@aera/domain';
import {
  Button,
  Dialog,
  DialogSpacer,
  Icon,
  IconButton,
  Spinner,
  SwitchRow,
  TextAreaField,
  TextButton,
  TextField,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useGeneralError } from '../onboarding/steps/common';
import { uploadPostMedia, type UploadProblem } from '../onboarding/upload';
import { GlassFields } from './GlassDialog';
import {
  insertLink,
  linkStart,
  readLinkAddress,
  toggleEmphasis,
  toggleList,
  type Edited,
  type Emphasis,
} from './marks';
import type { GlassSettings, PageEditorView, PostEditView } from './model';
import { DeleteZone, More, OtherCurrencies, PriceInput } from './OfferDialogs';
import {
  fieldOf,
  fileSizeText,
  priceKey,
  ratesOf,
  readSalePrices,
  typeAmount,
  typeMainAmount,
  type PriceGrid,
  type ProductSlot,
  type SalePriceBody,
} from './offers';
import {
  changeKind,
  chooseFront,
  defaultAccess,
  earlyKept,
  emailSwitchable,
  firstPostProblem,
  frontAudience,
  insertMark,
  membersPossible,
  postForm,
  postOffersOf,
  purposeOf,
  readAccess,
  readPostForm,
  readTemplateName,
  saleForm,
  templateSale,
  toLocalInput,
  withAccess,
  withCollection,
  type AccessBody,
  type AccessErrors,
  type AccessForm,
  type FrontAudience,
  type PostBodyToSave,
  type PostForm,
  type PostFormErrors,
  type PostFormSettings,
  type SaleForm,
  type SaveIntent,
} from './posts';
import { useMediaChecks } from './useMediaChecks';
import offerStyles from './OfferDialogs.module.css';
import styles from './PostDialog.module.css';

/**
 * The dialogs «Neuer Beitrag», «Beitrag bearbeiten» (template: postForm)
 * and «Zugang und Preis ändern» for several posts (V-6). What the template
 * has stays in front: title, text with the paywall mark, who may read and
 * the price. The kind of post, which members exactly, the later access, the
 * price templates, other currencies and the time wait behind «Weitere
 * Einstellungen» (F-06).
 */

/** What new posts start with, as PUT /v1/creators/:id/post-defaults takes it. */
export interface PostDefaultsBody {
  readonly audience: PostAudience;
  readonly tierIds: readonly string[];
  readonly single: boolean;
  readonly priceTemplateId: string | null;
}

export interface TemplateBody {
  readonly name: string;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePriceBody[];
}

/** Price templates, saved and removed from the dialog; each answers null or the API's code. */
export interface TemplateActions {
  readonly save: (
    body: TemplateBody,
  ) => Promise<{ ok: true; id: string } | { ok: false; code: string }>;
  readonly remove: (id: string) => Promise<string | null>;
}

export interface BulkBody {
  readonly access: AccessBody;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePriceBody[];
}

interface PostDialogProps {
  /** The post to edit; null for a new one. */
  post: PostEditView | null;
  view: PageEditorView;
  csrfToken: string;
  /** Saves the post (and the defaults, if asked); null once saved, else the API's code. */
  onSave: (body: PostBodyToSave, defaults: PostDefaultsBody | null) => Promise<string | null>;
  templates: TemplateActions;
  /** Asked from the delete zone; the dialog closes. */
  onDelete: () => void;
  /** The dialog has closed and given the focus back. */
  onClosed: () => void;
}

/** Who may read and the price: the part both dialogs share. */
interface AccessSale {
  readonly access: AccessForm;
  readonly sale: SaleForm;
}

/** What the file pickers take, by the kind of upload. */
export const POST_UPLOAD_ACCEPT: Readonly<Record<string, string | undefined>> = {
  image: 'image/jpeg,image/png,image/webp',
  video: 'video/mp4,video/webm,video/quicktime',
  audio: 'audio/*',
};

const FRONT: readonly FrontAudience[] = ['public', 'members', 'purchase'];
const EXACT = ['members', 'tiers', 'followers'] as const;

function useSettings(view: PageEditorView): PostFormSettings {
  const t = useTranslations('posts');
  const mark = t('mark');
  return useMemo(
    () => ({
      main: view.currency,
      currencies: view.settings.currencies,
      rates: ratesOf(view.rates),
      mark,
      offers: postOffersOf(view),
    }),
    [view, mark],
  );
}

/** Focuses an element once the next render is on screen, with the caret where asked. */
function useFocusAfter(): (id: string, caret?: number, end?: number) => void {
  const pending = useRef<{ id: string; caret: number | null; end: number | null } | null>(null);
  useEffect(() => {
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    const element = document.getElementById(next.id);
    element?.focus();
    if (next.caret !== null && element instanceof HTMLTextAreaElement) {
      element.setSelectionRange(next.caret, next.end ?? next.caret);
    }
  });
  return useCallback((id: string, caret?: number, end?: number) => {
    pending.current = { id, caret: caret ?? null, end: end ?? null };
  }, []);
}

/** The API's refusals a dialog can explain; the rest is a general error. */
function useSaveProblem(): (code: string) => string {
  const t = useTranslations('posts');
  const general = useGeneralError();
  return (code) => {
    switch (code) {
      case 'poll_has_votes':
        return t('errors.pollHasVotes');
      case 'poll_not_live':
        return t('errors.pollNotLive');
      case 'media_unavailable':
        return t('errors.mediaUnavailable');
      case 'access_no_tiers':
        return t('errors.noTiers');
      case 'access_later_not_wider':
        return t('errors.laterNotWider');
      case 'access_later_too_early':
        return t('errors.laterTooEarly');
      case 'schedule_in_past':
        return t('errors.scheduleInPast');
      case 'schedule_too_far':
        return t('errors.scheduleTooFar', { days: SCHEDULE_MAX_DAYS });
      case 'tags_too_many':
      case 'tags_too_long':
      case 'tags_invalid':
      case 'tags_repeated':
        return tagText(t, code.slice('tags_'.length) as TagProblem);
      case 'collection_unknown':
      case 'collections_repeated':
        return t('errors.collectionUnknown');
      case 'series_one':
        return t('errors.seriesOne');
      default:
        return general(code);
    }
  };
}

/** What is wrong with the keywords. */
function tagText(t: ReturnType<typeof useTranslations<'posts'>>, problem: TagProblem): string {
  switch (problem) {
    case 'too_many':
      return t('errors.tagsTooMany', { max: TAGS_PER_POST_MAX });
    case 'too_long':
      return t('errors.tagsTooLong', { max: TAG_MAX_LENGTH });
    case 'invalid':
      return t('errors.tagsInvalid');
    case 'repeated':
      return t('errors.tagsRepeated');
  }
}

/** Where the focus goes for the first wrong field, and whether it waits in «Weitere Einstellungen». */
/** The field a problem points at, by its key, and whether it waits behind «Weitere Einstellungen». */
export interface ProblemTarget {
  readonly key: string;
  readonly inMore: boolean;
}

function problemTarget(
  key: string,
  errors: PostFormErrors | AccessErrors,
  access: AccessForm,
  main: string,
): ProblemTarget {
  switch (key) {
    case 'answers':
      return { key: 'answer-0', inMore: false };
    case 'audience':
      return access.audience === 'tiers'
        ? { key: 'tier-0', inMore: true }
        : { key: `audience-${frontAudience(access.audience)}`, inMore: false };
    case 'later':
      return {
        key: errors.later === 'later_not_wider' ? 'later-audience' : 'later-at',
        inMore: true,
      };
    case 'schedule':
      return { key: 'schedule', inMore: true };
    case 'glassText':
      return { key: 'glass-text', inMore: true };
    case 'tags':
      return { key: 'tags', inMore: true };
    default:
      return { key, inMore: key.includes(':') && !key.startsWith(`${main}:`) };
  }
}

// ── One post ───────────────────────────────────────────────────────────

interface Uploading {
  readonly key: number;
  readonly name: string;
}

/** What «Link einfügen» starts with, and where the link goes. */
interface LinkStart {
  readonly label: string;
  readonly address: string;
  readonly start: number;
  readonly end: number;
}

export interface PostEditingOptions {
  /** The post to edit; null for a new one. */
  post: PostEditView | null;
  view: PageEditorView;
  csrfToken: string;
  /** Saves the post (and the defaults, if asked); null once saved, else the API's code. */
  onSave: (body: PostBodyToSave, defaults: PostDefaultsBody | null) => Promise<string | null>;
  /** The post is saved, as a draft or to go live. */
  onSaved: (intent: SaveIntent) => void;
  /**
   * A wrong field waits out of sight: shown before the focus goes there.
   * Without, «Weitere Einstellungen» opens for what waits behind it.
   */
  onReveal?: (target: ProblemTarget) => void;
}

/**
 * Everything a post's form holds and does, whatever shows it: the dialog
 * on the page, or «Beitrag bearbeiten» in the studio (F-87, image 6).
 */
export function usePostEditing({
  post,
  view,
  csrfToken,
  onSave,
  onSaved,
  onReveal,
}: PostEditingOptions) {
  const t = useTranslations('posts');
  const format = useFormatter();
  const general = useGeneralError();
  // Locked by the moderation (A-4): it can only be deleted.
  const locked = post?.lockedAt != null;
  const settings = useSettings(view);
  const { main } = settings;

  const [form, setForm] = useState<PostForm>(() => postForm(post, view, settings));
  const [errors, setErrors] = useState<PostFormErrors | null>(null);
  const [priceCheck, setPriceCheck] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [more, setMore] = useState(false);
  const [asDefault, setAsDefault] = useState(false);
  const [templateId, setTemplateId] = useState(() =>
    post === null ? (view.postDefaults.priceTemplateId ?? '') : '',
  );
  const [uploading, setUploading] = useState<readonly Uploading[]>([]);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);
  const [markNote, setMarkNote] = useState<string | null>(null);
  // Something was changed since the form opened or was last saved.
  const [dirty, setDirty] = useState(false);
  const formId = useId();
  const ids = (key: string) => `${formId}-${key.replace(':', '-')}`;
  const focusAfter = useFocusAfter();
  const titleRef = useRef<HTMLInputElement>(null);
  const tried = useRef<SaveIntent | null>(null);
  const nextKey = useRef(0);

  // Uploads and checks end at any time; each change builds on the one before.
  // Every change goes through change(): copying the rendered form back here
  // after a render would undo an upload that ended in between.
  const live = useRef(form);
  const validate = (next: PostForm, intent: SaveIntent) => {
    const result = readPostForm(next, settings, intent, new Date());
    return result.ok ? null : result.errors;
  };
  const change = (next: (current: PostForm) => PostForm) => {
    live.current = next(live.current);
    setForm(live.current);
    setDirty(true);
    // Once a save was tried, the errors follow what is typed.
    if (tried.current !== null) setErrors(validate(live.current, tried.current));
  };
  const setAccessSale = (next: AccessSale) =>
    change((current) => withAccess({ ...current, sale: next.sale }, next.access));

  const purpose = purposeOf(form.kind);
  const locking = form.access.audience !== 'public';
  const votes = post?.poll?.votes ?? 0;
  const published = post?.status === 'published';
  const showSchedule = !published;
  const scheduling = showSchedule && form.schedule.trim() !== '';
  const busy = uploading.length > 0;

  const shownErrors: AccessErrors | null =
    errors ??
    (priceCheck
      ? {
          access: null,
          later: null,
          prices: readSalePrices(form.sale.prices, form.sale.priceKind, settings.rates).problems,
        }
      : null);

  // ── Uploads ──
  const limit = POST_MEDIA_LIMITS[form.kind].max;
  const maxBytes = purpose === 'image' ? view.settings.pictureMaxBytes : view.settings.fileMaxBytes;
  const sizeLimit = `${format.number(maxBytes / (1024 * 1024), { maximumFractionDigits: 0 })} MB`;

  function uploadText(problem: UploadProblem): string {
    if (problem === 'too_large') return t('errors.uploadTooLarge', { size: sizeLimit });
    if (problem === 'network' || problem === 'unknown') return general(problem);
    return t('errors.uploadRejected');
  }

  async function addUploads(files: readonly File[]) {
    const kind = live.current.kind;
    const into = purposeOf(kind);
    if (into === null) return;
    setUploadProblem(null);
    const room = POST_MEDIA_LIMITS[kind].max - live.current.uploads.length - uploading.length;
    if (files.length > room) {
      setUploadProblem(t('errors.uploadsTooMany', { max: POST_MEDIA_LIMITS[kind].max }));
    }
    const intoBytes = into === 'image' ? view.settings.pictureMaxBytes : view.settings.fileMaxBytes;
    await Promise.all(
      files.slice(0, Math.max(0, room)).map(async (file) => {
        const key = nextKey.current++;
        setUploading((current) => [...current, { key, name: file.name }]);
        const result = await uploadPostMedia({
          creatorId: view.creatorId,
          purpose: into,
          file,
          maxBytes: intoBytes,
          csrfToken,
        });
        setUploading((current) => current.filter((entry) => entry.key !== key));
        if (!result.ok) {
          setUploadProblem(uploadText(result.problem));
          return;
        }
        change((current) => ({
          ...current,
          uploads: [
            ...current.uploads,
            {
              id: result.media.id,
              fileName: file.name,
              byteSize: file.size,
              status: result.media.status,
              // A file of a closed post starts behind the glass.
              locked: current.access.audience !== 'public',
              description: '',
            },
          ],
        }));
      }),
    );
  }

  // The worker checks each upload; a refused one comes off the post again.
  useMediaChecks(
    view.creatorId,
    form.uploads
      .filter((upload) => upload.status === 'processing' || upload.status === 'awaiting_upload')
      .map((upload) => upload.id),
    (id, status) => {
      if (status === 'rejected') setUploadProblem(t('errors.uploadRejected'));
      change((current) => ({
        ...current,
        uploads:
          status === 'rejected'
            ? current.uploads.filter((upload) => upload.id !== id)
            : current.uploads.map((upload) => (upload.id === id ? { ...upload, status } : upload)),
      }));
    },
  );

  // ── The paywall mark ──
  function placeMark() {
    const area = document.getElementById(ids('body'));
    const text = live.current.text;
    const start = area instanceof HTMLTextAreaElement ? area.selectionStart : text.length;
    const end = area instanceof HTMLTextAreaElement ? area.selectionEnd : text.length;
    const placed = insertMark(text, start, end, settings.mark);
    if (placed === null) {
      setMarkNote(t('markTwice'));
      focusAfter(ids('body'));
      return;
    }
    setMarkNote(null);
    change((current) => ({ ...current, text: placed.text }));
    focusAfter(ids('body'), placed.caret);
  }

  // ── The text's marks (§31 part 3c) ──
  const [linking, setLinking] = useState<LinkStart | null>(null);
  const linkBack = useRef<Edited | null>(null);
  function chosen(): { start: number; end: number } {
    const area = document.getElementById(ids('body'));
    const length = live.current.text.length;
    return area instanceof HTMLTextAreaElement
      ? { start: area.selectionStart, end: area.selectionEnd }
      : { start: length, end: length };
  }
  function applyMarks(edited: Edited) {
    change((current) => ({ ...current, text: edited.text }));
    focusAfter(ids('body'), edited.start, edited.end);
  }
  /** Bold or italic on the selection, or off again. */
  function emphasize(emphasis: Emphasis) {
    const { start, end } = chosen();
    applyMarks(toggleEmphasis(live.current.text, start, end, emphasis));
  }
  /** The selected lines as a list, or back. */
  function listLines() {
    const { start, end } = chosen();
    applyMarks(toggleList(live.current.text, start, end));
  }
  /** Opens «Link einfügen» with the selection. */
  function openLink() {
    const { start, end } = chosen();
    linkBack.current = { text: live.current.text, start, end };
    setLinking({ ...linkStart(live.current.text.slice(start, end)), start, end });
  }
  /** Puts the link from the dialog where the selection was. */
  function placeLink(label: string, href: string) {
    if (linking === null) return;
    const edited = insertLink(live.current.text, linking.start, linking.end, label, href);
    change((current) => ({ ...current, text: edited.text }));
    linkBack.current = edited;
  }
  /** The dialog closed: back to the text, where the link went or the selection was. */
  function closeLink() {
    const back = linkBack.current;
    linkBack.current = null;
    setLinking(null);
    focusAfter(ids('body'), back?.start, back?.end);
  }

  // ── Prices for a template ──
  function checkPrices(): readonly SalePriceBody[] | null {
    const read = readSalePrices(form.sale.prices, form.sale.priceKind, settings.rates);
    const keys = Object.keys(read.problems);
    if (keys.length === 0) return read.prices;
    setPriceCheck(true);
    const first = keys.find((key) => key.startsWith(`${main}:`)) ?? keys[0];
    if (first !== undefined) focusAfter(ids(first));
    return null;
  }

  // ── Saving ──
  /** Checks and saves the form as it is now; false when a field is wrong. */
  function save(intent: SaveIntent): boolean {
    if (saving || busy) return false;
    tried.current = intent;
    const current = live.current;
    const result = readPostForm(current, settings, intent, new Date());
    if (!result.ok) {
      setErrors(result.errors);
      const first = firstPostProblem(result.errors, main);
      if (first !== null) {
        const target = problemTarget(first, result.errors, current.access, main);
        if (onReveal !== undefined) onReveal(target);
        else if (target.inMore) setMore(true);
        focusAfter(ids(target.key));
      }
      return false;
    }
    setErrors(null);
    setProblem(null);
    setSaving(true);
    const { access } = result.body;
    const template = view.priceTemplates.some((entry) => entry.id === templateId)
      ? templateId
      : null;
    const defaults: PostDefaultsBody | null = asDefault
      ? {
          audience: access.audience,
          tierIds: access.tierIds,
          single: access.single,
          priceTemplateId: sellsSingly(access) ? template : null,
        }
      : null;
    void onSave(result.body, defaults).then((code) => {
      setSaving(false);
      if (code === null) {
        // Typed while it was on its way: that is still to save.
        if (live.current === current) setDirty(false);
        onSaved(intent);
      } else setProblem(code);
    });
    return true;
  }

  const primary = scheduling
    ? t('schedulePublish')
    : published
      ? t('publishChanges')
      : t('publish');

  return {
    post,
    view,
    settings,
    main,
    locked,
    form,
    live,
    change,
    errors,
    shownErrors,
    problem,
    saving,
    busy,
    dirty,
    more,
    setMore,
    asDefault,
    setAsDefault,
    templateId,
    setTemplateId,
    uploading,
    uploadProblem,
    setUploadProblem,
    markNote,
    formId,
    ids,
    focusAfter,
    titleRef,
    purpose,
    locking,
    votes,
    published,
    showSchedule,
    scheduling,
    limit,
    addUploads,
    placeMark,
    emphasize,
    listLines,
    linking,
    openLink,
    placeLink,
    closeLink,
    checkPrices,
    setAccessSale,
    save,
    primary,
  };
}

export type PostEditing = ReturnType<typeof usePostEditing>;

export function PostDialog({
  post,
  view,
  csrfToken,
  onSave,
  templates,
  onDelete,
  onClosed,
}: PostDialogProps) {
  const t = useTranslations('posts');
  const common = useTranslations('common');
  const locks = useTranslations('moderation.locks');
  const [open, setOpen] = useState(true);
  const editing = usePostEditing({
    post,
    view,
    csrfToken,
    onSave,
    onSaved: () => setOpen(false),
  });
  const {
    settings,
    locked,
    form,
    change,
    errors,
    shownErrors,
    saving,
    busy,
    more,
    setMore,
    templateId,
    setTemplateId,
    formId,
    ids,
    titleRef,
    locking,
    published,
    showSchedule,
    checkPrices,
    setAccessSale,
    primary,
  } = editing;
  // Early access is set in the studio; a new audience here drops it (V-10).
  const setAccessSaleHere = (next: AccessSale) =>
    setAccessSale({ ...next, access: earlyKept(form.access, next.access) });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    editing.save(
      submitter instanceof HTMLElement && submitter.dataset.intent === 'draft'
        ? 'draft'
        : 'publish',
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={post === null ? t('new') : t('edit')}
      lede={locked ? locks('editBlocked') : undefined}
      closeLabel={common('close')}
      initialFocusRef={titleRef}
      actions={
        <>
          <Button
            type="submit"
            form={formId}
            data-intent="publish"
            disabled={saving || busy || locked}
            aria-busy={saving || undefined}
          >
            {primary}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="line"
            data-intent="draft"
            disabled={saving || busy || locked}
          >
            {published ? t('backToDraft') : t('saveDraft')}
          </Button>
          {post !== null && (
            <>
              <DialogSpacer />
              <DeleteZone
                onDelete={() => {
                  setOpen(false);
                  onDelete();
                }}
                note={post.sold ? t('deleteKeepsPost') : undefined}
              />
            </>
          )}
        </>
      }
    >
      <form id={formId} className={offerStyles.form} noValidate onSubmit={submit}>
        <PostTitleField editing={editing} />
        <PostTextField editing={editing} />
        <PostUploadsField editing={editing} />
        <PostKindFields editing={editing} />

        <AudienceFields
          value={form}
          onChange={setAccessSaleHere}
          errors={shownErrors}
          settings={settings}
          ids={ids}
        />

        <More open={more} onToggle={setMore}>
          <PostKindSelect editing={editing} />
          <AccessMore
            value={form}
            onChange={setAccessSaleHere}
            errors={shownErrors}
            settings={settings}
            view={view}
            ids={ids}
            templates={{
              selected: templateId,
              onSelect: setTemplateId,
              actions: templates,
              checkPrices,
            }}
          />
          {locking && (
            <GlassChoice
              form={form}
              pageGlass={view.glass}
              ids={ids}
              textProblem={errors?.glassText ?? null}
              onChange={(next) => change((current) => ({ ...current, ...next }))}
            />
          )}
          {showSchedule && <PostScheduleField editing={editing} />}
          <PostExtrasFields editing={editing} />
        </More>

        <PostSaveProblem editing={editing} />
      </form>
    </Dialog>
  );
}

// ── The fields of a post, for the dialog and the studio's editor ─────────

/** The title (template: postForm); Enter goes on to the text. */
export function PostTitleField({
  editing,
  className,
}: {
  editing: PostEditing;
  className?: string | undefined;
}) {
  const t = useTranslations('posts');
  const { form, change, errors, ids, titleRef } = editing;
  return (
    <TextField
      className={className}
      ref={titleRef}
      id={ids('title')}
      label={t('title')}
      maxLength={POST_TITLE_MAX_LENGTH}
      autoComplete="off"
      value={form.title}
      error={
        errors?.title === 'empty'
          ? t('errors.titleMissing')
          : errors?.title === 'too_long'
            ? t('errors.titleTooLong', { max: POST_TITLE_MAX_LENGTH })
            : undefined
      }
      onChange={(event) => change((current) => ({ ...current, title: event.target.value }))}
      onKeyDown={(event) => {
        // The title is one line: Enter goes on to the text, it does not publish.
        if (event.key !== 'Enter') return;
        event.preventDefault();
        document.getElementById(ids('body'))?.focus();
      }}
    />
  );
}

/** The keys of the text tools: Ctrl or Cmd with B, I and K. */
const MARK_KEYS: Record<string, 'strong' | 'em' | 'link'> = { b: 'strong', i: 'em', k: 'link' };

/**
 * Bold, italic, a link and a list for the text (§31 part 3c, image 6).
 * The studio's editor puts them in its tool bar; the dialog in «Mein
 * Bereich» under the text.
 */
export function TextMarkButtons({
  editing,
  buttonClassName,
}: {
  editing: PostEditing;
  buttonClassName: string | undefined;
}) {
  const t = useTranslations('posts.marks');
  const tools = [
    { key: 'bold', icon: 'bold', keys: 'B', act: () => editing.emphasize('strong') },
    { key: 'italic', icon: 'italic', keys: 'I', act: () => editing.emphasize('em') },
    { key: 'link', icon: 'link', keys: 'K', act: editing.openLink },
    { key: 'list', icon: 'list', keys: null, act: editing.listLines },
  ] as const;
  return tools.map((tool) => (
    <button
      key={tool.key}
      type="button"
      className={buttonClassName}
      aria-label={t(tool.key)}
      title={
        tool.keys === null ? t(tool.key) : t('withKeys', { tool: t(tool.key), key: tool.keys })
      }
      {...(tool.keys === null
        ? {}
        : { 'aria-keyshortcuts': `Control+${tool.keys} Meta+${tool.keys}` })}
      aria-controls={editing.ids('body')}
      onClick={tool.act}
    >
      <Icon name={tool.icon} />
    </button>
  ));
}

/** «Link einfügen»: the link's text and its address (§31 part 3c). */
function LinkDialog({ editing }: { editing: PostEditing }) {
  const t = useTranslations('posts.marks');
  const common = useTranslations('common');
  const start = editing.linking;
  const [open, setOpen] = useState(true);
  const [label, setLabel] = useState(start?.label ?? '');
  const [address, setAddress] = useState(start?.address ?? '');
  const [tried, setTried] = useState(false);
  const labelRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const href = readLinkAddress(address);
  const labelError = tried && label.trim() === '' ? t('errors.labelMissing') : undefined;
  const addressError =
    tried && href === null
      ? address.trim() === ''
        ? t('errors.addressMissing')
        : t('errors.addressInvalid')
      : undefined;

  function place(event: FormEvent) {
    event.preventDefault();
    // The post's own form is around this one in React's tree.
    event.stopPropagation();
    setTried(true);
    if (label.trim() === '') {
      labelRef.current?.focus();
      return;
    }
    if (href === null) {
      addressRef.current?.focus();
      return;
    }
    editing.placeLink(label, href);
    setOpen(false);
  }

  const formId = `${editing.ids('body')}-link`;
  // Out of the post's form in the page: a form may not hold another.
  return createPortal(
    <Dialog
      open={open}
      onClose={editing.closeLink}
      title={t('linkTitle')}
      closeLabel={common('close')}
      initialFocusRef={start?.label === '' ? labelRef : addressRef}
      actions={
        <>
          <Button type="submit" form={formId}>
            {t('linkSave')}
          </Button>
          <Button variant="line" onClick={() => setOpen(false)}>
            {common('cancel')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.linkForm} onSubmit={place} noValidate>
        <TextField
          ref={labelRef}
          id={`${formId}-label`}
          label={t('linkLabel')}
          value={label}
          maxLength={POST_TITLE_MAX_LENGTH}
          error={labelError}
          onChange={(event) => setLabel(event.target.value)}
        />
        <TextField
          ref={addressRef}
          id={`${formId}-address`}
          label={t('linkAddress')}
          hint={t('linkAddressHint')}
          type="url"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={address}
          maxLength={LINK_MAX_LENGTH}
          error={addressError}
          onChange={(event) => setAddress(event.target.value)}
        />
      </form>
    </Dialog>,
    document.body,
  );
}

/**
 * The text with the paywall mark (V-3). The studio's editor has the mark's
 * button and the text tools in its tool bar (`markButton` false); the hint
 * stays here.
 */
export function PostTextField({
  editing,
  markButton = true,
  className,
}: {
  editing: PostEditing;
  markButton?: boolean;
  className?: string | undefined;
}) {
  const t = useTranslations('posts');
  const { form, change, errors, ids, settings, locking, placeMark, markNote } = editing;
  return (
    <div>
      <TextAreaField
        id={ids('body')}
        label={t('text')}
        className={[styles.text, className].filter(Boolean).join(' ')}
        maxLength={POST_BODY_MAX_LENGTH + settings.mark.length + 4}
        value={form.text}
        error={
          errors?.body === 'empty'
            ? t('errors.bodyMissing')
            : errors?.body === 'too_long'
              ? t('errors.bodyTooLong', { max: POST_BODY_MAX_LENGTH })
              : undefined
        }
        onChange={(event) => change((current) => ({ ...current, text: event.target.value }))}
        onKeyDown={(event) => {
          if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
          const tool = MARK_KEYS[event.key.toLowerCase()];
          if (tool === undefined) return;
          event.preventDefault();
          if (tool === 'link') editing.openLink();
          else editing.emphasize(tool);
        }}
        {...(locking && errors?.body == null ? { 'aria-describedby': ids('mark-hint') } : {})}
      />
      {markButton && (
        <div className={styles.textTools} role="toolbar" aria-label={t('marks.tools')}>
          <TextMarkButtons editing={editing} buttonClassName={styles.textTool} />
        </div>
      )}
      {locking && (
        <div className={`${styles.toolsLine} ${styles.markLine}`}>
          {markButton && (
            <Button type="button" variant="line" size="small" onClick={placeMark}>
              <Icon name="lock" />
              {t('markButton')}
            </Button>
          )}
          <p className={offerStyles.hint} id={ids('mark-hint')}>
            {t('markHint')}
          </p>
        </div>
      )}
      <p className={styles.note} role="status">
        {markNote}
      </p>
      {editing.linking !== null && <LinkDialog editing={editing} />}
    </div>
  );
}

/**
 * The uploads of a post of pictures, video, audio or files (V-4, F-43).
 * The studio's editor brings its own picker (`picker` false); its input
 * then carries the id `uploads`.
 */
export function PostUploadsField({
  editing,
  picker = true,
}: {
  editing: PostEditing;
  picker?: boolean;
}) {
  const t = useTranslations('posts');
  const offersT = useTranslations('offers');
  const locale = useLocale();
  const {
    form,
    change,
    errors,
    ids,
    locking,
    purpose,
    limit,
    uploading,
    uploadProblem,
    addUploads,
    focusAfter,
  } = editing;
  if (purpose === null) return null;
  return (
    <div className={offerStyles.field} role="group" aria-labelledby={ids('uploads-label')}>
      <span className={offerStyles.label} id={ids('uploads-label')}>
        {t(`uploads.${purpose}`)}
      </span>
      {form.uploads.length > 0 && (
        <ul className={styles.uploads}>
          {form.uploads.map((upload) => (
            <li key={upload.id} className={styles.upload}>
              <Icon name={purpose === 'image' ? 'picture' : 'file'} />
              <span className={styles.uploadName} id={ids(`upload-${upload.id}`)}>
                {upload.fileName}, {fileSizeText(upload.byteSize, locale)}
                {upload.status !== 'ready' && <small> · {offersT('checking')}</small>}
              </span>
              {locking && (
                <label className={styles.checkLine}>
                  <input
                    type="checkbox"
                    checked={upload.locked}
                    aria-labelledby={`${ids(`lock-${upload.id}`)} ${ids(`upload-${upload.id}`)}`}
                    onChange={(event) => {
                      const locked = event.target.checked;
                      change((current) => ({
                        ...current,
                        uploads: current.uploads.map((entry) =>
                          entry.id === upload.id ? { ...entry, locked } : entry,
                        ),
                      }));
                    }}
                  />
                  <span id={ids(`lock-${upload.id}`)}>{t('locked')}</span>
                </label>
              )}
              {purpose === 'image' && (
                <TextField
                  className={styles.uploadDescription}
                  label={t('imageDescription')}
                  // The visible label first, then which picture it is for.
                  aria-label={`${t('imageDescription')}, ${upload.fileName}`}
                  hint={t('imageDescriptionHint')}
                  value={upload.description}
                  maxLength={IMAGE_DESCRIPTION_MAX_LENGTH}
                  autoComplete="off"
                  onChange={(event) => {
                    const description = event.target.value;
                    change((current) => ({
                      ...current,
                      uploads: current.uploads.map((entry) =>
                        entry.id === upload.id ? { ...entry, description } : entry,
                      ),
                    }));
                  }}
                />
              )}
              <IconButton
                icon="cross"
                label={offersT('removeFile', { name: upload.fileName })}
                onClick={() => {
                  change((current) => ({
                    ...current,
                    uploads: current.uploads.filter((entry) => entry.id !== upload.id),
                  }));
                  focusAfter(ids('uploads'));
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {uploading.map((entry) => (
        <p key={entry.key} className={offerStyles.uploading} aria-live="polite">
          <Spinner />
          <span>
            {entry.name} · {offersT('uploading')}
          </span>
        </p>
      ))}
      {picker && (
        <div className={offerStyles.pickRow}>
          <label className={offerStyles.pick}>
            <input
              id={ids('uploads')}
              className="sr-only"
              type="file"
              multiple={limit > 1}
              {...(POST_UPLOAD_ACCEPT[purpose] === undefined
                ? {}
                : { accept: POST_UPLOAD_ACCEPT[purpose] })}
              disabled={form.uploads.length + uploading.length >= limit}
              aria-describedby={errors?.uploads == null ? undefined : ids('uploads-error')}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                if (files.length > 0) void addUploads(files);
              }}
            />
            {t('chooseUploads')}
          </label>
          {form.uploads.length === 0 && uploading.length === 0 && <span>{t('noUploads')}</span>}
        </div>
      )}
      {locking && form.uploads.length > 0 && <p className={offerStyles.hint}>{t('lockHint')}</p>}
      {errors?.uploads != null && (
        <p className={offerStyles.error} id={ids('uploads-error')}>
          {errors.uploads === 'too_few'
            ? t('errors.uploadsMissing')
            : t('errors.uploadsTooMany', { max: limit })}
        </p>
      )}
      {uploadProblem !== null && (
        <p className={offerStyles.error} role="alert">
          {uploadProblem}
        </p>
      )}
    </div>
  );
}

/** The answers of a poll, or the address of a link. */
export function PostKindFields({ editing }: { editing: PostEditing }) {
  const t = useTranslations('posts');
  const { form, change, errors, ids, votes, focusAfter } = editing;
  if (form.kind === 'poll') {
    return (
      <Answers
        answers={form.answers}
        locked={votes > 0}
        problem={errors?.answers ?? null}
        ids={ids}
        onChange={(answers) => change((current) => ({ ...current, answers }))}
        focusAfter={focusAfter}
      />
    );
  }
  if (form.kind !== 'link') return null;
  return (
    <TextField
      id={ids('link')}
      label={t('link')}
      type="url"
      inputMode="url"
      autoComplete="off"
      placeholder="https://"
      maxLength={LINK_URL_MAX_LENGTH}
      value={form.link}
      error={
        errors?.link === 'empty'
          ? t('errors.linkMissing')
          : errors?.link === 'invalid'
            ? t('errors.linkInvalid')
            : errors?.link === 'too_long'
              ? t('errors.linkTooLong', { max: LINK_URL_MAX_LENGTH })
              : undefined
      }
      onChange={(event) => change((current) => ({ ...current, link: event.target.value }))}
    />
  );
}

/** The kind of post; uploads of another sort come off. */
export function PostKindSelect({ editing }: { editing: PostEditing }) {
  const t = useTranslations('posts');
  const { form, change, ids, votes, busy, setUploadProblem } = editing;
  return (
    <div className={offerStyles.field}>
      <label className={offerStyles.label} htmlFor={ids('kind')}>
        {t('kind')}
      </label>
      <select
        id={ids('kind')}
        className={offerStyles.select}
        value={form.kind}
        disabled={votes > 0 || busy}
        onChange={(event) => {
          const kind = POST_KINDS.find((entry) => entry === event.target.value);
          if (kind === undefined) return;
          setUploadProblem(null);
          change((current) => changeKind(current, kind));
        }}
      >
        {POST_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`kinds.${kind}`)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** «Veröffentlichen am»; empty publishes at once. */
export function PostScheduleField({ editing }: { editing: PostEditing }) {
  const t = useTranslations('posts');
  const { form, change, errors, ids } = editing;
  return (
    <TextField
      id={ids('schedule')}
      label={t('schedule')}
      hint={t('scheduleHint')}
      type="datetime-local"
      className={styles.dateInput}
      min={toLocalInput(new Date())}
      value={form.schedule}
      error={
        errors?.schedule === 'invalid'
          ? t('errors.timeInvalid')
          : errors?.schedule === 'in_past'
            ? t('errors.scheduleInPast')
            : errors?.schedule === 'too_far'
              ? t('errors.scheduleTooFar', { days: SCHEDULE_MAX_DAYS })
              : undefined
      }
      onChange={(event) => change((current) => ({ ...current, schedule: event.target.value }))}
    />
  );
}

/** Keywords, collections, the e-mail and «als Standard»: the rest of «Weitere Einstellungen». */
export function PostExtrasFields({ editing }: { editing: PostEditing }) {
  const t = useTranslations('posts');
  const { post, view, form, change, errors, ids, asDefault, setAsDefault } = editing;
  return (
    <>
      <TextField
        id={ids('tags')}
        label={t('tags')}
        hint={t('tagsHint', { max: TAGS_PER_POST_MAX })}
        value={form.tags}
        error={errors?.tags == null ? undefined : tagText(t, errors.tags)}
        onChange={(event) => change((current) => ({ ...current, tags: event.target.value }))}
      />
      <CollectionChoice
        collections={view.collections}
        chosen={form.collectionIds}
        onChange={(id, on) =>
          change((current) =>
            withCollection(
              current,
              id,
              on,
              view.collections.map((collection) => collection.id),
              view.collections
                .filter((collection) => collection.kind === 'series')
                .map((collection) => collection.id),
            ),
          )
        }
      />
      <EmailChoice
        post={post}
        checked={form.email}
        onChange={(email) => change((current) => ({ ...current, email }))}
      />
      <SwitchRow
        label={t('asDefault')}
        description={t('asDefaultText')}
        checked={asDefault}
        onChange={(event) => setAsDefault(event.target.checked)}
      />
    </>
  );
}

/** What the API refused, in words. */
export function PostSaveProblem({ editing }: { editing: PostEditing }) {
  const saveProblem = useSaveProblem();
  if (editing.problem === null) return null;
  return (
    <p className={offerStyles.error} role="alert">
      {saveProblem(editing.problem)}
    </p>
  );
}

// ── Several posts ──────────────────────────────────────────────────────

/** «Zugang und Preis ändern» for the chosen posts (V-6); text and time stay. */
export function BulkDialog({
  count,
  view,
  onSave,
  onClosed,
}: {
  count: number;
  view: PageEditorView;
  /** Null once saved, else the API's code. */
  onSave: (body: BulkBody) => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('posts');
  const common = useTranslations('common');
  const saveProblem = useSaveProblem();
  const settings = useSettings(view);
  const { main } = settings;
  const [value, setValue] = useState<AccessSale>(() => {
    const template = view.priceTemplates.find(
      (entry) => entry.id === view.postDefaults.priceTemplateId,
    );
    return {
      access: defaultAccess(view.postDefaults, settings.offers),
      sale: saleForm(template ?? null, settings),
    };
  });
  const [templateId, setTemplateId] = useState(view.postDefaults.priceTemplateId ?? '');
  const [errors, setErrors] = useState<AccessErrors | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState(false);
  const tried = useRef(false);
  const formId = useId();
  const ids = (key: string) => `${formId}-${key.replace(':', '-')}`;
  const focusAfter = useFocusAfter();
  const firstRef = useRef<HTMLInputElement>(null);

  const read = (next: AccessSale) => readAccess(next.access, next.sale, settings, new Date());
  const update = (next: AccessSale) => {
    setValue(next);
    if (tried.current) {
      const result = read(next);
      setErrors(result.ok ? null : result.errors);
    }
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    tried.current = true;
    const result = read(value);
    if (!result.ok) {
      setErrors(result.errors);
      const first = firstPostProblem(result.errors, main);
      if (first !== null) {
        const target = problemTarget(first, result.errors, value.access, main);
        if (target.inMore) setMore(true);
        focusAfter(ids(target.key));
      }
      return;
    }
    setErrors(null);
    setProblem(null);
    setSaving(true);
    void onSave(result.body).then((code) => {
      setSaving(false);
      if (code === null) setOpen(false);
      else setProblem(code);
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('bulkTitle')}
      lede={t('bulkHint', { count })}
      closeLabel={common('close')}
      initialFocusRef={firstRef}
      actions={
        <Button type="submit" form={formId} disabled={saving} aria-busy={saving || undefined}>
          {t('bulkSave')}
        </Button>
      }
    >
      <form id={formId} className={offerStyles.form} noValidate onSubmit={submit}>
        <AudienceFields
          value={value}
          onChange={update}
          errors={errors}
          settings={settings}
          ids={ids}
          firstRef={firstRef}
        />
        {frontAudience(value.access.audience) !== 'public' && (
          <More open={more} onToggle={setMore}>
            <AccessMore
              value={value}
              onChange={update}
              errors={errors}
              settings={settings}
              view={view}
              ids={ids}
              templates={{
                selected: templateId,
                onSelect: setTemplateId,
                actions: null,
                checkPrices: () => null,
              }}
            />
          </More>
        )}
        {problem !== null && (
          <p className={offerStyles.error} role="alert">
            {saveProblem(problem)}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ── Shared pieces ──────────────────────────────────────────────────────

const VISIBILITIES = ['glass', 'title', 'hidden'] as const;

/**
 * What fans without access find (M-8), and whether the post has its own
 * glass (M-7); without, the glass of the page counts.
 */
/**
 * The collections a post is in (I-5); they are made in the dialog
 * «Sammlungen». Of the series, one at most (F-47).
 */
function CollectionChoice({
  collections,
  chosen,
  onChange,
}: {
  collections: PageEditorView['collections'];
  chosen: readonly string[];
  onChange: (id: string, on: boolean) => void;
}) {
  const t = useTranslations('posts');
  const hasSeries = collections.some((collection) => collection.kind === 'series');
  return (
    <fieldset className={styles.fieldset}>
      <legend>{t('collections')}</legend>
      {collections.length === 0 ? (
        <p className={styles.note}>{t('collectionsNone')}</p>
      ) : (
        <div className={styles.collectionChecks}>
          {collections.map((collection) => (
            <label key={collection.id} className={styles.checkLine}>
              <input
                type="checkbox"
                checked={chosen.includes(collection.id)}
                onChange={(event) => onChange(collection.id, event.target.checked)}
              />
              {collection.kind === 'series'
                ? t('seriesChoice', { title: collection.title })
                : collection.title}
            </label>
          ))}
        </div>
      )}
      {hasSeries && <p className={styles.note}>{t('seriesOneHint')}</p>}
    </fieldset>
  );
}

/**
 * «Rundnachricht an Mitglieder» (I-8, F-93 point 3): off for a new post. Once the e-mail is going
 * out or sent, the dialog says so instead; it cannot be taken back.
 */
function EmailChoice({
  post,
  checked,
  onChange,
}: {
  post: PostEditView | null;
  checked: boolean;
  onChange: (email: boolean) => void;
}) {
  const t = useTranslations('posts');
  const format = useFormatter();
  const email = post?.email ?? null;
  if (emailSwitchable(post) || email === null) {
    return (
      <SwitchRow
        label={t('email')}
        description={t('emailText')}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    );
  }
  return (
    <div className={styles.fieldset}>
      <p className={styles.legendLike}>{t('email')}</p>
      <p className={styles.note} data-email={email.state}>
        {email.state === 'sent' && email.sentAt !== null
          ? t('emailSent', {
              date: format.dateTime(new Date(email.sentAt), {
                dateStyle: 'long',
                timeStyle: 'short',
              }),
              count: email.recipients ?? 0,
            })
          : t('emailSending')}
      </p>
    </div>
  );
}

function GlassChoice({
  form,
  pageGlass,
  ids,
  textProblem,
  onChange,
}: {
  form: Pick<PostForm, 'visibility' | 'glass'>;
  pageGlass: GlassSettings;
  ids: (key: string) => string;
  textProblem: GlassTextProblem | null;
  onChange: (next: Pick<PostForm, 'visibility' | 'glass'>) => void;
}) {
  const t = useTranslations('glass');
  return (
    <>
      <fieldset className={styles.fieldset}>
        <legend>{t('visibilityLegend')}</legend>
        <div className={styles.choices}>
          {VISIBILITIES.map((visibility) => (
            <label key={visibility} className={styles.choice}>
              <input
                id={ids(`visibility-${visibility}`)}
                type="radio"
                name={ids('visibility')}
                value={visibility}
                checked={form.visibility === visibility}
                onChange={() => onChange({ ...form, visibility })}
              />
              <i aria-hidden="true" />
              <b>{t(`visibility.${visibility}`)}</b>
              <small>{t(`visibilityText.${visibility}`)}</small>
            </label>
          ))}
        </div>
      </fieldset>
      {form.visibility !== 'hidden' && (
        <div className={styles.fieldset}>
          <label className={styles.checkLine}>
            <input
              id={ids('own-glass')}
              type="checkbox"
              checked={form.glass !== null}
              aria-describedby={ids('own-glass-hint')}
              onChange={(event) =>
                onChange({ ...form, glass: event.target.checked ? pageGlass : null })
              }
            />
            {t('ownGlass')}
          </label>
          <p className={offerStyles.hint} id={ids('own-glass-hint')}>
            {t('ownGlassHint')}
          </p>
          {form.glass !== null && (
            <div className={styles.subBlock}>
              <GlassFields
                value={form.glass}
                onChange={(glass) => onChange({ ...form, glass })}
                ids={ids}
                textProblem={textProblem}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

export interface AccessPartsProps {
  value: AccessSale;
  onChange: (next: AccessSale) => void;
  errors: AccessErrors | null;
  settings: PostFormSettings;
  ids: (key: string) => string;
}

/** Template: «Wer darf den Beitrag lesen?» with «Auch einzeln kaufbar» and the price. */
function AudienceFields({
  value,
  onChange,
  errors,
  settings,
  ids,
  firstRef,
}: AccessPartsProps & { firstRef?: RefObject<HTMLInputElement | null> }) {
  const t = useTranslations('posts');
  const offersT = useTranslations('offers');
  const { access, sale } = value;
  const front = frontAudience(access.audience);
  const possible = membersPossible(settings.offers);
  const sells = sellsSingly(access);
  const flexible = sale.priceKind === 'flexible';
  const { main, rates } = settings;
  const setPrices = (prices: PriceGrid<ProductSlot>) =>
    onChange({ access, sale: { ...sale, prices } });
  // An error about the chosen tiers stands beside them, behind «Weitere Einstellungen».
  const accessError = errors?.access != null && access.audience !== 'tiers';

  return (
    <fieldset
      className={styles.fieldset}
      aria-describedby={accessError ? ids('audience-error') : undefined}
    >
      <legend>{t('audienceLegend')}</legend>
      <div className={styles.choices}>
        {FRONT.map((choice, index) => {
          const disabled = choice === 'members' && !possible;
          return (
            <label key={choice} className={styles.choice}>
              <input
                ref={index === 0 ? firstRef : undefined}
                id={ids(`audience-${choice}`)}
                type="radio"
                name={ids('audience')}
                value={choice}
                checked={front === choice}
                disabled={disabled}
                onChange={() =>
                  onChange({ access: chooseFront(access, choice, settings.offers), sale })
                }
              />
              <i aria-hidden="true" />
              <b>{t(`audience.${choice}`)}</b>
              <small>{disabled ? t('audience.membersNoTier') : t(`audience.${choice}Text`)}</small>
            </label>
          );
        })}
      </div>
      {front !== 'public' && (
        <div className={styles.subBlock}>
          {front === 'members' && (
            <label className={styles.checkLine}>
              <input
                type="checkbox"
                checked={access.single}
                onChange={(event) =>
                  onChange({ access: { ...access, single: event.target.checked }, sale })
                }
              />
              {t('single')}
            </label>
          )}
          {sells && (
            <PriceInput
              id={ids(priceKey(main, 'amount'))}
              label={flexible ? offersT('minimum') : t('price')}
              code={main}
              field={fieldOf(sale.prices, main, 'amount')}
              problem={errors?.prices[priceKey(main, 'amount')]}
              onChange={(text) => setPrices(typeMainAmount(sale.prices, 'amount', text, rates))}
            />
          )}
          {sells && flexible && (
            <PriceInput
              id={ids(priceKey(main, 'suggested'))}
              label={offersT('suggested')}
              code={main}
              field={fieldOf(sale.prices, main, 'suggested')}
              problem={errors?.prices[priceKey(main, 'suggested')]}
              onChange={(text) => setPrices(typeMainAmount(sale.prices, 'suggested', text, rates))}
            />
          )}
        </div>
      )}
      {access.early !== null && <p className={offerStyles.hint}>{t('earlyKept')}</p>}
      {accessError && (
        <p className={offerStyles.error} id={ids('audience-error')} role="alert">
          {errors?.access === 'no_tiers' ? t('errors.noTiers') : null}
        </p>
      )}
    </fieldset>
  );
}

export interface TemplatePicker {
  readonly selected: string;
  readonly onSelect: (id: string) => void;
  /** Saving and removing; null where templates are only applied. */
  readonly actions: TemplateActions | null;
  /** The prices to save, or null after pointing at what is wrong. */
  readonly checkPrices: () => readonly SalePriceBody[] | null;
}

/** Behind «Weitere Einstellungen»: which members, the later access, the sale extras. */
export function AccessMore({
  value,
  onChange,
  errors,
  settings,
  view,
  ids,
  templates,
  exact = true,
}: AccessPartsProps & {
  view: PageEditorView;
  templates: TemplatePicker;
  /** Which members exactly; the studio's editor has «Ab Stufe» in its place. */
  exact?: boolean;
}) {
  const t = useTranslations('posts');
  const offersT = useTranslations('offers');
  const { access, sale } = value;
  const front = frontAudience(access.audience);
  const sells = sellsSingly(access);
  const flexible = sale.priceKind === 'flexible';
  const { main } = settings;
  const paidTiers = view.tiers.filter((tier) => tier.kind === 'paid');
  const setAccess = (next: AccessForm) => onChange({ access: next, sale });
  const setSale = (next: SaleForm) => onChange({ access, sale: next });
  const setPrices = (prices: PriceGrid<ProductSlot>) => setSale({ ...sale, prices });
  const tiersError = errors?.access != null && access.audience === 'tiers';
  const later = access.later;
  const wider = widerAudiences(access.audience);
  const laterOptions = wider.includes(later.audience) ? wider : [later.audience, ...wider];

  return (
    <>
      {exact && front === 'members' && (
        <fieldset className={styles.fieldset}>
          <legend>{t('whoExactly')}</legend>
          <div className={styles.choices}>
            {EXACT.map((exact) => (
              <label key={exact} className={styles.choice}>
                <input
                  type="radio"
                  name={ids('exact')}
                  value={exact}
                  checked={access.audience === exact}
                  disabled={exact !== 'followers' && paidTiers.length === 0}
                  onChange={() => setAccess({ ...access, audience: exact })}
                />
                <i aria-hidden="true" />
                <b>{t(`exact.${exact}`)}</b>
                <small>{t(`exact.${exact}Text`)}</small>
              </label>
            ))}
          </div>
          {access.audience === 'tiers' && (
            <fieldset
              className={styles.checks}
              aria-describedby={tiersError ? ids('tiers-error') : undefined}
            >
              <legend className="sr-only">{t('tiersLegend')}</legend>
              {paidTiers.map((tier, index) => (
                <label key={tier.id} className={styles.checkLine}>
                  <input
                    id={ids(`tier-${index}`)}
                    type="checkbox"
                    checked={access.tierIds.includes(tier.id)}
                    onChange={(event) =>
                      setAccess({
                        ...access,
                        tierIds: event.target.checked
                          ? [...access.tierIds, tier.id]
                          : access.tierIds.filter((id) => id !== tier.id),
                      })
                    }
                  />
                  {tier.name}
                </label>
              ))}
            </fieldset>
          )}
          {tiersError && (
            <p className={offerStyles.error} id={ids('tiers-error')} role="alert">
              {t('errors.noTiers')}
            </p>
          )}
        </fieldset>
      )}

      {access.audience !== 'public' && wider.length > 0 && (
        <div className={offerStyles.field}>
          <SwitchRow
            label={t('later')}
            description={t('laterText')}
            checked={later.on}
            onChange={(event) =>
              setAccess({
                ...access,
                later: {
                  ...later,
                  on: event.target.checked,
                  // The next wider circle first, e.g. members after early access for a tier.
                  audience: later.on ? later.audience : (wider[0] ?? later.audience),
                },
              })
            }
          />
          {later.on && (
            <div className={styles.pair}>
              <div className={offerStyles.field}>
                <label className={offerStyles.label} htmlFor={ids('later-audience')}>
                  {t('laterAudience')}
                </label>
                <select
                  id={ids('later-audience')}
                  className={offerStyles.select}
                  value={later.audience}
                  aria-invalid={errors?.later === 'later_not_wider' || undefined}
                  aria-describedby={
                    errors?.later === 'later_not_wider' ? ids('later-error') : undefined
                  }
                  onChange={(event) => {
                    const audience = laterOptions.find((entry) => entry === event.target.value);
                    if (audience !== undefined) {
                      setAccess({ ...access, later: { ...later, audience } });
                    }
                  }}
                >
                  {laterOptions.map((audience) => (
                    <option key={audience} value={audience}>
                      {t(`laterAudiences.${audience}`)}
                    </option>
                  ))}
                </select>
                {errors?.later === 'later_not_wider' && (
                  <p className={offerStyles.error} id={ids('later-error')}>
                    {t('errors.laterNotWider')}
                  </p>
                )}
              </div>
              <TextField
                id={ids('later-at')}
                label={t('laterAt')}
                type="datetime-local"
                value={later.at}
                error={
                  errors?.later === 'invalid'
                    ? t('errors.timeInvalid')
                    : errors?.later === 'later_too_early'
                      ? t('errors.laterTooEarly')
                      : undefined
                }
                onChange={(event) =>
                  setAccess({ ...access, later: { ...later, at: event.target.value } })
                }
              />
            </div>
          )}
        </div>
      )}

      {sells && (
        <>
          <SwitchRow
            label={offersT('flexible')}
            description={offersT('flexibleText')}
            checked={flexible}
            onChange={(event) =>
              setSale({ ...sale, priceKind: event.target.checked ? 'flexible' : 'fixed' })
            }
          />
          <PriceTemplates
            view={view}
            settings={settings}
            sale={sale}
            onSale={setSale}
            ids={ids}
            picker={templates}
          />
          <OtherCurrencies view={view} main={main}>
            {(code) => (
              <>
                <PriceInput
                  id={ids(priceKey(code, 'amount'))}
                  label={
                    flexible
                      ? offersT('minimumIn', { currency: code })
                      : offersT('priceIn', { currency: code })
                  }
                  code={code}
                  field={fieldOf(sale.prices, code, 'amount')}
                  problem={errors?.prices[priceKey(code, 'amount')]}
                  onChange={(text) => setPrices(typeAmount(sale.prices, code, 'amount', text))}
                />
                {flexible && (
                  <PriceInput
                    id={ids(priceKey(code, 'suggested'))}
                    label={offersT('suggestedIn', { currency: code })}
                    code={code}
                    field={fieldOf(sale.prices, code, 'suggested')}
                    problem={errors?.prices[priceKey(code, 'suggested')]}
                    onChange={(text) => setPrices(typeAmount(sale.prices, code, 'suggested', text))}
                  />
                )}
              </>
            )}
          </OtherCurrencies>
        </>
      )}
    </>
  );
}

/** Saved prices to start from, and saving the prices typed as one (V-6). */
function PriceTemplates({
  view,
  settings,
  sale,
  onSale,
  ids,
  picker,
}: {
  view: PageEditorView;
  settings: PostFormSettings;
  sale: SaleForm;
  onSale: (sale: SaleForm) => void;
  ids: (key: string) => string;
  picker: TemplatePicker;
}) {
  const t = useTranslations('posts');
  const common = useTranslations('common');
  const general = useGeneralError();
  const focusAfter = useFocusAfter();
  const [naming, setNaming] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { actions } = picker;
  const list = view.priceTemplates;
  const current = list.find((entry) => entry.id === picker.selected) ?? null;

  async function save() {
    if (actions === null || naming === null || busy) return;
    const name = readTemplateName(naming);
    if (!name.ok) {
      setNameError(
        name.problem === 'empty'
          ? t('errors.templateNameMissing')
          : t('errors.templateNameTooLong', { max: PRICE_TEMPLATE_NAME_MAX_LENGTH }),
      );
      focusAfter(ids('template-name'));
      return;
    }
    const prices = picker.checkPrices();
    if (prices === null) return;
    setBusy(true);
    setNameError(null);
    const result = await actions.save({ name: name.name, priceKind: sale.priceKind, prices });
    setBusy(false);
    if (result.ok) {
      picker.onSelect(result.id);
      setNaming(null);
      setNote(t('templateSaved'));
      focusAfter(ids('template'));
      return;
    }
    setNameError(
      result.code === 'template_name_taken'
        ? t('errors.templateNameTaken')
        : result.code === 'name_missing'
          ? t('errors.templateNameMissing')
          : result.code === 'name_too_long'
            ? t('errors.templateNameTooLong', { max: PRICE_TEMPLATE_NAME_MAX_LENGTH })
            : general(result.code),
    );
    focusAfter(ids('template-name'));
  }

  async function remove(id: string) {
    if (actions === null) return;
    const code = await actions.remove(id);
    if (code !== null) {
      setNote(general(code));
      return;
    }
    picker.onSelect('');
    setNote(t('templateDeleted'));
    focusAfter(ids('template-save-as'));
  }

  if (list.length === 0 && actions === null) return null;
  return (
    <div className={offerStyles.field}>
      {list.length > 0 && (
        <>
          <label className={offerStyles.label} htmlFor={ids('template')}>
            {t('template')}
          </label>
          <select
            id={ids('template')}
            className={offerStyles.select}
            value={current?.id ?? ''}
            onChange={(event) => {
              const id = event.target.value;
              picker.onSelect(id);
              setNote(null);
              const template = list.find((entry) => entry.id === id);
              if (template !== undefined) onSale(templateSale(template, settings));
            }}
          >
            <option value="">{t('templateNone')}</option>
            {list.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
        </>
      )}
      {actions !== null && naming === null && (
        <div className={styles.toolsLine}>
          <TextButton
            id={ids('template-save-as')}
            onClick={() => {
              setNaming('');
              setNote(null);
              focusAfter(ids('template-name'));
            }}
          >
            {t('templateSaveAs')}
          </TextButton>
          {current !== null && (
            <DeleteZone label={t('templateDelete')} onDelete={() => void remove(current.id)} />
          )}
        </div>
      )}
      {actions !== null && naming !== null && (
        <div className={styles.naming}>
          <TextField
            id={ids('template-name')}
            label={t('templateName')}
            maxLength={PRICE_TEMPLATE_NAME_MAX_LENGTH}
            autoComplete="off"
            value={naming}
            error={nameError ?? undefined}
            onChange={(event) => setNaming(event.target.value)}
            onKeyDown={(event) => {
              // Enter saves the template, not the post.
              if (event.key !== 'Enter') return;
              event.preventDefault();
              void save();
            }}
          />
          <Button
            type="button"
            variant="line"
            size="small"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void save()}
          >
            {t('templateSave')}
          </Button>
          <TextButton
            onClick={() => {
              setNaming(null);
              setNameError(null);
              focusAfter(ids('template-save-as'));
            }}
          >
            {common('cancel')}
          </TextButton>
        </div>
      )}
      <p className={styles.note} role="status">
        {note}
      </p>
    </div>
  );
}

/** The answers of a poll, two to ten; fixed once someone has voted. */
function Answers({
  answers,
  locked,
  problem,
  ids,
  onChange,
  focusAfter,
}: {
  answers: readonly string[];
  locked: boolean;
  problem: PostFormErrors['answers'];
  ids: (key: string) => string;
  onChange: (answers: readonly string[]) => void;
  focusAfter: (id: string) => void;
}) {
  const t = useTranslations('posts');
  let error: ReactNode = null;
  if (problem === 'too_few') error = t('errors.answersTooFew', { min: POLL_OPTIONS_MIN });
  if (problem === 'too_many') error = t('errors.answersTooMany', { max: POLL_OPTIONS_MAX });
  if (problem === 'too_long' || problem === 'invalid') {
    error = t('errors.answersTooLong', { max: POLL_OPTION_MAX_LENGTH });
  }
  if (problem === 'repeated') error = t('errors.answersRepeated');
  return (
    <fieldset
      className={styles.fieldset}
      aria-describedby={error === null ? undefined : ids('answers-error')}
    >
      <legend>{t('answers')}</legend>
      {answers.map((answer, index) => (
        <div key={index} className={styles.answer}>
          <TextField
            id={ids(`answer-${index}`)}
            label={t('answer', { number: index + 1 })}
            maxLength={POLL_OPTION_MAX_LENGTH}
            autoComplete="off"
            readOnly={locked}
            value={answer}
            onChange={(event) =>
              onChange(answers.map((entry, at) => (at === index ? event.target.value : entry)))
            }
          />
          {!locked && answers.length > POLL_OPTIONS_MIN && (
            <IconButton
              icon="cross"
              label={t('removeAnswer', { number: index + 1 })}
              onClick={() => {
                onChange(answers.filter((_, at) => at !== index));
                focusAfter(ids(`answer-${Math.max(0, index - 1)}`));
              }}
            />
          )}
        </div>
      ))}
      {!locked && answers.length < POLL_OPTIONS_MAX && (
        <div>
          <Button
            type="button"
            variant="line"
            size="small"
            onClick={() => {
              onChange([...answers, '']);
              focusAfter(ids(`answer-${answers.length}`));
            }}
          >
            <Icon name="plus" />
            {t('addAnswer')}
          </Button>
        </div>
      )}
      {locked && <p className={offerStyles.hint}>{t('answersLocked')}</p>}
      {error !== null && (
        <p className={offerStyles.error} id={ids('answers-error')}>
          {error}
        </p>
      )}
    </fieldset>
  );
}
