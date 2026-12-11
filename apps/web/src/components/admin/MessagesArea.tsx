'use client';

import { Badge, Button, Card, Dialog, TextField, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import own from './Admin.module.css';
import { Head, Lede, Loading, None, useAdminError, useWhen, type AreaProps } from './common';
import {
  fromLocalInput,
  messageState,
  SYSTEM_MESSAGE_MAX_LENGTH,
  type SystemMessageView,
} from './model';

interface Draft {
  textDe: string;
  textEn: string;
  startsAt: string;
  endsAt: string;
}

const EMPTY: Draft = { textDe: '', textEn: '', startsAt: '', endsAt: '' };

type DraftErrors = Partial<Record<keyof Draft, string>>;

/** Which field an API problem of a system message belongs to. */
function fieldOf(code: string): keyof Draft | null {
  if (code.startsWith('text_de_')) return 'textDe';
  if (code.startsWith('text_en_')) return 'textEn';
  if (code === 'ends_before_start' || code === 'ends_in_past') return 'endsAt';
  return null;
}

/** System messages (A-9): a band on every page, in German and English. */
export function MessagesArea({ heading, csrfToken }: AreaProps) {
  const t = useTranslations('admin.messages');
  const toast = useToast();
  const problem = useAdminError();
  const when = useWhen();
  const [messages, setMessages] = useState<SystemMessageView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<SystemMessageView | null>(null);
  // The state of a message follows the clock; read when the list arrives or changes.
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let current = true;
    void callApi<{ messages: SystemMessageView[] }>('/v1/admin/system-messages').then((result) => {
      if (!current) return;
      if (result.ok) {
        setMessages(result.data.messages);
        setNow(new Date());
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  const reload = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  const field = (key: keyof Draft) => ({
    value: draft[key],
    error: errors[key],
    disabled: busy,
    onChange: (event: { target: { value: string } }) => {
      setDraft((current) => ({ ...current, [key]: event.target.value }));
      setErrors(({ [key]: _gone, ...rest }) => rest);
    },
  });

  async function publish(event: FormEvent) {
    event.preventDefault();
    const next: DraftErrors = {
      ...(draft.textDe.trim() === '' ? { textDe: problem('text_de_missing') } : {}),
      ...(draft.textEn.trim() === '' ? { textEn: problem('text_en_missing') } : {}),
    };
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const startsAt = fromLocalInput(draft.startsAt);
    const endsAt = fromLocalInput(draft.endsAt);
    setBusy(true);
    const result = await callApi<SystemMessageView>('/v1/admin/system-messages', {
      method: 'POST',
      body: {
        textDe: draft.textDe,
        textEn: draft.textEn,
        ...(startsAt === null ? {} : { startsAt }),
        endsAt,
      },
      csrfToken,
    });
    setBusy(false);
    if (!result.ok) {
      const key = fieldOf(result.code);
      if (key === null) toast.show(problem(result.code));
      else setErrors({ [key]: problem(result.code) });
      return;
    }
    setDraft(EMPTY);
    toast.show(t('published'));
    reload();
  }

  return (
    <>
      <Head heading={heading} title={t('title')} />
      <Lede>{t('lede')}</Lede>
      <Card title={t('new')}>
        <form className={own.form} noValidate onSubmit={(event) => void publish(event)}>
          <TextField
            label={t('textDe')}
            hint={t('textHint')}
            lang="de-CH"
            maxLength={SYSTEM_MESSAGE_MAX_LENGTH}
            required
            {...field('textDe')}
          />
          <TextField
            label={t('textEn')}
            hint={t('textHint')}
            lang="en"
            maxLength={SYSTEM_MESSAGE_MAX_LENGTH}
            required
            {...field('textEn')}
          />
          <div className={own.pair}>
            <TextField
              label={t('startsAt')}
              hint={t('startsHint')}
              type="datetime-local"
              {...field('startsAt')}
            />
            <TextField
              label={t('endsAt')}
              hint={t('endsHint')}
              type="datetime-local"
              {...field('endsAt')}
            />
          </div>
          <div className={own.actions}>
            <Button type="submit" variant="black" disabled={busy}>
              {t('publish')}
            </Button>
          </div>
        </form>
      </Card>
      <Card title={t('list')}>
        {messages === null ? (
          <Loading failed={failed} onRetry={reload} />
        ) : messages.length === 0 ? (
          <None title={t('empty')} />
        ) : (
          <ul className={own.files}>
            {messages.map((message) => {
              const state = messageState(message, now);
              return (
                <li key={message.id}>
                  <b>
                    <span lang="de-CH">{message.textDe}</span>
                    <Badge
                      tone={state === 'shown' ? 'live' : state === 'planned' ? 'draft' : 'off'}
                    >
                      {t(`state.${state}`)}
                    </Badge>
                  </b>
                  <small>
                    <span lang="en">{message.textEn}</span>
                    <br />
                    {message.endsAt === null
                      ? t('periodOpen', { start: when(message.startsAt) })
                      : t('period', { start: when(message.startsAt), end: when(message.endsAt) })}
                  </small>
                  {state !== 'ended' && (
                    <Button variant="line" size="small" onClick={() => setEnding(message)}>
                      {t('end')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {ending !== null && (
        <EndDialog
          message={ending}
          csrfToken={csrfToken}
          onClose={() => setEnding(null)}
          onDone={() => {
            setEnding(null);
            toast.show(t('ended'));
            reload();
          }}
        />
      )}
    </>
  );
}

function EndDialog({
  message,
  csrfToken,
  onClose,
  onDone,
}: {
  message: SystemMessageView;
  csrfToken: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('admin.messages');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    const result = await callApi(`/v1/admin/system-messages/${message.id}/end`, {
      method: 'POST',
      csrfToken,
    });
    setBusy(false);
    // Ended meanwhile by someone else: it is gone all the same.
    if (result.ok || result.status === 404) onDone();
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('endTitle')}
      lede={t('endLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {t('end')}
          </Button>
        </>
      }
    >
      <p className={own.subject} lang="de-CH">
        {message.textDe}
      </p>
      {error !== null && (
        <p className={own.problem} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
