'use client';

import { startRegistration } from '@simplewebauthn/browser';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  Dialog,
  TextButton,
  TextField,
  ToastProvider,
  useToast,
} from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import type { ReturnTarget } from '../../auth/return-path';
import { describeDevice } from '../../auth/device';
import {
  SIGN_IN_PATH,
  type Factors,
  type SecondFactorState,
  type SessionList,
} from '../../auth/session';
import { authError, passkeyError } from '../auth/errors';
import { QrCode } from './QrCode';
import styles from './SecurityPanel.module.css';

export interface SecurityPanelProps {
  secondFactor: SecondFactorState;
  csrfToken: string;
  factors: Factors;
  /** Null while staff still set up their factor: the API lists no devices then (F-07). */
  sessions: SessionList['sessions'] | null;
  /** Where the person came from to set up a factor, if anywhere (F-77). */
  back?: ReturnTarget | null;
}

/** Which removal waits for its confirmation in the dialog. */
type Pending =
  { kind: 'passkey'; id: string; name: string } | { kind: 'app' } | { kind: 'everywhere' } | null;

export function SecurityPanel(props: SecurityPanelProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Panel {...props} />
    </ToastProvider>
  );
}

function Panel({ secondFactor, csrfToken, factors, sessions, back = null }: SecurityPanelProps) {
  const t = useTranslations('account');
  const auth = useTranslations('auth');
  const common = useTranslations('common');
  const format = useFormatter();
  const router = useRouter();
  const toast = useToast();
  const [refreshing, startRefresh] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<'passkeys' | 'app' | 'sessions', string>>>(
    {},
  );
  const [pending, setPending] = useState<Pending>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  /** A factor was added on this visit: the way back appears (F-77). */
  const [added, setAdded] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });
  const working = busy !== null || refreshing;
  const showError = (area: 'passkeys' | 'app' | 'sessions', message: string | null) =>
    setErrors((current) => ({ ...current, [area]: message ?? undefined }));
  /** Reads the page again from the API after a change. */
  const reload = (message: string) => {
    toast.show(message);
    startRefresh(() => router.refresh());
  };
  const messageFor = (code: string) =>
    code === 'last_factor' ? t('lastFactor') : auth(`errors.${authError(code)}`);

  async function addPasskey() {
    showError('passkeys', null);
    setBusy('passkey');
    const options = await callApi<Parameters<typeof startRegistration>[0]['optionsJSON']>(
      '/v1/auth/passkeys/options',
      { method: 'POST', csrfToken },
    );
    if (!options.ok) {
      setBusy(null);
      showError('passkeys', messageFor(options.code));
      return;
    }
    let answer: Awaited<ReturnType<typeof startRegistration>>;
    try {
      answer = await startRegistration({ optionsJSON: options.data });
    } catch (cause) {
      setBusy(null);
      showError('passkeys', auth(`errors.${passkeyError(cause)}`));
      return;
    }
    const result = await callApi('/v1/auth/passkeys', { method: 'POST', body: answer, csrfToken });
    setBusy(null);
    if (result.ok) {
      setAdded(true);
      return reload(t('passkeys.addedToast'));
    }
    showError(
      'passkeys',
      result.code === 'passkey_exists' ? t('passkeys.exists') : messageFor(result.code),
    );
  }

  async function startAppSetup() {
    showError('app', null);
    setBusy('app');
    const result = await callApi<{ secret: string; uri: string }>('/v1/auth/totp', {
      method: 'POST',
      csrfToken,
    });
    setBusy(null);
    if (!result.ok) return showError('app', messageFor(result.code));
    setSetup(result.data);
    setCode('');
    setCodeError(null);
    requestAnimationFrame(() => codeRef.current?.focus());
  }

  async function confirmApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(value)) {
      setCodeError(auth('confirm.codeMissing'));
      codeRef.current?.focus();
      return;
    }
    setBusy('app');
    const result = await callApi('/v1/auth/totp/confirm', {
      method: 'POST',
      body: { code: value },
      csrfToken,
    });
    setBusy(null);
    if (result.ok) {
      setSetup(null);
      setAdded(true);
      return reload(t('app.addedToast'));
    }
    if (result.code === 'code_invalid') {
      setCodeError(auth('errors.code_invalid'));
      codeRef.current?.select();
    } else {
      setCodeError(messageFor(result.code));
    }
  }

  async function endSession(id: string) {
    showError('sessions', null);
    setBusy(`session:${id}`);
    const result = await callApi(`/v1/auth/sessions/${id}`, { method: 'DELETE', csrfToken });
    setBusy(null);
    if (result.ok) return reload(t('sessions.endedToast'));
    showError('sessions', messageFor(result.code));
  }

  async function signOut(path: '/v1/auth/sign-out' | '/v1/auth/sign-out-everywhere') {
    setBusy('signOut');
    const result = await callApi(path, { method: 'POST', csrfToken });
    if (result.ok) {
      window.location.assign(SIGN_IN_PATH);
      return;
    }
    setBusy(null);
    showError('sessions', messageFor(result.code));
  }

  async function confirmRemoval() {
    const removal = pending;
    setPending(null);
    if (removal === null) return;
    if (removal.kind === 'everywhere') return signOut('/v1/auth/sign-out-everywhere');
    const area = removal.kind === 'passkey' ? 'passkeys' : 'app';
    showError(area, null);
    setBusy(area);
    const result = await callApi(
      removal.kind === 'passkey' ? `/v1/auth/passkeys/${removal.id}` : '/v1/auth/totp',
      { method: 'DELETE', csrfToken },
    );
    setBusy(null);
    if (result.ok) {
      return reload(
        removal.kind === 'passkey' ? t('passkeys.removedToast') : t('app.removedToast'),
      );
    }
    showError(area, messageFor(result.code));
  }

  const dialog =
    pending === null
      ? null
      : pending.kind === 'passkey'
        ? {
            title: t('passkeys.removeTitle'),
            text: t('passkeys.removeText'),
            confirm: t('passkeys.removeConfirm'),
          }
        : pending.kind === 'app'
          ? {
              title: t('app.removeTitle'),
              text: t('app.removeText'),
              confirm: t('app.removeConfirm'),
            }
          : {
              title: t('sessions.everywhereTitle'),
              text: t('sessions.everywhereText'),
              confirm: t('sessions.everywhereConfirm'),
            };

  const app = factors.authenticatorApp;
  return (
    <div className={styles.cards}>
      <Card
        title={t('factor.title')}
        sub={t(`factor.${secondFactor === 'pending' ? 'confirmed' : secondFactor}`)}
      >
        {added && back !== null && (
          <ButtonLink href={back.href} variant="line" size="small">
            {t(back.kind === 'myArea' ? 'factor.backToMyArea' : 'factor.backToStudio')}
          </ButtonLink>
        )}
      </Card>

      <Card
        title={t('passkeys.title')}
        action={
          <Button
            variant="line"
            size="small"
            icon="plus"
            loading={busy === 'passkey'}
            disabled={working}
            onClick={() => void addPasskey()}
          >
            {t('passkeys.add')}
          </Button>
        }
      >
        {factors.passkeys.length === 0 ? (
          <p className={styles.empty}>{t('passkeys.empty')}</p>
        ) : (
          <ul className={styles.list}>
            {factors.passkeys.map((passkey, index) => {
              const name = t('passkeys.name', { number: index + 1 });
              return (
                <li key={passkey.id} className={styles.item}>
                  <div>
                    <b>
                      {name}
                      {passkey.backedUp && <Badge>{t('passkeys.synced')}</Badge>}
                    </b>
                    <small>{t('passkeys.added', { date: date(passkey.createdAt) })}</small>
                    <small>
                      {passkey.lastUsedAt === null
                        ? t('passkeys.neverUsed')
                        : t('passkeys.used', { date: date(passkey.lastUsedAt) })}
                    </small>
                  </div>
                  <TextButton
                    danger
                    disabled={working}
                    aria-label={t('passkeys.removeLabel', { name })}
                    onClick={() => setPending({ kind: 'passkey', id: passkey.id, name })}
                  >
                    {t('passkeys.remove')}
                  </TextButton>
                </li>
              );
            })}
          </ul>
        )}
        {errors.passkeys !== undefined && (
          <p className={styles.error} role="alert">
            {errors.passkeys}
          </p>
        )}
      </Card>

      <Card
        title={t('app.title')}
        sub={app.set && app.since !== null ? t('app.on', { date: date(app.since) }) : t('app.off')}
        action={
          app.set ? (
            <TextButton
              danger
              disabled={working}
              aria-label={t('app.removeLabel')}
              onClick={() => setPending({ kind: 'app' })}
            >
              {t('app.remove')}
            </TextButton>
          ) : setup === null ? (
            <Button
              variant="line"
              size="small"
              icon="plus"
              loading={busy === 'app'}
              disabled={working}
              onClick={() => void startAppSetup()}
            >
              {t('app.setUp')}
            </Button>
          ) : undefined
        }
      >
        {!app.set && setup !== null && (
          <form method="post" noValidate onSubmit={(event) => void confirmApp(event)}>
            <div className={styles.setup}>
              <div className={styles.qr}>
                <QrCode value={setup.uri} label={t('app.qr')} />
              </div>
              <div>
                <p>{t('app.scan')}</p>
                <p>
                  {t('app.key')}
                  <code className={styles.secret}>{setup.secret}</code>
                </p>
              </div>
            </div>
            <TextField
              ref={codeRef}
              className={styles.row}
              label={t('app.code')}
              hint={t('app.codeHint')}
              error={codeError ?? undefined}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <div className={styles.row}>
              <Button type="submit" loading={busy === 'app'} disabled={working}>
                {t('app.confirm')}
              </Button>
              <TextButton onClick={() => setSetup(null)} disabled={working}>
                {common('cancel')}
              </TextButton>
            </div>
          </form>
        )}
        {errors.app !== undefined && (
          <p className={styles.error} role="alert">
            {errors.app}
          </p>
        )}
      </Card>

      {sessions === null ? (
        <div className={styles.signOut}>
          <Button
            loading={busy === 'signOut'}
            disabled={working}
            onClick={() => void signOut('/v1/auth/sign-out')}
          >
            {auth('signOut')}
          </Button>
        </div>
      ) : (
        <Card title={t('sessions.title')}>
          <ul className={styles.list}>
            {sessions.map((entry) => {
              const device = describeDevice(entry.userAgent);
              const name =
                device === null ? t('sessions.unknownDevice') : t('sessions.device', { ...device });
              return (
                <li key={entry.id} className={styles.item}>
                  <div>
                    <b>
                      {name}
                      {entry.current && <Badge tone="live">{t('sessions.thisDevice')}</Badge>}
                    </b>
                    <small>
                      {t('sessions.since', {
                        date: date(entry.createdAt),
                        method: t(`sessions.methods.${entry.method}`),
                      })}
                    </small>
                    <small>{t('sessions.seen', { date: date(entry.lastSeenAt) })}</small>
                  </div>
                  {!entry.current && (
                    <TextButton
                      disabled={working}
                      aria-label={t('sessions.endLabel', { device: name })}
                      onClick={() => void endSession(entry.id)}
                    >
                      {t('sessions.end')}
                    </TextButton>
                  )}
                </li>
              );
            })}
          </ul>
          {errors.sessions !== undefined && (
            <p className={styles.error} role="alert">
              {errors.sessions}
            </p>
          )}
          <div className={styles.signOut}>
            <Button
              loading={busy === 'signOut'}
              disabled={working}
              onClick={() => void signOut('/v1/auth/sign-out')}
            >
              {auth('signOut')}
            </Button>
            <Button
              variant="line"
              disabled={working}
              onClick={() => setPending({ kind: 'everywhere' })}
            >
              {t('sessions.everywhere')}
            </Button>
          </div>
        </Card>
      )}

      <Dialog
        open={dialog !== null}
        onClose={() => setPending(null)}
        title={dialog?.title}
        lede={dialog?.text}
        closeLabel={common('close')}
        initialFocusRef={confirmRef}
        actions={
          // As in the prototype's dialogs: the action first, then the way out.
          <>
            <Button ref={confirmRef} onClick={() => void confirmRemoval()}>
              {dialog?.confirm}
            </Button>
            <TextButton onClick={() => setPending(null)}>{common('cancel')}</TextButton>
          </>
        }
      />
    </div>
  );
}
