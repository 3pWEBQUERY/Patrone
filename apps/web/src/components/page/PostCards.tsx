'use client';

import { parseText, SEARCH_MAX_LENGTH, tagKey, type Inline } from '@aera/domain';
import { Badge, Button, ChipGroup, EmptyState, Icon, Spinner, TextButton } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { linkedPostId } from '../library/model';
import { ResumingMedia } from '../library/ResumingMedia';
import { useGeneralError } from '../onboarding/steps/common';
import {
  lengthOf,
  mediaSource,
  type CollectionFanView,
  type FanPostsView,
  type LockedPreview,
  type PostEditView,
  type PostFanMedia,
  type PostFanView,
  type PostPageView,
  type Price,
} from './model';
import { fileSizeText, priceText } from './offers';
import {
  accessLabel,
  durationText,
  earlyNoteFor,
  GLASS_WIDTHS,
  glassLines,
  glassTiles,
  filtering,
  imageSources,
  NO_POST_FILTER,
  pagePostPath,
  PAYWALL_CLASS,
  pollShares,
  postAnchor,
  postDate,
  postsPath,
  showsGlass,
  unlockOffer,
  type AccessLabel,
  type PostFilter,
} from './posts';
import { useViewReports } from './views';
import { postPurchase } from './purchase';
import { useJoin } from './Joining';
import { useFollow } from './Following';
import { SectionLink } from './Views';
import { usePageClosing } from './Closing';
import { usePurchase } from './Purchasing';
import { PostFoot } from './Comments';
import { ReportButton } from './Reporting';
import styles from './Page.module.css';

/**
 * Posts as cards (template: postCard). The editor sees every post with its
 * status, who may read it and where the paywall mark cuts the text; fans
 * get what the API hands out: the free part, and over the locked part a
 * frosted glass with placeholder lines and the way in, the blurred previews
 * of locked pictures and what the creator lets show of the rest (M-1 to
 * M-9). The locked text never reaches a fan who may not read it (rule 4).
 */

/** A day as the template shows it: «11. Dezember», with the year when it is another one. */
export function useDay(): (iso: string, withTime?: boolean) => string {
  const format = useFormatter();
  return (iso, withTime = false) => {
    const date = new Date(iso);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return format.dateTime(date, {
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    });
  };
}

/** Who may read a post, in words (template: accessLabel); the studio's lists show it too. */
export function useAccessText(): (label: AccessLabel) => string {
  const t = useTranslations('posts');
  const locale = useLocale();
  const money = (price: Price) => priceText(price, locale);
  return (label) => {
    switch (label.kind) {
      case 'public':
        return t('label.public');
      case 'purchase':
        return label.price === null
          ? t('label.purchaseOnly')
          : t('label.purchase', { price: money(label.price) });
      case 'members':
      case 'followers':
        return label.single === null
          ? t(`label.${label.kind}`)
          : t(`label.${label.kind}Single`, { price: money(label.single) });
      case 'tiers': {
        if (label.names.length === 0) {
          return label.single === null
            ? t('label.members')
            : t('label.membersSingle', { price: money(label.single) });
        }
        const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(label.names);
        return label.single === null
          ? t('label.tiers', { names })
          : t('label.tiersSingle', { names, price: money(label.single) });
      }
    }
  };
}

function AccessBadge({ label }: { label: AccessLabel }) {
  const text = useAccessText()(label);
  return label.kind === 'public' ? <Badge>{text}</Badge> : <Badge icon="lock">{text}</Badge>;
}

function Inlines({ parts }: { parts: readonly Inline[] }) {
  return parts.map((part, index) => {
    switch (part.kind) {
      case 'text':
        return <Fragment key={index}>{part.text}</Fragment>;
      case 'strong':
        return (
          <strong key={index}>
            <Inlines parts={part.children} />
          </strong>
        );
      case 'em':
        return (
          <em key={index}>
            <Inlines parts={part.children} />
          </em>
        );
      case 'link':
        // A creator's link leads off the platform: no ranking credit, no
        // referrer, no access to this window (§31 part 3c).
        return (
          <a key={index} href={part.href} rel="nofollow ugc noopener noreferrer" target="_blank">
            <Inlines parts={part.children} />
          </a>
        );
    }
  });
}

/**
 * A post's text with its marks (bold, italic, links, lists). It is built
 * from `parseText` as elements, never set as HTML.
 */
export function PostText({ text, className }: { text: string; className?: string }) {
  if (text === '') return null;
  return (
    <div className={[styles.postBody, className].filter(Boolean).join(' ')}>
      {parseText(text).map((block, index) =>
        block.kind === 'list' ? (
          <ul key={index}>
            {block.items.map((item, at) => (
              <li key={at}>
                <Inlines parts={item} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            {block.lines.map((line, at) => (
              <Fragment key={at}>
                {at > 0 && <br />}
                <Inlines parts={line} />
              </Fragment>
            ))}
          </p>
        ),
      )}
    </div>
  );
}

// ── In «Mein Bereich» ──────────────────────────────────────────────────

export interface EditorPostsProps {
  posts: PostPageView;
  main: string;
  tierNames: ReadonlyMap<string, string>;
  /** The chosen posts while several are changed at once; null otherwise. */
  selection: ReadonlySet<string> | null;
  loadingMore: boolean;
  onWrite: () => void;
  onEdit: (id: string) => void;
  onSelecting: (on: boolean) => void;
  onSelect: (id: string, on: boolean) => void;
  onBulk: () => void;
  onMore: () => void;
  /** «Milchglas einstellen» (M-7). */
  onGlass: () => void;
  /** «Sammlungen» (I-5). */
  onCollections: () => void;
  /** Holds a published post at the top for fans, or lets it go (F-46). */
  onPin: (id: string, pinned: boolean) => void;
}

/** The section «Beiträge» in edit mode: every post, drafts included, newest first. */
export function EditorPosts({
  posts,
  main,
  tierNames,
  selection,
  loadingMore,
  onWrite,
  onEdit,
  onSelecting,
  onSelect,
  onBulk,
  onMore,
  onGlass,
  onCollections,
  onPin,
}: EditorPostsProps) {
  const t = useTranslations('posts');
  const pageT = useTranslations('page');
  const glassT = useTranslations('glass');
  const collectionsT = useTranslations('collections');
  if (posts.posts.length === 0) {
    return (
      <EmptyState
        title={pageT('empty.postsTitle')}
        action={
          <Button variant="line" size="small" icon="plus" data-create="post" onClick={onWrite}>
            {pageT('empty.postsAction')}
          </Button>
        }
      >
        {pageT('empty.postsText')}
      </EmptyState>
    );
  }
  const count = selection?.size ?? 0;
  return (
    <>
      {selection === null ? (
        // New posts come from «Erstellen», as in the template; only the empty state has its own button.
        <div className={styles.postTools}>
          <TextButton data-glass="open" onClick={onGlass}>
            {glassT('open')}
          </TextButton>
          <TextButton data-collections="open" onClick={onCollections}>
            {collectionsT('open')}
          </TextButton>
          <TextButton data-selecting="on" onClick={() => onSelecting(true)}>
            {t('select')}
          </TextButton>
        </div>
      ) : (
        <div className={styles.postTools} role="group" aria-label={t('select')}>
          <span className={styles.selected} aria-live="polite">
            {t('selected', { count })}
          </span>
          <Button size="small" disabled={count === 0} onClick={onBulk}>
            {t('bulkOpen')}
          </Button>
          <TextButton data-selecting="off" onClick={() => onSelecting(false)}>
            {t('selectDone')}
          </TextButton>
        </div>
      )}
      <div className={styles.posts}>
        {posts.posts.map((post) => (
          <EditorPostCard
            key={post.id}
            post={post}
            main={main}
            tierNames={tierNames}
            selected={selection === null ? null : selection.has(post.id)}
            onSelect={(on) => onSelect(post.id, on)}
            onEdit={() => onEdit(post.id)}
            onPin={(pinned) => onPin(post.id, pinned)}
          />
        ))}
      </div>
      {posts.next !== null && (
        <div className={styles.more}>
          <Button
            variant="line"
            size="small"
            disabled={loadingMore}
            aria-busy={loadingMore || undefined}
            onClick={onMore}
          >
            {t('loadMore')}
          </Button>
        </div>
      )}
    </>
  );
}

function EditorPostCard({
  post,
  main,
  tierNames,
  selected,
  onSelect,
  onEdit,
  onPin,
}: {
  post: PostEditView;
  main: string;
  tierNames: ReadonlyMap<string, string>;
  /** Null outside the selection. */
  selected: boolean | null;
  onSelect: (on: boolean) => void;
  onEdit: () => void;
  onPin: (pinned: boolean) => void;
}) {
  const t = useTranslations('posts');
  const offersT = useTranslations('offers');
  const locks = useTranslations('moderation.locks');
  const locale = useLocale();
  const day = useDay();
  const titleId = useId();
  const open = post.access.audience === 'public';
  const label = accessLabel(post.access, post.prices, { main, tierNames });
  const { free, locked } = post.body;
  const shares = post.poll === null ? null : pollShares(post.poll.options);

  return (
    <article className={styles.post} data-post={post.id}>
      <div className={styles.postTop}>
        <h3 id={titleId}>{post.title}</h3>
        {selected === null ? (
          <Button
            variant="line"
            size="small"
            icon="pen"
            aria-describedby={titleId}
            onClick={onEdit}
          >
            {t('editButton')}
          </Button>
        ) : (
          <label className={styles.postPick}>
            <input
              type="checkbox"
              checked={selected}
              aria-label={t('selectPost', { title: post.title })}
              onChange={(event) => onSelect(event.target.checked)}
            />
          </label>
        )}
      </div>
      <p className={styles.postMeta}>
        <Badge tone={post.status === 'published' ? 'live' : 'draft'}>
          {t(`status.${post.status}`)}
        </Badge>
        {post.lockedAt !== null && (
          <Badge tone="warn" icon="lock">
            {locks('badge')}
          </Badge>
        )}
        <AccessBadge label={label} />
        {!open && post.visibility !== 'glass' && (
          <Badge>{t(`visibilityBadge.${post.visibility}`)}</Badge>
        )}
        {!open && post.visibility !== 'hidden' && post.glass !== null && (
          <Badge>{t('ownGlassBadge')}</Badge>
        )}
        {post.pinnedAt !== null && (
          <span className={styles.pinMark} data-pinned="">
            <Icon name="pin" />
            {t('pinned')}
          </span>
        )}
        <span>{day(postDate(post), post.status === 'scheduled')}</span>
        {/* Only what fans can find stays at the top. */}
        {selected === null && post.status === 'published' && post.lockedAt === null && (
          <TextButton
            className={styles.pinButton}
            data-pin={post.pinnedAt === null ? 'on' : 'off'}
            aria-describedby={titleId}
            onClick={() => onPin(post.pinnedAt === null)}
          >
            {t(post.pinnedAt === null ? 'pin' : 'unpin')}
          </TextButton>
        )}
      </p>
      {post.tags.length > 0 && (
        <p className={styles.postTagLine}>{post.tags.map((tag) => t('tag', { tag })).join(' ')}</p>
      )}
      <PostText text={open ? [free, locked].filter((part) => part !== '').join('\n\n') : free} />
      {!open && locked !== '' && (
        <>
          <p className={styles.cut}>{t('cut')}</p>
          <p className={styles.lockedNote}>{t('lockedNote', { count: lengthOf(locked) })}</p>
        </>
      )}
      {post.media.length > 0 && (
        <ul className={styles.postFiles}>
          {post.media.map((media) => (
            <li key={media.id}>
              <Icon name={media.purpose === 'image' ? 'picture' : 'file'} />
              <span>
                {media.fileName}, {fileSizeText(media.byteSize, locale)}
                {media.status !== 'ready' && <small> · {offersT('checking')}</small>}
              </span>
              {!open && media.locked && <Badge icon="lock">{t('locked')}</Badge>}
            </li>
          ))}
        </ul>
      )}
      {post.poll !== null && (
        <ul className={styles.pollList}>
          {post.poll.options.map((option) => (
            <li key={option.id}>
              <span>{option.label}</span>
              <small>
                {t('votes', { count: option.votes })} · {shares?.get(option.id) ?? 0} %
              </small>
            </li>
          ))}
        </ul>
      )}
      {post.linkUrl !== null && (
        <p className={styles.postLinkLine}>
          <Icon name="right" />
          <span>{post.linkUrl}</span>
        </p>
      )}
    </article>
  );
}

// ── For fans ───────────────────────────────────────────────────────────

/** Pages of posts loaded at most to reach a post a link names. */
const LINKED_POST_ROUNDS = 20;

/**
 * Scrolls a post's card into view; with `focus`, moves the focus there too
 * (after a purchase, the button that opened it is gone). False while the
 * card is not shown.
 */
function bringIntoView(postId: string, focus: boolean): boolean {
  const card = document.getElementById(postAnchor(postId));
  if (card === null) return false;
  card.scrollIntoView({ block: 'start' });
  if (focus) {
    card.setAttribute('tabindex', '-1');
    card.addEventListener('blur', () => card.removeAttribute('tabindex'), { once: true });
    card.focus({ preventScroll: true });
  }
  return true;
}

/** Where the posts come from: the page's address and, in the editor's preview, who is looking. */
export interface FanPostsSource {
  readonly creatorId: string;
  readonly address: string;
  /** «Ansehen als» in «Mein Bereich»; absent for the visitor themselves. */
  readonly as?: string;
  /** Lets a signed-in visitor answer polls; absent in the preview. */
  readonly csrfToken?: string;
}

/**
 * The section «Beiträge» for fans: published posts, newest first, more on
 * request, found by words, a collection or a keyword (I-5). The API decides
 * what a search finds: only what this fan may see of a post.
 */
export function FanPosts({
  initial,
  collections,
  source,
  currency,
  main,
  tierNames,
  membership,
}: {
  initial: FanPostsView;
  /** Collections with a live post, to narrow the posts to. */
  collections: readonly CollectionFanView[];
  source: FanPostsSource;
  currency: string;
  main: string;
  tierNames: ReadonlyMap<string, string>;
  /** Whether the page shows its tiers, so «Mitglied werden» can lead there. */
  membership: boolean;
}) {
  const t = useTranslations('posts');
  const general = useGeneralError();
  const searchId = useId();
  const [posts, setPosts] = useState(initial.posts);
  const [next, setNext] = useState(initial.next);
  const [filter, setFilter] = useState<PostFilter>(NO_POST_FILTER);
  const [typed, setTyped] = useState('');
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Only the answer to the latest question counts; earlier ones may arrive later. */
  const asked = useRef(0);
  const tagChipRef = useRef<HTMLButtonElement>(null);
  const focusTag = useRef(false);
  // The posts shown are reported, each once a visit (F-72).
  const shownList = useRef<HTMLDivElement>(null);
  useViewReports(
    shownList,
    source,
    useMemo(() => posts.map((post) => post.id), [posts]),
  );

  useEffect(() => {
    if (!focusTag.current || tagChipRef.current === null) return;
    focusTag.current = false;
    tagChipRef.current.focus();
  });

  /** The list as last shown, for work that started earlier. */
  const list = useRef({ posts: initial.posts, next: initial.next, filter });

  useEffect(() => {
    list.current = { posts, next, filter };
  });

  /** A post a link or a purchase named, to bring into view once it is shown. */
  const linked = useRef<{ readonly postId: string; readonly focus: boolean } | null>(null);

  useEffect(() => {
    if (linked.current === null) return;
    const { postId, focus } = linked.current;
    if (!bringIntoView(postId, focus)) return;
    linked.current = null;
  });

  /**
   * Loads on until a post further down is in the list, a few pages at
   * most; later pages come with what this visitor may read of it now.
   */
  const reach = useCallback(
    async (
      wanted: string,
      show: { readonly focus: boolean } | null,
      gone: () => boolean,
    ): Promise<void> => {
      const ticket = asked.current;
      let { posts: shown, next: cursor } = list.current;
      // A search shows what it found; a post outside it stays out.
      if (filtering(list.current.filter)) return;
      for (
        let round = 0;
        round < LINKED_POST_ROUNDS && cursor !== null && !shown.some((post) => post.id === wanted);
        round += 1
      ) {
        const result = await callApi<FanPostsView>(
          postsPath(source.address, {
            filter: NO_POST_FILTER,
            cursor,
            ...(source.as === undefined ? {} : { as: source.as }),
          }),
        );
        // A search started meanwhile, or the answer failed: the list stays as it is.
        if (gone() || ticket !== asked.current || !result.ok) return;
        const seen = new Set(shown.map((post) => post.id));
        shown = [...shown, ...result.data.posts.filter((post) => !seen.has(post.id))];
        cursor = result.data.next;
      }
      if (!shown.some((post) => post.id === wanted)) return;
      if (show !== null) linked.current = { postId: wanted, focus: show.focus };
      // «Mehr laden» may have added posts meanwhile: keep them, in order.
      setPosts((current) => {
        const known = new Set(current.map((post) => post.id));
        return [...current, ...shown.filter((post) => !known.has(post.id))];
      });
      setNext(cursor);
    },
    [source.address, source.as],
  );

  // A link to one post (the library, a post e-mail) may name one further down
  // than the first page: load on until it is shown.
  useEffect(() => {
    const wanted = linkedPostId(window.location.hash);
    if (wanted === null || initial.posts.some((post) => post.id === wanted)) return;
    let gone = false;
    void reach(wanted, { focus: false }, () => gone);
    return () => {
      gone = true;
    };
  }, [initial, reach]);

  // A post bought on this visit opens in place, without a reload (F-16).
  const purchase = usePurchase();
  const paidPosts = purchase?.paidPosts;
  const opened = useRef(new Set<string>());
  useEffect(() => {
    if (paidPosts === undefined) return;
    const fresh = paidPosts.filter((postId) => !opened.current.has(postId));
    for (const postId of fresh) opened.current.add(postId);
    void (async () => {
      for (const postId of fresh) {
        if (!list.current.posts.some((post) => post.id === postId)) {
          await reach(postId, null, () => false);
          continue;
        }
        const result = await callApi<PostFanView>(pagePostPath(source.address, postId));
        if (!result.ok) continue;
        setPosts((current) => current.map((post) => (post.id === postId ? result.data : post)));
      }
    })();
  }, [paidPosts, reach, source.address]);

  // A membership paid on this visit opens its posts in place, without a reload (M-10).
  const joinedId = useJoin()?.joined?.id ?? null;
  useEffect(() => {
    if (joinedId === null) return;
    let gone = false;
    void (async () => {
      const locked = list.current.posts.filter((post) => !post.open).map((post) => post.id);
      for (const postId of locked) {
        const result = await callApi<PostFanView>(pagePostPath(source.address, postId));
        if (gone) return;
        if (!result.ok) continue;
        setPosts((current) => current.map((post) => (post.id === postId ? result.data : post)));
      }
    })();
    return () => {
      gone = true;
    };
  }, [joinedId, source.address]);

  // Following opens the follower posts in place; leaving locks them again (F-41).
  const followTurn = useFollow()?.turn ?? 0;
  useEffect(() => {
    if (followTurn === 0) return;
    let gone = false;
    void (async () => {
      for (const { id: postId } of list.current.posts) {
        const result = await callApi<PostFanView>(pagePostPath(source.address, postId));
        if (gone) return;
        if (!result.ok) continue;
        setPosts((current) => current.map((post) => (post.id === postId ? result.data : post)));
      }
    })();
    return () => {
      gone = true;
    };
  }, [followTurn, source.address]);

  // «Beitrag ansehen» after paying: to the post, with focus on it.
  const shownPost = purchase?.shownPost ?? null;
  useEffect(() => {
    if (shownPost === null) return;
    if (bringIntoView(shownPost.postId, true)) return;
    void reach(shownPost.postId, { focus: true }, () => false);
  }, [shownPost, reach]);

  async function find(wanted: PostFilter): Promise<FanPostsView | null> {
    const ticket = ++asked.current;
    setFilter(wanted);
    setSearching(true);
    setProblem(null);
    const result = await callApi<FanPostsView>(
      postsPath(source.address, {
        filter: wanted,
        ...(source.as === undefined ? {} : { as: source.as }),
      }),
    );
    if (ticket !== asked.current) return null;
    setSearching(false);
    if (!result.ok) {
      setProblem(general(result.code));
      return null;
    }
    setPosts(result.data.posts);
    setNext(result.data.next);
    return result.data;
  }

  /**
   * «Nächster Teil» (F-47): to the next part, with focus on it. Not shown,
   * the series is shown in its order and loaded on until the part is there.
   */
  async function showPart(seriesId: string, postId: string) {
    if (bringIntoView(postId, true)) return;
    const wanted: PostFilter = { ...NO_POST_FILTER, collection: seriesId };
    const same = filter.collection === seriesId && filter.q.trim() === '' && filter.tag === null;
    let shown = posts;
    let cursor = next;
    if (!same) {
      setTyped('');
      const found = await find(wanted);
      if (found === null) return;
      shown = found.posts;
      cursor = found.next;
    }
    const ticket = asked.current;
    for (
      let round = 0;
      round < LINKED_POST_ROUNDS && cursor !== null && !shown.some((post) => post.id === postId);
      round += 1
    ) {
      const result = await callApi<FanPostsView>(
        postsPath(source.address, {
          filter: wanted,
          cursor,
          ...(source.as === undefined ? {} : { as: source.as }),
        }),
      );
      if (ticket !== asked.current || !result.ok) return;
      const seen = new Set(shown.map((post) => post.id));
      shown = [...shown, ...result.data.posts.filter((post) => !seen.has(post.id))];
      cursor = result.data.next;
    }
    if (!shown.some((post) => post.id === postId)) return;
    linked.current = { postId, focus: true };
    setPosts(shown);
    setNext(cursor);
  }

  async function more() {
    if (next === null || loading) return;
    const ticket = asked.current;
    setLoading(true);
    setProblem(null);
    const result = await callApi<FanPostsView>(
      postsPath(source.address, {
        filter,
        cursor: next,
        ...(source.as === undefined ? {} : { as: source.as }),
      }),
    );
    setLoading(false);
    // Another search started meanwhile: its answer replaces the list.
    if (ticket !== asked.current) return;
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    setPosts((current) => [
      ...current,
      ...result.data.posts.filter((post) => !current.some((entry) => entry.id === post.id)),
    ]);
    setNext(result.data.next);
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (typed.trim() === filter.q.trim()) return;
    void find({ ...filter, q: typed });
  }

  function showTag(tag: string) {
    if (filter.tag !== null && tagKey(filter.tag) === tagKey(tag)) return;
    focusTag.current = true;
    void find({ ...filter, tag });
  }

  function reset() {
    setTyped('');
    void find(NO_POST_FILTER);
    document.getElementById(searchId)?.focus();
  }

  const replace = (post: PostFanView) =>
    setPosts((current) => current.map((entry) => (entry.id === post.id ? post : entry)));

  const active = filtering(filter);
  const chosen = collections.find((collection) => collection.id === filter.collection) ?? null;
  const found =
    next === null ? t('found', { count: posts.length }) : t('foundMore', { count: posts.length });

  return (
    <>
      <div className={styles.postFilters}>
        <form role="search" className={styles.search} onSubmit={search}>
          <label htmlFor={searchId} className="sr-only">
            {t('searchLabel')}
          </label>
          <span className={styles.searchField}>
            <input
              id={searchId}
              type="search"
              className={styles.searchInput}
              placeholder={t('searchPlaceholder')}
              maxLength={SEARCH_MAX_LENGTH}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            {typed !== '' && (
              <button
                type="button"
                className={styles.searchClear}
                aria-label={t('clearSearch')}
                onClick={() => {
                  setTyped('');
                  document.getElementById(searchId)?.focus();
                  if (filter.q !== '') void find({ ...filter, q: '' });
                }}
              >
                <Icon name="cross" />
              </button>
            )}
          </span>
          <Button type="submit" variant="line" size="small">
            {t('search')}
          </Button>
        </form>
        {collections.length > 0 && (
          <ChipGroup
            legend={t('collectionsLabel')}
            hideLegend
            options={[
              { value: '', label: t('allPosts') },
              ...collections.map((collection) => ({
                value: collection.id,
                label: collection.title,
              })),
            ]}
            value={filter.collection ?? ''}
            onChange={(value) => void find({ ...filter, collection: value === '' ? null : value })}
          />
        )}
        {chosen !== null && chosen.description !== '' && (
          <p className={styles.collectionLede}>{chosen.description}</p>
        )}
        {filter.tag !== null && (
          <p className={styles.tagFilter}>
            <button
              ref={tagChipRef}
              type="button"
              className={styles.tagChip}
              data-active="true"
              aria-label={t('tagRemove', { tag: filter.tag })}
              onClick={() => void find({ ...filter, tag: null })}
            >
              {t('tag', { tag: filter.tag })}
              <Icon name="cross" />
            </button>
          </p>
        )}
      </div>
      <p className={active ? styles.found : 'sr-only'} role="status">
        {searching ? (
          <>
            <Spinner /> {t('searching')}
          </>
        ) : active && posts.length > 0 ? (
          found
        ) : (
          ''
        )}
      </p>
      {active && !searching && posts.length === 0 && problem === null ? (
        <EmptyState
          title={t('noneFound')}
          action={
            <Button variant="line" size="small" onClick={reset}>
              {t('resetFilters')}
            </Button>
          }
        >
          {t('noneFoundText')}
        </EmptyState>
      ) : (
        <div ref={shownList} className={styles.posts} aria-busy={searching || undefined}>
          {posts.map((post) => (
            <FanPostCard
              key={post.id}
              post={post}
              source={source}
              currency={currency}
              main={main}
              tierNames={tierNames}
              membership={membership}
              activeTag={filter.tag}
              onTag={showTag}
              onNextPart={(seriesId, postId) => void showPart(seriesId, postId)}
              onVoted={replace}
            />
          ))}
        </div>
      )}
      {next !== null && (
        <div className={styles.more}>
          <Button
            variant="line"
            size="small"
            disabled={loading || searching}
            aria-busy={loading || undefined}
            onClick={() => void more()}
          >
            {t('loadMore')}
          </Button>
        </div>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function FanPostCard({
  post,
  source,
  currency,
  main,
  tierNames,
  membership,
  activeTag,
  onTag,
  onNextPart,
  onVoted,
}: {
  post: PostFanView;
  source: FanPostsSource;
  currency: string;
  main: string;
  tierNames: ReadonlyMap<string, string>;
  membership: boolean;
  /** The keyword the posts are narrowed to. */
  activeTag: string | null;
  onTag: (tag: string) => void;
  /** «Nächster Teil» of a series (F-47). */
  onNextPart: (seriesId: string, postId: string) => void;
  onVoted: (post: PostFanView) => void;
}) {
  const t = useTranslations('posts');
  const day = useDay();
  const { series } = post;
  const prices = post.unlock?.single?.prices ?? [];
  const label = accessLabel(post, prices, { main, currency, tierNames });
  const locked = post.body.locked;
  const text = post.open
    ? [post.body.free, locked ?? ''].filter((part) => part !== '').join('\n\n')
    : post.body.free;
  return (
    // The post e-mail links here (I-8).
    <article
      className={styles.post}
      data-post={post.id}
      // What the card showed when it was shown, for the views (F-72).
      data-preview={post.open ? undefined : 'true'}
      id={postAnchor(post.id)}
    >
      <div className={styles.postTop}>
        {/* The glass may hide the title (M-7). */}
        <h3>{post.title ?? <span className={styles.hiddenTitle}>{t('lockedTitle')}</span>}</h3>
      </div>
      <p className={styles.postMeta}>
        {post.pinned && (
          <span className={styles.pinMark} data-pinned="">
            <Icon name="pin" />
            {t('pinned')}
          </span>
        )}
        <AccessBadge label={label} />
        {post.publishedAt !== null && (
          <time dateTime={post.publishedAt}>{day(post.publishedAt)}</time>
        )}
        <ReportButton
          subject={{ type: 'post', id: post.id, name: post.title ?? t('lockedTitle') }}
        />
      </p>
      {series !== null && (
        <p className={styles.seriesLine} data-series={series.id}>
          {t('seriesOf', { part: series.part, parts: series.parts, title: series.title })}
        </p>
      )}
      <PostText text={text} />
      <FanMedia
        media={post.media}
        creatorId={source.creatorId}
        postId={post.id}
        csrfToken={source.csrfToken}
      />
      {!post.open && <LockedMedia previews={post.lockedPreviews} creatorId={source.creatorId} />}
      {post.poll !== null && (
        <Poll post={post} poll={post.poll} source={source} onVoted={onVoted} />
      )}
      {post.linkUrl !== null && <PostLink url={post.linkUrl} />}
      {showsGlass(post) && (
        <Glass post={post} currency={currency} main={main} membership={membership} />
      )}
      {post.tags.length > 0 && (
        <ul className={styles.postTags}>
          {post.tags.map((tag) => {
            const on = activeTag !== null && tagKey(activeTag) === tagKey(tag);
            return (
              <li key={tag}>
                <button
                  type="button"
                  className={styles.tagChip}
                  data-active={on || undefined}
                  aria-pressed={on}
                  aria-label={t('tagShow', { tag })}
                  onClick={() => onTag(tag)}
                >
                  {t('tag', { tag })}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {series?.next != null && (
        <p className={styles.nextPart}>
          <a
            href={`#${postAnchor(series.next)}`}
            aria-label={t('nextPartLabel', { title: series.title })}
            onClick={(event) => {
              event.preventDefault();
              if (series.next !== null) onNextPart(series.id, series.next);
            }}
          >
            {t('nextPart')}
            <Icon name="right" />
          </a>
        </p>
      )}
      <PostFoot post={post} creatorId={source.creatorId} />
    </article>
  );
}

/**
 * A post as a visitor without access sees it, for the studio's editor
 * (F-87, image 6; V-5): the fan card's parts without what a visitor would
 * act on there (report, tags, comments, buying).
 */
export function PostPreviewCard({
  post,
  creatorId,
  currency,
  tierNames,
  membership,
}: {
  post: PostFanView;
  creatorId: string;
  currency: string;
  tierNames: ReadonlyMap<string, string>;
  membership: boolean;
}) {
  const t = useTranslations('posts');
  const day = useDay();
  const prices = post.unlock?.single?.prices ?? [];
  const label = accessLabel(post, prices, { main: currency, currency, tierNames });
  const text = post.open
    ? [post.body.free, post.body.locked ?? ''].filter((part) => part !== '').join('\n\n')
    : post.body.free;
  return (
    <article className={`${styles.post} ${styles.previewPost}`} data-post-preview="">
      <div className={styles.postTop}>
        <h3>{post.title ?? <span className={styles.hiddenTitle}>{t('lockedTitle')}</span>}</h3>
      </div>
      <p className={styles.postMeta}>
        <AccessBadge label={label} />
        {post.publishedAt !== null && (
          <time dateTime={post.publishedAt}>{day(post.publishedAt)}</time>
        )}
      </p>
      <PostText text={text} />
      <FanMedia media={post.media} creatorId={creatorId} postId={post.id} csrfToken={undefined} />
      {!post.open && <LockedMedia previews={post.lockedPreviews} creatorId={creatorId} />}
      {post.linkUrl !== null && <PostLink url={post.linkUrl} />}
      {showsGlass(post) && (
        <Glass post={post} currency={currency} main={currency} membership={membership} preview />
      )}
    </article>
  );
}

function Glass({
  post,
  currency,
  main,
  membership,
  preview = false,
}: {
  post: PostFanView;
  currency: string;
  main: string;
  membership: boolean;
  /** In the studio's preview: the way in shows, but leads nowhere. */
  preview?: boolean;
}) {
  const t = useTranslations('posts');
  const locale = useLocale();
  const day = useDay();
  const purchase = usePurchase();
  const closing = usePageClosing();
  const unlock = post.unlock;
  if (unlock === null) return null;
  const offer = unlockOffer(unlock, currency, main);
  const earlyNote = earlyNoteFor(post.audience);
  let label: string;
  let action: ReactNode = null;
  const join = !membership ? null : preview ? (
    <span className={styles.buy}>{t('join')}</span>
  ) : (
    <SectionLink section="membership" className={styles.buy}>
      {t('join')}
    </SectionLink>
  );
  switch (offer.via) {
    case 'followers':
      label = t('viaFollowers');
      action = join;
      break;
    case 'tier':
      label = t('viaTier', { price: priceText(offer.price, locale) });
      action = join;
      break;
    case 'single': {
      label = offer.flexible
        ? t('viaSingleFlexible', { price: priceText(offer.price, locale) })
        : t('viaSingle', { price: priceText(offer.price, locale) });
      // Bought in the purchase dialog where the page sells; disabled in the preview.
      const item = postPurchase(post, currency, main);
      action = preview ? (
        <span className={styles.buy}>{t('unlock')}</span>
      ) : (
        <button
          className={styles.buy}
          type="button"
          disabled={purchase === null || item === null}
          aria-haspopup={item === null ? undefined : 'dialog'}
          onClick={() => {
            if (item !== null) purchase?.buy(item);
          }}
        >
          {t('unlock')}
        </button>
      );
      break;
    }
    case 'none':
      label = t('viaNone');
      break;
  }
  // A page that runs out sells nothing and takes nobody new (section 20a).
  if (closing) action = null;
  const lines = glassLines(post.lockedLength);
  const words = post.glass?.text ?? '';
  return (
    <div className={`${styles.glass} ${PAYWALL_CLASS}`} data-strength={post.glass?.strength ?? 2}>
      <div className={styles.glassLines} aria-hidden="true">
        {GLASS_WIDTHS.slice(0, lines).map((width, index) => (
          <i key={index} style={{ width: `${width}%` }} />
        ))}
      </div>
      <div className={styles.glassOver}>
        {words !== '' && <p className={styles.glassWords}>{words}</p>}
        <p>
          <Icon name="lock" />
          <span>
            <span className="sr-only">{t('lockedSr')} </span>
            {label}
          </span>
        </p>
        {post.lockedMedia !== null && post.lockedMedia > 0 && (
          <small>{t('lockedMedia', { count: post.lockedMedia })}</small>
        )}
        {unlock.early !== null && earlyNote !== null && (
          <small>{t(`earlyNote.${earlyNote}`, { date: day(unlock.early.until, true) })}</small>
        )}
        {unlock.later !== null && (
          <small>
            {t(`laterNote.${unlock.later.audience}`, { date: day(unlock.later.from, true) })}
          </small>
        )}
        {action}
      </div>
    </div>
  );
}

/**
 * What the glass shows of locked uploads (M-3 to M-6): pictures blurred
 * beyond recognition, videos and audio with their length, three tiles at
 * most and «+N» for the rest; files by name, type and size, without a way
 * to download them. Only what the API hands out; the tiles are decoration,
 * the glass tells screen readers what is locked (M-12).
 */
function LockedMedia({
  previews,
  creatorId,
}: {
  previews: readonly LockedPreview[];
  creatorId: string;
}) {
  const t = useTranslations('posts');
  const locale = useLocale();
  if (previews.length === 0) return null;
  const { tiles, more, files } = glassTiles(previews);
  return (
    <>
      {tiles.length > 0 && (
        <div className={styles.lockedTiles} data-count={tiles.length} aria-hidden="true">
          {tiles.map((tile, index) => (
            <div key={index} className={styles.lockedTile} data-purpose={tile.purpose}>
              {tile.picture !== null ? (
                <img
                  src={mediaSource(creatorId, tile.picture.id, tile.picture.variant)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <Icon
                  name={
                    tile.purpose === 'audio'
                      ? 'music'
                      : tile.purpose === 'video'
                        ? 'camera'
                        : 'picture'
                  }
                />
              )}
              {tile.durationMs !== null && <span>{durationText(tile.durationMs)}</span>}
              {more > 0 && index === tiles.length - 1 && <b>+{more}</b>}
            </div>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <ul className={styles.lockedFiles}>
          {files.map((file, index) => (
            <li key={index}>
              <Icon name="file" />
              <span>
                {file.file === null
                  ? t('lockedFile')
                  : `${file.file.fileName}, ${fileSizeText(file.file.byteSize, locale)}`}
              </span>
              <Badge icon="lock">{t('locked')}</Badge>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The files of a post. Audio and video remember where a signed-in visitor
 * stopped (F-4); in the editor's preview nobody is listening, so they don't.
 */
export function FanMedia({
  media,
  creatorId,
  postId,
  csrfToken,
}: {
  media: readonly PostFanMedia[];
  creatorId: string;
  postId: string;
  csrfToken: string | undefined;
}) {
  const t = useTranslations('posts');
  const locale = useLocale();
  if (media.length === 0) return null;
  const source = (item: PostFanMedia) => (variant: string) =>
    mediaSource(creatorId, item.id, variant);
  const images = media.filter((item) => item.purpose === 'image');
  const others = media.filter((item) => item.purpose !== 'image');
  return (
    <>
      {images.length > 0 && (
        <div className={styles.postImages} data-count={Math.min(images.length, 3)}>
          {images.map((item) => {
            const sources = imageSources(item, source(item));
            return (
              // F-43: without a description the picture is decoration; the text speaks.
              <img
                key={item.id}
                src={sources.src}
                {...(sources.srcSet === undefined
                  ? {}
                  : { srcSet: sources.srcSet, sizes: '(min-width: 900px) 800px, 100vw' })}
                {...(item.width === null || item.height === null
                  ? {}
                  : { width: item.width, height: item.height })}
                alt={item.description ?? ''}
                loading="lazy"
                decoding="async"
              />
            );
          })}
        </div>
      )}
      {others.map((item) => {
        const url = source(item)('original');
        const played = {
          src: url,
          label: item.fileName,
          creatorId,
          postId,
          mediaId: item.id,
          csrfToken,
        };
        if (item.purpose === 'video') {
          return (
            <ResumingMedia key={item.id} kind="video" className={styles.postVideo} {...played} />
          );
        }
        if (item.purpose === 'audio') {
          return (
            <figure key={item.id} className={styles.postAudio}>
              <figcaption>{item.fileName}</figcaption>
              <ResumingMedia kind="audio" {...played} />
            </figure>
          );
        }
        return (
          <a
            key={item.id}
            className={styles.download}
            href={url}
            download={item.fileName}
            aria-label={t('download', { name: item.fileName })}
          >
            <Icon name="download" />
            <span>{item.fileName}</span>
            <small>{fileSizeText(item.byteSize, locale)}</small>
          </a>
        );
      })}
    </>
  );
}

function Poll({
  post,
  poll,
  source,
  onVoted,
}: {
  post: PostFanView;
  poll: NonNullable<PostFanView['poll']>;
  source: FanPostsSource;
  onVoted: (post: PostFanView) => void;
}) {
  const t = useTranslations('posts');
  const general = useGeneralError();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const results = poll.votes !== null;
  const shares = pollShares(poll.options);
  const { csrfToken } = source;

  async function vote(optionId: string) {
    if (csrfToken === undefined || busy) return;
    setBusy(true);
    const result = await callApi<PostFanView>(
      `/v1/creators/${source.creatorId}/posts/${post.id}/vote`,
      { method: 'PUT', csrfToken, body: { optionId } },
    );
    setBusy(false);
    if (!result.ok) {
      setNote(result.code === 'poll_not_live' ? t('errors.pollNotLive') : general(result.code));
      return;
    }
    setNote(t('voted'));
    onVoted(result.data);
  }

  return (
    <div className={styles.poll}>
      {poll.options.map((option) => {
        const mine = poll.myVote === option.id;
        const share = shares.get(option.id) ?? 0;
        return (
          <button
            key={option.id}
            type="button"
            className={styles.pollOption}
            aria-pressed={mine}
            disabled={csrfToken === undefined || busy}
            onClick={() => void vote(option.id)}
          >
            {results && <i style={{ width: `${share}%` }} aria-hidden="true" />}
            <span>
              {option.label}
              {mine && <small> · {t('yourVote')}</small>}
            </span>
            {results && <b>{share} %</b>}
          </button>
        );
      })}
      {results && poll.votes !== null && (
        <p className={styles.note}>{t('votes', { count: poll.votes })}</p>
      )}
      <p className="sr-only" role="status">
        {note}
      </p>
    </div>
  );
}

export function PostLink({ url }: { url: string }) {
  const t = useTranslations('posts');
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // The API keeps only valid http(s) addresses; the address itself is shown otherwise.
  }
  return (
    <a
      className={styles.postLink}
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
    >
      <Icon name="right" />
      <span>{t('openLink')}</span>
      <small>{host}</small>
    </a>
  );
}
