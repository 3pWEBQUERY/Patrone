'use client';

import {
  Badge,
  Button,
  ButtonLink,
  Card,
  Icon,
  Spinner,
  TextButton,
  ToastProvider,
  useToast,
} from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { addressOfHost, pageUrl } from '../page/host';
import { fileSizeText } from '../page/offers';
import { fileDownloadPath } from '../page/purchase';
import { None } from '../studio/parts';
import studioStyles from '../studio/Studio.module.css';
import {
  pageMessagePaths,
  pageMessagesHref,
  withOlderPageMessages,
  withPageRead,
  type PageMessagesView,
  type PageMessageView,
  type PageSenderView,
  type PageSendersView,
} from './model';
import styles from './Inbox.module.css';

export interface PageMessagesProps {
  initial: PageSendersView;
  csrfToken: string;
  platform: { readonly domain: string; readonly webOrigin: string };
  /** The page whose messages the address names (`?von=`), opened at once. */
  openCreatorId: string | null;
}

function useWhen(): (iso: string) => string {
  const format = useFormatter();
  return useCallback(
    (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }),
    [format],
  );
}

function showInAddress(creatorId: string | null) {
  window.history.replaceState(window.history.state, '', pageMessagesHref(creatorId));
}

/**
 * «Von {Seite}» in Konto › Postfach (§31 part 5b; F-93 points 1 and 3): the
 * broadcasts pages sent the fan, and the posts they sent them that the fan
 * could read. They cannot be answered. Which post titles and attachments
 * the fan sees is the API's to decide.
 */
export function PageMessages(props: PageMessagesProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Senders {...props} />
    </ToastProvider>
  );
}

function Senders({ initial, csrfToken, platform, openCreatorId }: PageMessagesProps) {
  const t = useTranslations('fanArea.pageMessages');
  const [pages, setPages] = useState<readonly PageSenderView[]>(initial.pages);
  const [openId, setOpenId] = useState<string | null>(() =>
    initial.pages.some((page) => page.creatorId === openCreatorId) ? openCreatorId : null,
  );
  const returnTo = useRef<string | null>(null);

  useEffect(() => {
    if (openId !== null || returnTo.current === null) return;
    const id = returnTo.current;
    returnTo.current = null;
    document.querySelector<HTMLElement>(`[data-open-page-messages="${id}"]`)?.focus();
  }, [openId]);

  const open = pages.find((page) => page.creatorId === openId) ?? null;

  return (
    <Card title={t('list')} sub={t('listSub')}>
      <div hidden={open !== null}>
        {pages.length === 0 ? (
          <None title={t('none')}>{t('noneText')}</None>
        ) : (
          <ul className={styles.list}>
            {pages.map((page) => (
              <SenderRow
                key={page.creatorId}
                page={page}
                onOpen={() => {
                  setOpenId(page.creatorId);
                  showInAddress(page.creatorId);
                }}
              />
            ))}
          </ul>
        )}
      </div>
      {open !== null && (
        <Messages
          key={open.creatorId}
          page={open}
          csrfToken={csrfToken}
          platform={platform}
          onRead={() => setPages((shown) => withPageRead(shown, open.creatorId))}
          onBack={() => {
            returnTo.current = open.creatorId;
            setOpenId(null);
            showInAddress(null);
          }}
        />
      )}
    </Card>
  );
}

function SenderRow({ page, onOpen }: { page: PageSenderView; onOpen: () => void }) {
  const t = useTranslations('fanArea.pageMessages');
  const when = useWhen();
  const { last } = page;
  const preview =
    last.kind === 'broadcast'
      ? last.text
      : last.title === null
        ? t('newPost')
        : t('newPostTitled', { title: last.title });
  return (
    <li className={styles.msg} data-page-messages={page.creatorId}>
      <p className={styles.top}>
        <b>{page.pageName}</b>
        {page.unread > 0 && <Badge tone="warn">{t('unread', { count: page.unread })}</Badge>}
        <time dateTime={last.at}>{when(last.at)}</time>
      </p>
      <p className={styles.preview}>{preview}</p>
      <div className={styles.actions}>
        <Button
          variant="line"
          size="small"
          aria-label={t('openLabel', { page: page.pageName })}
          data-open-page-messages={page.creatorId}
          onClick={onOpen}
        >
          {t('open')}
        </Button>
      </div>
    </li>
  );
}

function Messages({
  page,
  csrfToken,
  platform,
  onRead,
  onBack,
}: {
  page: PageSenderView;
  csrfToken: string;
  platform: { readonly domain: string; readonly webOrigin: string };
  onRead: () => void;
  onBack: () => void;
}) {
  const t = useTranslations('fanArea.pageMessages');
  const general = useGeneralError();
  const toast = useToast();
  const { creatorId, pageName } = page;
  const [state, setState] = useState<{
    readonly messages: readonly PageMessageView[];
    readonly next: string | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const address = addressOfHost(page.pageHost, platform);
  const readRef = useRef(onRead);
  useEffect(() => {
    readRef.current = onRead;
  });

  useEffect(() => {
    let current = true;
    void callApi<PageMessagesView>(pageMessagePaths.from(creatorId)).then((result) => {
      if (!current) return;
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setFailed(false);
      setState({ messages: result.data.messages, next: result.data.next });
      heading.current?.focus();
      // Whoever opens them has read them; the list loses «neu».
      void callApi(pageMessagePaths.read(creatorId), { method: 'POST', csrfToken }).then((read) => {
        if (current && read.ok) readRef.current();
      });
    });
    return () => {
      current = false;
    };
  }, [creatorId, csrfToken, attempt]);

  async function older() {
    if (state === null || state.next === null || loadingOlder) return;
    setLoadingOlder(true);
    const result = await callApi<PageMessagesView>(pageMessagePaths.from(creatorId, state.next));
    setLoadingOlder(false);
    if (!result.ok) {
      toast.show(general(result.code));
      return;
    }
    setState((shown) =>
      shown === null
        ? shown
        : {
            messages: withOlderPageMessages(shown.messages, result.data.messages),
            next: result.data.next,
          },
    );
  }

  const bar = (
    <div className={styles.bar}>
      <TextButton type="button" onClick={onBack}>
        <Icon name="left" />
        {t('back')}
      </TextButton>
      {address !== null && (
        <a className={styles.pageLink} href={pageUrl(address, platform)}>
          {t('toPage', { page: pageName })}
        </a>
      )}
    </div>
  );

  if (state === null) {
    return (
      <div>
        {bar}
        {failed ? (
          <p className={studioStyles.none} role="alert">
            <b>{t('loadFailed')}</b>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {t('retry')}
            </Button>
          </p>
        ) : (
          <Spinner label={t('from', { page: pageName })} />
        )}
      </div>
    );
  }

  return (
    <div>
      {bar}
      <h2 ref={heading} tabIndex={-1} className={styles.title}>
        {t('from', { page: pageName })}
      </h2>
      <p className={styles.quiet}>{t('noAnswer')}</p>
      <ol className={styles.list} aria-label={t('from', { page: pageName })}>
        {state.messages.map((message) => (
          <PageMessage
            key={`${message.kind}:${message.id}`}
            creatorId={creatorId}
            pageName={pageName}
            postUrl={
              address === null || message.kind !== 'post'
                ? null
                : new URL(message.path, pageUrl(address, platform)).toString()
            }
            message={message}
          />
        ))}
      </ol>
      {state.next !== null && (
        <div className={studioStyles.more}>
          <Button variant="line" size="small" loading={loadingOlder} onClick={() => void older()}>
            {t('older')}
          </Button>
        </div>
      )}
    </div>
  );
}

function PageMessage({
  creatorId,
  pageName,
  postUrl,
  message,
}: {
  creatorId: string;
  pageName: string;
  postUrl: string | null;
  message: PageMessageView;
}) {
  const t = useTranslations('fanArea.pageMessages');
  const locale = useLocale();
  const when = useWhen();
  return (
    <li className={styles.msg} data-page-message={message.id} data-kind={message.kind}>
      <p className={styles.top}>
        <b>{pageName}</b>
        <Badge>{message.kind === 'broadcast' ? t('broadcast') : t('post')}</Badge>
        {!message.read && <Badge tone="warn">{t('new')}</Badge>}
        <time dateTime={message.at}>{when(message.at)}</time>
      </p>
      {message.kind === 'broadcast' ? (
        <>
          <p className={styles.answer}>{message.text}</p>
          {message.attachment !== null && (
            <p className={styles.attachment}>
              <Icon name={message.attachment.purpose === 'image' ? 'picture' : 'file'} />
              <span>
                {t('kind', { kind: message.attachment.purpose })},{' '}
                {fileSizeText(message.attachment.byteSize, locale)}
              </span>
              {message.attachment.open && message.attachment.mediaId !== null && (
                <ButtonLink
                  variant="line"
                  size="small"
                  href={fileDownloadPath(creatorId, message.attachment.mediaId)}
                  aria-label={t('attachmentOpenLabel', {
                    kind: t('kind', { kind: message.attachment.purpose }),
                  })}
                >
                  {t('attachmentOpen')}
                </ButtonLink>
              )}
            </p>
          )}
        </>
      ) : message.title === null ? (
        <p className={styles.quiet}>{t('postClosed')}</p>
      ) : (
        <>
          <p className={styles.text}>{message.title}</p>
          {postUrl !== null && (
            <div className={styles.actions}>
              <a
                className={styles.pageLink}
                href={postUrl}
                aria-label={t('readPostLabel', { title: message.title })}
              >
                {t('readPost')}
              </a>
            </div>
          )}
        </>
      )}
    </li>
  );
}
