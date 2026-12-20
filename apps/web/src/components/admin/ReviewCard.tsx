'use client';

import { Badge, Card } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import { Facts, Loading, None, useAdminError, useWhen } from './common';
import {
  contentPath,
  reviewMediaPath,
  reviewVariant,
  type ContentRef,
  type ReviewFile,
  type ReviewView,
} from './model';

// ── The content as it is (A-3): each look is in the log ──────────────────

export function ReviewCard({ target, drawnId }: { target: ContentRef; drawnId: string | null }) {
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
            : review.type === 'forum_topic'
              ? [
                  [t('review.forum'), review.forumName],
                  [t('review.author'), t('review.authorOf', { author: review.author })],
                  [t('review.written'), when(review.createdAt)],
                  [
                    t('review.postTitle'),
                    review.title === null ? (
                      <span className={own.quiet}>{t('review.forumDeleted')}</span>
                    ) : (
                      review.title
                    ),
                  ],
                  review.body === null || review.body === ''
                    ? null
                    : [t('review.text'), text(review.body)],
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
              : review.type === 'forum_reply'
                ? [
                    [
                      t('review.inTopic'),
                      review.topicTitle ?? (
                        <span className={own.quiet}>{t('review.topicDeleted')}</span>
                      ),
                    ],
                    [
                      t('review.author'),
                      t('review.commentAuthorOf', {
                        author: review.author,
                        answer: review.parentId === null ? 'no' : 'yes',
                      }),
                    ],
                    [t('review.written'), when(review.createdAt)],
                    [
                      t('review.forumReply'),
                      review.body === null ? (
                        <span className={own.quiet}>{t('review.forumDeleted')}</span>
                      ) : (
                        text(review.body)
                      ),
                    ],
                  ]
                : review.type === 'channel_message'
                  ? [
                      [t('review.inChannel'), `#${review.channelName}`],
                      [
                        t('review.author'),
                        t('review.commentAuthorOf', {
                          author: review.author,
                          answer: review.parentId === null ? 'no' : 'yes',
                        }),
                      ],
                      [t('review.written'), when(review.createdAt)],
                      [
                        t('review.message'),
                        review.body === null ? (
                          <span className={own.quiet}>{t('review.forumDeleted')}</span>
                        ) : (
                          text(review.body)
                        ),
                      ],
                    ]
                  : review.type === 'comment'
                    ? [
                        [t('review.underPost'), review.postTitle],
                        [
                          t('review.author'),
                          t('review.commentAuthorOf', {
                            author: review.author,
                            answer: review.parentId === null ? 'no' : 'yes',
                          }),
                        ],
                        [t('review.written'), when(review.createdAt)],
                        [
                          t('review.comment'),
                          review.body === null ? (
                            <span className={own.quiet}>{t('review.commentDeleted')}</span>
                          ) : (
                            text(review.body)
                          ),
                        ],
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
