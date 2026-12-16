'use client';

import { Bars, Icon } from '@aera/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { callApi } from '../../auth/api';
import { DATA_PATH } from '../library/model';
import { cx, DISCOVER_SECTION_ID, SEARCH_INPUT_ID, useShell } from '../home/Shell';
import {
  CATEGORY_FILTERS,
  CATEGORY_ICONS,
  cardCategory,
  cardPicture,
  DISCOVER_PAGE_SIZE,
  DISCOVER_QUERY_MAX_LENGTH,
  discoverHref,
  feedPath,
  HOME_FEED_SIZE,
  NO_FILTER,
  RECOMMENDATION_SETTINGS_ID,
  SEARCH_DEBOUNCE_MS,
  searchText,
  type CategoryFilter,
  type DiscoverCard,
  type DiscoverFeed,
  type FeedQuery,
} from './model';
import styles from '../home/Home.module.css';

/**
 * «Creator entdecken» (F-02, F-29): real creators only, searched and
 * filtered on the server. On the start page a selection with «Alle ansehen»;
 * on /entdecken the whole feed, part by part, with the filter in the address.
 */
export interface FeedProps {
  readonly variant: 'home' | 'page';
  /** What the server already read for the first view; null when it could not. */
  readonly initial: DiscoverFeed | null;
  readonly initialQuery: FeedQuery;
}

function sameQuery(a: FeedQuery, b: FeedQuery): boolean {
  return a.q === b.q && a.category === b.category;
}

export function Feed({ variant, initial, initialQuery }: FeedProps) {
  const d = useTranslations('discover');
  const types = useTranslations('onboarding.types');
  const shell = useShell();
  const limit = variant === 'home' ? HOME_FEED_SIZE : DISCOVER_PAGE_SIZE;
  const searchRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(initialQuery.q);
  const [query, setQuery] = useState(initialQuery);
  const [cards, setCards] = useState<readonly DiscoverCard[]>(initial?.cards ?? []);
  const [next, setNext] = useState<number | null>(initial?.next ?? null);
  const [personal, setPersonal] = useState(initial?.personal ?? false);
  const [loading, setLoading] = useState(initial === null);
  const [failed, setFailed] = useState(false);
  const [entrance, setEntrance] = useState(0);
  const [attempt, setAttempt] = useState(0);
  /** The query the shown cards answer; a new one asks the server. */
  const answered = useRef<FeedQuery | null>(initial === null ? null : initialQuery);
  const told = useRef(false);
  const { learnSaved, setPersonal: shellPersonal, announce, locale } = shell;

  // What the server rendered: the watch list and the order it followed.
  useEffect(() => {
    if (initial === null) return;
    learnSaved(
      initial.cards.map((card) => card.creatorId),
      initial.saved,
    );
    shellPersonal(initial.personal);
  }, [initial, learnSaved, shellPersonal]);

  // Typing rests a moment before the server is asked.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const q = searchText(text);
      setQuery((current) => (current.q === q ? current : { ...current, q }));
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (answered.current !== null && sameQuery(answered.current, query)) return;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    void callApi<DiscoverFeed>(feedPath(query, 0, limit), { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        if (!result.ok) {
          setFailed(true);
          return;
        }
        answered.current = query;
        setCards(result.data.cards);
        setNext(result.data.next);
        setPersonal(result.data.personal);
        shellPersonal(result.data.personal);
        learnSaved(
          result.data.cards.map((card) => card.creatorId),
          result.data.saved,
        );
        setEntrance((n) => n + 1);
        if (told.current) announce(d('found', { count: result.data.total }));
        if (variant === 'page') window.history.replaceState(null, '', discoverHref(query, locale));
      },
    );
    return () => controller.abort();
  }, [query, limit, attempt, variant, d, announce, learnSaved, shellPersonal, locale]);

  function choose(category: CategoryFilter) {
    told.current = true;
    setQuery((current) => ({ ...current, category }));
    if (category !== 'all') shell.signal({ kind: 'category', category });
  }

  function reset() {
    told.current = true;
    setText('');
    setQuery(NO_FILTER);
    searchRef.current?.focus();
  }

  async function loadMore() {
    if (next === null || loading) return;
    setLoading(true);
    setFailed(false);
    const result = await callApi<DiscoverFeed>(feedPath(query, next, limit));
    setLoading(false);
    if (!result.ok) {
      setFailed(true);
      return;
    }
    // The order may shift between parts: a card already shown is not shown twice.
    const shown = new Set(cards.map((card) => card.creatorId));
    setCards([...cards, ...result.data.cards.filter((card) => !shown.has(card.creatorId))]);
    setNext(result.data.next);
    learnSaved(
      result.data.cards.map((card) => card.creatorId),
      result.data.saved,
    );
  }

  function retry() {
    // A failed «Mehr laden» asks for the next part again; anything else, the first.
    if (answered.current !== null && sameQuery(answered.current, query)) void loadMore();
    else setAttempt((n) => n + 1);
  }

  const filtered = query.q !== '' || query.category !== 'all';
  const settled = !loading && !failed;
  const TitleTag = variant === 'home' ? 'h2' : 'h1';

  return (
    <section
      id={DISCOVER_SECTION_ID}
      className={cx(styles.wrap, styles.discover, variant === 'page' && styles.discoverPage)}
      aria-labelledby="discover-title"
    >
      <div className={styles.sectionhead}>
        <TitleTag id="discover-title" className={cx(styles.sectionTitle, styles.display)}>
          {variant === 'home' ? (
            d('title')
          ) : (
            <>
              {d('pageTitle')} <em>{d('pageTitleSecond')}</em>
            </>
          )}
        </TitleTag>
        <label className={styles.searchbox}>
          <Icon name="find" className={styles.icon} />
          <input
            ref={searchRef}
            id={SEARCH_INPUT_ID}
            type="search"
            enterKeyHint="search"
            aria-label={d('searchLabel')}
            placeholder={d('searchPlaceholder')}
            maxLength={DISCOVER_QUERY_MAX_LENGTH}
            value={text}
            onChange={(event) => {
              told.current = true;
              setText(event.currentTarget.value);
            }}
          />
        </label>
      </div>
      <div className={styles.filters} role="group" aria-label={d('filters')}>
        {CATEGORY_FILTERS.map((category) => (
          <button
            key={category}
            type="button"
            className={styles.category}
            aria-pressed={query.category === category}
            onClick={() => choose(category)}
          >
            <Icon name={CATEGORY_ICONS[category]} className={styles.icon} />
            {category === 'all' ? d('all') : types(`${category}.name`)}
          </button>
        ))}
      </div>
      {variant === 'page' && cards.length > 0 && (
        <p className={styles.order}>
          {personal ? d('orderPersonal') : d('orderRecent')}
          {shell.session.signedIn && (
            <Link href={`${DATA_PATH}#${RECOMMENDATION_SETTINGS_ID}`}>{d('orderSettings')}</Link>
          )}
        </p>
      )}
      <div className={styles.grid} aria-busy={loading}>
        {cards.map((card, index) => (
          <FeedCard
            key={`${entrance}-${card.creatorId}`}
            card={card}
            heading={variant === 'page' ? 'h2' : 'h3'}
            index={index}
            rise={entrance > 0}
          />
        ))}
      </div>
      {failed && (
        <p className={styles.failed} role="alert">
          {d('failed')}{' '}
          <button type="button" className={styles.inkLink} onClick={retry}>
            {d('retry')}
          </button>
        </p>
      )}
      {settled && cards.length === 0 && (
        <p className={styles.empty}>
          {filtered ? d('empty') : d('nobody')}
          {filtered && (
            <button type="button" className={cx(styles.pill, styles.black)} onClick={reset}>
              {d('reset')}
            </button>
          )}
        </p>
      )}
      {variant === 'home' && cards.length > 0 && (
        <div className={styles.more}>
          <Link href={discoverHref(query, shell.locale)} className={styles.inkLink}>
            {d('seeAll')}
          </Link>
        </div>
      )}
      {variant === 'page' && next !== null && !failed && (
        <div className={styles.more}>
          <button
            type="button"
            className={cx(styles.pill, styles.black)}
            disabled={loading}
            onClick={() => void loadMore()}
          >
            {d('loadMore')}
          </button>
        </div>
      )}
    </section>
  );
}

/** A card's title ranks below the feed's: h3 under the home section's h2, h2 under the page's h1. */
function FeedCard({
  card,
  heading: Heading,
  index,
  rise,
}: {
  card: DiscoverCard;
  heading: 'h2' | 'h3';
  index: number;
  rise: boolean;
}) {
  const d = useTranslations('discover');
  const types = useTranslations('onboarding.types');
  const shell = useShell();
  const [popped, setPopped] = useState(false);
  const saved = shell.isSaved(card.creatorId);
  const picture = cardPicture(card);
  const category = cardCategory(card);

  async function save() {
    const done = await shell.toggleSave(card, !saved);
    if (done && !saved) setPopped(true);
  }

  return (
    <article
      className={cx(styles.card, rise && styles.cardIn)}
      style={{ '--i': index } as CSSProperties}
    >
      <span className={styles.thumb}>
        {picture === null ? (
          <Bars />
        ) : (
          <img
            src={picture.src}
            srcSet={picture.srcSet}
            sizes="(max-width: 950px) 50vw, 25vw"
            alt=""
            loading="lazy"
          />
        )}
      </span>
      {category !== null && (
        <span className={styles.cardCat}>
          <Bars />
          {types(`${category}.name`)}
          {card.city !== '' && `, ${card.city}`}
        </span>
      )}
      <Heading>
        <button
          type="button"
          className={styles.cardOpen}
          onClick={() => {
            shell.open({ kind: 'profile', card });
            shell.signal({ kind: 'profile', creatorId: card.creatorId });
          }}
        >
          {card.name}
        </button>
      </Heading>
      {card.tagline !== '' && <p>{card.tagline}</p>}
      <button
        type="button"
        className={cx(styles.save, popped && styles.popped)}
        aria-pressed={saved}
        aria-label={saved ? d('unsave', { name: card.name }) : d('save', { name: card.name })}
        onClick={() => void save()}
        onAnimationEnd={() => setPopped(false)}
      >
        <Icon name="bookmark" className={styles.icon} />
      </button>
    </article>
  );
}
