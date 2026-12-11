'use client';

import { initialsOf } from '@aera/domain';
import { Card, EmptyState } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { avatarSource, sectionAnchor } from '../page/model';
import { useDay } from '../page/PostCards';
import {
  clockText,
  percentOf,
  postLink,
  type LibraryCreatorView,
  type LibraryView,
  type PurchaseView,
  type ResumeView,
} from './model';
import styles from './Library.module.css';

export interface LibraryProps {
  readonly view: LibraryView;
  /** The link to each creator's page, by creator id. */
  readonly pageUrls: Readonly<Record<string, string>>;
}

/**
 * The library (PRD F-4; F-50): what the person holds now, creator by
 * creator, and the audio and video they can pick up again. What a link
 * leads to is the creator's page; it decides there again what may be seen.
 */
export function Library({ view, pageUrls }: LibraryProps) {
  const t = useTranslations('fanArea.library');
  const urlOf = (creatorId: string) => pageUrls[creatorId] ?? null;
  if (view.creators.length === 0 && view.resume.length === 0) {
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
        <CreatorCard key={creator.creatorId} creator={creator} pageUrl={urlOf(creator.creatorId)} />
      ))}
    </div>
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
}: {
  creator: LibraryCreatorView;
  pageUrl: string | null;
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
              </li>
            ))}
          </ul>
        </div>
      )}
      <Purchases
        title={t('posts')}
        items={creator.posts}
        href={(item) => (pageUrl === null ? null : postLink(pageUrl, item.id))}
      />
      <Purchases
        title={t('products')}
        items={creator.products}
        href={() => (pageUrl === null ? null : `${pageUrl}#${sectionAnchor('shop')}`)}
      />
    </section>
  );
}

function Purchases({
  title,
  items,
  href,
}: {
  title: string;
  items: readonly PurchaseView[];
  href: (item: PurchaseView) => string | null;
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
            </li>
          );
        })}
      </ul>
    </div>
  );
}
