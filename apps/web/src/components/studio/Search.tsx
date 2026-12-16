'use client';

import { PLATFORM_TIME_ZONE } from '@aera/domain';
import { Badge, Card, Spinner, TextButton } from '@aera/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent, type RefObject } from 'react';
import { callApi } from '../../auth/api';
import { useNow } from '../inbox/useNow';
import type { PostEditView } from '../page/model';
import type { IncomeBookingView } from './income';
import { PaymentDialog, titleOf, useFan, useMoney, useRowWords } from './Income';
import {
  memberInitials,
  postStateAt,
  searchGroupsOf,
  searchTextOf,
  STUDIO_SEARCH_MAX,
  studioSearchPath,
  type MemberView,
  type StudioSearchView,
  type StudioView,
} from './model';
import { Head, None } from './parts';
import styles from './Studio.module.css';

/**
 * The search at the foot of the side panel (images of 16.12.2026, F-87),
 * and in «Mehr» on the phone. It searches once it is sent, with two
 * characters or more.
 */
export function SideSearch({
  initial,
  onSearch,
}: {
  initial: string;
  onSearch: (text: string) => void;
}) {
  const t = useTranslations('studio.search');
  const [typed, setTyped] = useState(initial);
  const [short, setShort] = useState(false);
  const hintId = useId();

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = searchTextOf(typed);
    setShort(text === null);
    if (text !== null) onSearch(text);
  }

  return (
    <form role="search" className={styles.sideSearch} onSubmit={send} noValidate>
      <input
        className={`${styles.search} ${styles.postSearch}`}
        type="search"
        name="q"
        value={typed}
        maxLength={STUDIO_SEARCH_MAX}
        placeholder={t('field')}
        aria-label={t('label')}
        aria-describedby={hintId}
        aria-invalid={short || undefined}
        enterKeyHint="search"
        onChange={(event) => {
          setTyped(event.target.value);
          if (short) setShort(false);
        }}
      />
      <small id={hintId} className={short ? styles.sideSearchError : 'sr-only'}>
        {short ? t('tooShort') : t('hint')}
      </small>
    </form>
  );
}

/** The answer to one search: its hits, or that it failed. */
interface Answer {
  /** The search and attempt it answers; another one is still on its way. */
  readonly key: string;
  readonly view: StudioSearchView | null;
}

/** The hits of a search: posts, members and payments, five of each. */
export function SearchArea({
  heading,
  creatorId,
  query,
  studio,
  onPost,
  onMember,
  onAllPosts,
  onAllMembers,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  creatorId: string;
  query: string;
  studio: StudioView;
  /** Opens the post in the editor, as «Inhalte» does. */
  onPost: (postId: string) => Promise<void>;
  /** Opens «Mitglieder» with this member. */
  onMember: (member: MemberView) => void;
  /** Opens «Inhalte» with the search. */
  onAllPosts: () => void;
  /** Opens «Mitglieder» with the search. */
  onAllMembers: () => void;
}) {
  const t = useTranslations('studio.search');
  const studioT = useTranslations('studio');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const groups = searchGroupsOf(studio.nav);
  const key = `${attempt}:${query}`;

  useEffect(() => {
    let current = true;
    void callApi<StudioSearchView>(studioSearchPath(creatorId, query)).then((result) => {
      if (!current) return;
      setAnswer({ key: `${attempt}:${query}`, view: result.ok ? result.data : null });
    });
    return () => {
      current = false;
    };
  }, [creatorId, query, attempt]);

  const state =
    answer === null || answer.key !== key
      ? ({ kind: 'loading' } as const)
      : answer.view === null
        ? ({ kind: 'failed' } as const)
        : ({ kind: 'shown', view: answer.view } as const);
  const view = state.kind === 'shown' ? state.view : null;
  const found =
    view !== null &&
    groups.some((group) =>
      group === 'posts'
        ? view.posts.length > 0
        : group === 'members'
          ? view.members.length > 0
          : view.payments.length > 0,
    );

  return (
    <>
      <Head heading={heading} title={t('title')} sub={t('sub', { query })} />
      <div aria-live="polite" aria-busy={state.kind === 'loading'}>
        {state.kind === 'loading' && <Spinner label={t('loading')} />}
        {state.kind === 'failed' && (
          <p className={styles.none} role="alert">
            <b>{t('failed')}</b>
            <TextButton onClick={() => setAttempt((count) => count + 1)}>
              {studioT('retry')}
            </TextButton>
          </p>
        )}
        {view !== null && !found && (
          <Card title={t('title')}>
            <None title={t('nothing')}>{t('nothingText', { query })}</None>
          </Card>
        )}
        {view !== null && found && (
          <div className={styles.searchGroups} data-search-results>
            {groups.includes('posts') && (
              <PostHits
                posts={view.posts}
                more={view.more.posts}
                onPost={onPost}
                onAll={onAllPosts}
              />
            )}
            {groups.includes('members') && (
              <MemberHits
                members={view.members}
                more={view.more.members}
                onMember={onMember}
                onAll={onAllMembers}
              />
            )}
            {groups.includes('payments') && (
              <PaymentHits payments={view.payments} more={view.more.payments} />
            )}
          </div>
        )}
      </div>
    </>
  );
}

function PostHits({
  posts,
  more,
  onPost,
  onAll,
}: {
  posts: StudioSearchView['posts'];
  more: boolean;
  onPost: (postId: string) => Promise<void>;
  onAll: () => void;
}) {
  const t = useTranslations('studio.search');
  const contentT = useTranslations('studio.content');
  const postsT = useTranslations('posts');
  const format = useFormatter();
  const now = useNow();
  const [opening, setOpening] = useState<string | null>(null);
  return (
    <Card
      title={t('posts')}
      action={more ? <TextButton onClick={onAll}>{t('allPosts')}</TextButton> : undefined}
    >
      {posts.length === 0 ? (
        <p className={styles.searchNone}>{t('noPosts')}</p>
      ) : (
        <ul className={styles.searchList} data-search-group="posts">
          {posts.map((post) => {
            const state = postStateAt(post as Pick<PostEditView, 'status' | 'publishAt'>, now);
            return (
              <li key={post.id}>
                <button
                  type="button"
                  className={styles.link}
                  aria-busy={opening === post.id || undefined}
                  onClick={async () => {
                    if (opening !== null) return;
                    setOpening(post.id);
                    await onPost(post.id);
                    setOpening(null);
                  }}
                >
                  {post.title}
                </button>
                {state === 'live' ? (
                  <small>{postsT('status.published')}</small>
                ) : state === 'scheduled' && post.publishAt !== null ? (
                  <Badge tone="warn">
                    {contentT('scheduledOn', {
                      date: format.dateTime(new Date(post.publishAt), {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'numeric',
                        timeZone: PLATFORM_TIME_ZONE,
                      }),
                    })}
                  </Badge>
                ) : (
                  <Badge tone="draft">{postsT('status.draft')}</Badge>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function MemberHits({
  members,
  more,
  onMember,
  onAll,
}: {
  members: readonly MemberView[];
  more: boolean;
  onMember: (member: MemberView) => void;
  onAll: () => void;
}) {
  const t = useTranslations('studio.search');
  const membersT = useTranslations('studio.members');
  return (
    <Card
      title={t('members')}
      action={more ? <TextButton onClick={onAll}>{t('allMembers')}</TextButton> : undefined}
    >
      {members.length === 0 ? (
        <p className={styles.searchNone}>{t('noMembers')}</p>
      ) : (
        <ul className={styles.searchList} data-search-group="members">
          {members.map((member) => {
            // As the member list: the chosen name, else the address (F-46).
            const name = member.name ?? member.email ?? membersT('deletedAccount');
            return (
              <li key={member.userId}>
                <span className={styles.initials} aria-hidden="true">
                  {memberInitials(name)}
                </span>
                <span className={styles.searchText}>
                  <button
                    type="button"
                    className={styles.link}
                    aria-label={t('openMember', { name })}
                    onClick={() => onMember(member)}
                  >
                    {name}
                  </button>
                  {member.name !== null && member.email !== null && <small>{member.email}</small>}
                </span>
                {member.tier.name !== null && <small>{member.tier.name}</small>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function PaymentHits({
  payments,
  more,
}: {
  payments: readonly IncomeBookingView[];
  more: boolean;
}) {
  const t = useTranslations('studio.search');
  const format = useFormatter();
  const money = useMoney();
  const fan = useFan();
  const words = useRowWords();
  const [open, setOpen] = useState<IncomeBookingView | null>(null);
  return (
    <Card title={t('payments')}>
      {payments.length === 0 ? (
        <p className={styles.searchNone}>{t('noPayments')}</p>
      ) : (
        <ul className={styles.searchList} data-search-group="payments">
          {payments.map((payment) => (
            <li key={payment.id}>
              <span className={styles.searchText}>
                <button type="button" className={styles.link} onClick={() => setOpen(payment)}>
                  {titleOf(words({ type: 'booking', booking: payment }))}
                </button>
                <small>
                  {fan(payment.fan)}
                  {', '}
                  {format.dateTime(new Date(payment.bookedAt), {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                    timeZone: PLATFORM_TIME_ZONE,
                  })}
                  {payment.documentNumber !== null && `, ${payment.documentNumber}`}
                </small>
              </span>
              <b className={styles.searchAmount}>{money(payment.gross, payment.currency)}</b>
            </li>
          ))}
        </ul>
      )}
      {more && <p className={styles.footnote}>{t('morePayments')}</p>}
      {open !== null && (
        <PaymentDialog row={{ type: 'booking', booking: open }} onClose={() => setOpen(null)} />
      )}
    </Card>
  );
}
