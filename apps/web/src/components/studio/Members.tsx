'use client';

import {
  MEMBER_NOTE_MAX_LENGTH,
  memberNoteTooLong,
  normalizeMemberNote,
  PLATFORM_TIME_ZONE,
} from '@aera/domain';
import {
  Badge,
  Button,
  Card,
  ChipGroup,
  Dialog,
  Icon,
  Spinner,
  TextAreaField,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { callApi } from '../../auth/api';
import { useNow } from '../inbox/useNow';
import { useDay } from '../page/PostCards';
import type { PageEditorView } from '../page/model';
import { useGeneralError } from '../onboarding/steps/common';
import { useConverted } from './Income';
import {
  channelText,
  memberEventText,
  memberHistory,
  memberInitials,
  memberRowStatus,
  membersQuery,
  withMorePeople,
  type GiftRefusal,
  type MemberDetailView,
  type MemberEventView,
  type MemberPageView,
  type MemberRowView,
  type MemberView,
  type StudioView,
} from './model';
import { ExportLink, Head, None } from './parts';
import styles from './Studio.module.css';

/** Typing in the member search rests this long before the list is asked again. */
const SEARCH_DELAY_MS = 250;
/** The column on the right stands beside the list from this width; below, under it. */
const SIDE_BY_SIDE = '(min-width: 1181px)';

type MembersTexts = ReturnType<typeof useTranslations<'studio.members'>>;

/** The latest value of something that changes with every render, for effects that should not. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

export interface MembersAreaProps {
  heading: RefObject<HTMLHeadingElement | null>;
  studio: StudioView;
  view: PageEditorView;
  csrfToken: string;
  secondFactor: boolean;
  general: (code: string) => string;
  /** «Stufe anlegen» in the empty state. */
  onAddTier: () => void;
  /** «Nachricht schreiben»: the conversation in Community › Postfach. */
  onConversation: (conversationId: string) => void;
  /** The search to start with, from the side panel's search (F-87). */
  initialSearch?: string;
}

/**
 * Studio › Mitglieder (PRD ST-4; images of 16.12.2026): the search and the
 * segments with their sizes above the list, the members with what they paid
 * in all, and the selected member on the right with their figures, the
 * team's note, their latest bookings and the way to their conversation.
 * Who is a member and what they paid comes from the API.
 */
export function MembersArea(props: MembersAreaProps) {
  const { heading, studio, view, general, secondFactor } = props;
  const t = useTranslations('studio.members');
  const nav = useTranslations('studio.nav');
  const studioT = useTranslations('studio');
  const offersT = useTranslations('studio.offers');
  const settingsT = useTranslations('studio.settings');
  const toast = useToast();
  const now = useNow();
  const converted = useConverted();
  const sinceMonth = useMonthYear();
  const [segment, setSegment] = useState('all');
  const [search, setSearch] = useState(props.initialSearch ?? '');
  const [asked, setAsked] = useState(props.initialSearch ?? '');
  const [page, setPage] = useState<(MemberPageView & { query: string }) | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const last = useRef(0);
  // The first member of a page loaded with «Mehr laden», focused once it is drawn.
  const focusNext = useRef<string | null>(null);
  const told = useLatest(general);
  const detailHeading = useRef<HTMLDivElement>(null);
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

  // As in the images, the first member of the list is open until another is chosen.
  const members = page?.members ?? [];
  const shown =
    selected !== null && members.some((member) => member.userId === selected)
      ? selected
      : (members[0]?.userId ?? null);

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

  function choose(userId: string) {
    setSelected(userId);
    // Under the list on narrow screens: the member's column comes into view.
    if (!window.matchMedia(SIDE_BY_SIDE).matches) {
      requestAnimationFrame(() => detailHeading.current?.focus());
    }
  }

  function noteSaved(member: MemberView) {
    setPage((current) =>
      current === null
        ? current
        : {
            ...current,
            members: current.members.map((entry) =>
              entry.userId === member.userId ? { ...entry, note: member.note } : entry,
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
                  onClick={props.onAddTier}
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

  const sizes = page?.segments;
  const sizeOf = (count: number | undefined) => count ?? '…';
  const tierSizes = new Map(sizes?.tiers.map((entry) => [entry.tierId, entry.count]));
  const segments = [
    { value: 'all', label: t('filterAll', { count: sizeOf(sizes?.all) }) },
    { value: 'new', label: t('filterNew', { count: sizeOf(sizes?.new) }) },
    { value: 'past_due', label: t('filterPastDue', { count: sizeOf(sizes?.past_due) }) },
    { value: 'canceling', label: t('filterCanceling', { count: sizeOf(sizes?.canceling) }) },
    { value: 'ended', label: t('filterCancelled', { count: sizeOf(sizes?.ended) }) },
    // A tier is a segment of its own while it has members (template «Mein Bereich»).
    ...view.tiers
      .filter((tier) => sizes === undefined || tierSizes.has(tier.id))
      .map((tier) => ({
        value: `tier:${tier.id}`,
        label: t('filterTier', { name: tier.name, count: sizeOf(tierSizes.get(tier.id)) }),
      })),
  ];
  const open = members.find((member) => member.userId === shown) ?? null;
  return (
    <>
      <Head
        heading={heading}
        title={nav('members')}
        sub={studioT('subtitle.members')}
        action={exportLink}
      />
      <div className={styles.memberTools}>
        <input
          className={`${styles.search} ${styles.postSearch}`}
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
      <div className={styles.split}>
        <Card title={nav('members')} className={styles.listCard}>
          {page === null ? (
            <Spinner />
          ) : members.length === 0 ? (
            <None title={t('nobody')}>{t('nobodyText')}</None>
          ) : (
            <div
              className={[styles.tableWrap, loading && styles.loading].filter(Boolean).join(' ')}
            >
              <table className={`${styles.grid} ${styles.membersGrid}`}>
                <thead>
                  <tr>
                    <th>{t('columnMember')}</th>
                    <th>{t('columnTier')}</th>
                    <th className={styles.hideS}>{t('columnSince')}</th>
                    <th className={`${styles.num} ${styles.hideS}`}>{t('columnRevenue')}</th>
                    <th>{t('columnStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <MemberRow
                      key={member.userId}
                      member={member}
                      selected={member.userId === shown}
                      now={now}
                      since={sinceMonth(member.since)}
                      revenue={converted(member.revenue)}
                      onChoose={() => choose(member.userId)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {page !== null && members.length > 0 && (
            <p className={styles.range} aria-live="polite">
              {t('range', { shown: members.length, total: page.matching })}
            </p>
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
          <MemberDetail
            key={open.userId}
            member={open}
            creatorId={view.creatorId}
            csrfToken={props.csrfToken}
            inboxOn={studio.areasOn.includes('inbox')}
            headingRef={detailHeading}
            onSaved={noteSaved}
            onConversation={props.onConversation}
          />
        )}
      </div>
    </>
  );
}

/**
 * Template: «03.2026», the month and year in Zurich. German writes them with
 * a point; the formatter would write «03/2026». English keeps its own form.
 */
export function useMonthYear(): (iso: string) => string {
  const format = useFormatter();
  const locale = useLocale();
  return (iso) => {
    const options = { month: '2-digit', year: 'numeric', timeZone: PLATFORM_TIME_ZONE } as const;
    if (!locale.startsWith('de')) return format.dateTime(new Date(iso), options);
    const parts = new Intl.DateTimeFormat(locale, options).formatToParts(new Date(iso));
    const part = (type: 'month' | 'year') => parts.find((entry) => entry.type === type)?.value;
    return `${part('month')}.${part('year')}`;
  };
}

/** Template: «12.12.», the day and month in Zurich. */
function useDayMonth(): (iso: string) => string {
  const format = useFormatter();
  return (iso) =>
    format.dateTime(new Date(iso), {
      day: '2-digit',
      month: '2-digit',
      timeZone: PLATFORM_TIME_ZONE,
    });
}

/** Template: «7. Dezember 2026», for the dates of a pause or a cancellation. */
function useLongDay(): (iso: string) => string {
  const format = useFormatter();
  return (iso) =>
    format.dateTime(new Date(iso), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: PLATFORM_TIME_ZONE,
    });
}

/** How a member is named: the display name, else the e-mail address, else «Gelöschtes Konto». */
function memberLabel(member: MemberView, t: MembersTexts): string {
  if (member.email === null) return t('deletedAccount');
  return member.name ?? member.email;
}

/**
 * The status in the list (images of 16.12.2026): «Aktiv», «Neu», «Zahlung
 * fehlgeschlagen», «Kündigt per 31.12.»; and paused or cancelled.
 */
function MemberBadge({ member, now }: { member: MemberView; now: Date }) {
  const t = useTranslations('studio.members');
  const dayMonth = useDayMonth();
  const status = memberRowStatus(member, now);
  switch (status) {
    case 'new':
      return <span className={styles.newBadge}>{t('statusNew')}</span>;
    case 'active':
      return <Badge tone="live">{t('statusActive')}</Badge>;
    case 'past_due':
      return <Badge tone="warn">{t('statusPastDue')}</Badge>;
    case 'paused':
      return <Badge>{t('statusPaused')}</Badge>;
    case 'canceled':
      return (
        <Badge tone="off">
          {member.endsAt === null
            ? t('statusCancelled')
            : t('cancelsOn', { date: dayMonth(member.endsAt) })}
        </Badge>
      );
    case 'ended':
      return <Badge tone="off">{t('statusCancelled')}</Badge>;
  }
}

/** The status in the member's column, with its dates. */
function memberStatusText(
  member: MemberView,
  t: MembersTexts,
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

function MemberRow({
  member,
  selected,
  now,
  since,
  revenue,
  onChoose,
}: {
  member: MemberRowView;
  selected: boolean;
  now: Date;
  since: string;
  revenue: string;
  onChoose: () => void;
}) {
  const t = useTranslations('studio.members');
  const label = memberLabel(member, t);
  return (
    <tr data-selected={selected ? '' : undefined}>
      <td>
        <span className={styles.memberCell}>
          <span className={styles.initials} aria-hidden="true">
            {memberInitials(label)}
          </span>
          <span>
            <button
              type="button"
              className={styles.link}
              data-member={member.userId}
              aria-current={selected ? 'true' : undefined}
              onClick={onChoose}
            >
              {label}
            </button>
            {/* The name, with the e-mail address small below it (F-46). */}
            {member.email !== null && member.name !== null && <small>{member.email}</small>}
          </span>
        </span>
      </td>
      <td>{member.tier.name ?? t('tierGone')}</td>
      <td className={styles.hideS}>{since}</td>
      <td className={`${styles.num} ${styles.hideS}`}>{revenue}</td>
      <td>
        <MemberBadge member={member} now={now} />
      </td>
    </tr>
  );
}

const GIFT_REFUSALS: readonly GiftRefusal[] = [
  'not_active',
  'recovery',
  'trial',
  'canceling',
  'scheduled',
  'no_membership',
  'page_closing',
  'tier_closing',
];

function isGiftRefusal(code: string): code is GiftRefusal {
  return (GIFT_REFUSALS as readonly string[]).includes(code);
}

/** A booking of the history in words (images of 16.12.2026). */
function useEventText(): (event: MemberEventView) => string {
  const t = useTranslations('studio.members');
  const kinds = useTranslations('studio.income.kinds');
  return (event) => {
    const text = memberEventText(event);
    switch (text.kind) {
      case 'purchase':
        return t('eventPurchase', { subject: text.subject });
      case 'payment':
        return text.tier === null ? t('eventPaymentGone') : t('eventPayment', { tier: text.tier });
      case 'change':
        return t('eventChange', { from: text.from, to: text.to ?? t('tierGone') });
      case 'paid':
        return kinds(text.revenueKind);
      case 'refund':
      case 'dispute':
      case 'refundFailed':
      case 'disputeWon': {
        const what = text.subject ?? kinds(text.revenueKind);
        const key = {
          refund: 'eventRefund',
          dispute: 'eventDispute',
          refundFailed: 'eventRefundFailed',
          disputeWon: 'eventDisputeWon',
        } as const;
        return t(key[text.kind], { what });
      }
    }
  };
}

/**
 * The member chosen in the list (images of 16.12.2026): what they paid, how
 * often they bought and paid for a message, where they came from, the
 * team's note, their latest bookings and «Nachricht schreiben» when the
 * inbox holds a conversation with them.
 */
function MemberDetail({
  member,
  creatorId,
  csrfToken,
  inboxOn,
  headingRef,
  onSaved,
  onConversation,
}: {
  member: MemberRowView;
  creatorId: string;
  csrfToken: string;
  inboxOn: boolean;
  headingRef: RefObject<HTMLDivElement | null>;
  onSaved: (member: MemberView) => void;
  onConversation: (conversationId: string) => void;
}) {
  const t = useTranslations('studio.members');
  const channels = useTranslations('studio.channels');
  const common = useTranslations('common');
  const toast = useToast();
  const general = useGeneralError();
  const converted = useConverted();
  const sinceMonth = useMonthYear();
  const dayMonth = useDayMonth();
  const longDay = useLongDay();
  const eventText = useEventText();
  const [detail, setDetail] = useState<MemberDetailView | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState(member.note ?? '');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [asking, setAsking] = useState(false);
  const [giving, setGiving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(0);
  const noteId = useId();
  const historyId = useId();
  const url = `/v1/creators/${creatorId}/members/${encodeURIComponent(member.userId)}`;

  useEffect(() => {
    let current = true;
    void callApi<MemberDetailView>(url).then((result) => {
      if (!current) return;
      if (result.ok) setDetail(result.data);
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [url, loaded]);

  /** «Gratis-Monat schenken» (F-92, point 4), once the team confirmed it. */
  function give() {
    if (giving) return;
    setGiving(true);
    setRefused(null);
    void callApi<{ dueAfter: string }>(`${url}/gift`, { method: 'POST', csrfToken }).then(
      (result) => {
        setGiving(false);
        setAsking(false);
        // What the member's column shows is read again: the payment moved, or why not.
        setLoaded((count) => count + 1);
        if (result.ok) {
          toast.show(t('giftGiven', { date: longDay(result.data.dueAfter) }));
          return;
        }
        setRefused(
          isGiftRefusal(result.code)
            ? t('giftProblem', { problem: result.code })
            : general(result.code),
        );
      },
    );
  }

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
    void callApi<MemberView>(`${url}/note`, {
      method: 'PUT',
      csrfToken,
      body: { text },
    }).then((result) => {
      setSaving(false);
      if (!result.ok) {
        if (result.code === 'note_too_long') setTooLong(true);
        else setProblem(general(result.code));
        return;
      }
      onSaved(result.data);
      setNote(result.data.note ?? '');
      toast.show(text === '' ? t('noteRemoved') : t('noteSaved'));
    });
  }

  const label = memberLabel(member, t);
  const deleted = member.email === null;
  const tier = member.tier.name ?? t('tierGone');
  return (
    <Card
      className={styles.memberCard}
      title={
        <span className={styles.memberHead} ref={headingRef} tabIndex={-1}>
          <span className={`${styles.initials} ${styles.initialsLarge}`} aria-hidden="true">
            {memberInitials(label)}
          </span>
          <span>{label}</span>
        </span>
      }
      sub={t('tierSince', { tier, date: sinceMonth(member.since) })}
    >
      {member.email !== null && member.name !== null && (
        <p className={styles.memberMail}>{member.email}</p>
      )}
      <dl className={styles.memberFacts} aria-label={t('detailLabel', { name: label })}>
        <div>
          <dt>{t('revenue')}</dt>
          <dd>{converted(detail?.revenue ?? member.revenue)}</dd>
        </div>
        <div>
          <dt>{t('purchases')}</dt>
          <dd>{detail === null ? '…' : detail.purchases}</dd>
        </div>
        <div>
          <dt>{t('messages')}</dt>
          <dd>{detail === null ? '…' : detail.messages}</dd>
        </div>
        <div data-member-origin>
          <dt>{t('origin')}</dt>
          <dd>{channelText(member.origin, channels)}</dd>
        </div>
        <div>
          <dt>{t('status')}</dt>
          <dd>{memberStatusText(member, t, longDay)}</dd>
        </div>
      </dl>
      {deleted ? (
        <p className={styles.gone}>{t('deletedText')}</p>
      ) : (
        <form className={styles.memberNote} onSubmit={submit} noValidate>
          <TextAreaField
            id={noteId}
            label={t('note')}
            hint={t('noteHint')}
            error={tooLong ? t('noteTooLong', { max: MEMBER_NOTE_MAX_LENGTH }) : undefined}
            value={note}
            rows={3}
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
          <Button type="submit" variant="line" size="small" loading={saving}>
            {t('saveNote')}
          </Button>
        </form>
      )}
      <section className={styles.history} aria-labelledby={historyId}>
        <h3 id={historyId}>{t('history')}</h3>
        {failed ? (
          <p className={styles.problem} role="alert">
            {t('detailFailed')}
          </p>
        ) : detail === null ? (
          <Spinner />
        ) : detail.history.length === 0 && detail.gifts.length === 0 ? (
          <p className={styles.historyNone}>{t('historyNone')}</p>
        ) : (
          <ol>
            {memberHistory(detail).map((entry) =>
              entry.kind === 'booking' ? (
                <li key={entry.event.id}>
                  <time dateTime={entry.at}>{dayMonth(entry.at)}</time>
                  <span>{eventText(entry.event)}</span>
                </li>
              ) : (
                <li key={entry.gift.id}>
                  <time dateTime={entry.at}>{dayMonth(entry.at)}</time>
                  <span>{t('eventGift', { date: longDay(entry.gift.dueAfter) })}</span>
                </li>
              ),
            )}
          </ol>
        )}
      </section>
      {detail !== null && detail.gift.until !== null && (
        <p className={styles.giftRunning}>
          {t('giftRunning', { date: longDay(detail.gift.until) })}
        </p>
      )}
      {detail !== null &&
        detail.gift.problem !== null &&
        detail.gift.problem !== 'no_membership' &&
        refused === null && (
          <p className={styles.giftHint}>{t('giftProblem', { problem: detail.gift.problem })}</p>
        )}
      {refused !== null && (
        <p className={styles.problem} role="alert">
          {refused}
        </p>
      )}
      {((inboxOn && detail?.conversationId != null) ||
        (detail !== null && detail.gift.problem === null && !deleted)) && (
        <div className={styles.memberActions}>
          {inboxOn && detail?.conversationId != null && (
            <Button
              variant="line"
              size="small"
              onClick={() => {
                if (detail.conversationId !== null) onConversation(detail.conversationId);
              }}
            >
              {t('writeMessage')}
            </Button>
          )}
          {detail !== null && detail.gift.problem === null && !deleted && (
            <Button
              variant="line"
              size="small"
              onClick={() => {
                setRefused(null);
                setAsking(true);
              }}
            >
              {t('giveMonth')}
            </Button>
          )}
        </div>
      )}
      <Dialog
        open={asking}
        onClose={() => {
          if (!giving) setAsking(false);
        }}
        title={t('giftTitle')}
        lede={t('giftText', {
          name: label,
          due: detail?.gift.due == null ? '' : longDay(detail.gift.due),
          dueAfter: detail?.gift.dueAfter == null ? '' : longDay(detail.gift.dueAfter),
        })}
        closeLabel={common('close')}
        actions={
          <>
            <Button variant="line" disabled={giving} onClick={() => setAsking(false)}>
              {common('cancel')}
            </Button>
            <Button variant="black" loading={giving} onClick={give}>
              {t('giftConfirm')}
            </Button>
          </>
        }
      />
    </Card>
  );
}

/**
 * A member in a dialog, from a task on «Start» (payment recovery, section
 * 21): tier, since, status and origin, with the team's note.
 */
export function MemberDialog({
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
