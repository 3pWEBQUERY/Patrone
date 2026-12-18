'use client';

import {
  FORUM_ACTIONS,
  FORUM_AUDIENCES,
  FORUM_DESCRIPTION_MAX_LENGTH,
  FORUM_NAME_MAX_LENGTH,
  forumAccessProblem,
  forumDescriptionProblem,
  forumNameProblem,
  normalizeForumDescription,
  normalizeForumName,
  OPEN_FORUM,
  type ForumAction,
  type ForumAudience,
} from '@aera/domain';
import { Button, Dialog, TextAreaField, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { ForumBoard } from './Forum';
import {
  accessBody,
  forumPaths,
  isForumError,
  movedForums,
  type AccessDraft,
  type StudioForum,
} from './model';
import styles from './Forum.module.css';

/**
 * «Community», tab «Forum» in the studio (image 7 of 16.12.2026): the
 * board as the team sees it, with «Bereich anlegen», each area's dialog
 * and its place in the list. Moderation, rules and the marks of image 7
 * follow with part 6b (F-94).
 */
export function StudioForumPanel({
  creatorId,
  csrfToken,
  paidTiers,
  composeSignal,
}: {
  creatorId: string;
  csrfToken: string;
  /** The page's paid tiers, for «Einzelne Stufen». */
  paidTiers: readonly { readonly id: string; readonly name: string }[];
  composeSignal: number;
}) {
  const t = useTranslations('forum');
  const general = useGeneralError();
  const [areas, setAreas] = useState<readonly StudioForum[] | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<StudioForum | 'new' | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let current = true;
    void callApi<{ forums: StudioForum[] }>(forumPaths.studio(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setAreas(result.data.forums);
      else setNote(general(result.code));
    });
    return () => {
      current = false;
    };
  }, [creatorId, general, version]);

  const changed = useCallback((text: string) => {
    setVersion((now) => now + 1);
    setNote(text);
  }, []);

  async function move(forumId: string, delta: -1 | 1) {
    if (areas === null) return;
    const next = movedForums(areas, forumId, delta);
    const moved = next.findIndex((forum) => forum.id === forumId);
    const result = await callApi<{ forums: StudioForum[] }>(forumPaths.studioOrder(creatorId), {
      method: 'PUT',
      csrfToken,
      body: { forumIds: next.map((forum) => forum.id) },
    });
    if (!result.ok) {
      setNote(general(result.code));
      return;
    }
    setAreas(result.data.forums);
    changed(
      t('moved', {
        name: next[moved]?.name ?? '',
        position: moved + 1,
        count: next.length,
      }),
    );
  }

  return (
    <>
      <ForumBoard
        place={{ creatorId, csrfToken, signInUrl: null, addressed: false }}
        version={version}
        composeSignal={composeSignal}
        ownStart={false}
        areaTools={{
          onAdd: () => setEditing('new'),
          onEdit: (forumId) => setEditing(areas?.find((forum) => forum.id === forumId) ?? null),
          onMove: (forumId, delta) => void move(forumId, delta),
        }}
      />
      <p className="sr-only" role="status">
        {note}
      </p>
      {editing !== null && (
        <AreaDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          area={editing === 'new' ? null : editing}
          paidTiers={paidTiers}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            setEditing(null);
            changed(text);
          }}
        />
      )}
    </>
  );
}

type AreaField = 'name' | 'description' | ForumAction;

/** Which audiences a page can offer: «Mitglieder» and «Einzelne Stufen» need a paid tier. */
function audiencesFor(paid: boolean): readonly ForumAudience[] {
  return paid
    ? FORUM_AUDIENCES
    : FORUM_AUDIENCES.filter((value) => value === 'public' || value === 'followers');
}

function AreaDialog({
  creatorId,
  csrfToken,
  area,
  paidTiers,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  /** Null for a new area. */
  area: StudioForum | null;
  paidTiers: readonly { readonly id: string; readonly name: string }[];
  onClose: () => void;
  onDone: (note: string) => void;
}) {
  const t = useTranslations('forum.area');
  const errorsT = useTranslations('forum.errors');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(area?.name ?? '');
  const [description, setDescription] = useState(area?.description ?? '');
  const [access, setAccess] = useState<AccessDraft>(area?.access ?? OPEN_FORUM);
  const [errors, setErrors] = useState<Partial<Record<AreaField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const paidIds = paidTiers.map((tier) => tier.id);
  const audiences = audiencesFor(paidTiers.length > 0);

  const text = (code: string) =>
    isForumError(code)
      ? errorsT(code, {
          max: code.startsWith('forum_name') ? FORUM_NAME_MAX_LENGTH : FORUM_DESCRIPTION_MAX_LENGTH,
        })
      : general(code);

  /** The field an access problem belongs to: the first action it is wrong in. */
  function accessField(): ForumAction {
    for (const action of FORUM_ACTIONS) {
      const alone = forumAccessProblem(
        {
          read: OPEN_FORUM.read,
          start: OPEN_FORUM.read,
          reply: OPEN_FORUM.read,
          [action]: access[action],
        },
        paidIds,
      );
      if (alone !== null) return action;
    }
    return 'start';
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found: Partial<Record<AreaField, string>> = {};
    const nameWrong = forumNameProblem(normalizeForumName(name));
    if (nameWrong !== null) found.name = text(`forum_name_${nameWrong}`);
    const descriptionWrong = forumDescriptionProblem(normalizeForumDescription(description));
    if (descriptionWrong !== null)
      found.description = text(`forum_description_${descriptionWrong}`);
    const accessWrong = forumAccessProblem(accessBody(access), paidIds);
    if (accessWrong !== null) found[accessField()] = text(`forum_${accessWrong}`);
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) {
      if (found.name !== undefined) nameField.current?.focus();
      return;
    }
    setBusy(true);
    const body = { name, description, access: accessBody(access) };
    const result =
      area === null
        ? await callApi<StudioForum>(forumPaths.studio(creatorId), {
            method: 'POST',
            csrfToken,
            body,
          })
        : await callApi<StudioForum>(forumPaths.studioArea(creatorId, area.id), {
            method: 'PUT',
            csrfToken,
            body,
          });
    setBusy(false);
    if (!result.ok) {
      const code = result.code;
      if (code.startsWith('forum_name')) setErrors({ name: text(code) });
      else if (code.startsWith('forum_description')) setErrors({ description: text(code) });
      else if (code.startsWith('forum_')) setErrors({ [accessField()]: text(code) });
      else setProblem(text(code));
      return;
    }
    onDone(area === null ? t('created') : t('saved'));
  }

  async function remove() {
    if (area === null) return;
    setDeleting(false);
    setBusy(true);
    const result = await callApi(forumPaths.studioArea(creatorId, area.id), {
      method: 'DELETE',
      csrfToken,
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(text(result.code));
      return;
    }
    onDone(t('deleted'));
  }

  if (deleting) {
    return (
      <Dialog
        open
        onClose={() => setDeleting(false)}
        title={t('deleteTitle')}
        lede={t('deleteText')}
        closeLabel={common('close')}
        actions={
          <>
            <Button variant="line" onClick={() => setDeleting(false)}>
              {common('cancel')}
            </Button>
            <Button variant="black" onClick={() => void remove()}>
              {t('deleteConfirm')}
            </Button>
          </>
        }
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={area === null ? t('newTitle') : t('editTitle')}
      closeLabel={common('close')}
      initialFocusRef={nameField}
      actions={
        <>
          {area !== null && (
            <Button variant="line" onClick={() => setDeleting(true)} disabled={busy}>
              {t('delete')}
            </Button>
          )}
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy} data-area-save="">
            {area === null ? t('create') : t('save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={(event) => void save(event)}>
        <TextField
          ref={nameField}
          label={t('name')}
          maxLength={FORUM_NAME_MAX_LENGTH * 2}
          value={name}
          error={errors.name}
          onChange={(event) => {
            setName(event.target.value);
            setErrors(({ name: _gone, ...rest }) => rest);
          }}
        />
        <TextAreaField
          label={t('description')}
          rows={3}
          maxLength={FORUM_DESCRIPTION_MAX_LENGTH * 2}
          value={description}
          error={errors.description}
          onChange={(event) => {
            setDescription(event.target.value);
            setErrors(({ description: _gone, ...rest }) => rest);
          }}
        />
        {FORUM_ACTIONS.map((action) => (
          <AudienceField
            key={action}
            action={action}
            id={`${formId}-${action}`}
            value={access[action]}
            audiences={audiences}
            paidTiers={paidTiers}
            error={errors[action]}
            onChange={(gate) => {
              setAccess((now) => ({ ...now, [action]: gate }));
              setErrors(({ read: _r, start: _s, reply: _a, ...rest }) => rest);
            }}
          />
        ))}
        {problem !== null && (
          <p className={styles.error} role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function AudienceField({
  action,
  id,
  value,
  audiences,
  paidTiers,
  error,
  onChange,
}: {
  action: ForumAction;
  id: string;
  value: AccessDraft['read'];
  audiences: readonly ForumAudience[];
  paidTiers: readonly { readonly id: string; readonly name: string }[];
  error: string | undefined;
  onChange: (gate: AccessDraft['read']) => void;
}) {
  const t = useTranslations('forum.area');
  const label = (audience: ForumAudience) =>
    audience === 'public' && action !== 'read'
      ? t('audiences.publicWrite')
      : t(`audiences.${audience}`);
  // An area saved with an audience this page cannot offer any more still shows it.
  const shown = audiences.includes(value.audience) ? audiences : [...audiences, value.audience];
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {t(action)}
      </label>
      <select
        id={id}
        className={styles.select}
        value={value.audience}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        data-area-audience={action}
        onChange={(event) => {
          const audience = FORUM_AUDIENCES.find((entry) => entry === event.target.value);
          if (audience !== undefined) onChange({ audience, tierIds: value.tierIds });
        }}
      >
        {shown.map((audience) => (
          <option key={audience} value={audience}>
            {label(audience)}
          </option>
        ))}
      </select>
      {value.audience === 'tiers' && (
        <fieldset className={styles.options}>
          <legend className="sr-only">{t('tiers')}</legend>
          {paidTiers.map((tier) => (
            <label key={tier.id} className={styles.tierPick}>
              <input
                type="checkbox"
                checked={value.tierIds.includes(tier.id)}
                onChange={(event) =>
                  onChange({
                    audience: 'tiers',
                    tierIds: event.target.checked
                      ? [...value.tierIds, tier.id]
                      : value.tierIds.filter((entry) => entry !== tier.id),
                  })
                }
              />
              <span>{tier.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      {error !== undefined && (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
