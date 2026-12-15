'use client';

import { initialsOf } from '@aera/domain';
import { Button, ButtonLink, Card, EmptyState, Icon, TextButton } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { CopyKey } from '../page/CopyKey';
import { avatarSource, sectionAnchor } from '../page/model';
import { fileSizeText, priceText } from '../page/offers';
import { useDay } from '../page/PostCards';
import { fileDownloadPath, receiptPath } from '../page/purchase';
import { orderCreditNotePath } from './refunds';
import { RefundList, RefundState } from './Refunds';
import {
  clockText,
  boughtPostLink,
  ordersPath,
  percentOf,
  postLink,
  withMoreOrders,
  type BoughtFileView,
  type BoughtOrderView,
  type LibraryCreatorView,
  type LibraryView,
  type OrdersView,
  type PurchaseView,
  type ResumeView,
} from './model';
import styles from './Library.module.css';

export interface LibraryProps {
  readonly view: LibraryView;
  /** The first page of purchases, newest first. */
  readonly orders: OrdersView;
  /** The link to each creator's page, by creator id. */
  readonly pageUrls: Readonly<Record<string, string>>;
  /** The signed-in person's token, to stop following a page (F-41). */
  readonly csrfToken: string;
}

/**
 * The library (PRD F-4; F-50): what the person holds now, creator by
 * creator, the audio and video they can pick up again, and what they paid
 * for with receipts and licence keys (E-2). What a link leads to is the
 * creator's page; it decides there again what may be seen. Files download
 * through the same access check.
 */
export function Library({ view, orders, pageUrls, csrfToken }: LibraryProps) {
  const t = useTranslations('fanArea.library');
  const urlOf = (creatorId: string) => pageUrls[creatorId] ?? null;
  if (view.creators.length === 0 && view.resume.length === 0 && orders.orders.length === 0) {
    return (
      <div className={styles.cards}>
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      </div>
    );
  }
  return (
    <div className={styles.cards}>
      {view.resume.length > 0 && (
        <Card title={t('resumeTitle')} sub={t('resumeSub')}>
          <ul className={styles.resume}>
            {view.resume.map((item) => (
              <ResumeRow key={item.mediaId} item={item} pageUrl={urlOf(item.creatorId)} />
            ))}
          </ul>
        </Card>
      )}
      {view.creators.map((creator) => (
        <CreatorCard
          key={creator.creatorId}
          creator={creator}
          pageUrl={urlOf(creator.creatorId)}
          csrfToken={csrfToken}
        />
      ))}
      {orders.orders.length > 0 && <Orders initial={orders} />}
    </div>
  );
}

/** «Nicht mehr folgen»: leaves the free tier and the e-mail list of the page (F-41). */
function Unfollow({
  creatorId,
  pageName,
  csrfToken,
}: {
  creatorId: string;
  pageName: string;
  csrfToken: string;
}) {
  const t = useTranslations('follow');
  const general = useGeneralError();
  const [state, setState] = useState<'following' | 'busy' | 'left'>('following');
  const [problem, setProblem] = useState<string | null>(null);

  async function leave() {
    setState('busy');
    setProblem(null);
    const result = await callApi(`/v1/creators/${creatorId}/follow`, {
      method: 'DELETE',
      csrfToken,
    });
    if (result.ok || result.code === 'not_found') {
      setState('left');
      return;
    }
    setState('following');
    setProblem(general(result.code));
  }

  if (state === 'left') {
    return (
      <small className={styles.unfollowed} role="status">
        {t('left', { page: pageName })}
      </small>
    );
  }
  return (
    <>
      <TextButton onClick={() => void leave()} disabled={state === 'busy'} data-unfollow>
        {t('leave')}
      </TextButton>
      {problem !== null && (
        <small className={styles.problem} role="alert">
          {problem}
        </small>
      )}
    </>
  );
}

function ResumeRow({ item, pageUrl }: { item: ResumeView; pageUrl: string | null }) {
  const t = useTranslations('fanArea.library');
  const at = clockText(item.positionMs);
  const where =
    item.durationMs === null
      ? t('resumeAt', { at })
      : t('resumeOf', { at, length: clockText(item.durationMs) });
  return (
    <li className={styles.resumeItem}>
      <div className={styles.resumeText}>
        {pageUrl === null ? (
          <b>{item.postTitle}</b>
        ) : (
          <a href={postLink(pageUrl, item.postId)}>{item.postTitle}</a>
        )}
        <small>
          {item.pageName} · {item.fileName}
        </small>
      </div>
      <div className={styles.resumeWhere}>
        <span>{where}</span>
        {item.progress !== null && (
          <span className={styles.bar} aria-hidden="true">
            <i style={{ width: `${percentOf(item.progress)}%` }} />
          </span>
        )}
      </div>
    </li>
  );
}

function CreatorCard({
  creator,
  pageUrl,
  csrfToken,
}: {
  creator: LibraryCreatorView;
  pageUrl: string | null;
  csrfToken: string;
}) {
  const t = useTranslations('fanArea.library');
  const day = useDay();
  const locale = useLocale();
  const letters = initialsOf(creator.pageName, locale);
  return (
    <section className={styles.creator} aria-labelledby={`creator-${creator.creatorId}`}>
      <header className={styles.creatorHead}>
        <span className={styles.avatar}>
          {creator.avatar === null ? (
            <span aria-hidden="true">{letters}</span>
          ) : (
            <img src={avatarSource(creator.creatorId, creator.avatar.id)} alt="" />
          )}
        </span>
        <div className={styles.creatorName}>
          <h2 id={`creator-${creator.creatorId}`}>{creator.pageName}</h2>
          <small>{creator.pageHost}</small>
        </div>
        {pageUrl !== null && (
          <a className={styles.open} href={pageUrl}>
            {t('openPage')}
          </a>
        )}
      </header>
      {creator.memberships.length > 0 && (
        <div className={styles.group}>
          <h3>{t('memberships')}</h3>
          <ul>
            {creator.memberships.map((membership) => (
              <li key={membership.tierId}>
                <b>{membership.tierName}</b>
                <small>
                  {membership.until === null
                    ? t('since', { date: day(membership.since) })
                    : t('sinceUntil', {
                        since: day(membership.since),
                        until: day(membership.until),
                      })}
                </small>
                {membership.follow && (
                  <Unfollow
                    creatorId={creator.creatorId}
                    pageName={creator.pageName}
                    csrfToken={csrfToken}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Purchases
        title={t('posts')}
        items={creator.posts}
        // Deleted by the creator, a bought post is read here (F-59).
        href={(item) =>
          item.deleted
            ? boughtPostLink(creator.creatorId, item.id)
            : pageUrl === null
              ? null
              : postLink(pageUrl, item.id)
        }
        note={t('deleted')}
      />
      <Purchases
        title={t('products')}
        items={creator.products}
        href={(item) =>
          item.deleted || pageUrl === null ? null : `${pageUrl}#${sectionAnchor('shop')}`
        }
        note={t('deletedProduct')}
        more={(product) => <Files creatorId={creator.creatorId} files={product.files} />}
      />
      {creator.attachments.length > 0 && (
        <div className={styles.group}>
          <h3>{t('attachments')}</h3>
          <ul>
            {creator.attachments.map((attachment) => (
              <li key={attachment.id}>
                <b>{t('attachment', { kind: attachment.purpose })}</b>
                <small>{t('bought', { date: day(attachment.since) })}</small>
                <Files creatorId={creator.creatorId} files={[attachment]} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Purchases<T extends PurchaseView>({
  title,
  items,
  href,
  note,
  more,
}: {
  title: string;
  items: readonly T[];
  href: (item: T) => string | null;
  /** Said of a purchase the creator deleted (F-59). */
  note: string;
  /** What comes with a purchase, e.g. a product's files. */
  more?: (item: T) => ReactNode;
}) {
  const t = useTranslations('fanArea.library');
  const day = useDay();
  if (items.length === 0) return null;
  return (
    <div className={styles.group}>
      <h3>{title}</h3>
      <ul>
        {items.map((item) => {
          const link = href(item);
          return (
            <li key={item.id}>
              {link === null ? <b>{item.title}</b> : <a href={link}>{item.title}</a>}
              <small>{t('bought', { date: day(item.since) })}</small>
              {item.deleted && <small>{note}</small>}
              {more?.(item)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A bought product's files, each downloaded through the access check. */
function Files({ creatorId, files }: { creatorId: string; files: readonly BoughtFileView[] }) {
  const t = useTranslations('checkout.dialog');
  const library = useTranslations('fanArea.library');
  const locale = useLocale();
  if (files.length === 0) return null;
  return (
    <ul className={styles.files} aria-label={library('files')}>
      {files.map((file) => (
        <li key={file.mediaId}>
          <Icon name="file" />
          <span>
            {file.fileName}, {fileSizeText(file.byteSize, locale)}
          </span>
          <ButtonLink
            variant="line"
            size="small"
            href={fileDownloadPath(creatorId, file.mediaId)}
            aria-label={t('downloadLabel', { file: file.fileName })}
          >
            {t('download')}
          </ButtonLink>
        </li>
      ))}
    </ul>
  );
}

/** «Käufe»: every paid order, newest first, with its receipt and licence key. */
function Orders({ initial }: { initial: OrdersView }) {
  const t = useTranslations('fanArea.library');
  const general = useGeneralError();
  const [orders, setOrders] = useState(initial.orders);
  const [next, setNext] = useState(initial.next);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function more() {
    if (next === null || loading) return;
    setLoading(true);
    setProblem(null);
    const result = await callApi<OrdersView>(ordersPath(next));
    setLoading(false);
    if (!result.ok) {
      setProblem(general(result.code));
      return;
    }
    setOrders((current) => withMoreOrders(current, result.data.orders));
    setNext(result.data.next);
  }

  return (
    <Card title={t('ordersTitle')} sub={t('ordersSub')} className={styles.ordersCard}>
      <ul className={styles.orders}>
        {orders.map((order) => (
          <OrderRow key={order.id} order={order} />
        ))}
      </ul>
      {next !== null && (
        <div className={styles.more}>
          <Button
            variant="line"
            size="small"
            disabled={loading}
            aria-busy={loading || undefined}
            onClick={() => void more()}
          >
            {t('moreOrders')}
          </Button>
        </div>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </Card>
  );
}

function OrderRow({ order }: { order: BoughtOrderView }) {
  const t = useTranslations('fanArea.library');
  const day = useDay();
  const locale = useLocale();
  const titleId = useId();
  let title: string;
  if (order.kind === 'tip') title = t('orderTip');
  else if (order.kind === 'message') title = t('orderMessage');
  else if (order.kind === 'attachment') title = t('orderAttachment');
  else title = order.title ?? t('orderGone');
  return (
    <li className={styles.order}>
      <div className={styles.orderText}>
        <b id={titleId}>{title}</b>
        <small>{t('orderPaid', { page: order.pageName, date: day(order.paidAt) })}</small>
        <RefundState payment={order} />
      </div>
      <span className={styles.orderAmount}>
        {priceText({ amount: order.amount, currency: order.currency }, locale)}
      </span>
      <div className={styles.orderMore}>
        {order.receiptNumber === null ? (
          <small>{t('receiptPending')}</small>
        ) : (
          <span className={styles.receipt}>
            <a href={receiptPath(order.creatorId, order.id)} aria-describedby={titleId}>
              <Icon name="file" />
              {t('receipt')}
            </a>
            <small>{order.receiptNumber}</small>
          </span>
        )}
        <RefundList
          payment={order}
          creditNotePath={(refundId) => orderCreditNotePath(order.creatorId, order.id, refundId)}
          describedBy={titleId}
        />
        {order.licenseKey !== null && (
          <div className={styles.orderKey}>
            <small>{t('licenseKey')}</small>
            <CopyKey value={order.licenseKey} />
          </div>
        )}
      </div>
    </li>
  );
}
