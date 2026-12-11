'use client';

import {
  COLLECTION_DESCRIPTION_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
  COLLECTIONS_MAX,
} from '@aera/domain';
import { Button, Dialog, IconButton, TextAreaField, TextButton, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useGeneralError } from '../onboarding/steps/common';
import {
  collectionFieldError,
  EMPTY_COLLECTION,
  readCollection,
  type CollectionBody,
  type CollectionErrors,
  type CollectionForm,
} from './collections';
import type { CollectionEditView } from './model';
import offerStyles from './OfferDialogs.module.css';
import styles from './PostDialog.module.css';

/** Each answers null once done, else the API's code. */
export interface CollectionActions {
  readonly create: (body: CollectionBody) => Promise<string | null>;
  readonly update: (id: string, body: CollectionBody) => Promise<string | null>;
  readonly remove: (id: string) => Promise<string | null>;
  readonly restore: (id: string) => Promise<string | null>;
}

const NO_ERRORS: CollectionErrors = { title: null, description: null };

/**
 * «Sammlungen» (PRD I-5): the creator's collections, the newest first, with
 * a form to add one or change one. The dialog stays open, so several can be
 * made in a row; what happened is told inside it, because a toast behind a
 * modal dialog cannot be reached. Posts go in a collection from their own
 * dialog. No template shows collections (F-06).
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
    setEditing(collection.id);
    setForm({ title: collection.title, description: collection.description });
    titleRef.current?.focus();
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
      setDone({ message: id === null ? t('created') : t('saved'), deleted: null });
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
        <>
          {!full && (
            <Button type="submit" form={formId} disabled={busy} aria-busy={busy || undefined}>
              {edited === null ? t('add') : t('save')}
            </Button>
          )}
          {edited !== null && <TextButton onClick={reset}>{common('cancel')}</TextButton>}
        </>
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
                    {t('posts', { count: collection.posts })}
                    {collection.description !== '' && ` · ${collection.description}`}
                  </small>
                </div>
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
        {full ? (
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
