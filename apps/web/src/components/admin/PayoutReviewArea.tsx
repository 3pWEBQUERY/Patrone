'use client';

import { Badge, Button, Card, Dialog, Icon, useToast } from '@aera/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import { pageUrl } from '../page/host';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import {
  Facts,
  Head,
  Loading,
  None,
  TableFrame,
  useAdminError,
  useWhen,
  type AreaProps,
} from './common';
import {
  ADMIN_PATH,
  payoutDecisionPath,
  payoutDecisionsFor,
  payoutReviewApiPath,
  payoutReviewPath,
  type ContentRef,
  type PageReview,
  type PayoutControlView,
  type PayoutReviewItem,
} from './model';
import {
  ControlFacts,
  HoldDialog,
  PayoutFacts,
  useMoneyList,
  useOverview,
  type HoldDecision,
} from './PayoutParts';
import { ReviewCard } from './ReviewCard';

// ── The list in the queue (A-1; F-75, point 1) ───────────────────────────

/**
 * «Vor der ersten Auszahlung»: pages with a booked payment that staff have
 * not looked at yet, by the day their first transfer falls due. Until a page
 * is released its transfers stay with Aera, also after that day.
 */
export function PayoutReviewsCard() {
  const t = useTranslations('admin.payoutReview');
  const more = useTranslations('admin.queue');
  const when = useWhen();
  const list = useOverview<PayoutReviewItem>('reviews', (row) => row.creatorId);
  return (
    <Card
      title={t('queueTitle')}
      sub={t('queueSub')}
      action={
        list.rows !== null && list.rows.length > 0 ? (
          <span className={own.quiet}>{t('count', { count: list.total })}</span>
        ) : undefined
      }
    >
      {list.rows === null ? (
        <Loading failed={list.failed} onRetry={list.retry} />
      ) : list.rows.length === 0 ? (
        <None title={t('emptyQueue')} />
      ) : (
        <>
          <TableFrame label={t('queueTitle')}>
            <table className={studio.grid}>
              <thead>
                <tr>
                  <th scope="col">{t('columnPage')}</th>
                  <th scope="col" className={studio.hideS}>
                    {t('columnFirst')}
                  </th>
                  <th scope="col" className={studio.hideS}>
                    {t('columnPayments')}
                  </th>
                  <th scope="col">{t('columnDue')}</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((item) => (
                  <tr key={item.creatorId}>
                    <td>
                      <Link className={studio.link} href={payoutReviewPath(item.creatorId)}>
                        {item.pageName ?? item.slug}
                      </Link>
                      <small>{item.slug}</small>
                    </td>
                    <td className={studio.hideS}>{when(item.firstPaymentAt)}</td>
                    <td className={studio.hideS}>{item.payments}</td>
                    <td>
                      {item.deadline === null ? (
                        t('noDeadline')
                      ) : (
                        <span className={own.inline}>
                          {when(item.deadline)}
                          {item.overdue && <Badge tone="warn">{more('overdue')}</Badge>}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
          {list.rows.length < list.total && (
            <div className={studio.more}>
              <Button
                variant="line"
                size="small"
                disabled={list.loadingMore}
                onClick={() => void list.more()}
              >
                {more('more')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ── One page while its payouts are decided (A-1, A-4) ────────────────────

/**
 * A page as staff see it while a decision on its payouts is open: the page,
 * its posts and products, the payments so far, the payout account and the
 * state of its payouts (F-75, point 1). Opening it goes through the one
 * access check, which writes the look to the log. The moderation releases
 * the page; the admin may also hold its payouts.
 */
export function PayoutReviewArea({
  heading,
  role,
  csrfToken,
  platform,
  creatorId,
}: AreaProps & { creatorId: string }) {
  const t = useTranslations('admin.payoutReview');
  const admin = useTranslations('admin');
  const decisionT = useTranslations('admin.payoutDecision');
  const when = useWhen();
  const amounts = useMoneyList();
  const router = useRouter();
  const [review, setReview] = useState<PageReview | null>(null);
  const [closed, setClosed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<ContentRef | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [deciding, setDeciding] = useState<HoldDecision | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<PageReview>(payoutReviewApiPath(creatorId)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setReview(result.data);
        setClosed(false);
      } else if (result.status === 404) {
        // Released and not held: the page is closed to staff again.
        setReview(null);
        setClosed(true);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [creatorId, attempt]);

  const reload = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  const back = (
    <Link className={own.back} href={ADMIN_PATH}>
      <Icon name="left" />
      {admin('report.back')}
    </Link>
  );

  if (review === null) {
    return (
      <>
        {back}
        <Head heading={heading} title={t('title')} />
        {closed ? <None title={t('closed')} /> : <Loading failed={failed} onRetry={reload} />}
      </>
    );
  }

  const name = review.page?.name ?? review.slug;
  const control = review.control;
  const decisions = payoutDecisionsFor(role, control);
  const withControl = (next: PayoutControlView) =>
    setReview((current) => (current === null ? current : { ...current, control: next }));
  const text = (value: string) =>
    value.trim() === '' ? (
      <span className={own.quiet}>{t('empty')}</span>
    ) : (
      <span className={own.text}>{value}</span>
    );

  return (
    <>
      {back}
      <Head
        heading={heading}
        title={t('title')}
        action={
          <span className={own.inline}>
            <Badge tone={control.reviewedAt === null ? 'default' : 'off'}>
              {control.reviewedAt === null ? t('open') : t('done')}
            </Badge>
          </span>
        }
      />
      <div className={studio.cols}>
        <div className={own.stack}>
          <Card
            title={name}
            sub={review.slug}
            action={
              <a
                className={studio.link}
                href={pageUrl(review.slug, platform)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('openPage')}
              </a>
            }
          >
            {review.page === null ? (
              <p className={own.quiet}>{t('noPage')}</p>
            ) : (
              <Facts
                rows={[
                  [t('tagline'), text(review.page.tagline)],
                  [t('about'), text(review.page.about)],
                  [
                    t('publication'),
                    review.page.publishedAt === null
                      ? t('unpublished')
                      : t('published', { date: when(review.page.publishedAt) }),
                  ],
                  review.lockedAt === null
                    ? null
                    : [
                        admin('report.state'),
                        <span key="lock" className={own.inline}>
                          {t('lockedSince', { date: when(review.lockedAt) })}
                          <Badge tone="warn">{admin('status.locked')}</Badge>
                        </span>,
                      ],
                ]}
              />
            )}
            <div className={`${own.actions} ${own.after}`}>
              <Button
                variant="line"
                size="small"
                onClick={() => setContent({ type: 'page', creatorId, id: creatorId })}
              >
                {t('review')}
              </Button>
            </div>
          </Card>
          <ContentList
            title={t('posts')}
            empty={t('noPosts')}
            rows={review.posts.map((post) => ({
              id: post.id,
              title: post.title,
              note: t('postStatus', { status: post.status }),
              locked: post.lockedAt !== null,
              target: { type: 'post', creatorId, id: post.id },
            }))}
            onReview={setContent}
          />
          <ContentList
            title={t('products')}
            empty={t('noProducts')}
            rows={review.products.map((product) => ({
              id: product.id,
              title: product.name,
              note: null,
              locked: product.lockedAt !== null,
              target: { type: 'product', creatorId, id: product.id },
            }))}
            onReview={setContent}
          />
          {content !== null && (
            <ReviewCard key={`${content.type}/${content.id}`} target={content} drawnId={null} />
          )}
        </div>
        <div className={own.stack}>
          <Card title={t('payments')}>
            <Facts
              rows={[
                [t('payments'), t('paymentsCount', { count: review.payments.count })],
                [
                  t('firstAt'),
                  review.payments.firstAt === null ? '–' : when(review.payments.firstAt),
                ],
                [t('paid'), amounts(review.payments.paid)],
                [t('deadline'), review.deadline === null ? t('noDeadline') : when(review.deadline)],
              ]}
            />
          </Card>
          <Card title={t('account')}>
            <div className={own.lines}>
              <PayoutFacts payout={review.payout} />
            </div>
          </Card>
          <Card title={t('decide')} sub={t('decideLede')}>
            <ControlFacts control={control} />
            {decisions.length > 0 && (
              <div className={`${own.actions} ${own.after}`}>
                {decisions.includes('release_review') && (
                  <Button variant="black" onClick={() => setReleasing(true)}>
                    {t('release')}
                  </Button>
                )}
                {decisions.includes('hold') && (
                  <Button
                    variant="line"
                    onClick={() => setDeciding({ kind: 'hold', creatorId, name })}
                  >
                    {decisionT('hold')}
                  </Button>
                )}
                {decisions.includes('release_hold') && (
                  <Button
                    variant="black"
                    onClick={() => setDeciding({ kind: 'release_hold', creatorId, name })}
                  >
                    {decisionT('release')}
                  </Button>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
      {releasing && (
        <ReleaseDialog
          creatorId={creatorId}
          name={name}
          csrfToken={csrfToken}
          onClose={() => setReleasing(false)}
          onDone={() => {
            setReleasing(false);
            // Released: back to the queue, where the page is no longer listed.
            router.push(ADMIN_PATH);
          }}
          onFailed={() => {
            setReleasing(false);
            reload();
          }}
        />
      )}
      {deciding !== null && (
        <HoldDialog
          decision={deciding}
          csrfToken={csrfToken}
          onClose={() => setDeciding(null)}
          onDone={(result) => {
            setDeciding(null);
            withControl(result.control);
            // A release that leaves nothing open closes the page to staff again.
            if (result.control.reviewedAt !== null && result.control.hold === null) reload();
          }}
          onFailed={() => {
            setDeciding(null);
            reload();
          }}
        />
      )}
    </>
  );
}

interface ContentRow {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  readonly locked: boolean;
  readonly target: ContentRef;
}

/** Posts or products of the page, the latest first; each opens in the review card. */
function ContentList({
  title,
  empty,
  rows,
  onReview,
}: {
  title: string;
  empty: string;
  rows: readonly ContentRow[];
  onReview: (target: ContentRef) => void;
}) {
  const t = useTranslations('admin.payoutReview');
  const admin = useTranslations('admin');
  return (
    <Card title={title} sub={rows.length > 0 ? t('latest', { count: rows.length }) : undefined}>
      {rows.length === 0 ? (
        <p className={own.quiet}>{empty}</p>
      ) : (
        <ul className={own.files}>
          {rows.map((row) => (
            <li key={row.id}>
              <b>
                {row.title}
                {row.locked && <Badge tone="warn">{admin('status.locked')}</Badge>}
              </b>
              {row.note !== null && <small>{row.note}</small>}
              <Button
                variant="line"
                size="small"
                className={own.rowAction}
                aria-label={t('reviewOf', { title: row.title })}
                onClick={() => onReview(row.target)}
              >
                {t('review')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** «Freigeben» after the review (F-75, point 1): once per page; no reason needed. */
function ReleaseDialog({
  creatorId,
  name,
  csrfToken,
  onClose,
  onDone,
  onFailed,
}: {
  creatorId: string;
  name: string;
  csrfToken: string;
  onClose: () => void;
  onDone: () => void;
  onFailed: () => void;
}) {
  const t = useTranslations('admin.payoutReview');
  const common = useTranslations('common');
  const toast = useToast();
  const problem = useAdminError();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const result = await callApi<{ control: PayoutControlView }>(
      payoutDecisionPath('release_review', creatorId),
      { method: 'POST', csrfToken },
    );
    setBusy(false);
    if (result.ok) {
      toast.show(t('releasedToast'));
      onDone();
    } else {
      toast.show(problem(result.code));
      onFailed();
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('releaseTitle')}
      lede={t('releaseLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button
            variant="black"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void confirm()}
          >
            {t('release')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{name}</p>
    </Dialog>
  );
}
