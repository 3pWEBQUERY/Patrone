'use client';

import { priceFor, type PostKind } from '@aera/domain';
import { Icon, type IconName } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import {
  mediaSource,
  productAnchor,
  productPictureSources,
  type PostFanView,
  type ProductFanView,
} from './model';
import { priceText } from './offers';
import {
  accessLabel,
  imageSources,
  pagePostPath,
  postAnchor,
  postTeaser,
  type TeaserLock,
} from './posts';
import { useFollow } from './Following';
import { useJoin } from './Joining';
import { useAccessText, type FanPostsSource } from './PostCards';
import { productPurchase } from './purchase';
import { usePurchase } from './Purchasing';
import { usePageClosing } from './Closing';
import { useViewReports } from './views';
import { ViewLink } from './Views';
import styles from './Page.module.css';

/**
 * «Beiträge» and «Shop» on «Start» (images 2 and 3 of 17.12.2026): the newest
 * posts as cards with their picture, a locked one behind the glass with the
 * way in, and the products in short. The card leads to the post in
 * «Beiträge»; nothing of a locked post reaches the card that the glass in
 * «Beiträge» would not show (rule 4).
 */

const KIND_ICONS: Record<PostKind, IconName> = {
  text: 'doc',
  image: 'picture',
  video: 'camera',
  audio: 'music',
  file: 'file',
  poll: 'chart',
  link: 'link',
};

export function PostTeasers({
  posts,
  source,
  currency,
  main,
  tierNames,
}: {
  posts: readonly PostFanView[];
  source: FanPostsSource;
  currency: string;
  main: string;
  tierNames: ReadonlyMap<string, string>;
}) {
  const list = useRef<HTMLDivElement>(null);
  // A card shown on «Start» counts as a view of its post, as in «Beiträge» (F-72).
  useViewReports(
    list,
    source,
    useMemo(() => posts.map((post) => post.id), [posts]),
  );
  const shown = useFreshPosts(posts, source.address);
  return (
    <div className={styles.teasers} ref={list}>
      {shown.map((post) => (
        <PostTeaser
          key={post.id}
          post={post}
          creatorId={source.creatorId}
          currency={currency}
          main={main}
          tierNames={tierNames}
        />
      ))}
    </div>
  );
}

/**
 * The cards open in place as the posts in «Beiträge» do: after joining,
 * buying a post or following on this visit, the server is asked again for
 * each card, and its answer replaces the card (M-10, F-41).
 */
function useFreshPosts(posts: readonly PostFanView[], address: string): readonly PostFanView[] {
  const [shown, setShown] = useState(posts);
  const joinedId = useJoin()?.joined?.id ?? null;
  const followTurn = useFollow()?.turn ?? 0;
  const paid = usePurchase()?.paidPosts.length ?? 0;
  const ids = useMemo(() => posts.map((post) => post.id), [posts]);
  useEffect(() => {
    if (joinedId === null && followTurn === 0 && paid === 0) return;
    let gone = false;
    void (async () => {
      for (const postId of ids) {
        const result = await callApi<PostFanView>(pagePostPath(address, postId));
        if (gone) return;
        if (!result.ok) continue;
        setShown((current) => current.map((post) => (post.id === postId ? result.data : post)));
      }
    })();
    return () => {
      gone = true;
    };
  }, [joinedId, followTurn, paid, ids, address]);
  return shown;
}

function PostTeaser({
  post,
  creatorId,
  currency,
  main,
  tierNames,
}: {
  post: PostFanView;
  creatorId: string;
  currency: string;
  main: string;
  tierNames: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('posts');
  const format = useFormatter();
  const access = useAccessText();
  const { picture, lock } = postTeaser(post, currency, main);
  const label = accessLabel(post, post.unlock?.single?.prices ?? [], {
    main,
    currency,
    tierNames,
  });
  const meta = [
    t(`kinds.${post.kind}`),
    ...(post.publishedAt === null
      ? []
      : [format.dateTime(new Date(post.publishedAt), { day: '2-digit', month: '2-digit' })]),
  ].join(' · ');
  return (
    <article
      className={styles.teaser}
      data-post={post.id}
      data-teaser=""
      data-preview={post.open ? undefined : 'true'}
    >
      <div className={styles.teaserPic} data-locked={lock === null ? undefined : ''}>
        {picture.kind === 'open' && (
          <img
            {...imageSources(picture.media, (variant) =>
              mediaSource(creatorId, picture.media.id, variant),
            )}
            sizes="(max-width: 640px) 100vw, 320px"
            alt=""
            loading="lazy"
            decoding="async"
          />
        )}
        {picture.kind === 'blurred' && (
          <img
            src={mediaSource(creatorId, picture.id, picture.variant)}
            alt=""
            loading="lazy"
            decoding="async"
          />
        )}
        {picture.kind === 'none' && lock === null && <Icon name={KIND_ICONS[post.kind]} />}
        {lock !== null && <LockSign lock={lock} />}
      </div>
      <div className={styles.teaserBody}>
        <span className={styles.teaserAccess}>{access(label)}</span>
        <h3>
          <ViewLink view="posts" anchor={postAnchor(post.id)} className={styles.teaserLink}>
            {/* The glass may hide the title (M-7). */}
            {post.title ?? t('lockedTitle')}
          </ViewLink>
        </h3>
        <p className={styles.teaserMeta}>{meta}</p>
      </div>
    </article>
  );
}

/** How a locked post opens, on its card's glass. */
function LockSign({ lock }: { lock: TeaserLock }) {
  const t = useTranslations('page.start');
  const posts = useTranslations('posts');
  const locale = useLocale();
  let text: string;
  switch (lock.kind) {
    case 'single':
      text = lock.flexible
        ? t('unlockFrom', { price: priceText(lock.price, locale) })
        : t('unlockFor', { price: priceText(lock.price, locale) });
      break;
    case 'join':
      text = posts('join');
      break;
    case 'locked':
      text = posts('locked');
      break;
  }
  return (
    <span className={styles.lockSign} data-lock={lock.kind}>
      <Icon name="lock" />
      {text}
    </span>
  );
}

/** The products on «Start» in short: name, price and «Kaufen» (image 3). */
export function ProductTeasers({
  products,
  creatorId,
  currency,
  main,
}: {
  products: readonly ProductFanView[];
  creatorId: string;
  currency: string;
  main: string;
}) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const purchase = usePurchase();
  const closing = usePageClosing();
  return (
    <div className={styles.productTeasers}>
      {products.map((product) => {
        const price = priceFor(product.prices, currency, main);
        const soldOut = !product.buyable;
        const item = soldOut ? null : productPurchase(product, currency, main);
        return (
          <div key={product.id} className={styles.productTeaser} data-product={product.id}>
            <span className={styles.productTile} aria-hidden="true">
              {product.imageId === null ? (
                <Icon name={product.kind === 'license_key' ? 'lock' : 'file'} />
              ) : (
                <img
                  {...productPictureSources(creatorId, product.imageId)}
                  sizes="176px"
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              )}
            </span>
            <div>
              <h3>
                <ViewLink view="shop" anchor={productAnchor(product.id)}>
                  {product.name}
                </ViewLink>
              </h3>
              {price !== null && (
                <p className={styles.productTeaserPrice}>
                  {product.priceKind === 'flexible'
                    ? t('priceFrom', { price: priceText(price, locale) })
                    : priceText(price, locale)}
                </p>
              )}
              {!closing && (
                <button
                  className={styles.buy}
                  type="button"
                  disabled={purchase === null || item === null}
                  aria-haspopup={item === null ? undefined : 'dialog'}
                  aria-label={soldOut ? undefined : `${t('buy')}: ${product.name}`}
                  onClick={() => {
                    if (item !== null) purchase?.buy(item);
                  }}
                >
                  {soldOut ? t('soldOut') : t('buy')}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
