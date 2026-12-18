'use client';

import {
  EARLY_HOURS,
  GLASS_STRENGTHS,
  isEarlyHours,
  SCHEDULE_MAX_DAYS,
  sellsSingly,
  TEASER_LENGTHS,
} from '@aera/domain';
import {
  Button,
  Dialog,
  Icon,
  Spinner,
  SwitchRow,
  TextButton,
  TextField,
  type IconName,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { callApi } from '../../auth/api';
import { PostPreviewCard } from '../page/PostCards';
import {
  AccessMore,
  PostExtrasFields,
  PostKindFields,
  PostKindSelect,
  PostSaveProblem,
  PostTextField,
  TextMarkButtons,
  PostTitleField,
  POST_UPLOAD_ACCEPT,
  PostUploadsField,
  usePostEditing,
  type PostDefaultsBody,
  type PostEditing,
  type ProblemTarget,
  type TemplateActions,
} from '../page/PostDialog';
import { GlassFields } from '../page/GlassDialog';
import { DeleteZone, More, PriceInput } from '../page/OfferDialogs';
import type { PageEditorView, PostEditView, PostMediaPurpose } from '../page/model';
import { fieldOf, priceKey, typeMainAmount } from '../page/offers';
import {
  changeKind,
  fromLocalInput,
  membersPossible,
  toLocalInput,
  type PostBodyToSave,
  type SaveIntent,
} from '../page/posts';
import {
  earlyStepsOf,
  fromTierOf,
  guestPreview,
  SALE_CHOICES,
  saleChoiceOf,
  shownGlass,
  tierSteps,
  withEarlyHours,
  withEarlyInStep,
  withFromTier,
  withOwnGlass,
  withSaleChoice,
  type EditedPostSaved,
  type FromTier,
} from './editor';
import type { EditedPost } from './model';
import offerStyles from '../page/OfferDialogs.module.css';
import dialogStyles from '../page/PostDialog.module.css';
import styles from './Studio.module.css';

/**
 * «Beitrag bearbeiten» (F-87, image 6): the post in three columns, its
 * content, «Verkauf und Zugang», and what visitors without access see. The
 * form, its checks and saving are the dialog's (usePostEditing); what the
 * image shows that belongs to later parts (the forum, a broadcast) is not
 * shown until it is built.
 */

/** What the studio does with a post: saving, the price templates, deleting. */
export interface StudioPostActions {
  /** Saves; the id of the post (a new one's after its first save) or the API's code. */
  readonly save: (
    id: string | null,
    body: PostBodyToSave,
    defaults: PostDefaultsBody | null,
  ) => Promise<EditedPostSaved>;
  readonly templates: TemplateActions;
  readonly remove: (id: string) => void;
}

interface PostEditorAreaProps {
  heading: RefObject<HTMLHeadingElement | null>;
  edited: EditedPost;
  view: PageEditorView;
  csrfToken: string;
  actions: StudioPostActions;
  /** The editor's place changed: a new post has its id after its first save. */
  onSavedNew: (id: string) => void;
  /** Back to «Inhalte», after publishing, deleting or by the path. */
  onBack: () => void;
  /** Tells the studio whether leaving would lose changes. */
  onDirty: (dirty: boolean) => void;
}

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly code: string }
  | { readonly state: 'ready'; readonly post: PostEditView | null };

/** Loads the post to edit, then shows the editor; a new post starts empty. */
export function PostEditorArea(props: PostEditorAreaProps) {
  const { edited, view } = props;
  const t = useTranslations('studio.editor');
  const id = edited === 'new' ? null : edited.id;
  // Bumped after a save as a draft: the editor starts again from what the server keeps.
  const [version, setVersion] = useState(0);
  // After a save as a draft the editor starts again: the focus goes back to its button.
  const refocus = useRef(false);
  const [answer, setAnswer] = useState<{ key: string; loaded: Loaded } | null>(null);
  const key = `${id ?? 'new'}:${version}`;

  useEffect(() => {
    if (id === null) return;
    let current = true;
    void callApi<PostEditView>(`/v1/creators/${view.creatorId}/studio/posts/${id}`).then(
      (result) => {
        if (!current) return;
        setAnswer({
          key,
          loaded: result.ok
            ? { state: 'ready', post: result.data }
            : { state: 'failed', code: result.code },
        });
      },
    );
    return () => {
      current = false;
    };
  }, [id, key, view.creatorId]);

  const loaded: Loaded =
    id === null
      ? { state: 'ready', post: null }
      : answer?.key === key
        ? answer.loaded
        : // The post on screen stays while it is loaded again after a save.
          answer !== null && answer.loaded.state === 'ready' && version > 0
          ? answer.loaded
          : { state: 'loading' };

  if (loaded.state === 'ready') {
    return (
      <PostEditor
        key={key}
        {...props}
        post={loaded.post}
        refocusRef={refocus}
        onReload={() => {
          refocus.current = true;
          setVersion((count) => count + 1);
        }}
      />
    );
  }
  return (
    <>
      <EditorHead heading={props.heading} title={t('titleEdit')} onBack={props.onBack} />
      {loaded.state === 'loading' ? (
        <Spinner label={t('loading')} />
      ) : (
        <p className={styles.none} role="alert">
          <b>{loaded.code === 'not_found' ? t('notFound') : t('loadFailed')}</b>
          <Button variant="line" size="small" onClick={props.onBack}>
            {t('back')}
          </Button>
        </p>
      )}
    </>
  );
}

/** The path «Inhalte / Beitrag bearbeiten», the title and the actions of image 6. */
function EditorHead({
  heading,
  title,
  onBack,
  actions,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  title: string;
  onBack: () => void;
  actions?: ReactNode;
}) {
  const t = useTranslations('studio.editor');
  return (
    <div className={styles.editorHead}>
      <div>
        <nav aria-label={t('path')} className={styles.crumbs}>
          <ol>
            <li>
              <a
                href="/studio/inhalte"
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onBack();
                }}
              >
                {t('content')}
              </a>
            </li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
      </div>
      {actions !== undefined && <div className={styles.editorActions}>{actions}</div>}
    </div>
  );
}

const KIND_OF: Record<PostMediaPurpose, 'image' | 'video' | 'audio' | 'file'> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
};
const TOOL_ICONS: Record<PostMediaPurpose, IconName> = {
  image: 'picture',
  video: 'camera',
  audio: 'mic',
  file: 'file',
};
const PURPOSES: readonly PostMediaPurpose[] = ['image', 'video', 'audio', 'file'];

/** The kind of upload a file is, by its type; anything else is a file. */
function purposeOfFile(file: File): PostMediaPurpose {
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'file';
}

function PostEditor({
  heading,
  post,
  view,
  csrfToken,
  actions,
  onSavedNew,
  onBack,
  onDirty,
  onReload,
  refocusRef,
}: PostEditorAreaProps & {
  post: PostEditView | null;
  onReload: () => void;
  refocusRef: RefObject<boolean>;
}) {
  const t = useTranslations('studio.editor');
  const postsT = useTranslations('posts');
  const locks = useTranslations('moderation.locks');
  const format = useFormatter();
  const savedId = useRef<string | null>(post?.id ?? null);
  const [planning, setPlanning] = useState(false);
  const draftButton = useRef<HTMLButtonElement>(null);

  const editing = usePostEditing({
    post,
    view,
    csrfToken,
    onSave: async (body, defaults) => {
      const result = await actions.save(savedId.current, body, defaults);
      if (!result.ok) return result.code;
      const isNew = savedId.current === null;
      savedId.current = result.id;
      if (isNew) onSavedNew(result.id);
      return null;
    },
    onSaved: (intent: SaveIntent) => {
      onDirty(false);
      if (intent === 'publish') onBack();
      // A draft stays in the editor, as the server keeps it now.
      else onReload();
    },
    onReveal: (target: ProblemTarget) => {
      if (target.key === 'schedule') setPlanning(true);
      else if (target.inMore) editing.setMore(true);
    },
  });
  const { form, locked, saving, busy, dirty, published, scheduling, showSchedule } = editing;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    draftButton.current?.focus();
  }, [refocusRef]);
  // Closing or reloading the tab would lose what is not saved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const title = post === null ? t('titleNew') : t('titleEdit');
  const scheduledAt = scheduling ? fromLocalInput(form.schedule) : null;
  const off = saving || busy || locked;

  return (
    <>
      <EditorHead
        heading={heading}
        title={title}
        onBack={onBack}
        actions={
          <>
            <Button
              ref={draftButton}
              variant="line"
              size="small"
              disabled={off}
              onClick={() => editing.save('draft')}
            >
              {published ? postsT('backToDraft') : t('saveDraft')}
            </Button>
            {showSchedule && (
              <Button
                variant="line"
                size="small"
                {...(scheduling ? { icon: 'pen' as const } : {})}
                disabled={off}
                aria-haspopup="dialog"
                onClick={() => setPlanning(true)}
              >
                {scheduledAt === null
                  ? t('plan')
                  : t('planned', {
                      date: format.dateTime(scheduledAt, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }),
                    })}
              </Button>
            )}
            <Button
              variant="peach"
              size="small"
              disabled={off}
              aria-busy={saving || undefined}
              onClick={() => editing.save('publish')}
            >
              {editing.primary}
            </Button>
          </>
        }
      />
      {locked && <p className={styles.editorNote}>{locks('editBlocked')}</p>}
      <form
        id={editing.formId}
        className={styles.editor}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          editing.save('publish');
        }}
      >
        <ContentColumn editing={editing} />
        <SaleColumn
          editing={editing}
          templates={actions.templates}
          onDelete={() => {
            if (post !== null) actions.remove(post.id);
          }}
        />
        <PreviewColumn editing={editing} />
      </form>
      <PostSaveProblem editing={editing} />
      {planning && <PlanDialog editing={editing} onClosed={() => setPlanning(false)} />}
    </>
  );
}

// ── Content ──────────────────────────────────────────────────────────────

function ContentColumn({ editing }: { editing: PostEditing }) {
  const t = useTranslations('studio.editor');
  const postsT = useTranslations('posts');
  const { form, change, ids, locking, purpose, votes, busy, uploading } = editing;
  const [note, setNote] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const pickers = useRef<Partial<Record<PostMediaPurpose, HTMLInputElement | null>>>({});
  const filed = form.kind === 'poll' || form.kind === 'link';
  const empty = form.uploads.length === 0 && uploading.length === 0;

  /** Whether files of this kind can go on: the post's kind, or any while it has none. */
  function allows(wanted: PostMediaPurpose): boolean {
    if (purpose === wanted) return true;
    return empty && votes === 0 && !busy;
  }

  function refuse(wanted: PostMediaPurpose) {
    setNote(
      filed || purpose === null
        ? t('noUploadsKind')
        : t('otherKind', { kind: postsT(`uploads.${purpose}`) }),
    );
    void wanted;
  }

  function take(files: readonly File[], wanted: PostMediaPurpose) {
    if (files.length === 0) return;
    if (!allows(wanted)) {
      refuse(wanted);
      return;
    }
    setNote(null);
    // The kind follows the first file of a post without any; the upload reads it at once.
    if (purpose !== wanted) change((current) => changeKind(current, KIND_OF[wanted]));
    void editing.addUploads(files);
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    const first = files[0];
    if (first === undefined) return;
    const wanted = purpose ?? purposeOfFile(first);
    if (files.some((file) => purposeOfFile(file) !== wanted && wanted !== 'file')) {
      setNote(t('dropOne'));
      return;
    }
    take(files, wanted);
  }

  return (
    <section className={styles.editorCard} aria-label={t('writing')}>
      <PostTitleField editing={editing} className={styles.editorTitle} />
      <div className={styles.editorTools} role="toolbar" aria-label={t('tools')}>
        <TextMarkButtons editing={editing} buttonClassName={styles.tool} />
        <span className={styles.toolGap} aria-hidden="true" />
        {locking && (
          <button
            type="button"
            className={styles.tool}
            aria-label={t('mark')}
            title={t('mark')}
            onClick={editing.placeMark}
          >
            <Icon name="lock" />
          </button>
        )}
        {PURPOSES.map((wanted) => (
          <span key={wanted}>
            <button
              type="button"
              className={styles.tool}
              aria-label={t(`add.${wanted}`)}
              title={t(`add.${wanted}`)}
              aria-disabled={!allows(wanted) || filed || undefined}
              onClick={() => {
                if (filed || !allows(wanted)) refuse(wanted);
                else pickers.current[wanted]?.click();
              }}
            >
              <Icon name={TOOL_ICONS[wanted]} />
            </button>
            <input
              ref={(element) => {
                pickers.current[wanted] = element;
              }}
              type="file"
              hidden
              tabIndex={-1}
              multiple={wanted !== 'video'}
              {...(POST_UPLOAD_ACCEPT[wanted] === undefined
                ? {}
                : { accept: POST_UPLOAD_ACCEPT[wanted] })}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                take(files, wanted);
              }}
            />
          </span>
        ))}
      </div>
      <p className={styles.editorToolNote} role="status">
        {note}
      </p>
      <EditorPictures editing={editing} />
      <PostTextField editing={editing} markButton={false} className={styles.editorText} />
      <PostKindFields editing={editing} />
      <PostUploadsField editing={editing} picker={false} />
      {!filed && (
        <div
          className={styles.drop}
          data-over={over || undefined}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <Icon name="file" />
          <span>{over ? t('dropping') : t('drop')}</span>
          <span aria-hidden="true">{t('dropOr')}</span>
          <label className={styles.dropPick}>
            <input
              id={ids('uploads')}
              className="sr-only"
              type="file"
              multiple={purpose !== 'video'}
              {...(purpose !== null && POST_UPLOAD_ACCEPT[purpose] !== undefined
                ? { accept: POST_UPLOAD_ACCEPT[purpose] }
                : {})}
              disabled={purpose !== null && form.uploads.length + uploading.length >= editing.limit}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                const first = files[0];
                if (first !== undefined) take(files, purpose ?? purposeOfFile(first));
              }}
            />
            {t('dropChoose')}
          </label>
        </div>
      )}
    </section>
  );
}

/** The post's pictures large, as in image 6, once the worker has checked them. */
function EditorPictures({ editing }: { editing: PostEditing }) {
  const { form, purpose, view } = editing;
  if (purpose !== 'image') return null;
  const ready = form.uploads.filter((upload) => upload.status === 'ready');
  if (ready.length === 0) return null;
  return (
    <div className={styles.editorPictures} data-count={Math.min(ready.length, 3)}>
      {ready.slice(0, 3).map((upload) => (
        // The names and descriptions stand in the list below; here they are decoration.
        <img
          key={upload.id}
          src={`/v1/creators/${view.creatorId}/media/${upload.id}/files/original`}
          alt=""
          loading="lazy"
          decoding="async"
        />
      ))}
    </div>
  );
}

// ── Sale and access ──────────────────────────────────────────────────────

function SaleColumn({
  editing,
  templates,
  onDelete,
}: {
  editing: PostEditing;
  templates: TemplateActions;
  onDelete: () => void;
}) {
  const t = useTranslations('studio.editor');
  const postsT = useTranslations('posts');
  const offersT = useTranslations('offers');
  const glassT = useTranslations('glass');
  const locale = useLocale();
  const listFormat = useMemo(
    () => new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }),
    [locale],
  );
  const {
    form,
    change,
    ids,
    view,
    settings,
    shownErrors,
    errors,
    locking,
    setAccessSale,
    templateId,
    setTemplateId,
    post,
  } = editing;
  const { access, sale } = form;
  const { main, rates } = settings;
  const choice = saleChoiceOf(access);
  const possible = membersPossible(settings.offers);
  const steps = useMemo(() => tierSteps(view.tiers, main), [view.tiers, main]);
  const from = fromTierOf(access, steps);
  const sells = sellsSingly(access);
  const flexible = sale.priceKind === 'flexible';
  const glass = shownGlass(form, view.glass);
  // Early access follows «Ab Stufe» (V-10).
  const setAccess = (next: typeof access) =>
    setAccessSale({ access: withEarlyInStep(next, steps), sale });
  const earlySteps = earlyStepsOf(access, steps);
  const earlyNames = (access.early?.tierIds ?? earlySteps.map((step) => step.id)).flatMap(
    (id) => steps.find((step) => step.id === id)?.name ?? [],
  );
  const setPrices = (prices: typeof sale.prices) =>
    setAccessSale({ access, sale: { ...sale, prices } });
  const setGlass = (next: Partial<typeof glass>) =>
    change((current) => ({ ...current, glass: withOwnGlass(current, view.glass, next) }));
  const accessError = shownErrors?.access != null;
  const marked = form.text.includes(settings.mark);

  return (
    <section className={styles.editorCard} aria-labelledby={ids('sale-title')}>
      <h2 id={ids('sale-title')} className={styles.editorCardTitle}>
        {t('sale')}
      </h2>
      <fieldset
        className={styles.editorChoices}
        aria-describedby={
          accessError && access.audience !== 'tiers' ? ids('audience-error') : undefined
        }
      >
        <legend className="sr-only">{t('audienceLegend')}</legend>
        {SALE_CHOICES.map((entry) => {
          const disabled = (entry === 'members' || entry === 'membersOrPurchase') && !possible;
          return (
            <label key={entry} className={styles.editorChoice}>
              <input
                id={ids(`audience-${entry === 'membersOrPurchase' ? 'members-single' : entry}`)}
                type="radio"
                name={ids('audience')}
                value={entry}
                checked={choice === entry}
                disabled={disabled}
                aria-describedby={disabled ? ids('no-tier') : undefined}
                onChange={() => setAccess(withSaleChoice(access, entry, settings.offers))}
              />
              {t(`choice.${entry}`)}
            </label>
          );
        })}
        {!possible && (
          <p className={offerStyles.hint} id={ids('no-tier')}>
            {t('noTier')}
          </p>
        )}
      </fieldset>

      {(choice === 'members' || choice === 'membersOrPurchase') && (
        <div className={offerStyles.field}>
          <label className={offerStyles.label} htmlFor={ids('from-tier')}>
            {t('fromTier')}
          </label>
          <select
            id={ids('from-tier')}
            className={offerStyles.select}
            value={from}
            aria-describedby={from.startsWith('tier:') ? ids('from-tier-hint') : undefined}
            onChange={(event) =>
              setAccess(withFromTier(access, event.target.value as FromTier, steps))
            }
          >
            {settings.offers.freeTier && <option value="followers">{t('fromFollowers')}</option>}
            {steps.length > 0 && <option value="members">{t('fromMembers')}</option>}
            {steps.map((step) => (
              <option key={step.id} value={`tier:${step.id}`}>
                {step.name}
              </option>
            ))}
            {steps.length > 1 && <option value="chosen">{t('fromChosen')}</option>}
          </select>
          {from.startsWith('tier:') && (
            <p className={offerStyles.hint} id={ids('from-tier-hint')}>
              {t('fromTierHint')}
            </p>
          )}
          {from === 'chosen' && (
            <fieldset
              className={dialogStyles.checks}
              aria-describedby={accessError ? ids('tiers-error') : undefined}
            >
              <legend className="sr-only">{t('tiersLegend')}</legend>
              {steps.map((step, index) => (
                <label key={step.id} className={dialogStyles.checkLine}>
                  <input
                    id={ids(`tier-${index}`)}
                    type="checkbox"
                    checked={access.tierIds.includes(step.id)}
                    onChange={(event) =>
                      setAccess({
                        ...access,
                        tierIds: event.target.checked
                          ? [...access.tierIds, step.id]
                          : access.tierIds.filter((id) => id !== step.id),
                      })
                    }
                  />
                  {step.name}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}
      {accessError && (
        <p
          className={offerStyles.error}
          id={ids(access.audience === 'tiers' ? 'tiers-error' : 'audience-error')}
          role="alert"
        >
          {postsT('errors.noTiers')}
        </p>
      )}

      {sells && (
        <PriceInput
          id={ids(priceKey(main, 'amount'))}
          label={flexible ? offersT('minimum') : t('singlePrice')}
          code={main}
          field={fieldOf(sale.prices, main, 'amount')}
          problem={shownErrors?.prices[priceKey(main, 'amount')]}
          onChange={(text) => setPrices(typeMainAmount(sale.prices, 'amount', text, rates))}
        />
      )}
      {sells && flexible && (
        <PriceInput
          id={ids(priceKey(main, 'suggested'))}
          label={offersT('suggested')}
          code={main}
          field={fieldOf(sale.prices, main, 'suggested')}
          problem={shownErrors?.prices[priceKey(main, 'suggested')]}
          onChange={(text) => setPrices(typeMainAmount(sale.prices, 'suggested', text, rates))}
        />
      )}

      {(choice === 'members' || choice === 'membersOrPurchase') && earlySteps.length > 0 && (
        <div className={offerStyles.field}>
          <label className={offerStyles.label} htmlFor={ids('early')}>
            {access.audience === 'followers'
              ? t('earlyMembers')
              : t('early', { tiers: listFormat.format(earlyNames) })}
          </label>
          <select
            id={ids('early')}
            className={offerStyles.select}
            value={access.early === null ? '' : String(access.early.hours)}
            aria-describedby={ids('early-hint')}
            onChange={(event) => {
              const hours = Number(event.target.value);
              setAccessSale({
                access: withEarlyHours(access, isEarlyHours(hours) ? hours : null, steps),
                sale,
              });
            }}
          >
            <option value="">{t('earlyNone')}</option>
            {EARLY_HOURS.map((hours) => (
              <option key={hours} value={String(hours)}>
                {t(`earlyHours.${hours}`)}
              </option>
            ))}
          </select>
          <p className={offerStyles.hint} id={ids('early-hint')}>
            {access.early === null ? t('earlyOff') : t('earlyOn')}
          </p>
        </div>
      )}

      {locking && (
        <div className={styles.editorGlass}>
          <SwitchRow
            label={t('glassPreview')}
            description={t('glassPreviewText')}
            checked={form.visibility === 'glass'}
            onChange={(event) =>
              change((current) => ({
                ...current,
                visibility: event.target.checked ? 'glass' : 'title',
              }))
            }
          />
          {form.visibility === 'glass' ? (
            <>
              <div className={offerStyles.field}>
                <label className={offerStyles.label} htmlFor={ids('strength')}>
                  {t('strength')}
                </label>
                <div className={styles.strength}>
                  <input
                    id={ids('strength')}
                    type="range"
                    min={GLASS_STRENGTHS[0]}
                    max={GLASS_STRENGTHS[GLASS_STRENGTHS.length - 1]}
                    step={1}
                    value={glass.strength}
                    aria-valuetext={glassT(`strengths.${glass.strength}`)}
                    aria-describedby={ids('strength-text')}
                    onChange={(event) => {
                      const strength = GLASS_STRENGTHS.find(
                        (entry) => entry === Number(event.target.value),
                      );
                      if (strength !== undefined) setGlass({ strength });
                    }}
                  />
                  <output htmlFor={ids('strength')}>{glassT(`strengths.${glass.strength}`)}</output>
                </div>
                <p className={offerStyles.hint} id={ids('strength-text')}>
                  {glassT(`strengthsText.${glass.strength}`)}
                </p>
              </div>
              <div className={offerStyles.field}>
                <label className={offerStyles.label} htmlFor={ids('teaser')}>
                  {t('teaser')}
                </label>
                <select
                  id={ids('teaser')}
                  className={offerStyles.select}
                  value={glass.teaser}
                  aria-describedby={ids('teaser-hint')}
                  onChange={(event) => {
                    const teaser = TEASER_LENGTHS.find((entry) => entry === event.target.value);
                    if (teaser !== undefined) setGlass({ teaser });
                  }}
                >
                  {TEASER_LENGTHS.map((teaser) => (
                    <option key={teaser} value={teaser}>
                      {glassT(`teasers.${teaser}`)}
                    </option>
                  ))}
                </select>
                <p className={offerStyles.hint} id={ids('teaser-hint')}>
                  {marked ? t('teaserMark') : glassT(`teasersText.${glass.teaser}`)}
                </p>
              </div>
              <p className={styles.editorGlassOwn}>
                <span>{form.glass === null ? t('glassPage') : t('glassOwn')}</span>
                {form.glass !== null && (
                  <TextButton onClick={() => change((current) => ({ ...current, glass: null }))}>
                    {t('glassReset')}
                  </TextButton>
                )}
              </p>
            </>
          ) : (
            <fieldset className={styles.editorChoices}>
              <legend className={offerStyles.label}>{t('notGlassLegend')}</legend>
              {(['title', 'hidden'] as const).map((visibility) => (
                <label key={visibility} className={styles.editorChoice}>
                  <input
                    id={ids(`visibility-${visibility}`)}
                    type="radio"
                    name={ids('visibility')}
                    value={visibility}
                    checked={form.visibility === visibility}
                    onChange={() => change((current) => ({ ...current, visibility }))}
                  />
                  {t(`notGlass.${visibility}`)}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}

      <More open={editing.more} onToggle={editing.setMore}>
        <PostKindSelect editing={editing} />
        <AccessMore
          value={form}
          onChange={setAccessSale}
          errors={shownErrors}
          settings={settings}
          view={view}
          ids={ids}
          exact={false}
          templates={{
            selected: templateId,
            onSelect: setTemplateId,
            actions: templates,
            checkPrices: editing.checkPrices,
          }}
        />
        {locking && form.visibility === 'glass' && (
          <GlassFields
            value={glass}
            onChange={(next) => change((current) => ({ ...current, glass: next }))}
            ids={ids}
            textProblem={errors?.glassText ?? null}
            wordsOnly
          />
        )}
        <PostExtrasFields editing={editing} />
        {post !== null && (
          <DeleteZone
            onDelete={onDelete}
            note={post.sold ? postsT('deleteKeepsPost') : undefined}
          />
        )}
      </More>
    </section>
  );
}

// ── What visitors without access see ─────────────────────────────────────

type Device = 'phone' | 'desktop';

function PreviewColumn({ editing }: { editing: PostEditing }) {
  const t = useTranslations('studio.editor');
  const locale = useLocale();
  const { form, view, settings, ids } = editing;
  const [device, setDevice] = useState<Device>('desktop');
  // The preview follows the form; its time is when it was last changed.
  const preview = useMemo(
    () => guestPreview(form, view, settings, new Date()),
    [form, view, settings],
  );
  const tierNames = useMemo(
    () => new Map(view.tiers.map((tier) => [tier.id, tier.name])),
    [view.tiers],
  );
  const empty = form.title.trim() === '' && form.text.trim() === '' && form.uploads.length === 0;
  const checking = form.uploads.some((upload) => upload.status !== 'ready');
  return (
    <section className={styles.editorCard} aria-labelledby={ids('preview-title')}>
      <h2 id={ids('preview-title')} className={styles.editorCardTitle}>
        {t('preview')}
      </h2>
      <div className={styles.previewFrame} data-device={device} lang={locale}>
        {empty ? (
          <p className={styles.previewNone}>{t('previewEmpty')}</p>
        ) : preview.kind === 'hidden' ? (
          <p className={styles.previewNone}>
            <Icon name="lock" />
            {t('previewHidden')}
          </p>
        ) : (
          <PostPreviewCard
            post={preview.post}
            creatorId={view.creatorId}
            currency={view.currency}
            tierNames={tierNames}
            membership={view.tiers.some((tier) => tier.kind === 'paid')}
          />
        )}
      </div>
      {checking && <p className={offerStyles.hint}>{t('previewChecking')}</p>}
      <div className={styles.devices} role="group" aria-label={t('previewAs')}>
        {(['phone', 'desktop'] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={device === entry}
            onClick={() => setDevice(entry)}
          >
            {t(entry)}
          </button>
        ))}
      </div>
    </section>
  );
}

// ── «Planen» ─────────────────────────────────────────────────────────────

/** Date and time the post goes live; it is checked and saved like «Veröffentlichen». */
function PlanDialog({ editing, onClosed }: { editing: PostEditing; onClosed: () => void }) {
  const t = useTranslations('studio.editor');
  const postsT = useTranslations('posts');
  const common = useTranslations('common');
  const { form, change, errors, ids } = editing;
  const [open, setOpen] = useState(true);
  const [missing, setMissing] = useState(false);
  // Planned or taken off: the time typed stays. Otherwise closing undoes it.
  const kept = useRef(false);
  // What «Abbrechen» goes back to.
  const [before] = useState(form.schedule);
  const field = useRef<HTMLInputElement>(null);
  const scheduleError =
    errors?.schedule === 'invalid'
      ? postsT('errors.timeInvalid')
      : errors?.schedule === 'in_past'
        ? postsT('errors.scheduleInPast')
        : errors?.schedule === 'too_far'
          ? postsT('errors.scheduleTooFar', { days: SCHEDULE_MAX_DAYS })
          : undefined;
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!kept.current) change((current) => ({ ...current, schedule: before }));
        onClosed();
      }}
      title={t('planTitle')}
      lede={t('planLede')}
      closeLabel={common('close')}
      initialFocusRef={field}
      actions={
        <>
          <Button
            onClick={() => {
              if (editing.live.current.schedule.trim() === '') {
                setMissing(true);
                field.current?.focus();
                return;
              }
              setMissing(false);
              if (editing.save('publish')) {
                kept.current = true;
                setOpen(false);
              }
            }}
            disabled={editing.saving || editing.busy}
          >
            {t('planSave')}
          </Button>
          <Button variant="line" onClick={() => setOpen(false)}>
            {common('cancel')}
          </Button>
          {before !== '' && (
            <TextButton
              onClick={() => {
                kept.current = true;
                change((current) => ({ ...current, schedule: '' }));
                setOpen(false);
              }}
            >
              {t('planRemove')}
            </TextButton>
          )}
        </>
      }
    >
      <TextField
        ref={field}
        id={ids('schedule')}
        label={postsT('schedule')}
        type="datetime-local"
        className={dialogStyles.dateInput}
        min={toLocalInput(new Date())}
        value={form.schedule}
        error={missing ? t('planMissing') : scheduleError}
        onChange={(event) => {
          setMissing(false);
          change((current) => ({ ...current, schedule: event.target.value }));
        }}
      />
    </Dialog>
  );
}

// ── Leaving with changes not saved ───────────────────────────────────────

/** «Änderungen verwerfen?»: keeping on is the safe answer and has the focus. */
export function LeaveEditorDialog({
  onLeave,
  onStay,
}: {
  onLeave: () => void;
  onStay: () => void;
}) {
  const t = useTranslations('studio.editor');
  const common = useTranslations('common');
  const [open, setOpen] = useState(true);
  const leave = useRef(false);
  const stay = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={() => (leave.current ? onLeave() : onStay())}
      title={t('leaveTitle')}
      lede={t('leaveText')}
      closeLabel={common('close')}
      initialFocusRef={stay}
      actions={
        <>
          <Button ref={stay} onClick={() => setOpen(false)}>
            {t('leaveStay')}
          </Button>
          <Button
            variant="line"
            onClick={() => {
              leave.current = true;
              setOpen(false);
            }}
          >
            {t('leaveDiscard')}
          </Button>
        </>
      }
    />
  );
}
