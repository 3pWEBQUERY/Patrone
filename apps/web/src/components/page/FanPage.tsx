'use client';

import {
  CREATOR_TYPES,
  initialsOf,
  tipAmountsIn,
  type CreatorType,
  type PageSection,
} from '@aera/domain';
import { Bars, Icon, type IconName } from '@aera/ui';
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
  sectionsInView,
  START_ITEMS,
  startColumns,
  tabsOf,
  viewsOf,
  type Call,
  type FanSection,
  type FaqEntry,
  type Interval,
  type PageView,
  type PublicPageView,
} from './model';
import { PageClosingContext } from './Closing';
import { joinItem } from './join';
import { useJoin } from './Joining';
import { useFollow } from './Following';
import { CurrencyPick, ProductCard, TierCard } from './OfferCards';
import { fanCurrencies, priceText, rememberCurrency, tierPrices } from './offers';
import { FanPosts, type FanPostsSource } from './PostCards';
import { usePurchase } from './Purchasing';
import { useWriting } from './Writing';
import {
  PageNavigationProvider,
  SectionLink,
  usePageNavigation,
  usePageViews,
  ViewLink,
  ViewTabs,
} from './Views';
import { PostTeasers, ProductTeasers } from './StartCards';
import { useWritingPlace } from './Comments';
import { ChannelBoard } from '../channels/Channels';
import { ForumBoard, ForumTeaser } from '../forum/Forum';
import forumStyles from '../forum/Forum.module.css';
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
  device,
  view: initialView = 'start',
  addressed = false,
}: {
  page: PublicPageView;
  top?: ReactNode;
  /** The sheet's foot, e.g. «Betrieben mit Aera». */
  foot?: ReactNode;
  /** «Ansehen als» in «Mein Bereich»: `guest` or a tier's id. */
  as?: string;
  /** A signed-in visitor's token, to answer polls; none in the preview. */
  csrfToken?: string;
  /** On the public page: the currency shown first and where the pick is kept (F-39). */
  fanCurrency?: { initial: string; cookieDomain: string };
  /** «Als Fan ansehen»: the page at a phone's width (F-91). */
  device?: 'desktop' | 'phone';
  /** The view shown first: «Start» or a tab (F-91 point 3). */
  view?: PageView;
  /** On the page's host: each view has its address, and the browser's history leads between them. */
  addressed?: boolean;
}) {
  const t = useTranslations('page');
  const forumT = useTranslations('forum');
  const sections = fanSectionsOf(page);
  const shown = sections.map((section) => section.kind);
  // Kept from render to render by the React Compiler while the page stays the same.
  const views = viewsOf(shown);
  const navigation = usePageViews(views, initialView, addressed);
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
  // «Monatlich» or «Jährlich» above the tiers (F-91), where a tier has a yearly price.
  const [interval, setInterval] = useState<Interval>('month');
  const yearly = tiers.some(
    (tier) => tier.kind === 'paid' && tierPrices(tier, currency, page.currency).year !== null,
  );
  // «Nachricht schreiben» where the access check lets the visitor write (section 24).
  const writing = useWriting();

  /**
   * One section: in full in its tab, in short on «Start» (the newest posts
   * and products), as a card in the column on the right (F-91).
   */
  const block = (section: FanSection, place: Place) => {
    const anchor = sectionAnchor(section.kind);
    let body: ReactNode;
    if (section.kind === 'posts') {
      body =
        place === 'full' ? (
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
          <PostTeasers
            key={as ?? ''}
            posts={section.posts.slice(0, START_ITEMS)}
            source={source}
            currency={currency}
            main={page.currency}
            tierNames={tierNames}
          />
        );
    } else if (section.kind === 'forum') {
      body = <FanForum creatorId={page.creatorId} place={place} addressed={addressed} />;
    } else if (section.kind === 'channels') {
      body = <FanChannels creatorId={page.creatorId} />;
    } else if (section.kind === 'shop' && place !== 'full') {
      body = (
        <ProductTeasers
          products={section.products.slice(0, START_ITEMS)}
          creatorId={page.creatorId}
          currency={currency}
          main={page.currency}
        />
      );
    } else {
      body = (
        <FanSectionBody
          section={section}
          creatorId={page.creatorId}
          currency={currency}
          main={page.currency}
          interval={yearly ? interval : 'month'}
        />
      );
    }
    return (
      <section
        key={section.kind}
        className={
          place === 'aside' || (place === 'short' && section.kind === 'forum')
            ? `${styles.sec} ${styles.asideCard}`
            : styles.sec
        }
        id={anchor}
        aria-labelledby={`${anchor}-h`}
      >
        <div className={styles.secHead}>
          <div className={styles.secTitle}>
            <h2 id={`${anchor}-h`}>
              {/* Image 3 of 17.12.2026: «Aus dem Forum» on «Start». */}
              {section.kind === 'forum' && place !== 'full'
                ? forumT('fromForum')
                : t(`sections.${section.kind}`)}
            </h2>
            {place !== 'aside' && isLined(section.kind) && (
              <p className={styles.secLine}>{t(`sectionLines.${section.kind}`)}</p>
            )}
          </div>
          {(section.kind === 'membership' ||
            section.kind === 'shop' ||
            section.kind === 'tips') && (
            <div className={styles.secTools}>
              {section.kind === 'membership' && yearly && (
                <IntervalPick value={interval} onChange={setInterval} />
              )}
              <CurrencyPick value={currency} options={currencies} onChange={pickCurrency} />
            </div>
          )}
        </div>
        {body}
      </section>
    );
  };

  return (
    <article
      className={styles.sheet}
      style={accentStyle(page.accentColor)}
      aria-label={page.name}
      data-open=""
      data-device={device}
      {...lookAttributes(page)}
    >
      <PageClosingContext.Provider value={page.closing}>
        <PageNavigationProvider value={navigation}>
          {top}
          <Cover
            source={page.cover === null ? null : coverSources(page.creatorId, page.cover.id)}
          />
          <div className={styles.head}>
            <Avatar
              name={page.name}
              src={page.avatar === null ? null : avatarSource(page.creatorId, page.avatar.id)}
            />
            <div className={styles.headMain}>
              <PageName
                name={page.name}
                logo={page.logo === null ? null : logoSource(page.creatorId, page.logo.id)}
              />
              <TypesLine types={page.types} />
              {page.tagline !== '' && <p className={styles.tagline}>{page.tagline}</p>}
              <Figures members={page.memberCount} posts={page.postCount} />
            </div>
            <Calls
              calls={fanCalls(page)}
              {...(writing === null
                ? {}
                : { onWrite: () => writing.write(currency), writing: writing.busy })}
            />
          </div>
          <ViewTabs />
          {sections.length === 0 ? (
            <section className={styles.sec}>
              <p className={styles.note}>{t('nothingForFans')}</p>
            </section>
          ) : (
            // At least as tall as the window: a short view does not pull the page up.
            <div className={styles.view} data-view={navigation.view}>
              {navigation.view === 'start' ? (
                <StartColumns
                  sections={sections}
                  render={(section, place) => block(section, place)}
                />
              ) : (
                sectionsInView(navigation.view, sections).map((section) => block(section, 'full'))
              )}
            </div>
          )}
          {foot}
        </PageNavigationProvider>
      </PageClosingContext.Provider>
    </article>
  );
}

/** Where a section stands: its tab, «Start», or the column on the right of «Start». */
type Place = 'full' | 'short' | 'aside';

/**
 * The forum on the page (F-94): the board in its tab, «Aus dem Forum» on
 * «Start». Only on the page's host, where the visitor is who they are; the
 * preview of «Mein Bereich» («Ansehen als») cannot show it as someone
 * else and says so.
 */
function FanForum({
  creatorId,
  place,
  addressed,
}: {
  creatorId: string;
  place: Place;
  addressed: boolean;
}) {
  const t = useTranslations('forum');
  const writing = useWritingPlace();
  const navigation = usePageNavigation();
  if (writing === null) return <p className={styles.note}>{t('previewNote')}</p>;
  if (place !== 'full') {
    return (
      <ForumTeaser
        creatorId={creatorId}
        link={
          <ViewLink view="forum" className={forumStyles.toForum}>
            {t('toForum')}
            <Icon name="right" />
          </ViewLink>
        }
      />
    );
  }
  const membership = navigation?.views.includes('membership') ?? false;
  return (
    <ForumBoard
      place={{
        creatorId,
        csrfToken: writing.csrfToken,
        signInUrl: writing.signInUrl,
        addressed,
        ...(membership
          ? {
              join: (
                <SectionLink section="membership" className={forumStyles.joinLink}>
                  {t('joinAction')}
                </SectionLink>
              ),
            }
          : {}),
      }}
    />
  );
}

/**
 * The tab «Kanäle» (F-98 point 2): the page's channels as the visitor may
 * read them, with «Anmelden» or «Mitglied werden» beside a lock. The
 * preview shows a note only: the page's team reads every channel.
 */
function FanChannels({ creatorId }: { creatorId: string }) {
  const t = useTranslations('channels');
  const writing = useWritingPlace();
  const navigation = usePageNavigation();
  if (writing === null) return <p className={styles.note}>{t('previewNote')}</p>;
  const membership = navigation?.views.includes('membership') ?? false;
  return (
    <ChannelBoard
      place={{
        creatorId,
        csrfToken: writing.csrfToken,
        signInUrl: writing.signInUrl,
        ...(membership
          ? {
              join: (
                <SectionLink section="membership" className={forumStyles.joinLink}>
                  {t('joinAction')}
                </SectionLink>
              ),
            }
          : {}),
      }}
    />
  );
}

/**
 * «Start» (images 2 and 3 of 17.12.2026): the offers and the newest posts,
 * and «Über mich» and tips on the right; where the page is narrow, they
 * follow below. A section with nothing to show in short is left out.
 */
function StartColumns({
  sections,
  render,
}: {
  sections: readonly FanSection[];
  render: (section: FanSection, place: Place) => ReactNode;
}) {
  const filled = sections.filter(
    (section) =>
      (section.kind !== 'posts' || section.posts.length > 0) &&
      (section.kind !== 'shop' || section.products.length > 0) &&
      (section.kind !== 'forum' || section.forums > 0) &&
      // The channels have their tab only (F-98 point 2).
      section.kind !== 'channels',
  );
  const { main, aside } = startColumns(filled);
  return (
    <div className={styles.start} data-aside={aside.length > 0 ? '' : undefined}>
      <div className={styles.startMain}>{main.map((section) => render(section, 'short'))}</div>
      {aside.length > 0 && (
        <div className={styles.startAside}>{aside.map((section) => render(section, 'aside'))}</div>
      )}
    </div>
  );
}

/**
 * «Betrieben mit Aera» in the sheet's foot (PRD S-7). Every page shows it; a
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
      {shown && (
        <p className={styles.madeWith}>
          {t.rich('madeWith', {
            link: (text) => (
              <a href={home}>
                <Bars />
                {text}
              </a>
            ),
          })}
        </p>
      )}
      {children}
    </div>
  );
}

/** The sections with a second line under their title (image 3 of 17.12.2026). */
const LINED = ['membership', 'posts', 'shop'] as const;
type LinedSection = (typeof LINED)[number];

function isLined(section: PageSection): section is LinedSection {
  return (LINED as readonly PageSection[]).includes(section);
}

/** «Monatlich» and «Jährlich» above the tiers (F-91): which price the cards show. */
function IntervalPick({
  value,
  onChange,
}: {
  value: Interval;
  onChange: (interval: Interval) => void;
}) {
  const t = useTranslations('page.interval');
  return (
    <fieldset className={styles.interval}>
      <legend className="sr-only">{t('legend')}</legend>
      {(['month', 'year'] as const).map((choice) => (
        <label key={choice}>
          <input
            type="radio"
            name="page-interval"
            value={choice}
            checked={value === choice}
            onChange={() => onChange(choice)}
          />
          <span>{t(choice)}</span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Members and posts in the head of the page (F-91): chips for fans, one line
 * in the editor. A number the page does not show is null.
 */
export function Figures({
  members,
  posts,
  look = 'chips',
}: {
  members: number | null;
  posts: number | null;
  look?: 'chips' | 'line';
}) {
  const t = useTranslations('page.figures');
  const figures: { key: string; icon: IconName; text: string }[] = [];
  if (members !== null) {
    figures.push({ key: 'members', icon: 'people', text: t('members', { count: members }) });
  }
  if (posts !== null)
    figures.push({ key: 'posts', icon: 'doc', text: t('posts', { count: posts }) });
  if (figures.length === 0) return null;
  if (look === 'line') {
    return <p className={styles.figureLine}>{figures.map((figure) => figure.text).join(' · ')}</p>;
  }
  return (
    <ul className={styles.figures} aria-label={t('label')}>
      {figures.map((figure) => (
        <li key={figure.key}>
          <Icon name={figure.icon} />
          {figure.text}
        </li>
      ))}
    </ul>
  );
}

function FanSectionBody({
  section,
  creatorId,
  currency,
  main,
  interval,
}: {
  section: Exclude<FanSection, { kind: 'posts' }>;
  creatorId: string;
  currency: string;
  main: string;
  interval: Interval;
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
            const join =
              joining === null || item === null ? null : () => joining.join(item, interval);
            return (
              <TierCard
                key={tier.id}
                tier={tier}
                currency={currency}
                main={main}
                popular={tier.id === section.popularTierId}
                fan={{
                  interval,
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
            <ProductCard
              key={product.id}
              product={product}
              creatorId={creatorId}
              currency={currency}
              main={main}
            />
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
    case 'forum':
      // Its own board, set in place by the sheet (`FanForum`).
      return null;
    case 'channels':
      // Its own board, set in place by the sheet (`FanChannels`).
      return null;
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
        <SectionLink
          key={call.section}
          section={call.section}
          {...(call.main ? { className: styles.main } : {})}
        >
          {call.section === 'membership' ? t('join') : t('tip')}
        </SectionLink>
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
