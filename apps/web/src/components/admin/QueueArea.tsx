'use client';

import { Badge, Button, Card, Icon, SegmentedControl, useToast } from '@aera/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { pageUrl } from '../page/host';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import {
  Facts,
  Head,
  History,
  Loading,
  None,
  ReasonField,
  TableFrame,
  useAdminError,
  useWhen,
  type AreaProps,
} from './common';
import {
  ADMIN_PATH,
  contentPath,
  isLocked,
  queuePath,
  reportPath,
  reviewMediaPath,
  reviewVariant,
  type ContentRef,
  type LockResult,
  type QueueItem,
  type QueuePage,
  type ReportDetail,
  type ReviewFile,
  type ReviewView,
} from './model';

type QueueStatus = 'open' | 'closed';

/** Adds the next page to the list; a report that moved up while paging shows once. */
function withMore(items: readonly QueueItem[], more: readonly QueueItem[]): QueueItem[] {
  const seen = new Set(items.map((item) => item.id));
  return [...items, ...more.filter((item) => !seen.has(item.id))];
}

// ── The queue (A-2, A-3) ─────────────────────────────────────────────────

export function QueueArea({ heading, csrfToken }: AreaProps) {
  const t = useTranslations('admin');
  const toast = useToast();
  const problem = useAdminError();
  const when = useWhen();
  const [status, setStatus] = useState<QueueStatus>('open');
  const [page, setPage] = useState<{ items: QueueItem[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [drawing, setDrawing] = useState(false);

  useEffect(() => {
    let current = true;
    void callApi<QueuePage>(queuePath(status, 0)).then((result) => {
      if (!current) return;
      if (result.ok) setPage({ items: [...result.data.items], total: result.data.total });
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [status, attempt]);

  const reload = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  async function loadMore() {
    if (page === null) return;
    setLoadingMore(true);
    const result = await callApi<QueuePage>(queuePath(status, page.items.length));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(problem(result.code));
      return;
    }
    setPage({ items: withMore(page.items, result.data.items), total: result.data.total });
  }

  async function drawSpotCheck() {
    setDrawing(true);
    const result = await callApi<{ drawn: number }>('/v1/admin/spot-checks', {
      method: 'POST',
      csrfToken,
    });
    setDrawing(false);
    if (!result.ok) {
      toast.show(problem(result.code));
      return;
    }
    toast.show(t('queue.spotCheckDone', { count: result.data.drawn }));
    if (status === 'open' && result.data.drawn > 0) reload();
  }

  return (
    <>
      <Head
        heading={heading}
        title={t('queue.title')}
        action={
          <Button
            variant="line"
            size="small"
            icon="plus"
            disabled={drawing}
            onClick={() => void drawSpotCheck()}
          >
            {t('queue.spotCheck')}
          </Button>
        }
      />
      <div className={studio.tools}>
        <SegmentedControl<QueueStatus>
          legend={<span className="sr-only">{t('queue.filter')}</span>}
          options={[
            { value: 'open', label: t('queue.open') },
            { value: 'closed', label: t('queue.closed') },
          ]}
          value={status}
          onChange={(value) => {
            setPage(null);
            setFailed(false);
            setStatus(value);
          }}
        />
        {page !== null && (
          <span className={own.quiet}>{t('queue.count', { count: page.total })}</span>
        )}
      </div>
      <Card title={status === 'open' ? t('queue.open') : t('queue.closed')}>
        {page === null ? (
          <Loading failed={failed} onRetry={reload} />
        ) : page.items.length === 0 ? (
          <None title={status === 'open' ? t('queue.emptyOpen') : t('queue.emptyClosed')} />
        ) : (
          <>
            <TableFrame label={t('queue.filter')}>
              <table className={studio.grid}>
                <thead>
                  <tr>
                    <th scope="col">{t('queue.columnKind')}</th>
                    <th scope="col">{t('queue.columnContent')}</th>
                    <th scope="col" className={studio.hideS}>
                      {t('queue.columnPage')}
                    </th>
                    <th scope="col">
                      {status === 'open' ? t('queue.columnDue') : t('queue.columnClosed')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Badge tone={item.kind === 'spot_check' ? 'draft' : 'default'}>
                          {t(`kind.${item.kind}`)}
                        </Badge>
                      </td>
                      <td>
                        <Link className={studio.link} href={reportPath(item.id)}>
                          {item.targetTitle ?? t('queue.gone')}
                        </Link>
                        <small>{t(`type.${item.target.type}`)}</small>
                      </td>
                      <td className={studio.hideS}>
                        {item.pageName ?? item.creatorSlug}
                        <small>{item.creatorSlug}</small>
                      </td>
                      <td>
                        {status === 'open' ? (
                          <span className={own.inline}>
                            {when(item.dueAt)}
                            {item.overdue && <Badge tone="warn">{t('queue.overdue')}</Badge>}
                          </span>
                        ) : (
                          <>
                            {item.closedAt === null ? '–' : when(item.closedAt)}
                            <small>{t(`status.${item.status}`)}</small>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
            {page.items.length < page.total && (
              <div className={studio.more}>
                <Button
                  variant="line"
                  size="small"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {t('queue.more')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}

// ── One report: facts, review and decision (A-3 to A-5) ──────────────────

type Decision = 'lock' | 'dismiss' | 'unlock';

export function ReportArea({
  heading,
  csrfToken,
  platform,
  reportId,
}: AreaProps & { reportId: string }) {
  const t = useTranslations('admin');
  const toast = useToast();
  const problem = useAdminError();
  const when = useWhen();
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Decision | null>(null);

  useEffect(() => {
    let current = true;
    void callApi<ReportDetail>(`/v1/admin/reports/${reportId}`).then((result) => {
      if (!current) return;
      if (result.ok) setReport(result.data);
      else if (result.status === 404) setMissing(true);
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [reportId, attempt]);

  const reload = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  async function decide(decision: Decision) {
    if (report === null) return;
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(decision);
    setError(null);
    const result =
      decision === 'dismiss'
        ? await callApi<{ actionId: string }>(`/v1/admin/reports/${report.id}/dismiss`, {
            method: 'POST',
            body: { reason },
            csrfToken,
          })
        : await callApi<LockResult>(decision === 'lock' ? '/v1/admin/locks' : '/v1/admin/unlocks', {
            method: 'POST',
            body:
              decision === 'lock'
                ? { target: report.target, reason, reportId: report.id }
                : { target: report.target, reason },
            csrfToken,
          });
    setBusy(null);
    if (!result.ok) {
      setError(problem(result.code));
      if (result.status === 409) reload();
      return;
    }
    const notified = 'notified' in result.data && result.data.notified ? 'true' : 'false';
    toast.show(
      decision === 'lock'
        ? t('report.lockedToast', { notified })
        : decision === 'unlock'
          ? t('report.unlockedToast', { notified })
          : t('report.dismissedToast'),
    );
    setReason('');
    reload();
  }

  const back = (
    <Link className={own.back} href={ADMIN_PATH}>
      <Icon name="left" />
      {t('report.back')}
    </Link>
  );

  if (report === null) {
    return (
      <>
        {back}
        <Head heading={heading} title={t('report.title', { kind: 'report' })} />
        {missing ? (
          <None title={problem('not_found')} />
        ) : (
          <Loading failed={failed} onRetry={reload} />
        )}
      </>
    );
  }

  const state = report.targetState;
  const open = report.status === 'open';
  // A lock of the content itself can be lifted here; one of its page or owner in the support.
  const canUnlock = !open && state.lockedAt !== null;
  const stateText = !state.exists
    ? t('report.gone')
    : state.deleted
      ? t('report.deleted')
      : state.lockedAt !== null
        ? t('report.lockedSince', { date: when(state.lockedAt) })
        : state.pageLockedAt !== null
          ? t('report.pageLockedSince', { date: when(state.pageLockedAt) })
          : state.ownerLockedAt !== null
            ? t('report.ownerLockedSince', { date: when(state.ownerLockedAt) })
            : t('report.visible');

  return (
    <>
      {back}
      <Head
        heading={heading}
        title={t('report.title', { kind: report.kind })}
        action={
          <span className={own.inline}>
            <Badge tone={open ? 'default' : 'off'}>{t(`status.${report.status}`)}</Badge>
            {report.overdue && <Badge tone="warn">{t('queue.overdue')}</Badge>}
          </span>
        }
      />
      <div className={studio.cols}>
        <div className={own.stack}>
          <Card title={t('report.content')}>
            <Facts
              rows={[
                [t('queue.columnContent'), report.targetTitle ?? t('queue.gone')],
                [t('queue.columnKind'), t(`type.${report.target.type}`)],
                [
                  t('queue.columnPage'),
                  <>
                    {report.pageName ?? report.creatorSlug}{' '}
                    <a
                      className={studio.link}
                      href={pageUrl(report.creatorSlug, platform)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('report.openPage')}
                    </a>
                  </>,
                ],
                [
                  t('report.state'),
                  <span key="state" className={own.inline}>
                    {stateText}
                    {isLocked(state) && <Badge tone="warn">{t('status.locked')}</Badge>}
                  </span>,
                ],
              ]}
            />
            {state.exists && !reviewing && (
              <div className={`${own.actions} ${own.after}`}>
                <Button variant="line" size="small" onClick={() => setReviewing(true)}>
                  {t('report.review')}
                </Button>
              </div>
            )}
          </Card>
          {reviewing && <ReviewCard target={report.target} drawnId={report.media?.id ?? null} />}
        </div>
        <div className={own.stack}>
          <Card title={t(`kind.${report.kind}`)}>
            <Facts
              rows={[
                [t('report.received'), when(report.createdAt)],
                [t('report.due'), when(report.dueAt)],
                report.kind === 'spot_check'
                  ? [t('report.reporter'), t('report.spotCheck')]
                  : [t('report.reporter'), report.reporter?.email ?? '–'],
                report.rightsHolder === null
                  ? null
                  : [t('report.rightsHolder'), report.rightsHolder],
                report.work === null ? null : [t('report.work'), report.work],
                report.description === null
                  ? null
                  : [
                      t('report.description'),
                      <span key="text" className={own.text}>
                        {report.description}
                      </span>,
                    ],
                report.media === null
                  ? null
                  : [
                      t('report.upload'),
                      report.media.deleted
                        ? t('report.uploadDeleted', { name: report.media.fileName })
                        : report.media.fileName,
                    ],
                report.closedBy === null || report.closedAt === null
                  ? null
                  : [
                      t('report.closedBy'),
                      t('report.closedAt', {
                        email: report.closedBy.email,
                        date: when(report.closedAt),
                      }),
                    ],
              ]}
            />
          </Card>
          {(open || canUnlock) && (
            <Card title={t('report.decide')}>
              <form
                className={own.decide}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  void decide(open ? 'lock' : 'unlock');
                }}
              >
                <ReasonField
                  label={t('report.reason')}
                  hint={open ? t('report.reasonHint') : t('report.unlockHint')}
                  value={reason}
                  error={error}
                  disabled={busy !== null}
                  onChange={(value) => {
                    setReason(value);
                    setError(null);
                  }}
                />
                <div className={own.actions}>
                  {open ? (
                    <>
                      <Button type="submit" variant="black" disabled={busy !== null}>
                        {t('report.lock')}
                      </Button>
                      <Button
                        variant="line"
                        disabled={busy !== null}
                        onClick={() => void decide('dismiss')}
                      >
                        {t('report.dismiss')}
                      </Button>
                    </>
                  ) : (
                    <Button type="submit" variant="black" disabled={busy !== null}>
                      {t('report.unlock')}
                    </Button>
                  )}
                </div>
              </form>
            </Card>
          )}
          <Card title={t('report.history')}>
            <History actions={report.history} empty={t('report.noHistory')} />
          </Card>
        </div>
      </div>
    </>
  );
}

// ── The content as it is (A-3): each look is in the log ──────────────────

function ReviewCard({ target, drawnId }: { target: ContentRef; drawnId: string | null }) {
  const t = useTranslations('admin');
  const problem = useAdminError();
  const when = useWhen();
  const [review, setReview] = useState<ReviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const path = contentPath(target);

  useEffect(() => {
    let current = true;
    void callApi<ReviewView>(path).then((result) => {
      if (!current) return;
      if (result.ok) setReview(result.data);
      else setError(result.code);
    });
    return () => {
      current = false;
    };
  }, [path, attempt]);

  const text = (value: string) =>
    value.trim() === '' ? (
      <span className={own.quiet}>{t('review.empty')}</span>
    ) : (
      <span className={own.text}>{value}</span>
    );

  let body;
  if (review === null) {
    body =
      error === 'not_found' ? (
        <None title={problem(error)} />
      ) : (
        <Loading
          failed={error !== null}
          onRetry={() => {
            setError(null);
            setAttempt((count) => count + 1);
          }}
        />
      );
  } else {
    const rows: (readonly [string, ReactNode] | null)[] =
      review.type === 'post'
        ? [
            [t('review.postTitle'), review.title],
            [t('review.free'), text(review.freeBody)],
            [t('review.locked'), text(review.lockedBody)],
            review.linkUrl === null ? null : [t('review.link'), review.linkUrl],
            review.pollOptions.length === 0
              ? null
              : [
                  t('review.poll'),
                  <ul key="poll">
                    {review.pollOptions.map((option, index) => (
                      <li key={index}>{option}</li>
                    ))}
                  </ul>,
                ],
          ]
        : review.type === 'product'
          ? [
              [t('review.name'), review.name],
              [t('review.description'), text(review.description)],
            ]
          : review.type === 'page'
            ? [
                [t('review.name'), review.name],
                [t('review.tagline'), text(review.tagline)],
                [t('review.about'), text(review.about)],
              ]
            : [
                [t('review.author'), t('review.authorOf', { author: review.author })],
                [t('review.written'), when(review.createdAt)],
                [
                  t('review.message'),
                  review.body === null ? (
                    <span className={own.quiet}>{t('review.senderDeleted')}</span>
                  ) : (
                    text(review.body)
                  ),
                ],
              ];
    body = (
      <>
        <Facts rows={rows} />
        <h3 className={own.subhead}>{t('review.files')}</h3>
        <Files files={review.files} target={target} drawnId={drawnId} />
      </>
    );
  }

  return (
    <Card title={t('review.title')} sub={t('report.reviewNote')}>
      {body}
    </Card>
  );
}

function Files({
  files,
  target,
  drawnId,
}: {
  files: readonly ReviewFile[];
  target: ContentRef;
  drawnId: string | null;
}) {
  const t = useTranslations('admin.review');
  if (files.length === 0) return <p className={own.quiet}>{t('noFiles')}</p>;
  return (
    <ul className={own.files}>
      {files.map((file) => {
        const variant = reviewVariant(file);
        return (
          <li key={file.id}>
            <b>
              {file.fileName}
              {file.id === drawnId && <Badge tone="draft">{t('drawn')}</Badge>}
            </b>
            <small>{file.contentType ?? file.purpose}</small>
            {variant !== null && (
              <a
                className={studio.link}
                href={reviewMediaPath(target.creatorId, file.id, variant)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('openLabel', { name: file.fileName })}
              >
                {t('open')}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
