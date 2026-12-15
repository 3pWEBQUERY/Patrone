'use client';

import {
  CREATOR_TYPES,
  initialsOf,
  tipAmountsIn,
  type CreatorType,
  type PageSection,
} from '@aera/domain';
import { Bars, Icon } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  accentStyle,
  avatarSource,
  coverSources,
  fanCalls,
  fanSectionsOf,
  logoSource,
  lookAttributes,
  paragraphsOf,
  sectionAnchor,
  tabsOf,
  type Call,
  type FanSection,
  type FaqEntry,
  type PublicPageView,
} from './model';
import { PageClosingContext } from './Closing';
import { joinItem } from './join';
import { useJoin } from './Joining';
import { useFollow } from './Following';
import { CurrencyPick, ProductCard, TierCard } from './OfferCards';
import { fanCurrencies, priceText, rememberCurrency } from './offers';
import { FanPosts, type FanPostsSource } from './PostCards';
import { usePurchase } from './Purchasing';
import { useWriting } from './Writing';
import styles from './Page.module.css';

/**
 * The page as fans see it (template «Mein Bereich», mode «Als Fan ansehen»):
 * only what the API hands to fans. A post, a product or a tip is bought in
 * the purchase dialog where the page sells (`Purchasing`); a paid tier is
 * joined in the dialog «Mitglied werden» (`Joining`).
 */
export function FanPage({
  page,
  top,
  foot,
  as,
  csrfToken,
  fanCurrency,
}: {
  page: PublicPageView;
  top?: ReactNode;
  /** The sheet's foot, e.g. «Erstellt mit Aera». */
  foot?: ReactNode;
  /** «Ansehen als» in «Mein Bereich»: `guest` or a tier's id. */
  as?: string;
  /** A signed-in visitor's token, to answer polls; none in the preview. */
  csrfToken?: string;
  /** On the public page: the currency shown first and where the pick is kept (F-39). */
  fanCurrency?: { initial: string; cookieDomain: string };
}) {
  const t = useTranslations('page');
  const sections = fanSectionsOf(page);
  const shown = sections.map((section) => section.kind);
  const source: FanPostsSource = {
    creatorId: page.creatorId,
    address: page.address,
    ...(as === undefined ? {} : { as }),
    ...(csrfToken === undefined ? {} : { csrfToken }),
  };
  const tiers = page.sections.flatMap((section) =>
    section.kind === 'membership' ? section.tiers : [],
  );
  const tierNames = new Map(tiers.map((tier) => [tier.id, tier.name]));
  // Fans see the currency of their region or the main one first and may pick
  // another one with prices; the pick is remembered (F-10, F-39).
  const [currency, setCurrency] = useState(fanCurrency?.initial ?? page.currency);
  const pickCurrency = (code: string) => {
    setCurrency(code);
    if (fanCurrency !== undefined) rememberCurrency(code, fanCurrency.cookieDomain);
  };
  const currencies = fanCurrencies(page);
  // «Nachricht schreiben» where the access check lets the visitor write (section 24).
  const writing = useWriting();
  return (
    <article
      className={styles.sheet}
      style={accentStyle(page.accentColor)}
      aria-label={page.name}
      {...lookAttributes(page)}
    >
      <PageClosingContext.Provider value={page.closing}>
        {top}
        <Cover source={page.cover === null ? null : coverSources(page.creatorId, page.cover.id)} />
        <div className={styles.head}>
          <Avatar
            name={page.name}
            src={page.avatar === null ? null : avatarSource(page.creatorId, page.avatar.id)}
          />
          <PageName
            name={page.name}
            logo={page.logo === null ? null : logoSource(page.creatorId, page.logo.id)}
          />
          <TypesLine types={page.types} />
          {page.tagline !== '' && <p className={styles.tagline}>{page.tagline}</p>}
          <Calls
            calls={fanCalls(page)}
            {...(writing === null
              ? {}
              : { onWrite: () => writing.write(currency), writing: writing.busy })}
          />
        </div>
        <Tabs sections={shown} />
        {sections.length === 0 ? (
          <section className={styles.sec}>
            <p className={styles.note}>{t('nothingForFans')}</p>
          </section>
        ) : (
          sections.map((section) => (
            <section
              key={section.kind}
              className={styles.sec}
              id={sectionAnchor(section.kind)}
              aria-labelledby={`${sectionAnchor(section.kind)}-h`}
            >
              <div className={styles.secHead}>
                <h2 id={`${sectionAnchor(section.kind)}-h`}>{t(`sections.${section.kind}`)}</h2>
                {(section.kind === 'membership' ||
                  section.kind === 'shop' ||
                  section.kind === 'tips') && (
                  <CurrencyPick value={currency} options={currencies} onChange={pickCurrency} />
                )}
              </div>
              {section.kind === 'posts' ? (
                <FanPosts
                  key={as ?? ''}
                  initial={section}
                  collections={section.collections}
                  source={source}
                  currency={currency}
                  main={page.currency}
                  tierNames={tierNames}
                  membership={shown.includes('membership')}
                />
              ) : (
                <FanSectionBody section={section} currency={currency} main={page.currency} />
              )}
            </section>
          ))
        )}
        {foot}
      </PageClosingContext.Provider>
    </article>
  );
}

/**
 * «Erstellt mit Aera» in the sheet's foot (PRD S-7). Every page shows it; a
 * creator on the Pro plan may hide it (F-12). The rest of the foot stays.
 */
export function MadeWith({
  home,
  shown = true,
  children,
}: {
  home: string;
  shown?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('page');
  return (
    <div className={styles.foot}>
      {shown && <p>{t.rich('madeWith', { link: (text) => <a href={home}>{text}</a> })}</p>}
      {children}
    </div>
  );
}

function FanSectionBody({
  section,
  currency,
  main,
}: {
  section: Exclude<FanSection, { kind: 'posts' }>;
  currency: string;
  main: string;
}) {
  const t = useTranslations('page');
  const locale = useLocale();
  const purchase = usePurchase();
  const joining = useJoin();
  const follow = useFollow();
  switch (section.kind) {
    case 'about':
      return <Paragraphs text={section.text} />;
    case 'membership': {
      // A membership this visit paid for counts at once, before the page is loaded again.
      const joined = joining?.joined ?? null;
      const mine =
        joined === null
          ? section.membership
          : { tierId: joined.tierId, status: 'active' as const, cancelAt: null };
      const tierGone = mine !== null && !section.tiers.some((tier) => tier.id === mine.tierId);
      return (
        <div className={styles.tiers}>
          {section.tiers.map((tier) => {
            const item = joinItem(tier, currency, main);
            const join = joining === null || item === null ? null : () => joining.join(item);
            return (
              <TierCard
                key={tier.id}
                tier={tier}
                currency={currency}
                main={main}
                fan={{
                  seatsLeft: tier.seatsLeft,
                  mine: mine !== null && mine.tierId === tier.id ? mine : null,
                  elsewhere: mine !== null && mine.tierId !== tier.id,
                  join,
                  manageUrl: joining?.manageUrl ?? null,
                  follow: tier.kind === 'free' ? follow : null,
                  tierGone,
                }}
              />
            );
          })}
        </div>
      );
    }
    case 'shop':
      return (
        <div className={styles.products}>
          {section.products.map((product) => (
            <ProductCard key={product.id} product={product} currency={currency} main={main} />
          ))}
        </div>
      );
    case 'tips': {
      // The same numbers in the currency the fan picked (F-40); the dialog
      // asks for the message (F-58).
      const tipCurrency = section.currencies.includes(currency) ? currency : section.currency;
      const amounts = tipAmountsIn(section.amounts, section.currency, tipCurrency);
      const tip = (preset: number | null) =>
        purchase?.buy({
          kind: 'tip',
          currency: tipCurrency,
          preset,
          messageMaxLength: section.messageMaxLength,
        });
      return (
        <div className={styles.tipRow}>
          {amounts.map((amount) => (
            <button
              key={amount}
              type="button"
              disabled={purchase === null}
              aria-haspopup="dialog"
              onClick={() => tip(amount)}
            >
              {priceText({ amount, currency: tipCurrency }, locale)}
            </button>
          ))}
          <button
            type="button"
            disabled={purchase === null}
            aria-haspopup="dialog"
            onClick={() => tip(null)}
          >
            {t('ownAmount')}
          </button>
        </div>
      );
    }
    case 'faq':
      return <FaqList entries={section.entries} />;
  }
}

/**
 * The questions of the FAQ (F-05), each opening its answer. Native
 * disclosure: keyboard and screen readers work without any script.
 */
export function FaqList({ entries }: { entries: readonly FaqEntry[] }) {
  return (
    <div className={styles.faq}>
      {entries.map((entry) => (
        <details key={entry.id} className={styles.faqItem}>
          <summary>
            <span>{entry.question}</span>
            <Icon name="chev" />
          </summary>
          <Paragraphs text={entry.answer} />
        </details>
      ))}
    </div>
  );
}

// ── Pieces shared with the editor ─────────────────────────────────────

export function Cover({
  source,
  children,
}: {
  source: { src: string; srcSet?: string } | null;
  children?: ReactNode;
}) {
  return (
    <div className={styles.cover}>
      {source !== null && (
        // The cover opens the page and is its largest picture: fetch it first (LCP).
        <img
          fetchPriority="high"
          src={source.src}
          {...(source.srcSet === undefined
            ? {}
            : { srcSet: source.srcSet, sizes: '(max-width: 960px) 100vw, 900px' })}
          alt=""
        />
      )}
      {children}
    </div>
  );
}

/**
 * The name in the head of the page; a logo stands in its place and carries
 * the name for screen readers (F-38).
 */
export function PageName({ name, logo }: { name: string; logo: string | null }) {
  return (
    <h1 className={styles.name}>
      {logo === null ? name : <img className={styles.logo} src={logo} alt={name} />}
    </h1>
  );
}

export function Avatar({
  name,
  src,
  children,
}: {
  name: string;
  src: string | null;
  children?: ReactNode;
}) {
  const locale = useLocale();
  const letters = initialsOf(name, locale);
  let inner: ReactNode;
  if (src !== null) inner = <img src={src} alt="" />;
  else if (letters !== '') inner = <span aria-hidden="true">{letters}</span>;
  else inner = <Bars className={styles.avatarBars} />;
  return (
    <div className={styles.avatar}>
      <div className={styles.avatarPic}>{inner}</div>
      {children}
    </div>
  );
}

/** The creator types as a line under the name; «Etwas anderes» is left out. */
export function TypesLine({ types }: { types: readonly CreatorType[] }) {
  const t = useTranslations('onboarding.types');
  const text = CREATOR_TYPES.filter((type) => type !== 'other' && types.includes(type))
    .map((type) => t(`${type}.name`))
    .join(', ');
  return text === '' ? null : <p className={styles.types}>{text}</p>;
}

/**
 * The buttons below the name (template: renderHead). «Nachricht schreiben»
 * comes last and is never the main one, as in the template.
 */
export function Calls({
  calls,
  onWrite,
  writing = false,
}: {
  calls: readonly Call[];
  /** Opens writing to the page; none where the visitor cannot write. */
  onWrite?: () => void;
  /** The terms of writing are being asked for. */
  writing?: boolean;
}) {
  const t = useTranslations('page');
  if (calls.length === 0 && onWrite === undefined) return null;
  return (
    <div className={styles.calls}>
      {calls.map((call) => (
        <a
          key={call.section}
          href={`#${sectionAnchor(call.section)}`}
          className={call.main ? styles.main : undefined}
        >
          {call.section === 'membership' ? t('join') : t('tip')}
        </a>
      ))}
      {onWrite !== undefined && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-busy={writing || undefined}
          data-write
          onClick={onWrite}
        >
          {t('writing.call')}
        </button>
      )}
    </div>
  );
}

export function Tabs({ sections }: { sections: readonly PageSection[] }) {
  const t = useTranslations('page');
  const tabs = tabsOf(sections);
  if (tabs.length === 0) return null;
  return (
    <nav className={styles.tabs} aria-label={t('tabs')}>
      {tabs.map((section) => (
        <a key={section} href={`#${sectionAnchor(section)}`}>
          {t(`sections.${section}`)}
        </a>
      ))}
    </nav>
  );
}

export function Paragraphs({ text }: { text: string }) {
  return (
    <div className={styles.prose}>
      {paragraphsOf(text).map((lines, index) => (
        <p key={index}>
          {lines.map((line, at) => (
            <span key={at}>
              {at > 0 && <br />}
              {line}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}
