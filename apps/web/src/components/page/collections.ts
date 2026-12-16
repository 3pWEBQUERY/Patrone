import {
  collectionDescriptionProblem,
  collectionTitleProblem,
  singleLine,
  type CollectionKind,
  type CollectionTitleProblem,
} from '@aera/domain';
import type { FormResult } from './offers';

/**
 * The dialog «Sammlungen» of «Mein Bereich» as plain data (PRD I-5). No
 * template shows collections; the dialog is built from the template's form
 * parts (F-06).
 */

export interface CollectionForm {
  readonly title: string;
  readonly description: string;
  /** Chosen when it is made (F-47); kept as it is afterwards. */
  readonly kind: CollectionKind;
}

export interface CollectionBody {
  readonly title: string;
  readonly description: string;
  readonly kind: CollectionKind;
}

export interface CollectionErrors {
  readonly title: CollectionTitleProblem | 'taken' | null;
  readonly description: 'too_long' | null;
}

export const EMPTY_COLLECTION: CollectionForm = { title: '', description: '', kind: 'collection' };

/** The collection as the API takes it, or what is wrong with the fields. */
export function readCollection(form: CollectionForm): FormResult<CollectionBody, CollectionErrors> {
  const title = singleLine(form.title);
  const description = form.description.trim();
  const errors: CollectionErrors = {
    title: collectionTitleProblem(title),
    description: collectionDescriptionProblem(description),
  };
  if (errors.title !== null || errors.description !== null) return { ok: false, errors };
  return { ok: true, body: { title, description, kind: form.kind } };
}

/** The API's refusals that belong to a field; the rest is told under the form. */
export function collectionFieldError(code: string): Partial<CollectionErrors> | null {
  switch (code) {
    case 'title_missing':
      return { title: 'empty' };
    case 'title_too_long':
      return { title: 'too_long' };
    case 'collection_title_taken':
      return { title: 'taken' };
    case 'description_too_long':
      return { description: 'too_long' };
    default:
      return null;
  }
}

/** A part moved one place up or down; the order as it was at the ends. */
export function movePart<T>(parts: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (from < 0 || from >= parts.length || to < 0 || to >= parts.length) return [...parts];
  const next = [...parts];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}
