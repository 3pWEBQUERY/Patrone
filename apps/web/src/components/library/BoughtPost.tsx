'use client';

import { ButtonLink, Card } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { FanMedia, PostLink, PostText, useDay } from '../page/PostCards';
import type { BoughtPostView } from './model';
import styles from './Library.module.css';

/**
 * A post the creator took off their page, as its buyer reads it in the
 * library (F-59). The server only answers for the person who bought it.
 */
export function BoughtPost({ view, creatorId }: { view: BoughtPostView; creatorId: string }) {
  const t = useTranslations('fanArea.boughtPost');
  const day = useDay();
  const { post } = view;
  return (
    <div className={styles.cards}>
      <Card title={post.title ?? t('untitled')} sub={t('bought', { pageName: view.pageName })}>
        <article className={styles.boughtPost}>
          <p className={styles.boughtNote}>{t('lede', { pageName: view.pageName })}</p>
          {post.publishedAt !== null && (
            <small className={styles.boughtDate}>
              {t('publishedOn', { date: day(post.publishedAt) })}
            </small>
          )}
          <PostText text={post.body.free} />
          {post.body.locked !== null && <PostText text={post.body.locked} />}
          <FanMedia
            media={post.media}
            creatorId={creatorId}
            postId={post.id}
            csrfToken={undefined}
          />
          {post.linkUrl !== null && <PostLink url={post.linkUrl} />}
        </article>
      </Card>
      <ButtonLink variant="line" icon="left" href="/bibliothek" className={styles.back}>
        {t('back')}
      </ButtonLink>
    </div>
  );
}
