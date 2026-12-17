'use client';

import { Button, ButtonLink, Dialog, Icon, IconButton, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode } from 'react';
import { securityPathFrom } from '../../auth/return-path';
import { stepPath } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { closureMessageState, type ClosureView } from './closure';
import {
  actionOf,
  openTaskCount,
  openTasks,
  progressShare,
  readyToLaunch,
  taskCopy,
  type StudioNext,
  type TaskAction,
} from './launch';
import { ConvertedNote, useConverted } from '../studio/Income';
import { MY_AREA_PATH, type ChecklistItemView, type LaunchView } from './model';
import styles from './LaunchRail.module.css';

/**
 * The rail beside the page in «Mein Bereich» (PRD MB-5 to MB-9), as in the
 * template's renderRail(): the checklist until the page is live, the
 * overview afterwards. On small screens it sits above the page and folds.
 */
export function LaunchRail({
  launch,
  host,
  open,
  onToggle,
  onTask,
  onPublish,
  onUnpublish,
  onWithdraw,
  onCopy,
  unpublishing,
  next = null,
  onNext,
  savedAt = null,
}: {
  launch: LaunchView;
  host: string;
  /** Unfolded on small screens. */
  open: boolean;
  onToggle: () => void;
  onTask: (action: TaskAction) => void;
  /** Opens the dialog «Seite veröffentlichen?». */
  onPublish: () => void;
  /** Takes the page offline, or lets it run out while fans pay (section 20a). */
  onUnpublish: () => void;
  /** Opens «Seite online lassen?» while the page runs out. */
  onWithdraw: () => void;
  onCopy: () => void;
  unpublishing: boolean;
  /** What the studio adds to «Als Nächstes» (F-91); null until it is read. */
  next?: StudioNext | null;
  /** Opens the studio where a row of «Als Nächstes» leads. */
  onNext?: (target: NextTarget) => void;
  /** When the last change of this visit was saved («Zuletzt gespeichert»). */
  savedAt?: Date | null;
}) {
  const t = useTranslations('page.launch');
  const format = useFormatter();
  const converted = useConverted();
  const bodyId = useId();
  const live = launch.status === 'live';
  const countable = launch.items.filter((item) => !item.later);
  const ready = readyToLaunch(launch);

  // Items done since the last answer get a short pop of their tick
  // (template: lastDone); the first view shows them as they are.
  const doneIds = countable.filter((item) => item.done).map((item) => item.id);
  const doneKey = doneIds.join(',');
  const [seen, setSeen] = useState({ key: doneKey, ids: doneIds, fresh: [] as string[] });
  if (seen.key !== doneKey) {
    setSeen({ key: doneKey, ids: doneIds, fresh: doneIds.filter((id) => !seen.ids.includes(id)) });
  }
  const fresh = new Set(seen.fresh);

  const top = (first: string, second: string) => (
    <div className={styles.top}>
      <h2 className={styles.title}>
        {first}
        <br />
        <em>{second}</em>
      </h2>
      <IconButton
        icon="chev"
        label={t('toggle')}
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      />
    </div>
  );

  if (live && launch.closure !== null) {
    return (
      <ClosingRail
        closure={launch.closure}
        top={top}
        open={open}
        bodyId={bodyId}
        onWithdraw={onWithdraw}
      />
    );
  }

  if (live) {
    const pending = openTasks(launch);
    const { figures } = launch;
    const extra = next !== null && onNext !== undefined ? next : null;
    const rows = pending.length + (extra === null ? 0 : nextRows(extra));
    return (
      <aside className={styles.rail} data-open={open} data-live aria-label={t('liveLabel')}>
        {top(t('liveTitle'), t('liveTitleSecond'))}
        <div className={styles.body} id={bodyId}>
          <div className={styles.share}>
            <span>{host}</span>
            <Button size="small" icon="copy" onClick={onCopy}>
              {t('copy')}
            </Button>
          </div>
          {/* The month so far (MB-9; section 23), in the main currency. */}
          <div className={styles.card}>
            <dl className={styles.figures}>
              <div>
                <dt>{t('revenue')}</dt>
                <dd>
                  {figures === null ? (
                    <NoFigure label={t('noFigure')} />
                  ) : (
                    converted(figures.revenueMonth)
                  )}
                </dd>
              </div>
              <div>
                <dt>{t('newMembers')}</dt>
                <dd>
                  {figures === null ? (
                    <NoFigure label={t('noFigure')} />
                  ) : (
                    format.number(figures.newMembers)
                  )}
                </dd>
              </div>
              <div>
                <dt>{t('openTasks')}</dt>
                <dd>{openTaskCount(launch, extra)}</dd>
              </div>
            </dl>
            {figures !== null && (
              <ConvertedNote sums={[figures.revenueMonth]} main={figures.revenueMonth.currency} />
            )}
          </div>
          <section className={styles.card} aria-labelledby={`${bodyId}-next`}>
            <h3 className={styles.nextTitle} id={`${bodyId}-next`}>
              {t('next')}
            </h3>
            {rows > 0 ? (
              <ul className={`${styles.tasks} ${styles.pending}`}>
                {extra !== null && onNext !== undefined && (
                  <NextRows next={extra} onNext={onNext} />
                )}
                {pending.map((item) => (
                  <Task
                    key={item.id}
                    item={item}
                    launch={launch}
                    host={host}
                    fresh={fresh.has(item.id)}
                    onTask={onTask}
                  />
                ))}
              </ul>
            ) : (
              <p className={styles.quiet}>{t('allDone')}</p>
            )}
          </section>
          <div className={styles.liveFoot}>
            {savedAt !== null && <SavedAt at={savedAt} />}
            <TextButton onClick={onUnpublish} disabled={unpublishing}>
              {t('unpublish')}
            </TextButton>
          </div>
        </div>
      </aside>
    );
  }

  const done = countable.filter((item) => item.done).length;
  const progress = t('progress', { done, total: countable.length });
  const missing = launch.items.filter((item) => launch.missing.includes(item.id));
  return (
    <aside className={styles.rail} data-open={open} aria-label={t('label')}>
      {top(t('title'), t('titleSecond'))}
      <p className={styles.progress}>
        <span>{progress}</span>
        <span>{ready ? t('ready') : t('missingCount', { count: launch.missing.length })}</span>
      </p>
      <div className={styles.meter} role="img" aria-label={progress}>
        <i style={{ transform: `scaleX(${progressShare(launch)})` }} />
      </div>
      <div className={styles.body} id={bodyId}>
        <ul className={styles.tasks}>
          {launch.items.map((item) => (
            <Task
              key={item.id}
              item={item}
              launch={launch}
              host={host}
              fresh={fresh.has(item.id)}
              onTask={onTask}
            />
          ))}
        </ul>
        <div className={styles.launch}>
          <Button variant={ready ? 'black' : 'line'} wide disabled={!ready} onClick={onPublish}>
            {t('publish')}
          </Button>
          <p>
            {ready
              ? t('readyText')
              : t('missingText', {
                  items: missing.map((item) => taskText(item, launch, t)).join(', '),
                })}
          </p>
        </div>
      </div>
    </aside>
  );
}

/**
 * The rail while the page runs out (section 20a): who still sees it, when
 * it goes offline at the latest, where the message to the members is, and
 * the way back.
 */
function ClosingRail({
  closure,
  top,
  open,
  bodyId,
  onWithdraw,
}: {
  closure: ClosureView;
  top: (first: string, second: string) => ReactNode;
  open: boolean;
  bodyId: string;
  onWithdraw: () => void;
}) {
  const t = useTranslations('page.closure');
  const format = useFormatter();
  // «Now» for the message's state, taken again whenever the closure changes.
  const key = `${closure.id}:${closure.sendAt}:${closure.sentAt ?? ''}`;
  const [clock, setClock] = useState(() => ({ key, now: new Date() }));
  if (clock.key !== key) setClock({ key, now: new Date() });
  const state = closureMessageState(closure, clock.now);
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'long', timeStyle: 'short' });
  const kind = closure.message.kind;
  return (
    <aside className={styles.rail} data-open={open} aria-label={t('railLabel')}>
      {top(t('railTitle'), t('railTitleSecond'))}
      <div className={styles.body} id={bodyId}>
        <p className={styles.note}>{t('railText')}</p>
        <dl className={styles.figures}>
          <div>
            <dt>{t('running')}</dt>
            <dd>{closure.runningMembers}</dd>
          </div>
          <div>
            <dt>{t('offlineBy')}</dt>
            <dd>
              {closure.lastEnd === null
                ? t('offlineSoon')
                : format.dateTime(new Date(closure.lastEnd), { dateStyle: 'medium' })}
            </dd>
          </div>
        </dl>
        <p className={styles.quiet}>
          {state === 'planned'
            ? t('messagePlanned', { kind, date: when(closure.sendAt) })
            : state === 'sent' && closure.sentAt !== null
              ? t('messageSent', { kind, date: when(closure.sentAt) })
              : t('messageSending', { kind })}
        </p>
        <p className={styles.quiet}>
          <TextButton onClick={onWithdraw}>{t('withdraw')}</TextButton>
        </p>
      </div>
    </aside>
  );
}

/** «–» where a figure comes later, with words for screen readers. */
function NoFigure({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

type Translate = ReturnType<typeof useTranslations<'page.launch'>>;

function guardianValues(launch: LaunchView, date: (iso: string) => string) {
  const guardian = launch.guardian;
  return {
    name: guardian?.name ?? '',
    email: guardian?.email ?? '',
    date: guardian?.revokedAt == null ? '' : date(guardian.revokedAt),
  };
}

/** The texts of an item of the checklist as the rail shows them; the studio's start lists them too. */
export function useTaskTexts(
  launch: LaunchView,
  host: string,
): (item: ChecklistItemView) => { text: string; sub: string | null } {
  const t = useTranslations('page.launch');
  const format = useFormatter();
  const values = guardianValues(launch, (iso) =>
    format.dateTime(new Date(iso), { dateStyle: 'long' }),
  );
  return (item) => {
    const copy = taskCopy(item, launch);
    return {
      text: t(`tasks.${copy.text}`, values),
      sub:
        copy.sub === null ? null : copy.sub === 'address' ? host : t(`tasks.${copy.sub}`, values),
    };
  };
}

function taskText(item: ChecklistItemView, launch: LaunchView, t: Translate): string {
  return t(
    `tasks.${taskCopy(item, launch).text}`,
    guardianValues(launch, () => ''),
  );
}

/** Where a row of «Als Nächstes» leads in the studio. */
export type NextTarget =
  | { readonly kind: 'recoveries' }
  | { readonly kind: 'inbox' }
  | { readonly kind: 'post'; readonly postId: string };

function nextRows(next: StudioNext): number {
  return (next.recoveries > 0 ? 1 : 0) + (next.inbox > 0 ? 1 : 0) + (next.scheduled ? 1 : 0);
}

/** The studio's rows of «Als Nächstes»: failed payments, paid messages, the next post. */
function NextRows({ next, onNext }: { next: StudioNext; onNext: (target: NextTarget) => void }) {
  const t = useTranslations('page.launch');
  const row = (key: string, text: string, target: NextTarget) => (
    <li key={key}>
      <button
        type="button"
        className={styles.task}
        data-done="false"
        data-next={key}
        onClick={() => onNext(target)}
      >
        <span className={styles.mark} aria-hidden="true" />
        <b>{text}</b>
        <Icon name="right" className={styles.go} />
      </button>
    </li>
  );
  return (
    <>
      {next.recoveries > 0 &&
        row('recoveries', t('nextRecoveries', { count: next.recoveries }), {
          kind: 'recoveries',
        })}
      {next.inbox > 0 && row('inbox', t('nextInbox', { count: next.inbox }), { kind: 'inbox' })}
      {next.scheduled !== null &&
        row('scheduled', t('nextScheduled', { title: next.scheduled.title }), {
          kind: 'post',
          postId: next.scheduled.postId,
        })}
    </>
  );
}

/** «Zuletzt gespeichert: heute, 10:19». */
function SavedAt({ at }: { at: Date }) {
  const t = useTranslations('page.launch');
  const format = useFormatter();
  const time = format.dateTime(at, { hour: '2-digit', minute: '2-digit' });
  const today = new Date().toDateString() === at.toDateString();
  return (
    <p className={styles.saved}>
      {t('savedAt', {
        when: today
          ? t('savedToday', { time })
          : format.dateTime(at, { dateStyle: 'medium', timeStyle: 'short' }),
      })}
    </p>
  );
}

function Task({
  item,
  launch,
  host,
  fresh,
  onTask,
}: {
  item: ChecklistItemView;
  launch: LaunchView;
  host: string;
  /** Done since the last answer. */
  fresh: boolean;
  onTask: (action: TaskAction) => void;
}) {
  const t = useTranslations('page.launch');
  const format = useFormatter();
  const values = guardianValues(launch, (iso) =>
    format.dateTime(new Date(iso), { dateStyle: 'long' }),
  );
  const copy = taskCopy(item, launch);
  const sub =
    copy.sub === null ? null : copy.sub === 'address' ? host : t(`tasks.${copy.sub}`, values);
  const action = actionOf(item);
  const inner: ReactNode = (
    <>
      <span className={styles.mark} aria-hidden="true">
        {item.done && <Icon name="tick" />}
      </span>
      <b>
        <span className="sr-only">
          {item.done ? t('isDone') : item.later ? t('isLater') : t('isOpen')}
        </span>
        {t(`tasks.${copy.text}`, values)}
        {item.required && !item.done && <span className={styles.must}>{t('required')}</span>}
        {/* Screen readers hear it first, as the item's state. */}
        {item.later && (
          <span className={styles.soon} aria-hidden="true">
            {t('later')}
          </span>
        )}
      </b>
      {sub !== null && <small>{sub}</small>}
    </>
  );
  return (
    <li>
      {action === null ? (
        <div
          className={fresh ? `${styles.task} ${styles.just}` : styles.task}
          data-done={item.done}
          data-later={item.later}
        >
          {inner}
        </div>
      ) : (
        <button
          type="button"
          className={styles.task}
          data-done="false"
          data-task={item.id}
          onClick={() => onTask(action)}
        >
          {inner}
          <Icon name="right" className={styles.go} />
        </button>
      )}
    </li>
  );
}

/** «Seite veröffentlichen?»: what goes live, then publishing (MB-9). */
export function PublishDialog({
  launch,
  host,
  secondFactor,
  onPublish,
  onClosed,
}: {
  launch: LaunchView;
  host: string;
  /** Publishing needs a passkey or an authenticator app (F-07). */
  secondFactor: boolean;
  /** Null once published, else the API's code. */
  onPublish: () => Promise<string | null>;
  onClosed: () => void;
}) {
  const t = useTranslations('page.publish');
  const l = useTranslations('page.launch');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [needsFactor, setNeedsFactor] = useState(!secondFactor);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const setUp = useRef<HTMLAnchorElement>(null);
  const { offer } = launch;

  const parts = [l('posts', { count: offer.livePosts })];
  if (offer.tiers > 0) parts.push(l('tiers', { count: offer.tiers }));
  if (offer.products > 0) parts.push(l('products', { count: offer.products }));
  if (offer.tips) parts.push(l('tips'));

  function publish() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    void onPublish().then((code) => {
      setBusy(false);
      if (code === null) setOpen(false);
      else if (code === 'second_factor_setup_required' || code === 'second_factor_required') {
        setNeedsFactor(true);
      } else setProblem(code);
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('title')}
      lede={t.rich('lede', { address: host, b: (text) => <b>{text}</b> })}
      closeLabel={common('close')}
      initialFocusRef={needsFactor ? setUp : confirm}
      actions={
        <>
          {needsFactor ? (
            <ButtonLink ref={setUp} href={securityPathFrom(MY_AREA_PATH)}>
              {l('secondFactorAction')}
            </ButtonLink>
          ) : (
            <Button ref={confirm} loading={busy} onClick={publish}>
              {t('confirm')}
            </Button>
          )}
          <TextButton onClick={() => setOpen(false)}>{t('later')}</TextButton>
        </>
      }
    >
      <ul className={styles.plain}>
        <li>
          <Icon name="tick" />
          <span>{l('goesLive', { parts: parts.join(', ') })}</span>
        </li>
        {offer.draftPosts > 0 && (
          <li>
            <Icon name="lock" />
            <span>{l('drafts', { count: offer.draftPosts })}</span>
          </li>
        )}
        <li>
          <Icon name="tick" />
          <span>{t('offlineAnytime')}</span>
        </li>
      </ul>
      {needsFactor && <p className={styles.note}>{l('secondFactor')}</p>}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {/* Something went missing meanwhile: the checklist is up to date again. */}
          {problem === 'launch_blocked'
            ? l('missingText', {
                items: launch.items
                  .filter((item) => launch.missing.includes(item.id))
                  .map((item) => taskText(item, launch, l))
                  .join(', '),
              })
            : general(problem)}
        </p>
      )}
    </Dialog>
  );
}

/**
 * The step «Zustimmung von …» (MB-6, F-09): only the person can give it,
 * through the link they got. After a withdrawal, or when no request went
 * out, the creator names the person again in the onboarding's step.
 */
export function ConsentDialog({ launch, onClosed }: { launch: LaunchView; onClosed: () => void }) {
  const t = useTranslations('page.launch.consentDialog');
  const common = useTranslations('common');
  const format = useFormatter();
  const [open, setOpen] = useState(true);
  const later = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLAnchorElement>(null);
  const guardian = launch.guardian;
  const values = guardianValues(launch, (iso) =>
    format.dateTime(new Date(iso), { dateStyle: 'long' }),
  );
  const ask = guardian === null || guardian.status === 'revoked';
  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={guardian === null ? t('titleNobody') : t('title', values)}
      lede={
        guardian === null
          ? t('nobody')
          : guardian.status === 'revoked'
            ? t('revoked', values)
            : t('lede', values)
      }
      closeLabel={common('close')}
      initialFocusRef={ask ? again : later}
      actions={
        <>
          {ask && (
            <ButtonLink ref={again} href={stepPath('consent')}>
              {t('again')}
            </ButtonLink>
          )}
          <TextButton ref={later} onClick={() => setOpen(false)}>
            {t('later')}
          </TextButton>
        </>
      }
    />
  );
}
