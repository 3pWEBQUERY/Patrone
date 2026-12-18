'use client';

import {
  Badge,
  Button,
  Card,
  Dialog,
  Icon,
  Spinner,
  TextAreaField,
  TextButton,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import type { MediaStatus } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { PICTURE_TYPES, uploadPostMedia, type UploadProblem } from '../onboarding/upload';
import type { PageEditorView } from '../page/model';
import { fileSizeText } from '../page/offers';
import offerStyles from '../page/OfferDialogs.module.css';
import postStyles from '../page/PostDialog.module.css';
import { useMediaChecks } from '../page/useMediaChecks';
import inboxStyles from '../inbox/Inbox.module.css';
import {
  ALL_MEMBERS,
  audienceBody,
  BROADCAST_MONTHS,
  BROADCAST_SEGMENTS,
  BROADCAST_TEXT_MAX,
  broadcastPaths,
  broadcastTextProblem,
  withGroup,
  withOlderBroadcasts,
  withSentBroadcast,
  withTier,
  type BroadcastAudience,
  type BroadcastGroup,
  type BroadcastHistoryView,
  type BroadcastToday,
  type BroadcastView,
} from './broadcasts';
import { None } from './parts';
import styles from './Studio.module.css';

const GROUPS: readonly BroadcastGroup[] = ['members', 'tiers', 'followers'];

/** «Neu diese Woche, Stufe Gold, seit mindestens 3 Monaten»: whom a broadcast was for. */
function useAudienceText(view: PageEditorView): (audience: BroadcastAudience) => string {
  const t = useTranslations('studio.broadcasts');
  const names = new Map(
    [...view.tiers, ...view.closingTiers].map((tier) => [tier.id, tier.name] as const),
  );
  return (audience) => {
    const parts = [
      audience.group === 'tiers'
        ? t('audienceTiers', {
            names: audience.tierIds.map((id) => names.get(id) ?? t('tierGone')).join(', '),
          })
        : t(`group.${audience.group}`),
    ];
    if (audience.segment !== null) parts.push(t(`segment.${audience.segment}`));
    if (audience.minMonths !== null) {
      parts.push(t('audienceMonths', { months: audience.minMonths }));
    }
    if (audience.bought) parts.push(t('audienceBought'));
    return parts.join(' · ');
  };
}

/**
 * The page's broadcasts in «Community» (F-93 point 4): date, recipients and
 * how many they were, newest first, and how many the page may still send
 * today. `sent` puts one just written on top.
 */
export function BroadcastHistory({
  view,
  history,
  onHistory,
}: {
  view: PageEditorView;
  history: BroadcastHistoryView | null;
  onHistory: (history: BroadcastHistoryView) => void;
}) {
  const t = useTranslations('studio.broadcasts');
  const general = useGeneralError();
  const toast = useToast();
  const format = useFormatter();
  const locale = useLocale();
  const audienceText = useAudienceText(view);
  const [loadingMore, setLoadingMore] = useState(false);

  async function more() {
    if (history === null || history.next === null || loadingMore) return;
    setLoadingMore(true);
    const result = await callApi<BroadcastHistoryView>(
      broadcastPaths.history(view.creatorId, history.next),
    );
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    onHistory({
      broadcasts: withOlderBroadcasts(history.broadcasts, result.data.broadcasts),
      next: result.data.next,
      today: result.data.today,
    });
  }

  return (
    <Card
      title={t('history')}
      sub={
        history === null
          ? undefined
          : t('todayLeft', { left: history.today.left, perDay: history.today.perDay })
      }
    >
      {history === null ? (
        <Spinner label={t('history')} />
      ) : history.broadcasts.length === 0 ? (
        <None title={t('none')}>{t('noneText')}</None>
      ) : (
        <ol className={inboxStyles.list} aria-label={t('history')}>
          {history.broadcasts.map((broadcast) => {
            const at = broadcast.sentAt ?? broadcast.createdAt;
            return (
              <li key={broadcast.id} className={inboxStyles.msg} data-broadcast={broadcast.id}>
                <p className={inboxStyles.top}>
                  <b>{audienceText(broadcast.audience)}</b>
                  {broadcast.state === 'sent' ? (
                    <Badge tone="live">
                      {t('recipients', { count: broadcast.recipients ?? 0 })}
                    </Badge>
                  ) : (
                    <Badge>{t('sending')}</Badge>
                  )}
                  <time dateTime={at}>
                    {format.dateTime(new Date(at), { dateStyle: 'medium', timeStyle: 'short' })}
                  </time>
                </p>
                <p className={inboxStyles.preview}>{broadcast.text}</p>
                {broadcast.attachment !== null && (
                  <p className={inboxStyles.attachment}>
                    <Icon name={broadcast.attachment.purpose === 'image' ? 'picture' : 'file'} />
                    <span>
                      {t('kind', { kind: broadcast.attachment.purpose })},{' '}
                      {fileSizeText(broadcast.attachment.byteSize, locale)}
                    </span>
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {history !== null && history.next !== null && (
        <div className={styles.more}>
          <Button variant="line" size="small" loading={loadingMore} onClick={() => void more()}>
            {t('more')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** The history of the page, loaded once; null while it comes. */
export function useBroadcastHistory(
  creatorId: string,
): [BroadcastHistoryView | null, (history: BroadcastHistoryView) => void] {
  const [history, setHistory] = useState<BroadcastHistoryView | null>(null);
  useEffect(() => {
    let current = true;
    void callApi<BroadcastHistoryView>(broadcastPaths.history(creatorId)).then((result) => {
      if (!current) return;
      // Without it the card keeps waiting; the rest of «Community» works on.
      if (result.ok) setHistory(result.data);
    });
    return () => {
      current = false;
    };
  }, [creatorId]);
  return [history, setHistory];
}

interface Upload {
  readonly id: string;
  readonly fileName: string;
  readonly byteSize: number;
  readonly purpose: 'image' | 'file';
  readonly status: MediaStatus;
}

interface FormErrors {
  readonly text?: string;
  readonly tiers?: string;
  readonly attachment?: string;
  readonly problem?: string;
}

/**
 * «Rundnachricht schreiben» (F-93 points 1, 2 and 4): to whom, with the
 * number it reaches now, the text and one picture or file. It goes to the
 * inbox of whom it reaches and by e-mail; nobody can answer it.
 */
export function BroadcastDialog({
  view,
  csrfToken,
  today,
  onClose,
  onSent,
}: {
  view: PageEditorView;
  csrfToken: string;
  today: BroadcastToday | null;
  onClose: () => void;
  onSent: (broadcast: BroadcastView, today: BroadcastToday) => void;
}) {
  const t = useTranslations('studio.broadcasts');
  const common = useTranslations('common');
  const offersT = useTranslations('offers');
  const general = useGeneralError();
  const toast = useToast();
  const format = useFormatter();
  const locale = useLocale();
  const ids = useId();
  const { creatorId } = view;
  const paidTiers = view.tiers.filter((tier) => tier.kind === 'paid');
  const [open, setOpen] = useState(true);
  const [audience, setAudience] = useState<BroadcastAudience>(ALL_MEMBERS);
  const [count, setCount] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [upload, setUpload] = useState<Upload | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const noneLeft = today !== null && today.left === 0;
  const tiersMissing = audience.group === 'tiers' && audience.tierIds.length === 0;

  // How many it reaches now, asked again a moment after each change.
  useEffect(() => {
    if (tiersMissing) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void callApi<{ count: number }>(broadcastPaths.audience(creatorId), {
        method: 'POST',
        csrfToken,
        body: audienceBody(audience),
      }).then((result) => {
        if (current) setCount(result.ok ? result.data.count : null);
      });
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [audience, creatorId, csrfToken, tiersMissing]);

  function change(next: BroadcastAudience) {
    setCount(null);
    setAudience(next);
    setErrors(({ tiers: _gone, problem: _none, ...rest }) => rest);
  }

  const sizeOf = (bytes: number) =>
    `${format.number(bytes / (1024 * 1024), { maximumFractionDigits: 0 })} MB`;
  const largest = Math.max(view.settings.pictureMaxBytes, view.settings.fileMaxBytes);

  function uploadText(problem: UploadProblem, maxBytes: number): string {
    if (problem === 'too_large') return t('errors.uploadTooLarge', { size: sizeOf(maxBytes) });
    if (problem === 'network' || problem === 'unknown') return general(problem);
    return t('errors.uploadRejected');
  }

  async function attach(file: File) {
    const purpose = (PICTURE_TYPES as readonly string[]).includes(file.type) ? 'image' : 'file';
    const maxBytes =
      purpose === 'image' ? view.settings.pictureMaxBytes : view.settings.fileMaxBytes;
    setErrors(({ attachment: _gone, ...rest }) => rest);
    setUploading(file.name);
    const result = await uploadPostMedia({ creatorId, purpose, file, maxBytes, csrfToken });
    setUploading(null);
    if (!result.ok) {
      setErrors((current) => ({ ...current, attachment: uploadText(result.problem, maxBytes) }));
      return;
    }
    setUpload({
      id: result.media.id,
      fileName: file.name,
      byteSize: file.size,
      purpose,
      status: result.media.status,
    });
  }

  // The worker checks the upload; a refused one comes off the broadcast again.
  useMediaChecks(
    creatorId,
    upload !== null && upload.status !== 'ready' && upload.status !== 'rejected' ? [upload.id] : [],
    (id, status) => {
      setUpload((current) => {
        if (current === null || current.id !== id) return current;
        return status === 'rejected' ? null : { ...current, status };
      });
      if (status === 'rejected') {
        setErrors((current) => ({ ...current, attachment: t('errors.uploadRejected') }));
      }
    },
  );

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (busy || noneLeft) return;
    const found: { -readonly [K in keyof FormErrors]: FormErrors[K] } = {};
    const problem = broadcastTextProblem(text);
    if (problem !== null) found.text = t(`errors.text_${problem}`, { max: BROADCAST_TEXT_MAX });
    if (tiersMissing) found.tiers = t('errors.tiers_missing');
    if (uploading !== null || (upload !== null && upload.status !== 'ready')) {
      found.attachment = t('errors.attachmentChecking');
    }
    if (count === 0) found.problem = t('errors.nobody');
    setErrors(found);
    if (Object.keys(found).length > 0) {
      if (found.text !== undefined) area.current?.focus();
      return;
    }
    setBusy(true);
    const result = await callApi<{ broadcast: BroadcastView; today: BroadcastToday }>(
      broadcastPaths.send(creatorId),
      {
        method: 'POST',
        csrfToken,
        body: {
          text,
          audience: audienceBody(audience),
          attachment: upload === null ? null : { mediaId: upload.id },
        },
      },
    );
    setBusy(false);
    if (!result.ok) {
      const { code } = result;
      if (code === 'broadcast_text_empty' || code === 'broadcast_text_too_long') {
        setErrors({
          text:
            code === 'broadcast_text_empty'
              ? t('errors.text_empty')
              : t('errors.text_too_long', { max: BROADCAST_TEXT_MAX }),
        });
        area.current?.focus();
      } else if (code === 'broadcast_attachment_unavailable') {
        setErrors({ attachment: t('errors.attachmentUnavailable') });
      } else if (code === 'broadcast_limit') {
        setErrors({ problem: t('errors.limit', { perDay: today?.perDay ?? 0 }) });
      } else if (code === 'broadcast_nobody') {
        setErrors({ problem: t('errors.nobody') });
      } else if (code.startsWith('broadcast_')) {
        setErrors({ problem: t('errors.audience') });
      } else {
        setErrors({ problem: general(code) });
      }
      return;
    }
    onSent(result.data.broadcast, result.data.today);
    toast.show(t('sent'));
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      initialFocusRef={area}
      actions={
        <>
          <Button variant="line" disabled={busy} onClick={() => setOpen(false)}>
            {common('cancel')}
          </Button>
          <Button variant="black" loading={busy} disabled={noneLeft} onClick={() => void send()}>
            {t('send')}
          </Button>
        </>
      }
    >
      <form className={offerStyles.form} noValidate onSubmit={(event) => void send(event)}>
        <TextAreaField
          ref={area}
          id={`${ids}-text`}
          label={t('text')}
          hint={t('textHint', { length: [...text.trim()].length, max: BROADCAST_TEXT_MAX })}
          maxLength={BROADCAST_TEXT_MAX}
          rows={5}
          value={text}
          error={errors.text}
          onChange={(event) => {
            setText(event.target.value);
            if (errors.text !== undefined) setErrors(({ text: _gone, ...rest }) => rest);
          }}
        />

        <fieldset className={postStyles.fieldset}>
          <legend>{t('to')}</legend>
          <div className={postStyles.choices}>
            {GROUPS.map((group) => (
              <label key={group} className={postStyles.choice}>
                <input
                  type="radio"
                  name={`${ids}-group`}
                  checked={audience.group === group}
                  disabled={group === 'tiers' && paidTiers.length === 0}
                  onChange={() => change(withGroup(audience, group))}
                />
                <i aria-hidden="true" />
                <b>{t(`group.${group}`)}</b>
                <small>{t(`groupText.${group}`)}</small>
              </label>
            ))}
          </div>
          {audience.group === 'tiers' && (
            <div className={postStyles.collectionChecks} role="group" aria-label={t('tiers')}>
              {paidTiers.map((tier) => (
                <label key={tier.id} className={postStyles.checkLine}>
                  <input
                    type="checkbox"
                    checked={audience.tierIds.includes(tier.id)}
                    onChange={(event) =>
                      change(
                        withTier(
                          audience,
                          tier.id,
                          event.target.checked,
                          paidTiers.map((one) => one.id),
                        ),
                      )
                    }
                  />
                  <span>{tier.name}</span>
                </label>
              ))}
            </div>
          )}
          {errors.tiers !== undefined && (
            <p className={offerStyles.error} role="alert">
              {errors.tiers}
            </p>
          )}
        </fieldset>

        {audience.group !== 'followers' && (
          <div className={offerStyles.pair}>
            <div className={offerStyles.field}>
              <label className={offerStyles.label} htmlFor={`${ids}-segment`}>
                {t('segmentLabel')}
              </label>
              <select
                id={`${ids}-segment`}
                className={offerStyles.select}
                value={audience.segment ?? ''}
                onChange={(event) =>
                  change({
                    ...audience,
                    segment:
                      BROADCAST_SEGMENTS.find((segment) => segment === event.target.value) ?? null,
                  })
                }
              >
                <option value="">{t('segmentAll')}</option>
                {BROADCAST_SEGMENTS.map((segment) => (
                  <option key={segment} value={segment}>
                    {t(`segment.${segment}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className={offerStyles.field}>
              <label className={offerStyles.label} htmlFor={`${ids}-months`}>
                {t('monthsLabel')}
              </label>
              <select
                id={`${ids}-months`}
                className={offerStyles.select}
                value={audience.minMonths ?? ''}
                onChange={(event) =>
                  change({
                    ...audience,
                    minMonths:
                      BROADCAST_MONTHS.find((months) => String(months) === event.target.value) ??
                      null,
                  })
                }
              >
                <option value="">{t('monthsAny')}</option>
                {BROADCAST_MONTHS.map((months) => (
                  <option key={months} value={months}>
                    {t('months', { months })}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <label className={postStyles.checkLine}>
          <input
            type="checkbox"
            checked={audience.bought}
            onChange={(event) => change({ ...audience, bought: event.target.checked })}
          />
          <span>{t('bought')}</span>
        </label>

        <p className={offerStyles.hint} aria-live="polite" data-reach>
          {tiersMissing
            ? t('reachNoTier')
            : count === null
              ? t('reachCounting')
              : t('reach', { count })}
        </p>

        {upload === null && uploading === null && (
          <>
            <label className={offerStyles.pick}>
              <input
                className="sr-only"
                type="file"
                aria-describedby={`${ids}-attach-hint`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file !== undefined) void attach(file);
                }}
              />
              {t('attach')}
            </label>
            <p className={offerStyles.hint} id={`${ids}-attach-hint`}>
              {t('attachHint', { size: sizeOf(largest) })}
            </p>
          </>
        )}
        {uploading !== null && (
          <p className={offerStyles.uploading} aria-live="polite">
            <Spinner />
            <span>
              {uploading} · {offersT('uploading')}
            </span>
          </p>
        )}
        {upload !== null && (
          <ul className={offerStyles.files} aria-label={t('attachment')}>
            <li>
              <Icon name={upload.purpose === 'image' ? 'picture' : 'file'} />
              <span className={offerStyles.fileName}>
                {upload.fileName}, {fileSizeText(upload.byteSize, locale)}
                {upload.status !== 'ready' && <small> · {offersT('checking')}</small>}
              </span>
              <TextButton
                type="button"
                aria-label={t('attachRemove', { name: upload.fileName })}
                onClick={() => {
                  setUpload(null);
                  setErrors(({ attachment: _gone, ...rest }) => rest);
                }}
              >
                <Icon name="cross" />
              </TextButton>
            </li>
          </ul>
        )}
        {errors.attachment !== undefined && (
          <p className={offerStyles.error} role="alert">
            {errors.attachment}
          </p>
        )}
        {today !== null && (
          <p className={offerStyles.hint}>
            {noneLeft
              ? t('errors.limit', { perDay: today.perDay })
              : t('todayLeft', { left: today.left, perDay: today.perDay })}
          </p>
        )}
        {errors.problem !== undefined && (
          <p className={offerStyles.error} role="alert">
            {errors.problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** Puts a broadcast just sent on top of the history and takes the new day's count. */
export function historyWithSent(
  history: BroadcastHistoryView | null,
  broadcast: BroadcastView,
  today: BroadcastToday,
): BroadcastHistoryView {
  return {
    broadcasts: withSentBroadcast(history?.broadcasts ?? [], broadcast),
    next: history?.next ?? null,
    today,
  };
}
