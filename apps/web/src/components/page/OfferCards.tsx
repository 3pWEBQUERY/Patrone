import { PLATFORM_TIME_ZONE, priceFor } from '@aera/domain';
import { Badge, Button, Icon } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import type {
  ClosingTierView,
  Interval,
  Price,
  ProductFanView,
  ProductFile,
  ProductImage,
  TierFanView,
  ViewerMembership,
} from './model';
import { fileSizeText, mainMonthPrice, priceText, tierPrices, totalBytes } from './offers';
import { productAnchor, productPictureSources } from './model';
import { productPurchase } from './purchase';
import { usePageClosing } from './Closing';
import { usePurchase } from './Purchasing';
import { ReportButton } from './Reporting';
import { FollowFoot, type FollowState } from './Following';
import styles from './Page.module.css';

/**
 * A tier and a product as cards (template: tierCard, productCard). In edit
 * mode (`onEdit` given) the card leads to its dialog; fans get the buttons
 * that start a purchase or a membership, where the page sells.
 */

/**
 * A paid tier deleted while memberships of it run (F-63): off the page, it
 * stays here until the last of them ends; «Stufe behalten» brings it back.
 */
export function ClosingTierCard({ tier, onKeep }: { tier: ClosingTierView; onKeep: () => void }) {
  const t = useTranslations('offers');
  const format = useFormatter();
  return (
    <div className={styles.tier} data-closing="">
      <span>
        <Badge tone="warn">{t('closingBadge')}</Badge>
      </span>
      <h3>{tier.name}</h3>
      <p className={styles.todo}>
        {tier.members > 0 && tier.endsBy !== null
          ? t('closingText', {
              count: tier.members,
              date: format.dateTime(new Date(tier.endsBy), {
                dateStyle: 'long',
                timeZone: PLATFORM_TIME_ZONE,
              }),
            })
          : t('closingDone')}
      </p>
      <Button variant="line" size="small" onClick={onKeep}>
        {t('keepTier')}
      </Button>
    </div>
  );
}

interface CardTier extends Pick<TierFanView, 'id' | 'kind' | 'name' | 'benefits' | 'prices'> {
  readonly seatLimit?: number | null;
}

/** What a fan's tier card knows beyond the tier (section 20, E-1). */
export interface TierCardFan {
  /** Free seats; null for a tier without a limit. */
  readonly seatsLeft: number | null;
  /** The viewer's membership of this tier: «Du bist Mitglied». */
  readonly mine: Pick<ViewerMembership, 'status' | 'cancelAt'> | null;
  /** The viewer is a member of another tier on this page. */
  readonly elsewhere: boolean;
  /** Opens «Mitglied werden» on a paid tier; null where nobody joins (the preview). */
  readonly join: (() => void) | null;
  /** The fan's memberships on the platform; null for a guest and in the preview. */
  readonly manageUrl: string | null;
  /** Following the free tier (F-41); null where nobody follows. */
  readonly follow?: FollowState | null;
  /** «Monatlich» or «Jährlich» above the cards (F-91); the month at first. */
  readonly interval?: Interval;
  /** The viewer's tier was deleted (F-63): no change and no joining until it ends. */
  readonly tierGone?: boolean;
}

export function TierCard({
  tier,
  currency,
  main,
  onEdit,
  fan,
  popular = false,
}: {
  tier: CardTier;
  /** The currency the fan picked; the editor shows the main one. */
  currency: string;
  main: string;
  onEdit?: () => void;
  fan?: TierCardFan;
  /** The tier with the most new members lately: «Beliebt» (F-91 point 2). */
  popular?: boolean;
}) {
  const t = useTranslations('offers');
  const page = useTranslations('page');
  const locale = useLocale();
  const format = useFormatter();
  const editing = onEdit !== undefined;
  // The editor shows the price in the main currency only, to see where one is missing.
  const { month, year } = editing
    ? { month: mainMonthPrice(tier, main), year: null }
    : tierPrices(tier, currency, main);
  const yearly =
    editing && month !== null
      ? (tier.prices.find((price) => price.interval === 'year' && price.currency === main) ?? null)
      : year;

  // «Jährlich» shows the yearly price where the tier has one, else the month's.
  const byYear = !editing && fan?.interval === 'year' && yearly !== null;
  let amount;
  if (tier.kind === 'free') amount = <p className={styles.amount}>{t('free')}</p>;
  else if (byYear) {
    amount = (
      <p className={styles.amount}>
        {priceText(yearly, locale)} <small>{t('cardPerYear')}</small>
      </p>
    );
  } else if (month !== null) {
    amount = (
      <p className={styles.amount}>
        {priceText(month, locale)} <small>{t('cardPerMonth')}</small>
      </p>
    );
  } else amount = <p className={styles.todo}>{t('noMainPrice', { currency: main })}</p>;

  return (
    <div className={styles.tier} data-popular={popular || undefined}>
      <div className={styles.tierHead}>
        <h3>{tier.name}</h3>
        {popular && <span className={styles.popular}>{page('popular')}</span>}
      </div>
      {amount}
      {yearly !== null && !byYear && (
        <p className={styles.year}>{t('orPerYear', { price: priceText(yearly, locale) })}</p>
      )}
      {tier.benefits.length > 0 ? (
        <ul>
          {tier.benefits.map((benefit, index) => (
            <li key={index}>
              <Icon name="tick" />
              <span>{benefit}</span>
            </li>
          ))}
        </ul>
      ) : editing ? (
        <p className={styles.todo}>{page('noBenefits')}</p>
      ) : (
        <span className={styles.grow} />
      )}
      {editing && tier.seatLimit !== null && tier.seatLimit !== undefined && (
        <p className={styles.meta}>{t('seatLimitCard', { count: tier.seatLimit })}</p>
      )}
      {editing ? (
        <Button variant="line" size="small" icon="pen" onClick={onEdit}>
          {page('editTier')}
        </Button>
      ) : (
        <FanTierFoot fan={fan} />
      )}
    </div>
  );

  function FanTierFoot({ fan: seen }: { fan: TierCardFan | undefined }) {
    const closing = usePageClosing();
    const mine = seen?.mine ?? null;
    const manageUrl = seen?.manageUrl ?? null;
    if (mine !== null) {
      return (
        <>
          <p className={styles.member}>
            <Icon name="tick" />
            {page('youAreMember')}
          </p>
          {mine.status === 'paused' ? (
            <p className={styles.meta}>{page('memberPaused')}</p>
          ) : (
            mine.cancelAt !== null && (
              <p className={styles.meta}>
                {page('memberEnds', {
                  date: format.dateTime(new Date(mine.cancelAt), {
                    dateStyle: 'long',
                    timeZone: PLATFORM_TIME_ZONE,
                  }),
                })}
              </p>
            )
          )}
          {manageUrl !== null && (
            <a className={styles.memberLink} href={manageUrl}>
              {page('manageMembership')}
            </a>
          )}
        </>
      );
    }
    // A page that runs out takes nobody new, and nobody changes the tier (F-69).
    if (closing || seen?.tierGone === true) return null;
    // The free tier is followed, not paid for (F-41); a member holds a tier already.
    const follow = seen?.follow ?? null;
    if (tier.kind === 'free' && follow !== null && seen?.elsewhere !== true) {
      return <FollowFoot follow={follow} />;
    }
    // A member changes the tier in «Mitgliedschaften» (F-61), not by joining twice.
    if (seen?.elsewhere === true && manageUrl !== null) {
      return (
        <a className={styles.buy} href={manageUrl}>
          {page('changeTier')}
        </a>
      );
    }
    const left = seen?.seatsLeft ?? null;
    const full = left === 0;
    const join = full || seen?.elsewhere === true ? null : (seen?.join ?? null);
    return (
      <>
        {left !== null && left > 0 && (
          <p className={styles.meta}>{page('seatsLeft', { count: left })}</p>
        )}
        <button
          className={styles.buy}
          type="button"
          disabled={join === null}
          aria-haspopup={join === null ? undefined : 'dialog'}
          onClick={() => join?.()}
        >
          {full ? page('fullyBooked') : page('joinTier')}
        </button>
      </>
    );
  }
}

interface CardProduct extends Pick<
  ProductFanView,
  'id' | 'kind' | 'name' | 'description' | 'priceKind' | 'prices'
> {
  readonly files: readonly (Pick<ProductFile, 'fileName' | 'byteSize'> & {
    readonly status?: ProductFile['status'];
  })[];
  readonly licenseKeys?: readonly string[];
  /** Locked by the moderation (A-4); only the editor's products carry it. */
  readonly lockedAt?: string | null;
  /** False once a limited product is sold out; only fans' products carry it. */
  readonly buyable?: boolean;
  /** The checked picture of the card, as fans get it (F-91, Bild 3). */
  readonly imageId?: string | null;
  /** The picture as the editor has it, checked or not. */
  readonly image?: ProductImage | null;
}

/** The picture a card shows: only a checked one. */
export function cardPicture(product: Pick<CardProduct, 'imageId' | 'image'>): string | null {
  if (product.imageId !== undefined) return product.imageId;
  return product.image?.status === 'ready' ? product.image.id : null;
}

export function ProductCard({
  product,
  creatorId,
  currency,
  main,
  onEdit,
}: {
  product: CardProduct;
  creatorId: string;
  currency: string;
  main: string;
  onEdit?: () => void;
}) {
  const t = useTranslations('offers');
  const locks = useTranslations('moderation.locks');
  const locale = useLocale();
  const purchase = usePurchase();
  const editing = onEdit !== undefined;
  // Refused files are not part of the product; fans only get checked ones from the API.
  const files = product.files.filter((file) => file.status !== 'rejected');
  const checking = files.some((file) => file.status !== undefined && file.status !== 'ready');
  const price: Price | null = editing
    ? (product.prices.find((entry) => entry.currency === main) ?? null)
    : priceFor(product.prices, currency, main);
  const [first] = files;
  const keys = product.licenseKeys?.length ?? 0;
  const soldOut = product.buyable === false;
  const item = editing || soldOut ? null : productPurchase(product, currency, main);
  const picture = cardPicture(product);

  return (
    // «Start» links to a product in the shop (F-91).
    <div className={styles.product} id={editing ? undefined : productAnchor(product.id)}>
      {picture !== null && (
        <div className={styles.productPic}>
          <img
            {...productPictureSources(creatorId, picture)}
            sizes="(max-width: 640px) 100vw, 360px"
            alt=""
            loading="lazy"
            decoding="async"
          />
        </div>
      )}
      <h3>{product.name}</h3>
      {editing && product.lockedAt != null && (
        <span>
          <Badge tone="warn" icon="lock">
            {locks('badge')}
          </Badge>
        </span>
      )}
      {product.description !== '' ? <p>{product.description}</p> : <span className={styles.grow} />}
      {first !== undefined ? (
        <span className={styles.file}>
          <Icon name="file" />
          <span>
            {files.length === 1
              ? `${first.fileName}, ${fileSizeText(first.byteSize, locale)}`
              : t('filesSummary', {
                  count: files.length,
                  size: fileSizeText(totalBytes(files), locale),
                })}
            {editing && checking && ` · ${t('checking')}`}
          </span>
        </span>
      ) : (
        editing && keys === 0 && <span className={styles.file}>{t('noFile')}</span>
      )}
      {(editing ? keys > 0 : product.kind === 'license_key') && (
        <span className={styles.file}>
          <Icon name="lock" />
          <span>{editing ? t('licenseKeyCount', { count: keys }) : t('withLicenseKey')}</span>
        </span>
      )}
      <div className={styles.pRow}>
        {price === null ? (
          <span className={styles.todo}>{t('noMainPrice', { currency: main })}</span>
        ) : (
          <span className={styles.amount}>
            {product.priceKind === 'flexible'
              ? t('priceFrom', { price: priceText(price, locale) })
              : priceText(price, locale)}
          </span>
        )}
        {editing ? (
          <Button variant="line" size="small" icon="pen" onClick={onEdit}>
            {t('edit')}
          </Button>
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
            {soldOut ? t('soldOut') : t('buy')}
          </button>
        )}
      </div>
      {!editing && (
        <ReportButton subject={{ type: 'product', id: product.id, name: product.name }} />
      )}
    </div>
  );
}

/** «Preise in» for fans: the currency every price on the page is shown in (F-10). */
export function CurrencyPick({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly string[];
  onChange: (code: string) => void;
}) {
  const t = useTranslations('offers');
  const id = useId();
  if (options.length < 2) return null;
  return (
    <label className={styles.currency} htmlFor={id}>
      {t('fanCurrency')}
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
    </label>
  );
}
