'use client';

import {
  COLLECTION_DESCRIPTION_MAX_LENGTH,
  COLLECTION_KINDS,
  COLLECTION_TITLE_MAX_LENGTH,
  COLLECTIONS_MAX,
  type CollectionKind,
} from '@aera/domain';
import { Button, Dialog, IconButton, TextAreaField, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import {
  collectionFieldError,
  EMPTY_COLLECTION,
  movePart,
  readCollection,
  type CollectionBody,
  type CollectionErrors,
  type CollectionForm,
} from './collections';
import type { CollectionEditView, SeriesPartView } from './model';
import offerStyles from './OfferDialogs.module.css';
import styles from './PostDialog.module.css';

/** Each answers null once done, else the API's code. */
export interface CollectionActions {
  readonly create: (body: CollectionBody) => Promise<string | null>;
  readonly update: (id: string, body: CollectionBody) => Promise<string | null>;
  readonly remove: (id: string) => Promise<string | null>;
  readonly restore: (id: string) => Promise<string | null>;
  /** The parts of a series in a new order (F-47). */
  readonly order: (id: string, postIds: readonly string[]) => Promise<string | null>;
}

const NO_ERRORS: CollectionErrors = { title: null, description: null };

/**
 * «Sammlungen» (PRD I-5): the creator's collections, the newest first, with
 * a form to add one or change one. The dialog stays open, so several can be
 * made in a row; what happened is told inside it, because a toast behind a
 * modal dialog cannot be reached. Posts go in a collection from their own
 * dialog. No template shows collections (F-06). A series (F-47) is chosen
 * when it is made; its parts are put in order here.
 */
export function CollectionsDialog({
  collections,
  actions,
  onClosed,
}: {
  collections: readonly CollectionEditView[];
  actions: CollectionActions;
  onClosed: () => void;
}) {
  const t = useTranslations('collections');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<CollectionForm>(EMPTY_COLLECTION);
  const [errors, setErrors] = useState<CollectionErrors>(NO_ERRORS);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The last thing done, and the collection a deletion can bring back. */
  const [done, setDone] = useState<{ message: string; deleted: string | null } | null>(null);
  const tried = useRef(false);
  const formId = useId();
  const ids = (key: string) => `${formId}-${key}`;
  const titleRef = useRef<HTMLInputElement>(null);
  /** The series being put in order, and its parts as moved so far. */
  const [ordering, setOrdering] = useState<{
    readonly id: string;
    readonly parts: readonly SeriesPartView[];
  } | null>(null);
  /** The button to focus once a part has moved. */
  const moved = useRef<string | null>(null);
  const orderRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (moved.current === null) return;
    const button = document.getElementById(moved.current);
    moved.current = null;
    button?.focus();
  });

  const edited = collections.find((collection) => collection.id === editing) ?? null;
  const full = collections.length >= COLLECTIONS_MAX && edited === null;

  function update(next: CollectionForm) {
    setForm(next);
    if (tried.current) {
      const result = readCollection(next);
      setErrors(result.ok ? NO_ERRORS : result.errors);
    }
  }

  function reset() {
    tried.current = false;
    setEditing(null);
    setForm(EMPTY_COLLECTION);
    setErrors(NO_ERRORS);
    setProblem(null);
  }

  function edit(collection: CollectionEditView) {
    reset();
    setDone(null);
    setOrdering(null);
    setEditing(collection.id);
    setForm({
      title: collection.title,
      description: collection.description,
      kind: collection.kind,
    });
    titleRef.current?.focus();
  }

  function startOrder(collection: CollectionEditView) {
    reset();
    setDone(null);
    setOrdering({ id: collection.id, parts: collection.parts });
    moved.current = ids('order-heading');
  }

  function stopOrder() {
    setOrdering(null);
    moved.current = ids('title');
  }

  function move(index: number, by: -1 | 1) {
    if (ordering === null) return;
    const part = ordering.parts[index];
    if (part === undefined) return;
    const parts = movePart(ordering.parts, index, by);
    setOrdering({ ...ordering, parts });
    // Focus stays with the part; at an end, on the button that can still move it.
    const to = index + by;
    const end = to === 0 || to === parts.length - 1;
    const direction = end ? (to === 0 ? 'down' : 'up') : by === -1 ? 'up' : 'down';
    moved.current = ids(`${direction}-${part.id}`);
  }

  async function saveOrder() {
    if (ordering === null || busy) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    const code = await actions.order(
      ordering.id,
      ordering.parts.map((part) => part.id),
    );
    setBusy(false);
    if (code !== null) {
      setProblem(code === 'series_order_stale' ? t('orderStale') : general(code));
      if (code === 'series_order_stale') setOrdering(null);
      return;
    }
    setOrdering(null);
    setDone({ message: t('orderSaved'), deleted: null });
    moved.current = ids('title');
  }

  function refused(code: string) {
    const field = collectionFieldError(code);
    if (field !== null) {
      setErrors({ ...NO_ERRORS, ...field });
      document.getElementById(ids(field.title === undefined ? 'description' : 'title'))?.focus();
    } else if (code === 'collections_full') {
      setProblem(t('full', { max: COLLECTIONS_MAX }));
    } else {
      setProblem(general(code));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || full) return;
    tried.current = true;
    const result = readCollection(form);
    if (!result.ok) {
      setErrors(result.errors);
      document.getElementById(ids(result.errors.title === null ? 'description' : 'title'))?.focus();
      return;
    }
    setErrors(NO_ERRORS);
    setProblem(null);
    // Empty first, so the same message twice is announced twice.
    setDone(null);
    setBusy(true);
    const id = editing;
    const saving = id === null ? actions.create(result.body) : actions.update(id, result.body);
    void saving.then((code) => {
      setBusy(false);
      if (code !== null) {
        refused(code);
        return;
      }
      reset();
      const message =
        id !== null
          ? t('saved')
          : result.body.kind === 'series'
            ? t('createdSeries')
            : t('created');
      setDone({ message, deleted: null });
      titleRef.current?.focus();
    });
  }

  async function remove(collection: CollectionEditView) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    const code = await actions.remove(collection.id);
    setBusy(false);
    if (code !== null) {
      setProblem(general(code));
      return;
    }
    if (editing === collection.id) reset();
    if (ordering?.id === collection.id) setOrdering(null);
    setDone({ message: t('deleted'), deleted: collection.id });
    titleRef.current?.focus();
  }

  async function restore(id: string) {
    if (busy) return;
    setBusy(true);
    const code = await actions.restore(id);
    setBusy(false);
    if (code !== null) {
      if (code === 'collections_full') setProblem(t('full', { max: COLLECTIONS_MAX }));
      else if (code === 'collection_title_taken') setProblem(t('errors.titleTaken'));
      else setProblem(general(code));
      return;
    }
    setDone({ message: common('undone'), deleted: null });
  }

  const deleted = done?.deleted ?? null;
  const ordered =
    ordering === null
      ? null
      : { ...ordering, collection: collections.find((entry) => entry.id === ordering.id) };
  const titleError =
    errors.title === 'empty'
      ? t('errors.titleMissing')
      : errors.title === 'too_long'
        ? t('errors.titleTooLong', { max: COLLECTION_TITLE_MAX_LENGTH })
        : errors.title === 'taken'
          ? t('errors.titleTaken')
          : undefined;

  return (
    <Dialog
      open
      onClose={onClosed}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={titleRef}
      actions={
        ordering !== null ? (
          <>
            {ordered !== null && ordered.parts.length > 1 && (
              <Button
                onClick={() => void saveOrder()}
                disabled={busy}
                aria-busy={busy || undefined}
              >
                {t('orderSave')}
              </Button>
            )}
            <TextButton onClick={stopOrder}>{common('cancel')}</TextButton>
          </>
        ) : (
          <>
            {!full && (
              <Button type="submit" form={formId} disabled={busy} aria-busy={busy || undefined}>
                {edited !== null ? t('save') : form.kind === 'series' ? t('addSeries') : t('add')}
              </Button>
            )}
            {edited !== null && <TextButton onClick={reset}>{common('cancel')}</TextButton>}
          </>
        )
      }
    >
      <div className={offerStyles.form}>
        {collections.length === 0 ? (
          <p className={styles.note}>{t('empty')}</p>
        ) : (
          <ul className={styles.collectionList}>
            {collections.map((collection) => (
              <li key={collection.id} data-collection={collection.id}>
                <div>
                  <b>{collection.title}</b>
                  <small>
                    {collection.kind === 'series'
                      ? t('parts', { count: collection.posts })
                      : t('posts', { count: collection.posts })}
                    {collection.description !== '' && ` · ${collection.description}`}
                  </small>
                </div>
                {collection.kind === 'series' && (
                  <IconButton
                    icon="menu"
                    label={t('orderLabel', { title: collection.title })}
                    disabled={busy}
                    onClick={() => startOrder(collection)}
                  />
                )}
                <IconButton
                  icon="pen"
                  label={t('editLabel', { title: collection.title })}
                  disabled={busy}
                  onClick={() => edit(collection)}
                />
                <IconButton
                  icon="cross"
                  label={t('deleteLabel', { title: collection.title })}
                  disabled={busy}
                  onClick={() => void remove(collection)}
                />
              </li>
            ))}
          </ul>
        )}
        <p className={styles.collectionStatus} role="status">
          {done?.message}
          {deleted !== null && (
            <>
              {' '}
              <TextButton onClick={() => void restore(deleted)}>{common('undo')}</TextButton>
            </>
          )}
        </p>
        {ordered !== null ? (
          <section className={offerStyles.form} aria-labelledby={ids('order-heading')}>
            <h3
              id={ids('order-heading')}
              ref={orderRef}
              tabIndex={-1}
              className={styles.legendLike}
            >
              {t('orderTitle', { title: ordered.collection?.title ?? '' })}
            </h3>
            {ordered.parts.length === 0 ? (
              <p className={styles.note}>{t('orderNone')}</p>
            ) : (
              <>
                <p className={styles.note}>{t('orderLede')}</p>
                <ol className={styles.collectionList} data-series-order>
                  {ordered.parts.map((part, index) => (
                    <li key={part.id} data-part={part.id}>
                      <div>
                        <b>
                          {t('partNumber', { part: index + 1 })} {part.title}
                        </b>
                        {part.status !== 'published' && (
                          <small>{part.status === 'draft' ? t('draft') : t('scheduled')}</small>
                        )}
                      </div>
                      <IconButton
                        id={ids(`up-${part.id}`)}
                        icon="up"
                        label={t('up', { title: part.title })}
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      />
                      <IconButton
                        id={ids(`down-${part.id}`)}
                        icon="down"
                        label={t('down', { title: part.title })}
                        disabled={busy || index === ordered.parts.length - 1}
                        onClick={() => move(index, 1)}
                      />
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>
        ) : full ? (
          <p className={styles.note}>{t('full', { max: COLLECTIONS_MAX })}</p>
        ) : (
          <form
            id={formId}
            className={offerStyles.form}
            noValidate
            onSubmit={submit}
            aria-labelledby={ids('heading')}
          >
            <h3 id={ids('heading')} className={styles.legendLike}>
              {edited === null ? t('new') : t('edit')}
            </h3>
            {edited === null ? (
              <fieldset className={styles.fieldset}>
                <legend>{t('kind')}</legend>
                <div className={styles.choices}>
                  {COLLECTION_KINDS.map((kind: CollectionKind) => (
                    <label key={kind} className={styles.choice}>
                      <input
                        id={ids(`kind-${kind}`)}
                        type="radio"
                        name={ids('kind')}
                        value={kind}
                        checked={form.kind === kind}
                        onChange={() => update({ ...form, kind })}
                      />
                      <i aria-hidden="true" />
                      <b>{t(`kinds.${kind}`)}</b>
                      <small>{t(`kindsText.${kind}`)}</small>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <p className={styles.note}>
                {t(`kinds.${edited.kind}`)}. {t('kindFixed')}
              </p>
            )}
            <TextField
              ref={titleRef}
              id={ids('title')}
              label={t('name')}
              maxLength={COLLECTION_TITLE_MAX_LENGTH * 2}
              value={form.title}
              error={titleError}
              onChange={(event) => update({ ...form, title: event.target.value })}
            />
            <TextAreaField
              id={ids('description')}
              label={t('description')}
              hint={t('descriptionHint', { max: COLLECTION_DESCRIPTION_MAX_LENGTH })}
              rows={3}
              maxLength={COLLECTION_DESCRIPTION_MAX_LENGTH * 2}
              value={form.description}
              error={
                errors.description === 'too_long'
                  ? t('errors.descriptionTooLong', { max: COLLECTION_DESCRIPTION_MAX_LENGTH })
                  : undefined
              }
              onChange={(event) => update({ ...form, description: event.target.value })}
            />
          </form>
        )}
        {problem !== null && (
          <p className={offerStyles.error} role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
