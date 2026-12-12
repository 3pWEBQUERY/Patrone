'use client';

import { Bars, Icon } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import { cx, useShell } from '../home/Shell';
import { pageUrl } from '../page/host';
import { cardCategory, cardPicture, type DiscoverCard, type DiscoverProfile } from './model';
import styles from '../home/Home.module.css';

/**
 * The preview of a creator in the feed (F-29): the card at once, then «Über
 * mich» and the newest open post as the server gives them, «Profil merken»
 * and the way to the page. Nothing below a post's mark leaves the server.
 */
export function ProfileView({ card }: { card: DiscoverCard }) {
  const t = useTranslations('home.profile');
  const types = useTranslations('onboarding.types');
  const shell = useShell();
  const { learnSaved } = shell;
  const [profile, setProfile] = useState<DiscoverProfile | null>(null);
  const [problem, setProblem] = useState<'gone' | 'failed' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void callApi<DiscoverProfile>(`/v1/discover/profiles/${encodeURIComponent(card.address)}`, {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setProfile(result.data);
        learnSaved([card.creatorId], result.data.saved ? [card.creatorId] : []);
      } else {
        setProblem(result.status === 404 ? 'gone' : 'failed');
      }
    });
    return () => controller.abort();
  }, [card.address, card.creatorId, learnSaved]);

  const shown: DiscoverCard = profile ?? card;
  const picture = cardPicture(shown);
  const category = cardCategory(shown);
  const saved = shell.isSaved(card.creatorId);
  const place = [category === null ? '' : types(`${category}.name`), shown.city]
    .filter((part) => part !== '')
    .join(', ');
  const about = profile !== null && profile.about !== '' ? profile.about : shown.tagline;

  return (
    <>
      {picture !== null && (
        <img
          className={styles.modalCover}
          src={picture.src}
          srcSet={picture.srcSet}
          sizes="(max-width: 560px) 100vw, 520px"
          alt=""
        />
      )}
      <div className={styles.modalBody}>
        {place !== '' && (
          <div className={styles.kicker}>
            <Bars />
            {place}
          </div>
        )}
        <h2 id={shell.dialogTitleId}>{shown.name}</h2>
        {about !== '' && <p>{about}</p>}
        {problem === 'gone' ? (
          <p className={styles.note} role="alert">
            {t('gone')}
          </p>
        ) : (
          <>
            <a
              className={cx(styles.pill, styles.black)}
              href={pageUrl(card.address, shell.platform)}
            >
              {t('openPage')}
            </a>
            <button
              type="button"
              className={cx(styles.pill, styles.outline)}
              aria-pressed={saved}
              onClick={() => void shell.toggleSave(card, !saved)}
            >
              <Icon name="bookmark" className={styles.icon} />
              <span>{saved ? t('saved') : t('save')}</span>
            </button>
          </>
        )}
        {profile !== null &&
          (profile.newestPost === null ? (
            <p className={styles.note}>{t('noPost')}</p>
          ) : (
            <details open>
              <summary>{t('publicPost', { title: profile.newestPost.title })}</summary>
              {profile.newestPost.excerpt !== '' && <p>{profile.newestPost.excerpt}</p>}
            </details>
          ))}
        {problem === 'failed' && (
          <p className={styles.note} role="alert">
            {t('failed')}
          </p>
        )}
      </div>
    </>
  );
}
