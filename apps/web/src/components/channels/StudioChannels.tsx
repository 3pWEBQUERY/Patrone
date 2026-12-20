'use client';

import {
  CHANNEL_ACTIONS,
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_NAME_MAX_LENGTH,
  channelAccessProblem,
  channelDescriptionProblem,
  channelNameProblem,
  normalizeChannelDescription,
  normalizeChannelName,
  OPEN_CHANNEL,
  type ChannelAction,
} from '@aera/domain';
import { Button, Dialog, TextAreaField, TextField } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { RestrainedList, WordsDialog } from '../forum/ForumModeration';
import { AudienceField, audiencesFor } from '../forum/StudioForum';
import { useGeneralError } from '../onboarding/steps/common';
import { ChannelBoard } from './Channels';
import { ChannelHeldQueue, ChannelModerationCard, ChannelReportQueue } from './ChannelModeration';
import {
  channelAccessBody,
  channelPaths,
  isChannelError,
  movedChannels,
  type ChannelAccessDraft,
  type StudioChannel,
} from './model';
import styles from './Channels.module.css';
import forumStyles from '../forum/Forum.module.css';

type Paid = readonly { readonly id: string; readonly name: string }[];

/**
 * «Community», tab «Kanäle» in the studio (F-98): the channels as the team
 * sees them, with «Kanal anlegen», each channel's dialog and its place in
 * the list. The team reads and writes in every channel.
 */
export function StudioChannelsPanel({
  creatorId,
  csrfToken,
  paidTiers,
}: {
  creatorId: string;
  csrfToken: string;
  paidTiers: Paid;
}) {
  const t = useTranslations('channels');
  const general = useGeneralError();
  const [channels, setChannels] = useState<readonly StudioChannel[] | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<StudioChannel | 'new' | null>(null);
  const [reviewing, setReviewing] = useState<'reports' | 'held' | 'people' | null>(null);
  const [words, setWords] = useState<readonly string[] | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let current = true;
    void callApi<{ channels: StudioChannel[] }>(channelPaths.studio(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) setChannels(result.data.channels);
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

  async function move(channelId: string, delta: -1 | 1) {
    if (channels === null) return;
    const next = movedChannels(channels, channelId, delta);
    const moved = next.findIndex((entry) => entry.id === channelId);
    const result = await callApi<{ channels: StudioChannel[] }>(
      channelPaths.studioOrder(creatorId),
      { method: 'PUT', csrfToken, body: { channelIds: next.map((entry) => entry.id) } },
    );
    if (!result.ok) {
      setNote(general(result.code));
      return;
    }
    setChannels(result.data.channels);
    changed(t('moved', { name: next[moved]?.name ?? '', position: moved + 1, count: next.length }));
  }

  return (
    <>
      <ChannelBoard
        place={{ creatorId, csrfToken, signInUrl: null, onModerated: changed }}
        version={version}
        tools={{
          onAdd: () => setEditing('new'),
          onEdit: (channelId) =>
            setEditing(channels?.find((entry) => entry.id === channelId) ?? null),
          onMove: (channelId, delta) => void move(channelId, delta),
          side: (
            <ChannelModerationCard
              creatorId={creatorId}
              csrfToken={csrfToken}
              version={version}
              onReview={() => setReviewing('reports')}
              onReviewHeld={() => setReviewing('held')}
              onReviewPeople={() => setReviewing('people')}
              onEditWords={setWords}
              onChanged={changed}
            />
          ),
        }}
      />
      <p className="sr-only" role="status" aria-live="polite">
        {note}
      </p>
      {reviewing === 'reports' && (
        <ChannelReportQueue
          creatorId={creatorId}
          csrfToken={csrfToken}
          onClose={() => setReviewing(null)}
          onDone={changed}
        />
      )}
      {reviewing === 'held' && (
        <ChannelHeldQueue
          creatorId={creatorId}
          csrfToken={csrfToken}
          onClose={() => setReviewing(null)}
          onDone={changed}
        />
      )}
      {reviewing === 'people' && (
        <RestrainedList
          creatorId={creatorId}
          csrfToken={csrfToken}
          onClose={() => setReviewing(null)}
          onDone={changed}
        />
      )}
      {words !== null && (
        <WordsDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          words={words}
          lede={t('moderation.wordsLede')}
          onClose={() => setWords(null)}
          onDone={(text) => {
            setWords(null);
            changed(text);
          }}
        />
      )}
      {editing !== null && (
        <ChannelDialog
          creatorId={creatorId}
          csrfToken={csrfToken}
          channel={editing === 'new' ? null : editing}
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

type Field = 'name' | 'description' | ChannelAction;

function ChannelDialog({
  creatorId,
  csrfToken,
  channel,
  paidTiers,
  onClose,
  onDone,
}: {
  creatorId: string;
  csrfToken: string;
  /** Null for a new channel. */
  channel: StudioChannel | null;
  paidTiers: Paid;
  onClose: () => void;
  onDone: (note: string) => void;
}) {
  const t = useTranslations('channels.dialog');
  const errorsT = useTranslations('channels.errors');
  const common = useTranslations('common');
  const general = useGeneralError();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(channel?.name ?? '');
  const [description, setDescription] = useState(channel?.description ?? '');
  const [access, setAccess] = useState<ChannelAccessDraft>(channel?.access ?? OPEN_CHANNEL);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const paidIds = paidTiers.map((tier) => tier.id);
  const audiences = audiencesFor(paidTiers.length > 0);

  const text = (code: string) =>
    isChannelError(code)
      ? errorsT(code, {
          max: code.startsWith('channel_name')
            ? CHANNEL_NAME_MAX_LENGTH
            : CHANNEL_DESCRIPTION_MAX_LENGTH,
        })
      : general(code);

  /** The field an access problem belongs to: the first action it is wrong in. */
  function accessField(): ChannelAction {
    for (const action of CHANNEL_ACTIONS) {
      const alone = channelAccessProblem(
        { read: OPEN_CHANNEL.read, write: OPEN_CHANNEL.read, [action]: access[action] },
        paidIds,
      );
      if (alone !== null) return action;
    }
    return 'write';
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found: Partial<Record<Field, string>> = {};
    const nameWrong = channelNameProblem(normalizeChannelName(name));
    if (nameWrong !== null) found.name = text(`channel_name_${nameWrong}`);
    const descriptionWrong = channelDescriptionProblem(normalizeChannelDescription(description));
    if (descriptionWrong !== null)
      found.description = text(`channel_description_${descriptionWrong}`);
    const accessWrong = channelAccessProblem(channelAccessBody(access), paidIds);
    if (accessWrong !== null) found[accessField()] = text(`channel_${accessWrong}`);
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) {
      if (found.name !== undefined) nameField.current?.focus();
      return;
    }
    setBusy(true);
    const body = { name, description, access: channelAccessBody(access) };
    const result =
      channel === null
        ? await callApi<StudioChannel>(channelPaths.studio(creatorId), {
            method: 'POST',
            csrfToken,
            body,
          })
        : await callApi<StudioChannel>(channelPaths.studioChannel(creatorId, channel.id), {
            method: 'PUT',
            csrfToken,
            body,
          });
    setBusy(false);
    if (!result.ok) {
      const code = result.code;
      if (code.startsWith('channel_name')) setErrors({ name: text(code) });
      else if (code.startsWith('channel_description')) setErrors({ description: text(code) });
      else if (code.startsWith('channel_') && code !== 'channel_not_empty')
        setErrors({ [accessField()]: text(code) });
      else setProblem(text(code));
      return;
    }
    onDone(channel === null ? t('created') : t('saved'));
  }

  async function remove() {
    if (channel === null) return;
    setDeleting(false);
    setBusy(true);
    const result = await callApi(channelPaths.studioChannel(creatorId, channel.id), {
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
            <Button variant="black" onClick={() => void remove()} data-channel-delete-confirm="">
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
      title={channel === null ? t('newTitle') : t('editTitle')}
      closeLabel={common('close')}
      initialFocusRef={nameField}
      actions={
        <>
          {channel !== null && (
            <Button
              variant="line"
              onClick={() => setDeleting(true)}
              disabled={busy}
              data-channel-delete=""
            >
              {t('delete')}
            </Button>
          )}
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="black" loading={busy} data-channel-save="">
            {channel === null ? t('create') : t('save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={forumStyles.form}
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <TextField
          ref={nameField}
          label={t('name')}
          maxLength={CHANNEL_NAME_MAX_LENGTH * 2}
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
          maxLength={CHANNEL_DESCRIPTION_MAX_LENGTH * 2}
          value={description}
          error={errors.description}
          onChange={(event) => {
            setDescription(event.target.value);
            setErrors(({ description: _gone, ...rest }) => rest);
          }}
        />
        {CHANNEL_ACTIONS.map((action) => (
          <AudienceField
            key={action}
            label={t(action)}
            writing={action === 'write'}
            marker={action}
            id={`${formId}-${action}`}
            value={access[action]}
            audiences={audiences}
            paidTiers={paidTiers}
            error={errors[action]}
            onChange={(gate) => {
              setAccess((now) => ({ ...now, [action]: gate }));
              setErrors(({ read: _r, write: _w, ...rest }) => rest);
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
