'use client';

import { Badge, Button, Card, Dialog, TextField, useToast } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../auth/api';
import { pageUrl } from '../page/host';
import type { CreatorPlan } from '../page/model';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import {
  Facts,
  Head,
  History,
  Lede,
  None,
  ReasonField,
  useAdminError,
  useWhen,
  type AreaProps,
} from './common';
import {
  payoutControlPath,
  type AccountView,
  type ActionView,
  type LockResult,
  type LockRef,
  type PayoutControlView,
  type TargetState,
} from './model';
import { ControlFacts, HoldDialog, PayoutFacts, type HoldDecision } from './PayoutParts';

type PageRef = { type: 'page'; creatorId: string; id: string };

/** A change of a creator's plan (F-12), asked in a dialog with its reason. */
interface PlanChange {
  readonly creatorId: string;
  readonly name: string;
  readonly plan: CreatorPlan;
}

/** A page whose rejected payout account may give way to a new one (F-53, point 4). */
interface NewAccountChange {
  readonly creatorId: string;
  readonly name: string;
}

type SupportPayout = AccountView['creators'][number]['payout'];

/** The provider rejected an account of the page, and no new one is allowed yet. */
function mayAllowNewAccount(payout: SupportPayout): boolean {
  return [payout.account, payout.candidate].some(
    (row) => row !== null && row.state === 'rejected' && !row.newAccountAllowed,
  );
}

interface Decision {
  readonly kind: 'lock' | 'unlock';
  readonly target: { type: 'user'; id: string } | PageRef;
  /** The account's address or the page's name, shown in the dialog. */
  readonly name: string;
}

function targetQuery(target: LockRef): string {
  const query = new URLSearchParams({ type: target.type, id: target.id });
  if (target.type !== 'user') query.set('creatorId', target.creatorId);
  return `/v1/admin/targets?${query.toString()}`;
}

/**
 * Support (A-6): one account, read only. Each look is in the log with its
 * reason; locks of the account or its pages go to the person with a reason.
 */
export function SupportArea({ heading, userId, csrfToken, platform }: AreaProps) {
  const t = useTranslations('admin');
  const toast = useToast();
  const problem = useAdminError();
  const [account, setAccount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ account?: string; reason?: string }>({});
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<AccountView | null>(null);
  const [missing, setMissing] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [holding, setHolding] = useState<HoldDecision | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [planning, setPlanning] = useState<PlanChange | null>(null);
  const [allowing, setAllowing] = useState<NewAccountChange | null>(null);
  const [resetting, setResetting] = useState(false);

  async function look(event: FormEvent) {
    event.preventDefault();
    const next = {
      ...(account.trim() === '' ? { account: problem('account_missing') } : {}),
      ...(reason.trim() === '' ? { reason: problem('reason_missing') } : {}),
    };
    setErrors(next);
    if (next.account !== undefined || next.reason !== undefined) return;
    setBusy(true);
    const result = await callApi<AccountView>('/v1/admin/accounts/lookup', {
      method: 'POST',
      body: { account: account.trim(), reason },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) {
      setFound(result.data);
      setMissing(false);
    } else if (result.status === 404) {
      setFound(null);
      setMissing(true);
    } else if (result.code.startsWith('reason_')) {
      setErrors({ reason: problem(result.code) });
    } else {
      toast.show(problem(result.code));
    }
  }

  function withControl(creatorId: string, control: PayoutControlView) {
    setFound((current) =>
      current === null
        ? current
        : {
            ...current,
            creators: current.creators.map((creator) =>
              creator.creatorId === creatorId ? { ...creator, control } : creator,
            ),
          },
    );
  }

  /** A page's payout state after a decision: a lock or a hold changes whether transfers go out. */
  async function refreshControl(creatorId: string) {
    const result = await callApi<{ control: PayoutControlView }>(payoutControlPath(creatorId));
    if (result.ok) withControl(creatorId, result.data.control);
  }

  /** After a decision: the state and history of what changed, without a new look. */
  async function refresh(target: Decision['target']) {
    const result = await callApi<{ state: TargetState; history: ActionView[] }>(
      targetQuery(target),
    );
    if (!result.ok) return;
    const { state, history } = result.data;
    const affected =
      target.type === 'user'
        ? (found?.creators.map((creator) => creator.creatorId) ?? [])
        : [target.creatorId];
    for (const creatorId of affected) void refreshControl(creatorId);
    setFound((current) => {
      if (current === null) return current;
      if (target.type === 'user') return { ...current, lockedAt: state.lockedAt, history };
      return {
        ...current,
        creators: current.creators.map((creator) =>
          creator.creatorId === target.creatorId
            ? { ...creator, lockedAt: state.lockedAt }
            : creator,
        ),
      };
    });
  }

  return (
    <>
      <Head heading={heading} title={t('support.title')} />
      <Lede>{t('support.lede')}</Lede>
      <Card title={t('support.find')}>
        <form className={own.form} noValidate onSubmit={(event) => void look(event)}>
          <TextField
            label={t('support.account')}
            hint={t('support.accountHint')}
            error={errors.account}
            value={account}
            autoComplete="off"
            spellCheck={false}
            maxLength={254}
            required
            onChange={(event) => {
              setAccount(event.target.value);
              setErrors(({ reason: kept }) => (kept === undefined ? {} : { reason: kept }));
            }}
          />
          <ReasonField
            label={t('support.reason')}
            hint={t('support.reasonHint')}
            value={reason}
            error={errors.reason ?? null}
            onChange={(value) => {
              setReason(value);
              setErrors(({ account: kept }) => (kept === undefined ? {} : { account: kept }));
            }}
          />
          <div className={own.actions}>
            <Button type="submit" variant="black" disabled={busy}>
              {t('support.look')}
            </Button>
          </div>
        </form>
      </Card>
      {missing && (
        <div role="status">
          <Card title={t('support.account')}>
            <None title={t('support.notFound')} />
          </Card>
        </div>
      )}
      {found !== null && (
        <AccountCards
          account={found}
          own={found.id === userId}
          platform={platform}
          onDecide={setDecision}
          onHold={setHolding}
          onUnlockBirthDate={() => setUnlocking(true)}
          onResetFactors={() => setResetting(true)}
          onPlan={setPlanning}
          onNewAccount={setAllowing}
        />
      )}
      {allowing !== null && (
        <NewAccountDialog
          change={allowing}
          csrfToken={csrfToken}
          onClose={() => setAllowing(null)}
          onDone={(payout) => {
            const { creatorId } = allowing;
            setAllowing(null);
            toast.show(t('newAccount.doneToast'));
            setFound((current) =>
              current === null
                ? current
                : {
                    ...current,
                    creators: current.creators.map((creator) =>
                      creator.creatorId === creatorId ? { ...creator, payout } : creator,
                    ),
                  },
            );
          }}
        />
      )}
      {planning !== null && (
        <PlanDialog
          change={planning}
          csrfToken={csrfToken}
          onClose={() => setPlanning(null)}
          onDone={() => {
            const { creatorId, plan } = planning;
            setPlanning(null);
            toast.show(t('plan.doneToast', { plan }));
            setFound((current) =>
              current === null
                ? current
                : {
                    ...current,
                    creators: current.creators.map((creator) =>
                      creator.creatorId === creatorId ? { ...creator, plan } : creator,
                    ),
                  },
            );
          }}
        />
      )}
      {resetting && found !== null && (
        <FactorResetDialog
          account={found}
          csrfToken={csrfToken}
          onClose={() => setResetting(false)}
          onDone={() => {
            setResetting(false);
            toast.show(t('factorReset.doneToast'));
            setFound((current) =>
              current === null
                ? current
                : {
                    ...current,
                    factors: { passkeys: 0, totp: false, recoveryCodesLeft: 0 },
                  },
            );
          }}
        />
      )}
      {unlocking && found !== null && (
        <BirthDateDialog
          account={found}
          csrfToken={csrfToken}
          onClose={() => setUnlocking(false)}
          onDone={() => {
            setUnlocking(false);
            toast.show(t('birthDate.unlockedToast'));
            setFound((current) =>
              current === null
                ? current
                : { ...current, birthDate: { ...current.birthDate, unlocked: true } },
            );
          }}
        />
      )}
      {decision !== null && (
        <DecisionDialog
          decision={decision}
          csrfToken={csrfToken}
          onClose={() => setDecision(null)}
          onDone={(result) => {
            const notified = result.notified ? 'true' : 'false';
            toast.show(
              decision.kind === 'lock'
                ? t('report.lockedToast', { notified })
                : t('report.unlockedToast', { notified }),
            );
            setDecision(null);
            void refresh(decision.target);
          }}
        />
      )}
      {holding !== null && (
        <HoldDialog
          decision={holding}
          csrfToken={csrfToken}
          onClose={() => setHolding(null)}
          onDone={(result) => {
            setHolding(null);
            withControl(holding.creatorId, result.control);
          }}
          onFailed={() => {
            setHolding(null);
            void refreshControl(holding.creatorId);
          }}
        />
      )}
    </>
  );
}

function AccountCards({
  account,
  own: isOwn,
  platform,
  onDecide,
  onHold,
  onUnlockBirthDate,
  onResetFactors,
  onPlan,
  onNewAccount,
}: {
  account: AccountView;
  own: boolean;
  platform: AreaProps['platform'];
  onDecide: (decision: Decision) => void;
  onHold: (decision: HoldDecision) => void;
  onUnlockBirthDate: () => void;
  onResetFactors: () => void;
  onPlan: (change: PlanChange) => void;
  onNewAccount: (change: NewAccountChange) => void;
}) {
  const t = useTranslations('admin');
  const format = useFormatter();
  const birth = account.birthDate;
  const control = useTranslations('admin.payoutControl');
  const decide = useTranslations('admin.payoutDecision');
  const language = useTranslations('language');
  const when = useWhen();
  const user = { type: 'user', id: account.id } as const;
  return (
    <div className={studio.cols}>
      <Card
        title={account.email}
        action={
          account.lockedAt === null ? (
            <Button
              variant="line"
              size="small"
              disabled={isOwn}
              onClick={() => onDecide({ kind: 'lock', target: user, name: account.email })}
            >
              {t('support.lockAccount')}
            </Button>
          ) : (
            <Button
              variant="line"
              size="small"
              disabled={isOwn}
              onClick={() => onDecide({ kind: 'unlock', target: user, name: account.email })}
            >
              {t('support.unlockAccount')}
            </Button>
          )
        }
      >
        <Facts
          rows={[
            [
              t('support.id'),
              <span key="id" className={own.code}>
                {account.id}
              </span>,
            ],
            [t('support.email'), account.email],
            [
              t('support.language'),
              account.locale === 'de-CH' || account.locale === 'en'
                ? language(account.locale)
                : account.locale,
            ],
            [t('support.since'), when(account.createdAt)],
            [
              t('support.role'),
              account.platformRole === null
                ? t('support.noRole')
                : t(`role.${account.platformRole}`),
            ],
            [
              t('support.factors'),
              <span key="factors" className={own.inline}>
                {t('support.factorList', {
                  passkeys: account.factors.passkeys,
                  totp: account.factors.totp ? 'true' : 'false',
                })}
                {(account.factors.passkeys > 0 || account.factors.totp) && (
                  <Badge>
                    {t('factorReset.codesLeft', { left: account.factors.recoveryCodesLeft })}
                  </Badge>
                )}
                {(account.factors.passkeys > 0 || account.factors.totp) && !isOwn && (
                  <Button variant="line" size="small" onClick={onResetFactors}>
                    {t('factorReset.open')}
                  </Button>
                )}
              </span>,
            ],
            [
              t('support.providers'),
              account.providers.length === 0
                ? t('support.noProviders')
                : account.providers
                    .map((provider) => (provider === 'apple' ? 'Apple' : 'Google'))
                    .join(', '),
            ],
            [
              t('birthDate.label'),
              <span key="birth" className={own.inline}>
                {birth.date === null
                  ? t('birthDate.none')
                  : format.dateTime(new Date(`${birth.date}T00:00:00Z`), {
                      dateStyle: 'long',
                      timeZone: 'UTC',
                    })}
                {birth.unlocked ? (
                  <Badge tone="warn">{t('birthDate.unlocked')}</Badge>
                ) : (
                  birth.fixed && <Badge>{t('birthDate.fixed')}</Badge>
                )}
                {birth.fixed && !birth.unlocked && !isOwn && (
                  <Button variant="line" size="small" onClick={onUnlockBirthDate}>
                    {t('birthDate.unlock')}
                  </Button>
                )}
              </span>,
            ],
            [
              t('support.lockState'),
              account.lockedAt === null ? (
                t('support.notLocked')
              ) : (
                <span key="lock" className={own.inline}>
                  {t('support.lockedSince', { date: when(account.lockedAt) })}
                  <Badge tone="warn">{t('status.locked')}</Badge>
                </span>
              ),
            ],
            ...(account.deletedAt === null
              ? []
              : [
                  [
                    t('support.deletion'),
                    <span key="deleted" className={own.inline}>
                      {t('support.deletedOn', { date: when(account.deletedAt) })}
                      <Badge tone="off">{t('support.deleted')}</Badge>
                    </span>,
                  ] as const,
                ]),
          ]}
        />
        {isOwn && <p className={`${own.quiet} ${own.after}`}>{t('support.own')}</p>}
      </Card>
      <div className={own.stack}>
        <Card title={t('support.pages')}>
          {account.creators.length === 0 ? (
            <p className={own.quiet}>{t('support.noPages')}</p>
          ) : (
            <ul className={own.files}>
              {account.creators.map((creator) => {
                const page: PageRef = {
                  type: 'page',
                  creatorId: creator.creatorId,
                  id: creator.creatorId,
                };
                const name = creator.pageName ?? creator.slug;
                return (
                  <li key={creator.creatorId}>
                    <b>
                      <a
                        className={studio.link}
                        href={pageUrl(creator.slug, platform)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {name}
                      </a>
                      <Badge tone={creator.publishedAt === null ? 'draft' : 'live'}>
                        {creator.publishedAt === null ? t('support.draft') : t('support.live')}
                      </Badge>
                      {creator.lockedAt !== null && <Badge tone="warn">{t('status.locked')}</Badge>}
                      {creator.plan === 'pro' && <Badge>{t('plan.pro')}</Badge>}
                    </b>
                    <small>
                      {creator.lockedAt === null
                        ? creator.slug
                        : t('support.lockedSince', { date: when(creator.lockedAt) })}
                    </small>
                    <PayoutFacts payout={creator.payout} />
                    <div className={`${own.actions} ${own.pageActions}`}>
                      <Button
                        variant="line"
                        size="small"
                        onClick={() =>
                          onDecide({
                            kind: creator.lockedAt === null ? 'lock' : 'unlock',
                            target: page,
                            name,
                          })
                        }
                      >
                        {creator.lockedAt === null
                          ? t('support.lockPage')
                          : t('support.unlockPage')}
                      </Button>
                      <Button
                        variant="line"
                        size="small"
                        onClick={() =>
                          onPlan({
                            creatorId: creator.creatorId,
                            name,
                            plan: creator.plan === 'pro' ? 'standard' : 'pro',
                          })
                        }
                      >
                        {creator.plan === 'pro' ? t('plan.toStandard') : t('plan.toPro')}
                      </Button>
                      {mayAllowNewAccount(creator.payout) && (
                        <Button
                          variant="line"
                          size="small"
                          onClick={() => onNewAccount({ creatorId: creator.creatorId, name })}
                        >
                          {t('newAccount.action')}
                        </Button>
                      )}
                    </div>
                    <div className={own.payoutBlock}>
                      <h3 className={own.subhead}>{control('title')}</h3>
                      <ControlFacts control={creator.control} />
                      <div className={`${own.actions} ${own.after}`}>
                        <Button
                          variant="line"
                          size="small"
                          onClick={() =>
                            onHold({
                              kind: creator.control.hold === null ? 'hold' : 'release_hold',
                              creatorId: creator.creatorId,
                              name,
                            })
                          }
                        >
                          {creator.control.hold === null ? decide('hold') : decide('release')}
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title={t('support.history')}>
          <History actions={account.history} empty={t('support.noHistory')} />
        </Card>
      </div>
    </div>
  );
}

/** Lock or unlock an account or a page, with the reason the person gets (A-4). */
function DecisionDialog({
  decision,
  csrfToken,
  onClose,
  onDone,
}: {
  decision: Decision;
  csrfToken: string;
  onClose: () => void;
  onDone: (result: LockResult) => void;
}) {
  const t = useTranslations('admin.decision');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = decision.target.type === 'user' ? 'User' : 'Page';
  const key = `${decision.kind}${what}` as const;

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<LockResult>(
      decision.kind === 'lock' ? '/v1/admin/locks' : '/v1/admin/unlocks',
      { method: 'POST', body: { target: decision.target, reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone(result.data);
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(key)}
      lede={t(`${key}Lede`)}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {decision.kind === 'lock' ? t('confirmLock') : t('confirmUnlock')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{decision.name}</p>
      <ReasonField
        label={t('reason')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}

/**
 * Removes every second factor of a person who lost them and their recovery
 * codes (F-34), after support checked who they are; the reason goes to the log.
 */
function FactorResetDialog({
  account,
  csrfToken,
  onClose,
  onDone,
}: {
  account: AccountView;
  csrfToken: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('admin.factorReset');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<{ reset: true }>(
      `/v1/admin/accounts/${account.id}/second-factor/reset`,
      { method: 'POST', body: { reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone();
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialogTitle')}
      lede={t('dialogLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{account.email}</p>
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}

/** Sets the plan of a page (F-12), with the reason for the log. */
function PlanDialog({
  change,
  csrfToken,
  onClose,
  onDone,
}: {
  change: PlanChange;
  csrfToken: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('admin.plan');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toPro = change.plan === 'pro';

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<{ plan: CreatorPlan; changed: boolean }>(
      `/v1/admin/creators/${change.creatorId}/plan`,
      { method: 'PUT', body: { plan: change.plan, reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone();
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={toPro ? t('toProTitle') : t('toStandardTitle')}
      lede={toPro ? t('toProLede') : t('toStandardLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {toPro ? t('toPro') : t('toStandard')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{change.name}</p>
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}

/**
 * Allows a new payout account after the provider rejected one (F-53,
 * point 4), with the reason for the log. The rejected account stays.
 */
function NewAccountDialog({
  change,
  csrfToken,
  onClose,
  onDone,
}: {
  change: NewAccountChange;
  csrfToken: string;
  onClose: () => void;
  onDone: (payout: SupportPayout) => void;
}) {
  const t = useTranslations('admin.newAccount');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<{ payout: SupportPayout }>(
      `/v1/admin/payouts/${change.creatorId}/new-account`,
      { method: 'POST', body: { reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone(result.data.payout);
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title')}
      lede={t('lede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{change.name}</p>
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}

/** Allows one more change of a fixed birth date (F-37), with the reason for the log. */
function BirthDateDialog({
  account,
  csrfToken,
  onClose,
  onDone,
}: {
  account: AccountView;
  csrfToken: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('admin.birthDate');
  const common = useTranslations('common');
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<{ unlocked: true }>(
      `/v1/admin/accounts/${account.id}/birth-date/unlock`,
      { method: 'POST', body: { reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) onDone();
    else setError(problem(result.code));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialogTitle')}
      lede={t('dialogLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button variant="black" disabled={busy} onClick={() => void confirm()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{account.email}</p>
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}
