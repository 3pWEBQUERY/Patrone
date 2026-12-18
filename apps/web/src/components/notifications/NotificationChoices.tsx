'use client';

import { Card, SwitchRow, ToastProvider, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { choicePath, type CreatorChoice, type NotificationChoicesView } from './model';

/** The kinds a fan chooses here: new posts, broadcasts, and the page's answers in the inbox. */
type FanKind = 'new_post' | 'broadcast' | 'inbox_answer';
import styles from './Notifications.module.css';

export interface NotificationChoicesProps {
  readonly csrfToken: string;
  readonly choices: NotificationChoicesView;
}

/**
 * Which e-mails a signed-in fan gets, creator by creator (I-8; F-06: no
 * template, built from the parts of «Sicherheit»): new posts, the pages'
 * broadcasts (F-93), and the answers of pages the fan wrote to (section 24). A change is saved at once
 * and can be taken back.
 */
export function NotificationChoices(props: NotificationChoicesProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <Choices {...props} />
    </ToastProvider>
  );
}

function Choices({ csrfToken, choices }: NotificationChoicesProps) {
  const t = useTranslations('notifications');
  const general = useGeneralError();
  const toast = useToast();
  const [creators, setCreators] = useState<readonly CreatorChoice[]>(choices.creators);
  /** What went wrong, shown in the card of the kind it was about. */
  const [problem, setProblem] = useState<{ kind: FanKind; text: string } | null>(null);

  /**
   * The choice being saved, one at a time. The switch shows it at once and
   * falls back to what the server holds if saving fails.
   */
  const [wanted, setWanted] = useState<{
    creatorId: string;
    kind: FanKind;
    email: boolean;
  } | null>(null);

  /** Saves one choice; null once saved, else the API's code. */
  async function save(creatorId: string, kind: FanKind, email: boolean): Promise<string | null> {
    setWanted({ creatorId, kind, email });
    const result = await callApi<NotificationChoicesView>(choicePath(creatorId), {
      method: 'PUT',
      body: { kind, email },
      csrfToken,
    });
    if (result.ok) setCreators(result.data.creators);
    setWanted(null);
    return result.ok ? null : result.code;
  }

  async function change(creator: CreatorChoice, kind: FanKind, email: boolean) {
    if (wanted !== null) return;
    setProblem(null);
    const code = await save(creator.creatorId, kind, email);
    if (code !== null) {
      setProblem({ kind, text: general(code) });
      return;
    }
    const words = kind === 'new_post' ? 'choices' : kind === 'broadcast' ? 'broadcasts' : 'answers';
    const message = email
      ? t(`${words}.on`, { pageName: creator.pageName })
      : t(`${words}.off`, { pageName: creator.pageName });
    toast.show(message, {
      undo: () =>
        void save(creator.creatorId, kind, !email).then((undoCode) => {
          if (undoCode !== null) toast.show(general(undoCode));
        }),
    });
  }

  const shown = (creator: CreatorChoice, kind: FanKind, choice: { readonly email: boolean }) =>
    wanted?.creatorId === creator.creatorId && wanted.kind === kind ? wanted.email : choice.email;
  const busy = (creator: CreatorChoice, kind: FanKind) =>
    (wanted?.creatorId === creator.creatorId && wanted.kind === kind) || undefined;
  // The creators whose new posts the fan can get.
  const fanOf = creators.flatMap((creator) =>
    creator.newPost === null ? [] : [{ creator, choice: creator.newPost }],
  );
  // The pages whose broadcasts reach the fan (F-93).
  const hearFrom = creators.flatMap((creator) =>
    creator.broadcast === null ? [] : [{ creator, choice: creator.broadcast }],
  );
  // The pages the fan wrote to, whose answers come by e-mail.
  const wroteTo = creators.flatMap((creator) =>
    creator.inboxAnswer === null ? [] : [{ creator, choice: creator.inboxAnswer }],
  );
  const errorLine = (kind: FanKind) =>
    problem?.kind === kind ? (
      <p className={styles.error} role="alert">
        {problem.text}
      </p>
    ) : null;

  return (
    <div className={styles.cards}>
      <Card title={t('choices.title')} sub={t('choices.sub')}>
        {fanOf.length === 0 ? (
          <p className={styles.empty}>{t('choices.empty')}</p>
        ) : (
          <ul className={styles.list}>
            {fanOf.map(({ creator, choice }) => (
              <li key={creator.creatorId}>
                <SwitchRow
                  label={creator.pageName}
                  description={t('choices.newPost', { pageHost: creator.pageHost })}
                  checked={shown(creator, 'new_post', choice)}
                  aria-busy={busy(creator, 'new_post')}
                  onChange={(event) => void change(creator, 'new_post', event.target.checked)}
                />
              </li>
            ))}
          </ul>
        )}
        {errorLine('new_post')}
      </Card>
      {hearFrom.length > 0 && (
        <Card title={t('broadcasts.title')} sub={t('broadcasts.sub')}>
          <ul className={styles.list}>
            {hearFrom.map(({ creator, choice }) => (
              <li key={creator.creatorId}>
                <SwitchRow
                  label={creator.pageName}
                  description={t('broadcasts.broadcast', { pageHost: creator.pageHost })}
                  checked={shown(creator, 'broadcast', choice)}
                  aria-busy={busy(creator, 'broadcast')}
                  onChange={(event) => void change(creator, 'broadcast', event.target.checked)}
                />
              </li>
            ))}
          </ul>
          {errorLine('broadcast')}
        </Card>
      )}
      {wroteTo.length > 0 && (
        <Card title={t('answers.title')} sub={t('answers.sub')}>
          <ul className={styles.list}>
            {wroteTo.map(({ creator, choice }) => (
              <li key={creator.creatorId}>
                <SwitchRow
                  label={creator.pageName}
                  description={t('answers.answer', { pageHost: creator.pageHost })}
                  checked={shown(creator, 'inbox_answer', choice)}
                  aria-busy={busy(creator, 'inbox_answer')}
                  onChange={(event) => void change(creator, 'inbox_answer', event.target.checked)}
                />
              </li>
            ))}
          </ul>
          {errorLine('inbox_answer')}
        </Card>
      )}
    </div>
  );
}
