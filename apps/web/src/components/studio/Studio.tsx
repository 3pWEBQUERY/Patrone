'use client';

import {
  cityTooLong,
  formatMoney,
  MEMBER_NOTE_MAX_LENGTH,
  memberNoteTooLong,
  currencyOfCountry,
  money,
  normalizeMemberNote,
  PAGE_CITY_MAX_LENGTH,
  PAGE_COLORS,
  PLATFORM_TIME_ZONE,
  STUDIO_FEATURES,
  TIP_SETS,
  tipSetAmounts,
  PAYOUT_INTERVALS,
  singleLine,
  type Area,
  type PayoutInterval,
  type StudioArea,
  type TipSetId,
} from '@aera/domain';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  ChipGroup,
  Dialog,
  Icon,
  Spinner,
  SwitchList,
  SwitchRow,
  TextAreaField,
  TextButton,
  TextField,
  useToast,
  type IconName,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { callApi } from '../../auth/api';
import { securityPathFrom } from '../../auth/return-path';
import { inboxTask } from '../inbox/model';
import { StudioInbox, useLiveInboxTask } from '../inbox/StudioInbox';
import { useNow } from '../inbox/useNow';
import { StudioAlerts } from '../stream/StudioAlerts';
import { DATA_PATH, LIBRARY_PATH } from '../library/model';
import { NOTIFICATIONS_PATH } from '../notifications/model';
import { tipAmountsText } from '../onboarding/model';
import { useGeneralError } from '../onboarding/steps/common';
import { actionOf, openTasks, type TaskAction } from '../page/launch';
import { useTaskTexts } from '../page/LaunchRail';
import {
  mediaSource,
  MY_AREA_PATH,
  pageHost,
  type CollectionEditView,
  type PageEditorView,
  type PostEditView,
  type ProductEditView,
  type TierEditView,
} from '../page/model';
import { fileSizeText, mainMonthPrice, priceText, totalBytes } from '../page/offers';
import {
  accountNote,
  calendarDay,
  hasDashboard,
  mainWaitOf,
  payoutStep,
  type PayoutLinkView,
  type PayoutsView,
  type PayoutStatus,
} from '../page/payouts';
import { useAccessText, useDay } from '../page/PostCards';
import { accessLabel } from '../page/posts';
import {
  channelText,
  checkDiscount,
  discountFormOf,
  featureState,
  greetingOf,
  membersQuery,
  notePreview,
  shownArea,
  STUDIO_ICONS,
  studioPath,
  withMorePeople,
  type DiscountForm,
  type MembershipSettingsView,
  type MemberPageView,
  type MemberStatus,
  type MemberView,
  plannedWeek,
  POST_SEARCH_MAX,
  postPictureOf,
  postsQuery,
  postStateAt,
  type PostFilterKind,
  type StudioPostsView,
  type StudioView,
} from './model';
import {
  BalanceKpi,
  ConvertedNote,
  PaymentsCard,
  RecentPayments,
  StatementsCard,
  useConverted,
  useIncome,
} from './Income';
import { changePercent, type IncomeFilter } from './income';
import { InsightsArea, MrrCard } from './Insights';
import { ExportLink, Head, Kpi, NO_FIGURE, None, ReadTable } from './parts';
import styles from './Studio.module.css';

/** Typing in the member search rests this long before the list is asked again. */
const SEARCH_DELAY_MS = 250;

/** The latest value of something that changes with every render, for effects that should not. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** What the studio can open in «Mein Bereich»: the same dialogs as on the page. */
export type StudioDialog =
  | { kind: 'tier' | 'product'; id: string | null }
  | { kind: 'post'; post: PostEditView | null }
  | { kind: 'collections' }
  | { kind: 'look' };

/** A change on the card «Entdecken» (F-29). */
export interface DiscoveryChange {
  readonly discoverable?: boolean;
  readonly city?: string;
}

export interface StudioProps {
  view: PageEditorView;
  /** The area asked for; the studio shows the start while the navigation lacks it. */
  area: StudioArea;
  csrfToken: string;
  /** A passkey or an authenticator app confirmed this session: exports need it (PRD 12). */
  secondFactor: boolean;
  /** Goes to an area; `replace` when the address only corrects the one asked for. */
  onArea: (area: StudioArea, replace?: boolean) => void;
  onOpen: (dialog: StudioDialog) => void;
  /** An open task of the checklist: done on the page. */
  onTask: (action: TaskAction) => void;
  onTipSet: (id: TipSetId) => void;
  /** Sets the main currency; true once saved. */
  onMainCurrency: (code: string) => Promise<boolean>;
  onColor: (hex: string) => void;
  /** The card «Entdecken»: listed in the feed and the place on the card; true when saved. */
  onDiscovery: (change: DiscoveryChange) => Promise<boolean>;
  /** «Erstellt mit Aera» on the Pro plan (F-12); true when saved. */
  onMadeWith: (shown: boolean) => Promise<boolean>;
  onCopy: () => void;
  /** Back to the page in edit mode. */
  onPage: () => void;
  /** A function was switched: the page's sections follow it. */
  onAreasChanged: () => void;
  /** Counts the syncs with the payment provider: the income area reloads after each. */
  payoutsSynced: number;
}

/**
 * The studio (PRD SN-1 to SN-3, ST-2, ST-4, ST-6; template «Mein Bereich»,
 * studio): only what is switched on shows. Figures come from the API; money
 * comes with the payments, so until then the studio shows no amount.
 */
export function Studio(props: StudioProps) {
  const { view, area, onArea } = props;
  const t = useTranslations('studio');
  const general = useGeneralError();
  const [studio, setStudio] = useState<StudioView | null>(null);
  const [failed, setFailed] = useState(false);
  const { creatorId } = view;
  const [attempt, setAttempt] = useState(0);

  // The figures follow every change of the offers, posts and sections.
  useEffect(() => {
    let current = true;
    void callApi<StudioView>(`/v1/creators/${creatorId}/studio`).then((result) => {
      if (!current) return;
      if (result.ok) {
        setStudio(result.data);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [creatorId, attempt, view.tiers, view.products, view.posts, view.sections, view.collections]);

  const shown = studio === null ? area : shownArea(area, studio.nav);
  useEffect(() => {
    if (shown !== area) onArea(shown, true);
  }, [shown, area, onArea]);

  // A new area: its title takes the focus, as in the template.
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus({ preventScroll: true });
  }, [shown]);

  if (studio === null) {
    return (
      <div className={styles.studio}>
        <div className={styles.panel} />
        <div className={styles.main}>
          {failed ? (
            <p className={styles.none} role="alert">
              <b>{t('loadFailed')}</b>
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
            <Spinner label={t('nav.label')} />
          )}
        </div>
      </div>
    );
  }

  const panel = {
    heading,
    studio,
    setStudio,
    general,
    ...props,
  };

  return (
    <div className={styles.studio}>
      <Navigation
        studio={studio}
        area={shown}
        onArea={onArea}
        name={view.name}
        host={pageHost(view.address, view.settings.domain)}
      />
      <div className={styles.main}>
        {shown === 'start' && <StartArea {...panel} />}
        {shown === 'content' && <ContentArea {...panel} />}
        {shown === 'offers' && <OffersArea {...panel} />}
        {shown === 'community' && <CommunityArea {...panel} />}
        {shown === 'live' && <LiveArea {...panel} />}
        {shown === 'members' && <MembersArea {...panel} />}
        {shown === 'income' && <IncomeArea {...panel} />}
        {shown === 'insights' && (
          <InsightsArea
            heading={heading}
            creatorId={creatorId}
            csrfToken={props.csrfToken}
            address={view.address}
            domain={view.settings.domain}
            main={view.currency}
            hasPayments={studio.recentPayments.length > 0}
          />
        )}
        {shown === 'settings' && <SettingsArea {...panel} />}
      </div>
    </div>
  );
}

interface PanelProps extends StudioProps {
  heading: RefObject<HTMLHeadingElement | null>;
  studio: StudioView;
  setStudio: (studio: StudioView) => void;
  general: (code: string) => string;
}

// ── Navigation (SN-1) ────────────────────────────────────────────────────

/** A plain click goes there in place; with a modifier the browser opens a new tab. */
function inPlace(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
}

function Navigation({
  studio,
  area,
  onArea,
  name,
  host,
}: {
  studio: StudioView;
  area: StudioArea;
  onArea: (area: StudioArea) => void;
  /** The page's name and address at the head of the side panel. */
  name: string;
  host: string;
}) {
  const t = useTranslations('studio.nav');
  const common = useTranslations('common');
  const [more, setMore] = useState(false);
  const rest = studio.nav.filter((entry) => !studio.dock.includes(entry));
  const go = (entry: StudioArea) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!inPlace(event)) return;
    event.preventDefault();
    onArea(entry);
  };
  const link = (entry: StudioArea) => (
    <a
      key={entry}
      href={studioPath(entry)}
      aria-current={entry === area ? 'page' : undefined}
      onClick={go(entry)}
    >
      <Icon name={STUDIO_ICONS[entry]} />
      {t(entry)}
    </a>
  );
  return (
    <>
      <aside className={styles.panel} aria-label={t('panel')}>
        <p className={styles.page}>
          <b>{name}</b>
          <span>{host}</span>
        </p>
        <nav className={styles.side} aria-label={t('label')}>
          {studio.nav.map(link)}
        </nav>
      </aside>
      {/* Phone: the four most used areas, then «Mehr». */}
      <nav className={styles.dock} aria-label={t('label')}>
        {studio.dock.map(link)}
        <button
          type="button"
          aria-current={studio.dock.includes(area) ? undefined : 'page'}
          aria-haspopup="dialog"
          onClick={() => setMore(true)}
        >
          <Icon name="more" />
          {t('more')}
        </button>
      </nav>
      {more && (
        <Dialog open onClose={() => setMore(false)} title={t('more')} closeLabel={common('close')}>
          <div className={styles.moreList}>
            {rest.map((entry) => (
              <a
                key={entry}
                href={studioPath(entry)}
                aria-current={entry === area ? 'page' : undefined}
                onClick={(event) => {
                  if (!inPlace(event)) return;
                  event.preventDefault();
                  setMore(false);
                  onArea(entry);
                }}
              >
                <Icon name={STUDIO_ICONS[entry]} />
                {t(entry)}
              </a>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}

function Later({ name, text }: { name: string; text: string }) {
  const t = useTranslations('studio.live');
  return (
    <div className={`${styles.setting} ${styles.offLimits}`}>
      <b>
        {name}
        {/* The card's title says it already; read once. */}
        <span className={styles.soon} aria-hidden="true">
          {t('later')}
        </span>
      </b>
      <small>{text}</small>
    </div>
  );
}

// ── Start (ST-2) ─────────────────────────────────────────────────────────

function StartArea({ heading, studio, setStudio, view, onTask, onArea, csrfToken }: PanelProps) {
  const t = useTranslations('studio');
  const closureT = useTranslations('page.closure');
  const membersT = useTranslations('studio.members');
  const format = useFormatter();
  const locale = useLocale();
  const toast = useToast();
  const [member, setMember] = useState<MemberView | null>(null);
  const [loadingMember, setLoadingMember] = useState<string | null>(null);
  const host = pageHost(view.address, view.settings.domain);
  const texts = useTaskTexts(view.launch, host);
  const converted = useConverted();
  const { revenue } = studio;
  const month = format.dateTime(new Date(revenue.monthStart), {
    month: 'long',
    timeZone: PLATFORM_TIME_ZONE,
  });
  const change = changePercent(revenue.today, revenue.yesterday);
  const changeText = (value: number) =>
    t('start.vsYesterday', {
      change: format.number(value / 100, { style: 'percent', signDisplay: 'exceptZero' }),
    });
  const toneOf = (value: number): 'up' | 'down' | 'flat' =>
    value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
  const tasks = openTasks(view.launch).flatMap((item) => {
    const action = actionOf(item);
    return action === null ? [] : [{ item, action }];
  });
  const { recoveries } = studio;
  const closure = view.launch.closure;
  const now = useNow();
  // Template: paid messages to answer, after the failed payments; live (F-73 point 10).
  const inbox = inboxTask(studio.inbox, now);
  useLiveInboxTask(view.creatorId, studio.areasOn.includes('inbox'), (open) =>
    setStudio(withInbox(studio, open)),
  );

  /** «Mitglied ansehen»: the member's details, as in «Mitglieder». */
  async function viewMember(userId: string) {
    if (loadingMember !== null) return;
    setLoadingMember(userId);
    const result = await callApi<MemberView>(
      `/v1/creators/${view.creatorId}/members/${encodeURIComponent(userId)}`,
    );
    setLoadingMember(null);
    if (result.ok) setMember(result.data);
    else toast.show(t('start.memberLoadFailed'));
  }

  return (
    <>
      <Head
        heading={heading}
        title={t(`greeting.${greetingOf(new Date().getHours())}`, { name: view.name })}
        sub={t('subtitle.start')}
      />
      <div className={styles.kpis}>
        <Kpi
          label={t('start.revenueToday')}
          value={converted(revenue.today)}
          trend={change === null ? undefined : { text: changeText(change), tone: toneOf(change) }}
        />
        <Kpi label={t('start.revenueMonth', { month })} value={converted(revenue.month)} />
        <Kpi label={t('start.activeMembers')} value={format.number(studio.members.active)} />
        <Kpi
          label={t('start.newMembers')}
          value={format.number(revenue.newMembersWeek)}
          note={t('start.newMembersWeekNote')}
        />
      </div>
      <ConvertedNote sums={[revenue.today, revenue.month]} main={view.currency} />
      {/* Images of 16.12.2026 (F-87): the chart and the payments wide on the left, the tasks on the right. */}
      <div className={styles.split}>
        <div className={styles.stack}>
          {studio.recentPayments.length > 0 && (
            <MrrCard creatorId={view.creatorId} main={view.currency} />
          )}
          <RecentPayments payments={studio.recentPayments} onAll={() => onArea('income')} />
        </div>
        <Card title={t('start.tasks')}>
          {tasks.length === 0 && recoveries.length === 0 && closure === null && inbox === null ? (
            <None title={t('start.allDone')}>{t('start.allDoneText')}</None>
          ) : (
            <ul className={styles.todo}>
              {/* The page runs out (section 20a): first, as it concerns every member. */}
              {closure !== null && (
                <li data-closure={closure.id}>
                  <b>{closureT('studioTitle')}</b>
                  <small>
                    {closureT('studioRunning', { count: closure.runningMembers })}
                    {closure.lastEnd !== null &&
                      ` ${closureT('studioOffline', {
                        date: format.dateTime(new Date(closure.lastEnd), { dateStyle: 'long' }),
                      })}`}
                  </small>
                  <ButtonLink variant="line" size="small" href={MY_AREA_PATH}>
                    {closureT('studioOpen')}
                  </ButtonLink>
                </li>
              )}
              {/* Template: failed payments first, with the days left before the membership ends. */}
              {recoveries.map((recovery) => {
                const who = recovery.email ?? membersT('deletedAccount');
                const text = t('start.recoveryTask', { member: who });
                const { userId } = recovery;
                return (
                  <li key={`recovery-${recovery.id}`} data-recovery={recovery.id}>
                    <b>
                      {text}
                      <span className={styles.due}>
                        {t('start.recoveryDue', { days: recovery.daysLeft })}
                      </span>
                    </b>
                    <small>
                      {t('start.recoverySub', {
                        tier: recovery.tierName ?? membersT('tierGone'),
                        amount: formatMoney(
                          money(BigInt(recovery.amount), recovery.currency),
                          locale,
                        ),
                      })}
                    </small>
                    {userId === null ? (
                      <span />
                    ) : (
                      <Button
                        variant="line"
                        size="small"
                        data-member={userId}
                        aria-haspopup="dialog"
                        aria-label={`${t('start.viewMember')}: ${who}`}
                        loading={loadingMember === userId}
                        onClick={() => void viewMember(userId)}
                      >
                        {t('start.viewMember')}
                      </Button>
                    )}
                  </li>
                );
              })}
              {inbox !== null && (
                <li data-inbox-task>
                  <b>
                    {t('start.inboxTask', { count: inbox.count })}
                    {inbox.hours !== null && (
                      <span className={styles.due}>
                        {t('start.inboxDue', { hours: inbox.hours })}
                      </span>
                    )}
                  </b>
                  <small>{t('start.inboxSub')}</small>
                  <Button variant="line" size="small" onClick={() => onArea('community')}>
                    {t('start.inboxOpen')}
                  </Button>
                </li>
              )}
              {tasks.map(({ item, action }) => {
                const { text, sub } = texts(item);
                return (
                  <li key={item.id}>
                    <b>
                      {text}
                      {item.required && <span className={styles.due}>{t('start.required')}</span>}
                    </b>
                    {sub !== null && <small>{sub}</small>}
                    <Button
                      variant="line"
                      size="small"
                      data-task={item.id}
                      aria-label={`${t('start.doTask')}: ${text}`}
                      onClick={() => onTask(action)}
                    >
                      {t('start.doTask')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      {member !== null && (
        <MemberDialog
          member={member}
          creatorId={view.creatorId}
          csrfToken={csrfToken}
          onSaved={setMember}
          onClosed={() => setMember(null)}
        />
      )}
    </>
  );
}

// ── Content (ST-6 «Inhalte», I-5 collections) ────────────────────────────

function ContentArea({ heading, studio, view, onOpen, general }: PanelProps) {
  const t = useTranslations('studio');
  const postsOn = studio.areasOn.includes('posts');
  const [filter, setFilter] = useState<PostFilterKind>('all');
  const [search, setSearch] = useState('');
  const write = (
    <Button
      size="small"
      icon="plus"
      data-create="post"
      onClick={() => onOpen({ kind: 'post', post: null })}
    >
      {t('content.write')}
    </Button>
  );
  return (
    <>
      <Head
        heading={heading}
        title={t('nav.content')}
        sub={t('subtitle.content')}
        action={postsOn ? write : undefined}
      />
      {/*
        Images of 16.12.2026 (F-87): the filters and the search above, the
        posts wide on the left, «Geplant» and the collections beside.
      */}
      {postsOn && (
        <>
          {studio.posts.all > 0 && (
            <div className={styles.contentTools}>
              <ChipGroup
                legend={t('content.filterLegend')}
                hideLegend
                name="studio-posts"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: t('content.filterAll', { count: studio.posts.all }) },
                  { value: 'live', label: t('content.filterLive', { count: studio.posts.live }) },
                  {
                    value: 'scheduled',
                    label: t('content.filterScheduled', { count: studio.posts.scheduled }),
                  },
                  {
                    value: 'drafts',
                    label: t('content.filterDrafts', { count: studio.posts.drafts }),
                  },
                ]}
              />
              <input
                className={`${styles.search} ${styles.postSearch}`}
                type="search"
                value={search}
                maxLength={POST_SEARCH_MAX}
                placeholder={t('content.search')}
                aria-label={t('content.searchLabel')}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          )}
          <div className={styles.split}>
            <Card title={t('content.posts')}>
              <StudioPosts
                studio={studio}
                view={view}
                onOpen={onOpen}
                general={general}
                write={write}
                filter={filter}
                search={search}
              />
            </Card>
            <div className={styles.stack}>
              <PlannedCard studio={studio} view={view} onOpen={onOpen} general={general} />
              <CollectionsCard collections={view.collections} onOpen={onOpen} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** «Geplant»: this week from Monday, and the next scheduled posts (F-87). */
function PlannedCard({
  studio,
  view,
  onOpen,
  general,
}: {
  studio: StudioView;
  view: PageEditorView;
  onOpen: (dialog: StudioDialog) => void;
  general: (code: string) => string;
}) {
  const t = useTranslations('studio.content');
  const format = useFormatter();
  const toast = useToast();
  const now = useNow();
  const [opening, setOpening] = useState<string | null>(null);
  const week = plannedWeek(studio.upcoming, now);

  async function open(postId: string) {
    if (opening !== null) return;
    setOpening(postId);
    const result = await callApi<PostEditView>(
      `/v1/creators/${view.creatorId}/studio/posts/${postId}`,
    );
    setOpening(null);
    if (result.ok) onOpen({ kind: 'post', post: result.data });
    else toast.show(general(result.code));
  }

  return (
    <Card title={t('planned')}>
      <ol className={styles.week} aria-label={t('plannedWeek')}>
        {week.map((entry) => {
          const date = new Date(`${entry.key}T12:00:00Z`);
          const name = format.dateTime(date, { weekday: 'long', day: 'numeric', month: 'long' });
          return (
            <li
              key={entry.key}
              data-today={entry.today || undefined}
              data-planned={entry.posts.length > 0 || undefined}
              aria-label={t('plannedDay', { day: name, count: entry.posts.length })}
            >
              <span aria-hidden="true">{format.dateTime(date, { weekday: 'short' })}</span>
              <b aria-hidden="true">{entry.day.day}</b>
            </li>
          );
        })}
      </ol>
      {studio.upcoming.length === 0 ? (
        <None title={t('plannedNone')}>{t('plannedNoneText')}</None>
      ) : (
        <ul className={styles.planned}>
          {studio.upcoming.map((post) => (
            <li key={post.postId}>
              <small>
                {format.dateTime(new Date(post.publishAt), {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </small>
              <button
                type="button"
                className={styles.link}
                data-planned-post={post.postId}
                aria-busy={opening === post.postId || undefined}
                onClick={() => void open(post.postId)}
              >
                {post.title}
              </button>
            </li>
          ))}
          {studio.posts.scheduled > studio.upcoming.length && (
            <li className={styles.plannedMore}>
              {t('plannedMore', { count: studio.posts.scheduled - studio.upcoming.length })}
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

/** The collections with their posts, and the way to make one (F-87). */
function CollectionsCard({
  collections,
  onOpen,
}: {
  collections: readonly CollectionEditView[];
  onOpen: (dialog: StudioDialog) => void;
}) {
  const t = useTranslations('collections');
  return (
    <Card title={t('title')}>
      {collections.length === 0 ? (
        <None title={t('empty')}>{t('lede')}</None>
      ) : (
        <ul className={styles.collections}>
          {collections.map((collection) => (
            <li key={collection.id}>
              <b>{collection.title}</b>
              <small>{t('posts', { count: collection.posts })}</small>
            </li>
          ))}
        </ul>
      )}
      <TextButton
        className={styles.collectionsOpen}
        data-collections="open"
        onClick={() => onOpen({ kind: 'collections' })}
      >
        {t('add')}
        <Icon name="right" />
      </TextButton>
    </Card>
  );
}

/** What the list shows for a post without a picture: its kind. */
const KIND_ICONS: Record<PostEditView['kind'], IconName> = {
  text: 'doc',
  image: 'picture',
  video: 'camera',
  audio: 'music',
  file: 'file',
  poll: 'chart',
  link: 'link',
};

function PostThumb({ creatorId, post }: { creatorId: string; post: PostEditView }) {
  const picture = postPictureOf(post);
  if (picture === null) {
    return (
      <span className={styles.thumb} aria-hidden="true">
        <Icon name={KIND_ICONS[post.kind]} />
      </span>
    );
  }
  return (
    <img
      className={styles.thumb}
      src={mediaSource(creatorId, picture, 'w480')}
      alt=""
      loading="lazy"
    />
  );
}

function StudioPosts({
  studio,
  view,
  onOpen,
  general,
  write,
  filter,
  search,
}: {
  studio: StudioView;
  view: PageEditorView;
  onOpen: (dialog: StudioDialog) => void;
  general: (code: string) => string;
  write: ReactNode;
  filter: PostFilterKind;
  search: string;
}) {
  const t = useTranslations('studio.content');
  const postsT = useTranslations('posts');
  const format = useFormatter();
  const toast = useToast();
  const accessText = useAccessText();
  const converted = useConverted();
  const now = useNow();
  const [asked, setAsked] = useState(search.trim());
  const [page, setPage] = useState<(StudioPostsView & { key: string }) | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const last = useRef(0);
  const told = useLatest(general);
  const base = `/v1/creators/${view.creatorId}/studio/posts`;
  const key = `${filter}\n${asked}`;

  // The search is asked once typing rests.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchPage = useCallback(
    (kind: PostFilterKind, q: string, cursor: string | null) =>
      callApi<StudioPostsView>(`${base}?${postsQuery(kind, q, cursor)}`),
    [base],
  );

  // Again after every save: a post may have moved between the filters.
  useEffect(() => {
    const call = ++last.current;
    void fetchPage(filter, asked, null).then((result) => {
      if (call !== last.current) return;
      setLoadingMore(false);
      if (result.ok) setPage({ ...result.data, key: `${filter}\n${asked}` });
      else toast.show(told.current(result.code));
    });
  }, [fetchPage, filter, asked, view.posts, toast, told]);
  const loading = loadingMore || (page !== null && page.key !== key);

  async function more() {
    if (page?.next == null || loading) return;
    const call = ++last.current;
    setLoadingMore(true);
    const result = await fetchPage(filter, asked, page.next);
    if (call !== last.current) return;
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    const known = new Set(page.posts.map((post) => post.id));
    setPage({
      key,
      posts: [...page.posts, ...result.data.posts.filter((post) => !known.has(post.id))],
      figures: [...page.figures, ...result.data.figures],
      next: result.data.next,
    });
  }

  if (studio.posts.all === 0) {
    return (
      <None title={t('noPosts')} action={write}>
        {t('noPostsText')}
      </None>
    );
  }
  const tierNames = new Map(view.tiers.map((tier) => [tier.id, tier.name]));
  const figures = new Map(page?.figures.map((entry) => [entry.postId, entry]));
  const posts = page?.posts ?? [];
  const searching = page !== null && page.key.split('\n')[1] !== '';
  return (
    <>
      {page === null ? (
        <Spinner />
      ) : posts.length === 0 ? (
        <None title={searching ? t('noneFound') : t('noneInFilter')}>
          {searching ? t('noneFoundText') : t('noneInFilterText')}
        </None>
      ) : (
        <div
          className={[styles.tableWrap, loading && styles.loading].filter(Boolean).join(' ')}
          aria-busy={loading || undefined}
        >
          <table className={`${styles.grid} ${styles.postsGrid}`}>
            <thead>
              <tr>
                <th>{t('columnPost')}</th>
                <th className={styles.hideS}>{t('columnAccess')}</th>
                <th>{t('columnStatus')}</th>
                <th className={`${styles.num} ${styles.hideS}`}>{t('columnViews')}</th>
                <th className={`${styles.num} ${styles.hideS}`}>{t('columnSales')}</th>
                <th className={styles.num}>{t('columnRevenue')}</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((post) => {
                const state = postStateAt(post, now);
                const figure = figures.get(post.id);
                const sellable = post.prices.length > 0;
                return (
                  <tr key={post.id} data-post-row={post.id}>
                    <td>
                      <div className={styles.postCell}>
                        <PostThumb creatorId={view.creatorId} post={post} />
                        <span>
                          <button
                            type="button"
                            className={styles.link}
                            onClick={() => onOpen({ kind: 'post', post })}
                          >
                            {post.title}
                          </button>
                          <small>{postsT(`kinds.${post.kind}`)}</small>
                        </span>
                      </div>
                    </td>
                    <td className={styles.hideS}>
                      <span className={styles.accessPill}>
                        {accessText(
                          accessLabel(post.access, post.prices, {
                            main: view.currency,
                            tierNames,
                          }),
                        )}
                      </span>
                    </td>
                    <td>
                      {state === 'live' ? (
                        postsT('status.published')
                      ) : state === 'scheduled' && post.publishAt !== null ? (
                        <Badge tone="warn">
                          {t('scheduledOn', {
                            date: format.dateTime(new Date(post.publishAt), {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'numeric',
                            }),
                          })}
                        </Badge>
                      ) : (
                        <Badge tone="draft">{postsT('status.draft')}</Badge>
                      )}
                    </td>
                    <td className={`${styles.num} ${styles.hideS}`}>
                      {state === 'live' ? format.number(figure?.views ?? 0) : NO_FIGURE}
                    </td>
                    <td className={`${styles.num} ${styles.hideS}`}>
                      {sellable || (figure?.sales ?? 0) > 0
                        ? format.number(figure?.sales ?? 0)
                        : NO_FIGURE}
                    </td>
                    <td className={styles.num}>
                      {figure?.revenue == null ? NO_FIGURE : converted(figure.revenue)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {page?.next != null && (
        <div className={styles.more}>
          <Button variant="line" size="small" loading={loading} onClick={() => void more()}>
            {t('more')}
          </Button>
        </div>
      )}
    </>
  );
}

// ── Offers (E-1 to E-6 in the studio) ────────────────────────────────────

function OffersArea({ heading, studio, view, csrfToken, general, onOpen, onTipSet }: PanelProps) {
  const t = useTranslations('studio.offers');
  const nav = useTranslations('studio.nav');
  const studioT = useTranslations('studio');
  const on = (area: Area) => studio.areasOn.includes(area);
  const addTier = (
    <Button
      size="small"
      icon="plus"
      data-create="tier"
      onClick={() => onOpen({ kind: 'tier', id: null })}
    >
      {t('addTier')}
    </Button>
  );
  const addProduct = (
    <Button
      variant="line"
      size="small"
      icon="plus"
      data-create="product"
      onClick={() => onOpen({ kind: 'product', id: null })}
    >
      {t('addProduct')}
    </Button>
  );
  const tips = on('tips') && (
    <Card title={t('tips')} sub={t('tipsSub')}>
      <ChipGroup
        legend={t('tipsLegend')}
        hideLegend
        name="studio-tip-set"
        value={view.tips.tipSet ?? ''}
        onChange={(id) => {
          if (id !== '') onTipSet(id);
        }}
        options={TIP_SETS.map((set) => ({
          value: set.id,
          label: tipAmountsText(tipSetAmounts(set.id, view.tips.currency), view.tips.currency),
        }))}
      />
    </Card>
  );
  return (
    <>
      <Head
        heading={heading}
        title={nav('offers')}
        sub={studioT('subtitle.offers')}
        action={on('membership') ? addTier : undefined}
      />
      {/* Images of 16.12.2026 (F-87): one card per tier, then products beside the tips. */}
      {on('membership') && (
        <section className={styles.section} aria-labelledby="studio-tiers">
          <h2 id="studio-tiers" className={styles.sectionTitle}>
            {t('tiers')}
          </h2>
          {view.tiers.length === 0 ? (
            <div className={styles.tierEmpty}>
              <None title={t('noTiers')}>{t('noTiersText')}</None>
            </div>
          ) : (
            <Tiers studio={studio} view={view} onOpen={onOpen} />
          )}
        </section>
      )}
      {on('shop') ? (
        <div className={styles.split}>
          <Card title={t('products')} action={addProduct}>
            {view.products.length === 0 ? (
              <None title={t('noProducts')}>{t('noProductsText')}</None>
            ) : (
              <Products studio={studio} view={view} onOpen={onOpen} />
            )}
          </Card>
          {tips === false ? <div /> : tips}
        </div>
      ) : (
        tips
      )}
      {on('membership') && (
        <RetentionDiscount creatorId={view.creatorId} csrfToken={csrfToken} general={general} />
      )}
    </>
  );
}

/**
 * «Rabatt bei Kündigung» (F-04, F-62): members who cancel because it costs
 * too much or content is missing are offered this discount, once per
 * membership. The template has no such form; it is built from the studio's
 * parts (switch rows, fields, buttons).
 */
function RetentionDiscount({
  creatorId,
  csrfToken,
  general,
}: {
  creatorId: string;
  csrfToken: string;
  general: (code: string) => string;
}) {
  const t = useTranslations('studio.offers');
  const studioT = useTranslations('studio');
  const toast = useToast();
  const path = `/v1/creators/${creatorId}/membership-settings`;
  const [settings, setSettings] = useState<MembershipSettingsView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [form, setForm] = useState<DiscountForm | null>(null);
  const [wrong, setWrong] = useState({ percent: false, months: false });
  const [saving, setSaving] = useState(false);
  const percentField = useRef<HTMLInputElement>(null);
  const monthsField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    void callApi<MembershipSettingsView>(path).then((result) => {
      if (!current) return;
      if (result.ok) {
        setSettings(result.data);
        setForm(discountFormOf(result.data.retentionDiscount));
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [path, attempt]);

  const card = (body: ReactNode) => (
    <Card title={t('discountTitle')} sub={t('discountSub')}>
      {body}
    </Card>
  );
  if (settings === null || form === null) {
    return card(
      failed ? (
        <p className={styles.none} role="alert">
          <b>{t('discountLoadFailed')}</b>
          <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
            {studioT('retry')}
          </Button>
        </p>
      ) : (
        <Spinner label={t('discountTitle')} />
      ),
    );
  }
  const bounds = settings.retentionDiscount;

  function showWrong(next: { percent: boolean; months: boolean }) {
    setWrong(next);
    (next.percent ? percentField : monthsField).current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || form === null) return;
    const check = checkDiscount(form, bounds);
    if (!check.ok) {
      showWrong(check);
      return;
    }
    setWrong({ percent: false, months: false });
    setSaving(true);
    const result = await callApi<MembershipSettingsView>(path, {
      method: 'PUT',
      csrfToken,
      body: check.body,
    });
    setSaving(false);
    if (result.ok) {
      setSettings(result.data);
      setForm(discountFormOf(result.data.retentionDiscount));
      toast.show(t('discountSaved'));
    } else if (result.code === 'discount_percent' || result.code === 'discount_months') {
      showWrong({
        percent: result.code === 'discount_percent',
        months: result.code === 'discount_months',
      });
    } else toast.show(general(result.code));
  }

  const percentRange = { min: bounds.percentMin, max: bounds.percentMax };
  const monthsRange = { min: bounds.monthsMin, max: bounds.monthsMax };
  return card(
    <form className={styles.discount} noValidate onSubmit={(event) => void save(event)}>
      <div className={styles.features}>
        <SwitchList>
          <SwitchRow
            label={t('discountOn')}
            description={t('discountOnText')}
            data-discount="on"
            checked={form.on}
            onChange={(event) => setForm({ ...form, on: event.target.checked })}
          />
        </SwitchList>
      </div>
      <div className={styles.discountFields}>
        <TextField
          ref={percentField}
          label={t('discountPercent')}
          hint={t('discountPercentHint', percentRange)}
          error={wrong.percent ? t('discountPercentError', percentRange) : undefined}
          inputMode="numeric"
          autoComplete="off"
          suffix={t('percentSuffix')}
          data-discount="percent"
          value={form.percent}
          onChange={(event) => setForm({ ...form, percent: event.target.value })}
        />
        <TextField
          ref={monthsField}
          label={t('discountMonths')}
          hint={t('discountMonthsHint', monthsRange)}
          error={wrong.months ? t('discountMonthsError', monthsRange) : undefined}
          inputMode="numeric"
          autoComplete="off"
          suffix={t('monthsSuffix')}
          data-discount="months"
          value={form.months}
          onChange={(event) => setForm({ ...form, months: event.target.value })}
        />
      </div>
      <div>
        <Button type="submit" size="small" loading={saving}>
          {t('saveDiscount')}
        </Button>
      </div>
    </form>,
  );
}

function Tiers({
  studio,
  view,
  onOpen,
}: {
  studio: StudioView;
  view: PageEditorView;
  onOpen: (dialog: StudioDialog) => void;
}) {
  const t = useTranslations('studio.offers');
  const offers = useTranslations('offers');
  const locale = useLocale();
  const active = new Map(studio.members.byTier.map((entry) => [entry.tierId, entry.active]));
  const month = (tier: TierEditView) => {
    if (tier.kind === 'free') return offers('free');
    const price = mainMonthPrice(tier, view.currency);
    return price === null ? NO_FIGURE : priceText(price, locale);
  };
  return (
    <ul className={styles.tiers}>
      {view.tiers.map((tier) => {
        const paid = tier.kind !== 'free';
        return (
          <li key={tier.id} className={styles.tier} data-tier={tier.id}>
            <h3>{tier.name}</h3>
            <p className={styles.tierPrice}>
              <b>{month(tier)}</b>
              {paid && <span>{t('perMonth')}</span>}
            </p>
            <p className={styles.tierMembers}>
              {t('membersCount', { count: active.get(tier.id) ?? 0 })}
            </p>
            {tier.benefits.length > 0 ? (
              <ul className={styles.benefits} aria-label={t('columnBenefits')}>
                {tier.benefits.map((benefit, index) => (
                  <li key={index}>
                    <Icon name="tick" size={15} />
                    {benefit}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.tierNone}>
                <Badge tone="warn">{t('benefitsMissing')}</Badge>
              </p>
            )}
            <button
              type="button"
              className={styles.link}
              data-edit-tier={tier.id}
              aria-label={`${t('editTier')}: ${tier.name}`}
              onClick={() => onOpen({ kind: 'tier', id: tier.id })}
            >
              {t('editTier')}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Products({
  studio,
  view,
  onOpen,
}: {
  studio: StudioView;
  view: PageEditorView;
  onOpen: (dialog: StudioDialog) => void;
}) {
  const t = useTranslations('studio.offers');
  const offers = useTranslations('offers');
  const locale = useLocale();
  const sold = new Map(studio.productSales.map((entry) => [entry.productId, entry.sales]));
  const file = (product: ProductEditView): ReactNode => {
    const files = product.files.filter((entry) => entry.status !== 'rejected');
    const [first] = files;
    if (first === undefined) {
      return product.licenseKeys.length > 0 ? (
        offers('licenseKeyCount', { count: product.licenseKeys.length })
      ) : (
        <Badge tone="warn">{t('fileMissing')}</Badge>
      );
    }
    return files.length === 1
      ? `${first.fileName}, ${fileSizeText(first.byteSize, locale)}`
      : offers('filesSummary', {
          count: files.length,
          size: fileSizeText(totalBytes(files), locale),
        });
  };
  const price = (product: ProductEditView) => {
    const main = product.prices.find((entry) => entry.currency === view.currency);
    if (main === undefined) return NO_FIGURE;
    return product.priceKind === 'flexible'
      ? offers('priceFrom', { price: priceText(main, locale) })
      : priceText(main, locale);
  };
  return (
    <div className={styles.tableWrap}>
      <table className={styles.grid}>
        <thead>
          <tr>
            <th>{t('columnName')}</th>
            <th className={styles.hideS}>{t('columnFile')}</th>
            <th className={styles.num}>{t('columnPrice')}</th>
            <th className={styles.num}>{t('columnSales')}</th>
          </tr>
        </thead>
        <tbody>
          {view.products.map((product) => (
            <tr key={product.id}>
              <td>
                <button
                  type="button"
                  className={styles.link}
                  data-edit-product={product.id}
                  onClick={() => onOpen({ kind: 'product', id: product.id })}
                >
                  {product.name}
                </button>
              </td>
              <td className={styles.hideS}>{file(product)}</td>
              <td className={styles.num}>{price(product)}</td>
              <td className={styles.num}>{sold.get(product.id) ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Community (D-1 to D-4) and live ──────────────────────────────────────

/** The studio with the paid messages still open; the same studio when nothing changed. */
function withInbox(
  studio: StudioView,
  open: { readonly count: number; readonly nextDeadline: string | null },
): StudioView {
  const same = studio.inbox.open === open.count && studio.inbox.nextDeadline === open.nextDeadline;
  return same
    ? studio
    : { ...studio, inbox: { open: open.count, nextDeadline: open.nextDeadline } };
}

function CommunityArea({ heading, studio, setStudio, view, csrfToken }: PanelProps) {
  const t = useTranslations('studio');
  return (
    <>
      <Head heading={heading} title={t('nav.community')} sub={t('subtitle.community')} />
      {studio.areasOn.includes('inbox') && (
        <StudioInbox
          view={view}
          csrfToken={csrfToken}
          onOpen={(open) => setStudio(withInbox(studio, open))}
        />
      )}
    </>
  );
}

function LiveArea({ heading, view, csrfToken }: PanelProps) {
  const t = useTranslations('studio');
  return (
    <>
      <Head heading={heading} title={t('nav.live')} sub={t('subtitle.live')} />
      <StudioAlerts view={view} csrfToken={csrfToken} />
      <Card title={t('live.later')}>
        <Later name={t('live.channels')} text={t('live.channelsText')} />
        <Later name={t('live.streams')} text={t('live.streamsText')} />
      </Card>
    </>
  );
}

// ── Members (ST-4) ───────────────────────────────────────────────────────

function MembersArea(props: PanelProps) {
  const { heading, studio, view, onOpen, general, secondFactor } = props;
  const t = useTranslations('studio.members');
  const nav = useTranslations('studio.nav');
  const studioT = useTranslations('studio');
  const offersT = useTranslations('studio.offers');
  const settingsT = useTranslations('studio.settings');
  const toast = useToast();
  const [segment, setSegment] = useState('all');
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const [page, setPage] = useState<(MemberPageView & { query: string }) | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<MemberView | null>(null);
  const last = useRef(0);
  // The first member of a page loaded with «Mehr laden», focused once it is drawn.
  const focusNext = useRef<string | null>(null);
  const told = useLatest(general);
  const base = `/v1/creators/${view.creatorId}/members`;
  const query = membersQuery(segment, asked, null);

  // The search is asked once typing rests.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const call = ++last.current;
    void callApi<MemberPageView>(`${base}?${query}`).then((result) => {
      if (call !== last.current) return;
      setLoadingMore(false);
      if (result.ok) setPage({ ...result.data, query });
      else toast.show(told.current(result.code));
    });
  }, [base, query, toast, told]);
  const loading = loadingMore || (page !== null && page.query !== query);

  useEffect(() => {
    const id = focusNext.current;
    if (id === null) return;
    focusNext.current = null;
    document.querySelector<HTMLElement>(`[data-member="${id}"]`)?.focus();
  }, [page]);

  async function more() {
    if (page?.next == null || loading) return;
    const call = ++last.current;
    setLoadingMore(true);
    const result = await callApi<MemberPageView>(
      `${base}?${membersQuery(segment, asked, page.next)}`,
    );
    if (call !== last.current) return;
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    setPage({
      ...result.data,
      query,
      members: withMorePeople(page.members, result.data.members),
    });
    // The first new member takes the focus; «Mehr laden» may be gone.
    focusNext.current = result.data.members[0]?.userId ?? null;
  }

  function noteSaved(member: MemberView) {
    setPage((current) =>
      current === null
        ? current
        : {
            ...current,
            members: current.members.map((entry) =>
              entry.userId === member.userId ? member : entry,
            ),
          },
    );
  }

  const exportLink = (
    <ExportLink
      kind="members"
      creatorId={view.creatorId}
      nothing={studio.members.total === 0 ? settingsT('noMembersToExport') : null}
      secondFactor={secondFactor}
      label={t('export')}
    />
  );

  if (studio.members.total === 0) {
    const noTier = view.tiers.length === 0;
    return (
      <>
        <Head heading={heading} title={nav('members')} sub={studioT('subtitle.members')} />
        <Card title={nav('members')}>
          <None
            title={t('none')}
            action={
              noTier ? (
                <Button
                  variant="line"
                  size="small"
                  icon="plus"
                  data-create="tier"
                  onClick={() => onOpen({ kind: 'tier', id: null })}
                >
                  {offersT('addTier')}
                </Button>
              ) : undefined
            }
          >
            {noTier ? t('noneNoTier') : t('noneText')}
          </None>
        </Card>
      </>
    );
  }

  const segments = [
    { value: 'all', label: t('filterAll') },
    { value: 'new', label: t('filterNew') },
    { value: 'past_due', label: t('filterPastDue') },
    { value: 'ended', label: t('filterCancelled') },
    ...view.tiers.map((tier) => ({ value: `tier:${tier.id}`, label: tier.name })),
  ];
  const members = page?.members ?? [];
  return (
    <>
      <Head
        heading={heading}
        title={nav('members')}
        sub={studioT('subtitle.members')}
        action={exportLink}
      />
      <Card
        title={nav('members')}
        sub={
          page === null ? undefined : (
            <span aria-live="polite">
              {t('count', { shown: members.length, total: page.total })}
            </span>
          )
        }
      >
        <div className={styles.tools}>
          <input
            className={styles.search}
            type="search"
            value={search}
            placeholder={t('search')}
            aria-label={t('searchLabel')}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ChipGroup
            legend={t('segmentsLegend')}
            hideLegend
            name="studio-members"
            value={segment}
            onChange={setSegment}
            options={segments}
          />
        </div>
        {page === null ? (
          <Spinner />
        ) : members.length === 0 ? (
          <None title={t('nobody')}>{t('nobodyText')}</None>
        ) : (
          <div className={[styles.tableWrap, loading && styles.loading].filter(Boolean).join(' ')}>
            <table className={styles.grid}>
              <thead>
                <tr>
                  <th>{t('columnName')}</th>
                  <th>{t('columnTier')}</th>
                  <th className={styles.hideS}>{t('columnSince')}</th>
                  <th>{t('columnStatus')}</th>
                  <th className={styles.hideS}>{t('columnNote')}</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <MemberRow key={member.userId} member={member} onOpen={() => setOpen(member)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page?.next != null && (
          <div className={styles.more}>
            <Button variant="line" size="small" loading={loading} onClick={() => void more()}>
              {t('more')}
            </Button>
          </div>
        )}
      </Card>
      {open !== null && (
        <MemberDialog
          member={open}
          creatorId={view.creatorId}
          csrfToken={props.csrfToken}
          onSaved={noteSaved}
          onClosed={() => setOpen(null)}
        />
      )}
    </>
  );
}

/** Template: «7. Dez.»; with the year where it is not this one. */
function useShortDay(): (iso: string) => string {
  const format = useFormatter();
  return (iso) => {
    const date = new Date(iso);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return format.dateTime(date, {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  };
}

/** The status as the template shows it: «Aktiv», «Zahlung offen», «Gekündigt»; and paused. */
function MemberBadge({ status }: { status: MemberStatus }) {
  const t = useTranslations('studio.members');
  switch (status) {
    case 'active':
      return <Badge tone="live">{t('statusActive')}</Badge>;
    case 'past_due':
      return <Badge tone="warn">{t('statusPastDue')}</Badge>;
    case 'paused':
      return <Badge>{t('statusPaused')}</Badge>;
    case 'canceled':
    case 'ended':
      return <Badge tone="off">{t('statusCancelled')}</Badge>;
  }
}

/** The status in a member's details, with its dates. */
function memberStatusText(
  member: MemberView,
  t: ReturnType<typeof useTranslations<'studio.members'>>,
  date: (iso: string) => string,
): string {
  switch (member.status) {
    case 'active':
      return t('statusActive');
    case 'past_due':
      return t('statusPastDue');
    case 'paused':
      return member.resumesAt === null
        ? t('statusPaused')
        : t('pausedUntil', { date: date(member.resumesAt) });
    case 'canceled':
      return member.canceledAt === null || member.endsAt === null
        ? t('statusCancelled')
        : t('canceledOn', { date: date(member.canceledAt), end: date(member.endsAt) });
    case 'ended':
      return member.endedAt === null
        ? t('statusCancelled')
        : t('endedOn', { date: date(member.endedAt) });
  }
}

function MemberRow({ member, onOpen }: { member: MemberView; onOpen: () => void }) {
  const t = useTranslations('studio.members');
  const shortDay = useShortDay();
  return (
    <tr>
      <td>
        <button type="button" className={styles.link} data-member={member.userId} onClick={onOpen}>
          {member.email === null ? t('deletedAccount') : (member.name ?? member.email)}
        </button>
        {/* Template: the name, with the e-mail address small below it (F-46). */}
        {member.email !== null && member.name !== null && <small>{member.email}</small>}
      </td>
      <td>{member.tier.name ?? t('tierGone')}</td>
      <td className={styles.hideS}>{shortDay(member.since)}</td>
      <td>
        <MemberBadge status={member.status} />
      </td>
      <td className={styles.hideS}>
        {member.email === null ? null : member.note === null ? (
          <TextButton
            className={styles.noteButton}
            aria-label={t('writeNoteFor', { email: member.name ?? member.email })}
            onClick={onOpen}
          >
            {t('writeNote')}
          </TextButton>
        ) : (
          notePreview(member.note)
        )}
      </td>
    </tr>
  );
}

function MemberDialog({
  member,
  creatorId,
  csrfToken,
  onSaved,
  onClosed,
}: {
  member: MemberView;
  creatorId: string;
  csrfToken: string;
  onSaved: (member: MemberView) => void;
  onClosed: () => void;
}) {
  const t = useTranslations('studio.members');
  const channels = useTranslations('studio.channels');
  const common = useTranslations('common');
  const toast = useToast();
  const general = useGeneralError();
  const [open, setOpen] = useState(true);
  const [note, setNote] = useState(member.note ?? '');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const formId = useId();
  const noteId = useId();
  const told = useRef<string | null>(null);
  // Template: «7. Dezember», with the year where it is not this one.
  const date = useDay();

  const deleted = member.email === null;

  // Template: the note takes the focus.
  useEffect(() => {
    document.getElementById(noteId)?.focus({ preventScroll: true });
  }, [noteId]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = normalizeMemberNote(note);
    if (memberNoteTooLong(text)) {
      setTooLong(true);
      document.getElementById(noteId)?.focus();
      return;
    }
    if (saving) return;
    setSaving(true);
    setProblem(null);
    void callApi<MemberView>(
      `/v1/creators/${creatorId}/members/${encodeURIComponent(member.userId)}/note`,
      { method: 'PUT', csrfToken, body: { text } },
    ).then((result) => {
      setSaving(false);
      if (!result.ok) {
        if (result.code === 'note_too_long') setTooLong(true);
        else setProblem(general(result.code));
        return;
      }
      onSaved(result.data);
      told.current = text === '' ? t('noteRemoved') : t('noteSaved');
      setOpen(false);
    });
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        onClosed();
        // The toast would sit behind the dialog; it shows once it has closed.
        if (told.current !== null) toast.show(told.current);
      }}
      title={member.email === null ? t('deletedAccount') : (member.name ?? member.email)}
      lede={member.email !== null && member.name !== null ? member.email : undefined}
      closeLabel={common('close')}
      actions={
        deleted ? undefined : (
          <Button type="submit" form={formId} loading={saving}>
            {t('saveNote')}
          </Button>
        )
      }
    >
      <ul className={styles.facts}>
        <li>
          <Icon name="tick" />
          <span>
            {t('tier')}: <b>{member.tier.name ?? t('tierGone')}</b>
          </span>
        </li>
        <li>
          <Icon name="tick" />
          <span>
            {t('since')}: <b>{date(member.since)}</b>
          </span>
        </li>
        <li>
          <Icon name="tick" />
          <span>
            {t('status')}: <b>{memberStatusText(member, t, date)}</b>
          </span>
        </li>
        <li data-member-origin>
          <Icon name="tick" />
          <span>
            {t('origin')}: <b>{channelText(member.origin, channels)}</b>
          </span>
        </li>
      </ul>
      {deleted ? (
        <p className={styles.gone}>{t('deletedText')}</p>
      ) : (
        <form id={formId} onSubmit={submit} noValidate>
          <TextAreaField
            id={noteId}
            label={t('note')}
            hint={t('noteHint')}
            error={tooLong ? t('noteTooLong', { max: MEMBER_NOTE_MAX_LENGTH }) : undefined}
            value={note}
            rows={5}
            onChange={(event) => {
              setNote(event.target.value);
              if (tooLong) setTooLong(memberNoteTooLong(normalizeMemberNote(event.target.value)));
            }}
          />
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
        </form>
      )}
    </Dialog>
  );
}

// ── Income (ST-5): payouts from section 18, payments and figures from 19 to 23 ─

/**
 * Why the transfers wait, when they do (F-75, point 3): the admin's hold
 * with its reason and whom to ask first, then a lock, then the short look
 * before the first payout.
 */
function TransferWaitNotice({
  control,
  guardian,
}: {
  control: PayoutsView['control'];
  guardian: PayoutsView['guardian'];
}) {
  const t = useTranslations('studio.income');
  const dialog = useTranslations('page.launch.payoutDialog');
  const wait = mainWaitOf(control.waits);
  if (wait === null) return null;
  if (wait === 'review') return <p className={styles.waitQuiet}>{t('waitReview')}</p>;
  if (wait === 'locked') return <p className={styles.band}>{t('waitLocked')}</p>;
  // Another person consented (F-53, point 3).
  if (wait === 'holder') {
    return (
      <p className={styles.band} data-wait="holder">
        {t('waitHolder', { name: guardian?.name ?? dialog('guardianFallback') })}
      </p>
    );
  }
  const { hold, supportEmail } = control;
  return (
    <div className={styles.wait}>
      <b>{t('waitHold')}</b>
      {hold !== null && <p>{t('waitHoldReason', { reason: hold.reason })}</p>}
      {supportEmail !== null && (
        <span>
          {t.rich('waitHoldSupport', {
            email: supportEmail,
            mail: (chunks) => <a href={`mailto:${supportEmail}`}>{chunks}</a>,
          })}
        </span>
      )}
      <small>{t('waitHoldNote')}</small>
    </div>
  );
}

const PAYOUT_BADGES: Record<PayoutStatus, 'live' | 'default' | 'warn' | 'off'> = {
  paid: 'live',
  in_transit: 'default',
  pending: 'default',
  failed: 'warn',
  canceled: 'off',
};

function IncomeArea(props: PanelProps) {
  const { heading, view, studio, csrfToken, secondFactor, onTask, payoutsSynced, general } = props;
  const t = useTranslations('studio.income');
  const studioT = useTranslations('studio');
  const nav = useTranslations('studio.nav');
  const format = useFormatter();
  const locale = useLocale();
  const toast = useToast();
  const rhythmId = useId();
  const [payouts, setPayouts] = useState<PayoutsView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const base = `/v1/creators/${view.creatorId}/payouts`;
  const [filter, setFilter] = useState<IncomeFilter>('all');
  const income = useIncome(view.creatorId, filter);
  const converted = useConverted();

  // Again after every way back from the provider, which changes the account.
  useEffect(() => {
    let current = true;
    void callApi<PayoutsView>(base).then((result) => {
      if (!current) return;
      if (result.ok) {
        setPayouts(result.data);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [base, payoutsSynced, attempt]);

  const month = format.dateTime(new Date(studio.revenue.monthStart), {
    month: 'long',
    timeZone: PLATFORM_TIME_ZONE,
  });
  // Template: the export shows once there are payments.
  const head = (
    <Head
      heading={heading}
      title={nav('income')}
      sub={studioT('subtitle.income')}
      action={
        studio.recentPayments.length > 0 ? (
          <ExportLink
            kind="payments"
            creatorId={view.creatorId}
            nothing={null}
            secondFactor={secondFactor}
            label={t('export')}
          />
        ) : undefined
      }
    />
  );

  if (payouts === null) {
    return (
      <>
        {head}
        {failed ? (
          <p className={styles.none} role="alert">
            <b>{t('loadFailed')}</b>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {studioT('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('payouts')} />
        )}
      </>
    );
  }

  async function chooseInterval(interval: PayoutInterval) {
    if (saving || payouts === null || interval === payouts.interval) return;
    if (!secondFactor) {
      toast.show(t('rhythmSecondFactor'));
      return;
    }
    setSaving(true);
    const result = await callApi<PayoutsView>(`${base}/interval`, {
      method: 'PUT',
      csrfToken,
      body: { interval },
    });
    setSaving(false);
    if (result.ok) {
      setPayouts(result.data);
      toast.show(t('rhythmSaved'));
    } else toast.show(payoutError(result.code));
  }

  async function toDashboard() {
    if (leaving) return;
    if (!secondFactor) {
      toast.show(t('rhythmSecondFactor'));
      return;
    }
    setLeaving(true);
    const result = await callApi<PayoutLinkView>(`${base}/dashboard`, {
      method: 'POST',
      csrfToken,
    });
    if (result.ok) {
      window.location.assign(result.data.url);
      return;
    }
    setLeaving(false);
    toast.show(payoutError(result.code));
  }

  function payoutError(code: string): string {
    return code === 'provider_unavailable' || code === 'provider_rejected'
      ? t('providerFailed')
      : general(code);
  }

  const step = payoutStep(payouts);
  const account = payouts.account;
  // Aera suggests the currency of the account's country and never switches it itself (F-39).
  const countryCurrency = account === null ? null : currencyOfCountry(account.country);
  const suggested =
    countryCurrency !== null &&
    countryCurrency !== view.currency &&
    view.settings.currencies.includes(countryCurrency)
      ? countryCurrency
      : null;
  const note = account === null ? null : accountNote(account);
  const ready = payouts.ready;
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const day = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeZone: PLATFORM_TIME_ZONE });

  let band: ReactNode = null;
  if (payouts.ownAccountDue && step !== 'done') {
    band = (
      <p className={styles.band}>
        <span>{t('bandOwn')}</span>
        <button type="button" data-task="payout" onClick={() => onTask('payout')}>
          {t('bandOwnAction')}
        </button>
      </p>
    );
  } else if (!ready) {
    band = (
      <p className={styles.band}>
        <span>{t('band')}</span>
        {payouts.available && (
          <button type="button" data-task="payout" onClick={() => onTask('payout')}>
            {t('bandAction')}
          </button>
        )}
      </p>
    );
  }

  // Setting up is the band's action; the account row only corrects or shows the account.
  let accountAction: ReactNode = null;
  if (payouts.available) {
    if (step === 'fix' || (account?.actionNeeded === true && step === 'done')) {
      accountAction = (
        <Button variant="line" size="small" onClick={() => onTask('payout')}>
          {t('complete')}
        </Button>
      );
    } else if (hasDashboard(account) && account?.state !== 'restricted') {
      accountAction = (
        <Button variant="line" size="small" loading={leaving} onClick={() => void toDashboard()}>
          {t('dashboard')}
        </Button>
      );
    }
  }

  return (
    <>
      {head}
      {band}
      <TransferWaitNotice control={payouts.control} guardian={payouts.guardian} />
      <div className={styles.kpis}>
        <BalanceKpi
          creatorId={view.creatorId}
          main={view.currency}
          ready={ready}
          synced={payoutsSynced}
        />
        <Kpi
          label={t('next')}
          value={
            payouts.nextPayoutOn === null
              ? t('nextOpen')
              : format.dateTime(calendarDay(payouts.nextPayoutOn), {
                  day: 'numeric',
                  month: 'long',
                  timeZone: 'UTC',
                })
          }
          note={t(`intervalNotes.${payouts.interval}`)}
        />
        <Kpi
          label={t('netMonth', { month })}
          value={income.view === null ? NO_FIGURE : converted(income.view.netMonth)}
          busy={income.view === null && !income.failed}
          note={t('netNote')}
        />
      </div>
      {income.view !== null && <ConvertedNote sums={[income.view.netMonth]} main={view.currency} />}
      {/* Images of 16.12.2026 (F-87): the payments wide, payouts and statements beside. */}
      <div className={styles.split}>
        <PaymentsCard
          view={income.view}
          filter={filter}
          onFilter={setFilter}
          busy={income.busy}
          failed={income.failed}
          onRetry={income.retry}
        />
        <div className={styles.stack}>
          <Card title={t('payouts')}>
            <div className={styles.setting}>
              <b>
                <label htmlFor={rhythmId}>{t('rhythm')}</label>
              </b>
              <small id={`${rhythmId}-hint`}>{t('rhythmHint')}</small>
              <select
                id={rhythmId}
                className={styles.select}
                value={payouts.interval}
                aria-describedby={`${rhythmId}-hint`}
                disabled={saving}
                onChange={(event) => void chooseInterval(event.target.value as PayoutInterval)}
              >
                {PAYOUT_INTERVALS.map((interval) => (
                  <option key={interval} value={interval}>
                    {t(`intervals.${interval}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.setting} data-payout-account={account?.state ?? 'none'}>
              <b>{t('account')}</b>
              <small>
                {account === null || note === null
                  ? t('accountNone')
                  : [
                      t(`accountNotes.${note}`, {
                        date:
                          account.deadline === null
                            ? ''
                            : format.dateTime(new Date(account.deadline), { dateStyle: 'long' }),
                      }),
                      t('accountIn', {
                        code: account.country,
                        country: regions.of(account.country) ?? account.country,
                      }),
                      account.holder === 'guardian' ? t('accountGuardian') : '',
                      // After a rejection: whom to ask, or that a new account is allowed (F-53, point 4).
                      account.state !== 'rejected'
                        ? ''
                        : account.newAccountAllowed
                          ? t('accountNewAllowed')
                          : payouts.control.supportEmail === null
                            ? ''
                            : t('accountRejectedSupport', { email: payouts.control.supportEmail }),
                    ]
                      .filter((part) => part !== '')
                      .join(' ')}
              </small>
              {accountAction}
            </div>
            {suggested !== null && account !== null && (
              <div className={styles.setting} data-currency-hint={suggested}>
                <b>{t('currencyHint')}</b>
                <small>
                  {t('currencyHintText', {
                    country: regions.of(account.country) ?? account.country,
                    suggested,
                    main: view.currency,
                  })}
                </small>
                <Button
                  variant="line"
                  size="small"
                  disabled={switching}
                  aria-busy={switching || undefined}
                  onClick={() => {
                    setSwitching(true);
                    void props.onMainCurrency(suggested).finally(() => setSwitching(false));
                  }}
                >
                  {t('currencyHintAction', { currency: suggested })}
                </Button>
              </div>
            )}
            {payouts.payouts.length > 0 && (
              <ReadTable title={t('payouts')}>
                <table className={styles.grid}>
                  <thead>
                    <tr>
                      <th scope="col">{t('date')}</th>
                      <th scope="col">{t('status')}</th>
                      <th scope="col" className={styles.num}>
                        {t('amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {payouts.payouts.map((payout) => (
                      <tr key={payout.id}>
                        <td>{day(payout.arrivalAt)}</td>
                        <td>
                          <Badge tone={PAYOUT_BADGES[payout.status]}>
                            {t(`statuses.${payout.status}`)}
                          </Badge>
                        </td>
                        <td className={styles.num}>
                          {formatMoney(money(BigInt(payout.amount), payout.currency), locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ReadTable>
            )}
          </Card>
          {income.view !== null && (
            <StatementsCard
              creatorId={view.creatorId}
              statements={income.view.statements}
              secondFactor={secondFactor}
            />
          )}
        </div>
      </div>
    </>
  );
}

// ── Settings (SN-2, SN-3, ST-6) ──────────────────────────────────────────

/**
 * The card «Entdecken» (F-29): every published page of an adult creator
 * shows in the feed unless the creator opts out here; the place on the card
 * is optional.
 */
function DiscoverySettings({
  view,
  onDiscovery,
}: {
  view: PageEditorView;
  onDiscovery: (change: DiscoveryChange) => Promise<boolean>;
}) {
  const t = useTranslations('studio.settings');
  const toast = useToast();
  const cityField = useRef<HTMLInputElement>(null);
  const [switching, setSwitching] = useState(false);
  const [city, setCity] = useState(view.discovery.city);
  const [tooLong, setTooLong] = useState(false);
  const [saving, setSaving] = useState(false);

  async function switchListed(listed: boolean) {
    if (switching) return;
    setSwitching(true);
    const ok = await onDiscovery({ discoverable: listed });
    setSwitching(false);
    if (ok) toast.announce(t(listed ? 'discoverOn' : 'discoverOff'));
  }

  async function saveCity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (cityTooLong(city)) {
      setTooLong(true);
      cityField.current?.focus();
      return;
    }
    setTooLong(false);
    const next = singleLine(city);
    setSaving(true);
    const ok = await onDiscovery({ city: next });
    setSaving(false);
    if (!ok) return;
    setCity(next);
    toast.show(t(next === '' ? 'cityRemoved' : 'citySaved'));
  }

  return (
    <Card title={t('discover')} sub={t('discoverSub')}>
      <div className={styles.features}>
        <SwitchList>
          <SwitchRow
            label={t('discoverListed')}
            description={t('discoverListedText')}
            data-discover="listed"
            checked={view.discovery.listed}
            aria-busy={switching || undefined}
            onChange={(event) => void switchListed(event.target.checked)}
          />
        </SwitchList>
      </div>
      <form className={styles.discount} noValidate onSubmit={(event) => void saveCity(event)}>
        <div className={styles.discountFields}>
          <TextField
            ref={cityField}
            label={t('city')}
            hint={t('cityHint')}
            error={tooLong ? t('cityTooLong', { max: PAGE_CITY_MAX_LENGTH }) : undefined}
            autoComplete="address-level2"
            data-discover="city"
            value={city}
            onChange={(event) => setCity(event.target.value)}
          />
        </div>
        <div>
          <Button type="submit" size="small" loading={saving}>
            {t('saveCity')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** «Erstellt mit Aera» on the Pro plan (S-7, F-12); the standard plan has no switch. */
function MadeWithSetting({
  view,
  onMadeWith,
}: {
  view: PageEditorView;
  onMadeWith: (shown: boolean) => Promise<boolean>;
}) {
  const t = useTranslations('studio.settings');
  const toast = useToast();
  const [switching, setSwitching] = useState(false);

  async function switchShown(shown: boolean) {
    if (switching) return;
    setSwitching(true);
    const ok = await onMadeWith(shown);
    setSwitching(false);
    if (ok) toast.announce(t(shown ? 'madeWithOn' : 'madeWithOff'));
  }

  return (
    <div className={styles.features}>
      <SwitchList>
        <SwitchRow
          label={t('madeWith')}
          description={t('madeWithText')}
          note={t('pro')}
          data-setting="made-with"
          checked={view.madeWith}
          aria-busy={switching || undefined}
          onChange={(event) => void switchShown(event.target.checked)}
        />
      </SwitchList>
    </div>
  );
}

function SettingsArea(props: PanelProps) {
  const { heading, studio, setStudio, view, csrfToken, general, secondFactor } = props;
  const t = useTranslations('studio.settings');
  const nav = useTranslations('studio.nav');
  const studioT = useTranslations('studio');
  const areasT = useTranslations('onboarding.areas');
  const colors = useTranslations('onboarding.look');
  const lookT = useTranslations('page.look');
  const toast = useToast();
  const host = pageHost(view.address, view.settings.domain);
  const [busy, setBusy] = useState<Area | null>(null);

  async function toggle(area: Area, on: boolean) {
    if (busy !== null) return;
    setBusy(area);
    const before = studio;
    // The switch moves at once; the navigation follows the server's answer.
    setStudio({
      ...studio,
      areasOn: on ? [...studio.areasOn, area] : studio.areasOn.filter((entry) => entry !== area),
    });
    const result = await callApi<StudioView>(`/v1/creators/${view.creatorId}/areas/${area}`, {
      method: 'PUT',
      csrfToken,
      body: { on },
    });
    setBusy(null);
    if (!result.ok) {
      setStudio(before);
      toast.show(general(result.code));
      return;
    }
    setStudio(result.data);
    toast.announce(t(on ? 'switchedOn' : 'switchedOff', { name: areasT(`${area}Name`) }));
    props.onAreasChanged();
  }

  return (
    <>
      <Head heading={heading} title={nav('settings')} sub={studioT('subtitle.settings')} />
      {/* Images of 16.12.2026 (F-87): links to the cards, which stand in three columns. */}
      <nav className={styles.jump} aria-label={t('jump')}>
        <a href="#einstellungen-funktionen">{t('functions')}</a>
        <a href="#einstellungen-design">{t('design')}</a>
        <a href="#einstellungen-adresse">{t('address')}</a>
        <a href="#einstellungen-exporte">{t('data')}</a>
        <a href="#einstellungen-konto">{t('account')}</a>
        <a href="#einstellungen-spaeter">{t('later')}</a>
      </nav>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <Card id="einstellungen-funktionen" title={t('functions')} sub={t('functionsSub')}>
            <div className={styles.features}>
              <SwitchList>
                {STUDIO_FEATURES.map((area) => {
                  const state = featureState(area, studio);
                  return (
                    <SwitchRow
                      key={area}
                      label={areasT(`${area}Name`)}
                      description={areasT(`${area}Text`)}
                      {...(state === 'later'
                        ? { note: areasT('later'), noteTone: 'later' as const }
                        : state === 'adult'
                          ? { note: areasT('adultOnly'), noteTone: 'later' as const }
                          : {})}
                      data-feature={area}
                      checked={state === 'on'}
                      disabled={state === 'later' || state === 'adult'}
                      aria-busy={busy === area || undefined}
                      onChange={(event) => void toggle(area, event.target.checked)}
                    />
                  );
                })}
              </SwitchList>
            </div>
          </Card>
        </div>
        <div className={styles.stack}>
          <Card id="einstellungen-design" title={t('design')}>
            {view.plan === 'pro' && <MadeWithSetting view={view} onMadeWith={props.onMadeWith} />}
            <div className={styles.setting}>
              <b>{t('color')}</b>
              <small>{t('colorText')}</small>
              <fieldset className={styles.palette}>
                <legend className="sr-only">{t('colorLegend')}</legend>
                {PAGE_COLORS.map((color) => (
                  <label
                    key={color.id}
                    className={styles.swatch}
                    style={{ '--c': color.hex } as CSSProperties}
                  >
                    <input
                      type="radio"
                      name="studio-color"
                      value={color.hex}
                      aria-label={colors(`colors.${color.id}`)}
                      checked={view.accentColor.toLowerCase() === color.hex}
                      onChange={() => props.onColor(color.hex)}
                    />
                    <i aria-hidden="true" />
                  </label>
                ))}
              </fieldset>
            </div>
            <div className={styles.setting}>
              <b>{t('look')}</b>
              <small>
                {t('lookText', {
                  font: lookT(`fonts.${view.font}`),
                  mode: lookT(`modes.${view.mode}`),
                })}
              </small>
              <Button variant="line" size="small" onClick={() => props.onOpen({ kind: 'look' })}>
                {t('lookChange')}
              </Button>
            </div>
            <div className={styles.setting}>
              <b>{t('pictures')}</b>
              <small>{t('picturesText')}</small>
              <Button variant="line" size="small" onClick={props.onPage}>
                {t('toPage')}
              </Button>
            </div>
          </Card>
          <Card id="einstellungen-adresse" title={t('address')}>
            <div className={styles.setting}>
              <b>{host}</b>
              <small>{t('addressText')}</small>
              <Button variant="line" size="small" icon="copy" onClick={props.onCopy}>
                {t('copy')}
              </Button>
            </div>
          </Card>
          <DiscoverySettings view={view} onDiscovery={props.onDiscovery} />
        </div>
        <div className={styles.stack}>
          <Card id="einstellungen-exporte" title={t('data')}>
            {!secondFactor && (
              <p className={styles.factor}>
                {t('secondFactor')}
                <br />
                <a href={securityPathFrom(studioPath('settings'))}>{t('secondFactorAction')}</a>
              </p>
            )}
            <div className={styles.setting}>
              <b>{t('exportMembers')}</b>
              <small>{t('exportMembersText')}</small>
              <ExportLink
                kind="members"
                creatorId={view.creatorId}
                nothing={studio.members.total === 0 ? t('noMembersToExport') : null}
                secondFactor={secondFactor}
                label={t('csv')}
                subject={t('exportMembers')}
              />
            </div>
            <div className={styles.setting}>
              <b>{t('exportPayments')}</b>
              <small>{t('exportPaymentsText')}</small>
              <ExportLink
                kind="payments"
                creatorId={view.creatorId}
                nothing={studio.recentPayments.length === 0 ? t('noPaymentsToExport') : null}
                secondFactor={secondFactor}
                label={t('csv')}
                subject={t('exportPayments')}
              />
            </div>
            <div className={styles.setting}>
              <b>{t('exportContent')}</b>
              <small>{t('exportContentText')}</small>
              <ExportLink
                kind="content"
                creatorId={view.creatorId}
                nothing={null}
                secondFactor={secondFactor}
                label={t('json')}
                subject={t('exportContent')}
              />
            </div>
          </Card>
          <Card id="einstellungen-konto" title={t('account')}>
            <div className={styles.setting}>
              <b>{t('library')}</b>
              <small>{t('libraryText')}</small>
              <ButtonLink variant="line" size="small" href={LIBRARY_PATH}>
                {t('open')}
              </ButtonLink>
            </div>
            <div className={styles.setting}>
              <b>{t('security')}</b>
              <small>{t('securityText')}</small>
              <ButtonLink
                variant="line"
                size="small"
                href={securityPathFrom(studioPath('settings'))}
              >
                {t('open')}
              </ButtonLink>
            </div>
            <div className={styles.setting}>
              <b>{t('notifications')}</b>
              <small>{t('notificationsText')}</small>
              <ButtonLink variant="line" size="small" href={NOTIFICATIONS_PATH}>
                {t('open')}
              </ButtonLink>
            </div>
            <div className={styles.setting}>
              <b>{t('myData')}</b>
              <small>{t('myDataText')}</small>
              <ButtonLink variant="line" size="small" href={DATA_PATH}>
                {t('open')}
              </ButtonLink>
            </div>
          </Card>
          <Card id="einstellungen-spaeter" title={t('later')}>
            <Later name={t('team')} text={t('teamText')} />
            <Later name={t('links')} text={t('linksText')} />
            <Later name={t('api')} text={t('apiText')} />
          </Card>
        </div>
      </div>
    </>
  );
}
