'use client';

import { STREAM_ALERT_POSITIONS, type StreamAlertShown } from '@aera/domain';
import { Button, Card, Dialog, Spinner, SwitchList, SwitchRow, useToast } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { callApi } from '../../auth/api';
import { uploadPostMedia, type UploadProblem } from '../onboarding/upload';
import { useGeneralError } from '../onboarding/steps/common';
import type { PageEditorView } from '../page/model';
import { fileSizeText, priceText } from '../page/offers';
import { useMediaChecks } from '../page/useMediaChecks';
import studioStyles from '../studio/Studio.module.css';
import { AlertPop, useAlertWords } from './AlertPop';
import {
  accentOf,
  alertLines,
  colorProblem,
  minTipInput,
  parseMinTip,
  sourceLink,
  streamPaths,
  testKindAt,
  bodyOf,
  type StreamLinkView,
  type StreamSettings,
  type StreamStudioView,
  type StreamTestView,
} from './model';
import styles from './Stream.module.css';

/**
 * Studio › Live › Alerts (BAUPLAN section 25, F-74; template «Mein
 * Bereich», studio, live): the triggers, the minimum tip and the time on
 * screen as the template has them, a preview that tests through the API,
 * the link of the browser source, and the look and sound of the alerts.
 * Each change saves at once; one the API refuses goes back.
 */
export function StudioAlerts({ view, csrfToken }: { view: PageEditorView; csrfToken: string }) {
  const t = useTranslations('studio');
  const [data, setData] = useState<StreamStudioView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { creatorId } = view;

  useEffect(() => {
    let current = true;
    void callApi<StreamStudioView>(streamPaths.studio(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setData(result.data);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [creatorId, attempt]);

  if (data === null) {
    return failed ? (
      <p className={studioStyles.none} role="alert">
        <b>{t('live.loadFailed')}</b>
        <Button
          variant="line"
          size="small"
          onClick={() => {
            setFailed(false);
            setAttempt((count) => count + 1);
          }}
        >
          {t('retry')}
        </Button>
      </p>
    ) : (
      <Spinner label={t('live.loading')} />
    );
  }
  return <Alerts data={data} setData={setData} creatorId={creatorId} csrfToken={csrfToken} />;
}

type Look = Pick<StreamSettings, 'paper' | 'ink' | 'accent' | 'volume'>;

const lookOf = (settings: StreamSettings): Look => ({
  paper: settings.paper,
  ink: settings.ink,
  accent: settings.accent,
  volume: settings.volume,
});

/** Colours and the volume follow the pointer; they save once it rests this long. */
const LOOK_SAVE_MS = 500;

interface AlertsProps {
  data: StreamStudioView;
  setData: (update: (current: StreamStudioView | null) => StreamStudioView | null) => void;
  creatorId: string;
  csrfToken: string;
}

function Alerts({ data, setData, creatorId, csrfToken }: AlertsProps) {
  const t = useTranslations('studio.live');
  const locale = useLocale();
  const toast = useToast();
  const { settings, limits } = data;

  // The last settings the API answered with, and the newest ones sent.
  const saved = useRef(data);
  const sent = useRef(settings);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const [look, setLook] = useState<Look>(() => lookOf(settings));
  const lookTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function problemText(code: string): string {
    switch (code) {
      case 'contrast_too_low':
        return t('contrast');
      case 'color_invalid':
        return t('colorInvalid');
      case 'image_invalid':
        return t('imageInvalid', { size: fileSizeText(limits.imageMaxBytes, locale) });
      case 'sound_invalid':
        return t('soundInvalid', {
          size: fileSizeText(limits.soundMaxBytes, locale),
          seconds: limits.soundMaxSeconds,
        });
      default:
        return t('saveFailed');
    }
  }

  /** Saves the newest settings with this change; the API's answer replaces them. */
  function change(patch: Partial<StreamSettings>): Promise<boolean> {
    const next = { ...sent.current, ...patch };
    sent.current = next;
    setData((current) => current && { ...current, settings: next });
    const run = chain.current.then(async () => {
      const result = await callApi<StreamStudioView>(streamPaths.studio(creatorId), {
        method: 'PUT',
        body: bodyOf(next),
        csrfToken,
      });
      if (result.ok) {
        saved.current = result.data;
        if (sent.current === next) setData(() => result.data);
        return true;
      }
      if (sent.current === next) {
        const back = saved.current;
        sent.current = back.settings;
        setLook(lookOf(back.settings));
        setData(
          (current) =>
            current && {
              ...current,
              settings: back.settings,
              image: back.image,
              sound: back.sound,
            },
        );
      }
      toast.show(problemText(result.code));
      return false;
    });
    chain.current = run;
    return run;
  }

  /** A colour or the volume changed: shown at once, saved once it rests. */
  function changeLook(patch: Partial<Look>) {
    const next = { ...look, ...patch };
    setLook(next);
    if (lookTimer.current !== null) clearTimeout(lookTimer.current);
    if (colorProblem(next) !== null) return;
    lookTimer.current = setTimeout(() => {
      lookTimer.current = null;
      void change(next);
    }, LOOK_SAVE_MS);
  }

  useEffect(
    () => () => {
      if (lookTimer.current !== null) clearTimeout(lookTimer.current);
    },
    [],
  );

  const shownSettings = { ...settings, ...look };
  const imageUrl = data.image === null ? null : streamPaths.file(creatorId, data.image.id, 'w480');

  return (
    <>
      {!data.on && (
        <p className={styles.banner} role="note">
          {t('off')}
        </p>
      )}
      {data.locked && (
        <p className={styles.banner} role="note">
          {t('locked')}
        </p>
      )}
      <div className={studioStyles.cols}>
        <Card title={t('alerts')} sub={t('alertsText')}>
          <SwitchList>
            <SwitchRow
              label={t('member')}
              description={t('memberText')}
              checked={settings.member}
              onChange={(event) => void change({ member: event.target.checked })}
            />
            <SwitchRow
              label={t('tip')}
              description={t('tipText')}
              checked={settings.tip}
              onChange={(event) => void change({ tip: event.target.checked })}
            />
            <SwitchRow
              label={t('purchase')}
              description={t('purchaseText')}
              checked={settings.purchase}
              onChange={(event) => void change({ purchase: event.target.checked })}
            />
            <SwitchRow
              label={t('showMessage')}
              description={t('showMessageText')}
              checked={settings.showMessage}
              onChange={(event) => void change({ showMessage: event.target.checked })}
            />
          </SwitchList>
          <MinTip
            key={`${settings.minTip}-${settings.minTipCurrency}`}
            amount={settings.minTip}
            code={settings.minTipCurrency}
            limits={limits.minTip}
            onSave={(minTip) => void change({ minTip })}
          />
          <Seconds
            value={settings.seconds}
            options={limits.seconds}
            onChange={(seconds) => void change({ seconds })}
          />
        </Card>
        <Preview
          data={data}
          settings={shownSettings}
          imageUrl={imageUrl}
          creatorId={creatorId}
          csrfToken={csrfToken}
        />
      </div>
      <Source data={data} setData={setData} creatorId={creatorId} csrfToken={csrfToken} />
      <Design
        data={data}
        look={look}
        onLook={changeLook}
        onChange={change}
        creatorId={creatorId}
        csrfToken={csrfToken}
      />
    </>
  );
}

// ── «Trinkgeld ab» and «Anzeigedauer» ────────────────────────────────

function MinTip({
  amount,
  code,
  limits,
  onSave,
}: {
  amount: number;
  code: string;
  limits: { readonly min: number; readonly max: number };
  onSave: (amount: number) => void;
}) {
  const t = useTranslations('studio.live');
  const locale = useLocale();
  const id = useId();
  const [text, setText] = useState(() => minTipInput(amount, code));
  const [invalid, setInvalid] = useState(false);

  function commit() {
    const result = parseMinTip(text, code);
    if (!result.ok) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText(minTipInput(result.amount, code));
    if (result.amount !== amount) onSave(result.amount);
  }

  return (
    <div className={studioStyles.setting}>
      <b>
        <label htmlFor={`${id}-input`}>{t('minTip')}</label>
      </b>
      <small id={`${id}-text`}>{t('minTipText')}</small>
      {invalid && (
        <p className={styles.problem} id={`${id}-error`} role="alert">
          {t('minTipRange', {
            min: priceText({ amount: limits.min, currency: code }, locale),
            max: priceText({ amount: limits.max, currency: code }, locale),
          })}
        </p>
      )}
      <div className={styles.money}>
        <span aria-hidden="true">{code}</span>
        <input
          id={`${id}-input`}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-text ${id}-error` : `${id}-text`}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter') commit();
          }}
        />
      </div>
    </div>
  );
}

function Seconds({
  value,
  options,
  onChange,
}: {
  value: number;
  options: readonly number[];
  onChange: (seconds: number) => void;
}) {
  const t = useTranslations('studio.live');
  const id = useId();
  return (
    <div className={studioStyles.setting}>
      <b>
        <label htmlFor={id}>{t('seconds')}</label>
      </b>
      <small>{t('secondsText')}</small>
      <select
        className={studioStyles.select}
        id={id}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {options.map((seconds) => (
          <option key={seconds} value={seconds}>
            {t('secondsOption', { seconds })}
          </option>
        ))}
      </select>
    </div>
  );
}

// ── «Vorschau» ───────────────────────────────────────────────────────

interface Shown {
  readonly turn: number;
  readonly shown: StreamAlertShown;
}

function Preview({
  data,
  settings,
  imageUrl,
  creatorId,
  csrfToken,
}: {
  data: StreamStudioView;
  settings: StreamSettings;
  imageUrl: string | null;
  creatorId: string;
  csrfToken: string;
}) {
  const t = useTranslations('studio.live');
  const general = useGeneralError();
  const words = useAlertWords();
  const [pop, setPop] = useState<Shown | null>(null);
  const [note, setNote] = useState('');
  const [testing, setTesting] = useState(false);
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  async function test() {
    if (timer.current !== null) clearTimeout(timer.current);
    const kind = testKindAt(settings, turn.current);
    if (kind === null) {
      setPop(null);
      setNote(t('testNone'));
      return;
    }
    turn.current += 1;
    setTesting(true);
    const result = await callApi<StreamTestView>(streamPaths.test(creatorId), {
      method: 'POST',
      body: { kind },
      csrfToken,
    });
    setTesting(false);
    if (!result.ok) {
      setPop(null);
      if (result.code === 'stream_off') setNote(t('off'));
      else if (result.code === 'page_locked') setNote(t('locked'));
      else if (result.code === 'rate_limited' || result.code === 'network') {
        setNote(general(result.code));
      } else setNote(t('testFailed'));
      return;
    }
    const { shown, sentToSources } = result.data;
    const title = words(alertLines(shown, { test: true, showMessage: settings.showMessage }).title);
    setPop({ turn: turn.current, shown });
    setNote(
      t(sentToSources ? 'testNoteSources' : 'testNote', { title, seconds: settings.seconds }),
    );
    timer.current = setTimeout(() => {
      timer.current = null;
      setPop(null);
    }, settings.seconds * 1000);
  }

  return (
    <Card
      title={t('preview')}
      action={
        <Button variant="line" size="small" loading={testing} onClick={() => void test()}>
          {t('test')}
        </Button>
      }
    >
      <div className={styles.stage}>
        {pop === null ? (
          <span>{t('idle')}</span>
        ) : (
          <div className={styles.place} data-position={settings.position}>
            <AlertPop
              key={pop.turn}
              className={styles.entering}
              shown={pop.shown}
              test
              showMessage={settings.showMessage}
              look={{
                paper: settings.paper,
                ink: settings.ink,
                accent: accentOf(settings, data.pageColor),
                imageUrl,
              }}
            />
          </div>
        )}
      </div>
      <p className={styles.note} role="status">
        {note}
      </p>
    </Card>
  );
}

// ── «Browser-Quelle» ─────────────────────────────────────────────────

function Source({ data, setData, creatorId, csrfToken }: AlertsProps) {
  const t = useTranslations('studio.live');
  const common = useTranslations('common');
  const general = useGeneralError();
  const format = useFormatter();
  const toast = useToast();
  const id = useId();
  const [fresh, setFresh] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function make() {
    const renewing = data.link !== null;
    setBusy(true);
    const result = await callApi<StreamLinkView>(streamPaths.link(creatorId), {
      method: 'POST',
      csrfToken,
    });
    setBusy(false);
    setAsking(false);
    if (!result.ok) {
      toast.show(
        result.code === 'rate_limited' || result.code === 'network'
          ? general(result.code)
          : t('sourceFailed'),
      );
      return;
    }
    setFresh(sourceLink(window.location.origin, result.data.token));
    setVisible(false);
    setData((current) => current && { ...current, link: { issuedAt: result.data.issuedAt } });
    if (renewing) toast.show(t('sourceMade'));
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast.show(t('sourceCopied'));
    } catch {
      toast.show(t('sourceCopyFailed'));
    }
  }

  const since =
    data.link === null
      ? null
      : format.dateTime(new Date(data.link.issuedAt), { dateStyle: 'long', timeStyle: 'short' });

  return (
    <Card title={t('source')} sub={t('sourceText')}>
      <div className={studioStyles.setting}>
        <b>{t('sourceLink')}</b>
        <small>{since === null ? t('sourceNone') : t('sourceSince', { date: since })}</small>
        {data.link === null ? (
          <Button size="small" loading={busy} onClick={() => void make()}>
            {t('sourceCreate')}
          </Button>
        ) : (
          <Button
            variant="line"
            size="small"
            aria-haspopup="dialog"
            onClick={() => setAsking(true)}
          >
            {t('sourceRenew')}
          </Button>
        )}
      </div>
      {fresh !== null && (
        <div className={styles.linkRow}>
          <input
            aria-label={t('sourceLink')}
            className={styles.linkField}
            readOnly
            // Hidden until asked: a stream may be watching the screen.
            value={visible ? fresh : '•'.repeat(32)}
            aria-describedby={`${id}-once`}
            spellCheck={false}
            onFocus={(event) => {
              if (visible) event.target.select();
            }}
          />
          <p className={styles.note} id={`${id}-once`}>
            {t('sourceOnce')}
          </p>
          <div className={styles.actions}>
            <Button variant="line" size="small" onClick={() => setVisible((shown) => !shown)}>
              {visible ? t('sourceHide') : t('sourceShow')}
            </Button>
            <Button variant="line" size="small" icon="copy" onClick={() => void copy(fresh)}>
              {t('sourceCopy')}
            </Button>
          </div>
        </div>
      )}
      {asking && (
        <Dialog
          open
          onClose={() => setAsking(false)}
          title={t('sourceRenewTitle')}
          lede={t('sourceRenewText')}
          closeLabel={common('close')}
          actions={
            <>
              <Button variant="line" onClick={() => setAsking(false)}>
                {common('cancel')}
              </Button>
              <Button loading={busy} onClick={() => void make()}>
                {t('sourceRenew')}
              </Button>
            </>
          }
        />
      )}
    </Card>
  );
}

// ── «Design und Ton» ─────────────────────────────────────────────────

const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
const SOUND_ACCEPT =
  'audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/x-wav,audio/flac,audio/ogg,.mp3,.m4a,.wav,.flac,.ogg';

interface Upload {
  readonly id: string;
  readonly name: string;
}

function Design({
  data,
  look,
  onLook,
  onChange,
  creatorId,
  csrfToken,
}: {
  data: StreamStudioView;
  look: Look;
  onLook: (patch: Partial<Look>) => void;
  onChange: (patch: Partial<StreamSettings>) => Promise<boolean>;
  creatorId: string;
  csrfToken: string;
}) {
  const t = useTranslations('studio.live');
  const locale = useLocale();
  const toast = useToast();
  const general = useGeneralError();
  const id = useId();
  const { settings, limits } = data;
  const [image, setImage] = useState<Upload | null>(null);
  const [sound, setSound] = useState<Upload | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const soundInput = useRef<HTMLInputElement>(null);
  const problem = colorProblem(look);
  const imageSize = fileSizeText(limits.imageMaxBytes, locale);
  const soundSize = fileSizeText(limits.soundMaxBytes, locale);

  function uploadText(why: UploadProblem, kind: 'image' | 'sound'): string {
    if (why === 'too_large') {
      return t('uploadTooLarge', { size: kind === 'image' ? imageSize : soundSize });
    }
    if (why === 'wrong_type') {
      return kind === 'image'
        ? t('imageInvalid', { size: imageSize })
        : t('soundInvalid', { size: soundSize, seconds: limits.soundMaxSeconds });
    }
    return t('uploadRejected');
  }

  async function upload(kind: 'image' | 'sound', event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    const result = await uploadPostMedia({
      creatorId,
      purpose: kind === 'image' ? 'image' : 'audio',
      file,
      maxBytes: kind === 'image' ? limits.imageMaxBytes : limits.soundMaxBytes,
      csrfToken,
    });
    if (!result.ok) {
      toast.show(uploadText(result.problem, kind));
      return;
    }
    const pending = { id: result.media.id, name: file.name };
    if (result.media.status === 'ready') await take(kind, pending.id);
    else if (kind === 'image') setImage(pending);
    else setSound(pending);
  }

  async function take(kind: 'image' | 'sound', mediaId: string) {
    await onChange(kind === 'image' ? { imageMediaId: mediaId } : { soundMediaId: mediaId });
  }

  // The worker checks each upload; a refused one is said so and left out.
  useMediaChecks(
    creatorId,
    [image, sound].flatMap((upload) => (upload === null ? [] : [upload.id])),
    (mediaId, status) => {
      const kind = image?.id === mediaId ? 'image' : 'sound';
      if (kind === 'image') setImage(null);
      else setSound(null);
      if (status === 'ready') void take(kind, mediaId);
      else toast.show(t('uploadRejected'));
    },
  );

  function play() {
    if (data.sound === null) return;
    const audio = new Audio(streamPaths.file(creatorId, data.sound.id, 'original'));
    audio.volume = look.volume / limits.volumeMax;
    void audio.play().catch(() => toast.show(general('unknown')));
  }

  const ownAccent = look.accent !== null;

  return (
    <Card title={t('design')} sub={t('designText')}>
      <div className={studioStyles.setting}>
        <b>
          <label htmlFor={`${id}-paper`}>{t('paper')}</label>
        </b>
        <small>{look.paper}</small>
        <span className={styles.colorField}>
          <input
            id={`${id}-paper`}
            type="color"
            value={look.paper}
            aria-describedby={problem === null ? undefined : `${id}-color-problem`}
            onChange={(event) => onLook({ paper: event.target.value })}
          />
        </span>
      </div>
      <div className={studioStyles.setting}>
        <b>
          <label htmlFor={`${id}-ink`}>{t('ink')}</label>
        </b>
        <small>{look.ink}</small>
        <span className={styles.colorField}>
          <input
            id={`${id}-ink`}
            type="color"
            value={look.ink}
            aria-describedby={problem === null ? undefined : `${id}-color-problem`}
            onChange={(event) => onLook({ ink: event.target.value })}
          />
        </span>
      </div>
      {problem !== null && (
        <p className={styles.problem} id={`${id}-color-problem`} role="alert">
          {problem === 'contrast' ? t('contrast') : t('colorInvalid')}
        </p>
      )}
      <div className={studioStyles.setting}>
        <b id={`${id}-accent`}>{t('accent')}</b>
        <small>{ownAccent ? look.accent : data.pageColor}</small>
        <fieldset className={styles.accentChoice} aria-labelledby={`${id}-accent`}>
          <label>
            <input
              type="radio"
              name={`${id}-accent`}
              checked={!ownAccent}
              onChange={() => onLook({ accent: null })}
            />
            {t('accentPage')}
          </label>
          <span className={styles.colorField}>
            <label>
              <input
                type="radio"
                name={`${id}-accent`}
                checked={ownAccent}
                onChange={() => onLook({ accent: data.pageColor })}
              />
              {t('accentOwn')}
            </label>
            <input
              type="color"
              aria-label={t('accentOwn')}
              value={look.accent ?? data.pageColor}
              disabled={!ownAccent}
              onChange={(event) => onLook({ accent: event.target.value })}
            />
          </span>
        </fieldset>
      </div>
      <div className={studioStyles.setting}>
        <b>
          <label htmlFor={`${id}-position`}>{t('position')}</label>
        </b>
        <select
          className={studioStyles.select}
          id={`${id}-position`}
          value={settings.position}
          onChange={(event) => {
            const position = STREAM_ALERT_POSITIONS.find((entry) => entry === event.target.value);
            if (position !== undefined) void onChange({ position });
          }}
        >
          {STREAM_ALERT_POSITIONS.map((position) => (
            <option key={position} value={position}>
              {t(position)}
            </option>
          ))}
        </select>
      </div>
      <div className={studioStyles.setting}>
        <b>{t('image')}</b>
        <small>{t('imageText', { size: imageSize })}</small>
        <div className={styles.file}>
          {image !== null ? (
            <span className={styles.fileName} role="status">
              <Spinner /> {t('checking', { name: image.name })}
            </span>
          ) : (
            data.image !== null && <span className={styles.fileName}>{data.image.fileName}</span>
          )}
          <input
            ref={imageInput}
            type="file"
            accept={IMAGE_ACCEPT}
            hidden
            onChange={(event) => void upload('image', event)}
          />
          <div className={styles.actions}>
            <Button
              variant="line"
              size="small"
              disabled={image !== null}
              onClick={() => imageInput.current?.click()}
            >
              {data.image === null ? t('imageChoose') : t('imageReplace')}
            </Button>
            {data.image !== null && (
              <Button
                variant="line"
                size="small"
                onClick={() => void onChange({ imageMediaId: null })}
              >
                {t('imageRemove')}
              </Button>
            )}
          </div>
        </div>
      </div>
      <div className={studioStyles.setting}>
        <b>{t('sound')}</b>
        <small>{t('soundText', { size: soundSize, seconds: limits.soundMaxSeconds })}</small>
        <div className={styles.file}>
          {sound !== null ? (
            <span className={styles.fileName} role="status">
              <Spinner /> {t('checking', { name: sound.name })}
            </span>
          ) : (
            <span className={styles.fileName}>{data.sound?.fileName ?? t('soundNone')}</span>
          )}
          <input
            ref={soundInput}
            type="file"
            accept={SOUND_ACCEPT}
            hidden
            onChange={(event) => void upload('sound', event)}
          />
          <div className={styles.actions}>
            {data.sound !== null && (
              <Button variant="line" size="small" onClick={play}>
                {t('soundPlay')}
              </Button>
            )}
            <Button
              variant="line"
              size="small"
              disabled={sound !== null}
              onClick={() => soundInput.current?.click()}
            >
              {data.sound === null ? t('soundChoose') : t('soundReplace')}
            </Button>
            {data.sound !== null && (
              <Button
                variant="line"
                size="small"
                onClick={() => void onChange({ soundMediaId: null })}
              >
                {t('soundRemove')}
              </Button>
            )}
          </div>
        </div>
      </div>
      <div className={studioStyles.setting}>
        <b>
          <label htmlFor={`${id}-volume`}>{t('volume')}</label>
        </b>
        <small>{t('volumeValue', { volume: look.volume })}</small>
        <span className={styles.volume}>
          <input
            id={`${id}-volume`}
            type="range"
            min={0}
            max={limits.volumeMax}
            step={5}
            value={look.volume}
            aria-valuetext={t('volumeValue', { volume: look.volume })}
            onChange={(event) => onLook({ volume: Number(event.target.value) })}
          />
        </span>
      </div>
    </Card>
  );
}
