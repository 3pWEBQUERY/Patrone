import { loadPlatformConfig } from '@aera/config';
import { Icon } from '@aera/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { LanguageSwitch } from '../../../../components/LanguageSwitch';
import { Avatar, Cover, MadeWith, PageName } from '../../../../components/page/FanPage';
import { pageUrl } from '../../../../components/page/host';
import {
  accentStyle,
  avatarSource,
  coverSources,
  logoSource,
  lookAttributes,
} from '../../../../components/page/model';
import { priceText } from '../../../../components/page/offers';
import { linkEntries, previewOf, type LinkEntry } from '../../../../components/page/seo';
import styles from '../../../../components/page/Page.module.css';
import { fanCurrencyFor } from '../currency';
import { loadPage } from '../load';

interface LinkPageProps {
  params: Promise<{ adresse: string }>;
}

const load = cache(async (address: string) => {
  const page = await loadPage(address);
  if (page === null) notFound();
  return page;
});

export async function generateMetadata({ params }: LinkPageProps): Promise<Metadata> {
  const [page, t] = await Promise.all([load((await params).adresse), getTranslations('page')]);
  const url = pageUrl(page.address, loadPlatformConfig());
  const preview = previewOf(page, t('links.metaTitle', { name: page.name }), url);
  return {
    title: t('links.metaTitle', { name: page.name }),
    ...(preview.description === '' ? {} : { description: preview.description }),
    alternates: { canonical: new URL('links', url).href },
    robots: preview.index ? { index: true, follow: true } : { index: false, follow: false },
  };
}

/**
 * The compact link page at <address>.<domain>/links (PRD S-5), for the
 * profile in social networks: every offer of the page with its price, each
 * leading to its place on the page. The template has no link page; it is
 * built from the page's head and its calls (F-06).
 */
export default async function LinkPage({ params }: LinkPageProps) {
  const [page, t, offers, locale] = await Promise.all([
    load((await params).adresse),
    getTranslations('page'),
    getTranslations('offers'),
    getLocale(),
  ]);
  const platform = loadPlatformConfig();
  const url = pageUrl(page.address, platform);
  const currency = await fanCurrencyFor(page);

  const label = (entry: LinkEntry): { name: string; detail: string | null } => {
    switch (entry.kind) {
      case 'tier':
        return {
          name: entry.name,
          detail:
            entry.price === null
              ? offers('free')
              : `${priceText(entry.price, locale)} ${offers('perMonth')}`,
        };
      case 'product':
        return {
          name: entry.name,
          detail:
            entry.price === null
              ? null
              : entry.flexible
                ? offers('priceFrom', { price: priceText(entry.price, locale) })
                : priceText(entry.price, locale),
        };
      case 'tips':
        return { name: t('tip'), detail: null };
      case 'posts':
        return { name: t('links.posts'), detail: null };
    }
  };

  return (
    <div className={styles.public}>
      <main id="main" className={styles.linksWork}>
        <article
          className={styles.sheet}
          style={accentStyle(page.accentColor)}
          {...lookAttributes(page)}
        >
          <Cover
            source={page.cover === null ? null : coverSources(page.creatorId, page.cover.id)}
          />
          <div className={styles.head}>
            <Avatar
              name={page.name}
              src={page.avatar === null ? null : avatarSource(page.creatorId, page.avatar.id)}
            />
            <PageName
              name={page.name}
              logo={page.logo === null ? null : logoSource(page.creatorId, page.logo.id)}
            />
            {page.tagline !== '' && <p className={styles.tagline}>{page.tagline}</p>}
          </div>
          <nav className={styles.links} aria-label={t('links.label', { name: page.name })}>
            <ul>
              {linkEntries(page, currency).map((entry) => {
                const { name, detail } = label(entry);
                return (
                  <li
                    key={entry.kind === 'tier' || entry.kind === 'product' ? entry.id : entry.kind}
                  >
                    <a href={new URL(entry.anchor, url).href}>
                      <span>
                        <b>{name}</b>
                        {detail !== null && <small>{detail}</small>}
                      </span>
                      <Icon name="right" />
                    </a>
                  </li>
                );
              })}
              <li>
                <a href={url} className={styles.linksMain}>
                  <span>
                    <b>{t('links.toPage')}</b>
                  </span>
                  <Icon name="right" />
                </a>
              </li>
            </ul>
          </nav>
          <MadeWith home={platform.webOrigin} shown={page.madeWith}>
            <LanguageSwitch />
          </MadeWith>
        </article>
      </main>
    </div>
  );
}
