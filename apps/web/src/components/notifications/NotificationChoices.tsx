'use client';

import { Card, SwitchRow, ToastProvider, useToast } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { choicePath, type CreatorChoice, type NotificationChoicesView } from './model';
import styles from './Notifications.module.css';

export interface NotificationChoicesProps {
  readonly csrfToken: string;
  readonly choices: NotificationChoicesView;
}

/**
 * Which e-mails a signed-in fan gets, creator by creator (I-8; F-06: no
 * template, built from the parts of «Sicherheit»). A change is saved at
 * once and can be taken back.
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
  const [problem, setProblem] = useState<string | null>(null);

  /**
   * The choice being saved, one at a time. The switch shows it at once and
   * falls back to what the server holds if saving fails.
   */
  const [wanted, setWanted] = useState<{ creatorId: string; email: boolean } | null>(null);

  /** Saves one choice; null once saved, else the API's code. */
  async function save(creatorId: string, email: boolean): Promise<string | null> {
    setWanted({ creatorId, email });
    const result = await callApi<NotificationChoicesView>(choicePath(creatorId), {
      method: 'PUT',
      body: { kind: 'new_post', email },
      csrfToken,
    });
    if (result.ok) setCreators(result.data.creators);
    setWanted(null);
    return result.ok ? null : result.code;
  }

  async function change(creator: CreatorChoice, email: boolean) {
    if (wanted !== null) return;
    setProblem(null);
    const code = await save(creator.creatorId, email);
    if (code !== null) {
      setProblem(general(code));
      return;
    }
    const message = email
      ? t('choices.on', { pageName: creator.pageName })
      : t('choices.off', { pageName: creator.pageName });
    toast.show(message, {
      undo: () =>
        void save(creator.creatorId, !email).then((undoCode) => {
          if (undoCode !== null) toast.show(general(undoCode));
        }),
    });
  }

  const shown = (creator: CreatorChoice, newPost: { readonly email: boolean }) =>
    wanted?.creatorId === creator.creatorId ? wanted.email : newPost.email;
  // The creators whose new posts the fan can get; the answers of the inbox
  // get their own card with the inbox (section 24, part 4).
  const fanOf = creators.flatMap((creator) =>
    creator.newPost === null ? [] : [{ creator, newPost: creator.newPost }],
  );

  return (
    <div className={styles.cards}>
      <Card title={t('choices.title')} sub={t('choices.sub')}>
        {fanOf.length === 0 ? (
          <p className={styles.empty}>{t('choices.empty')}</p>
        ) : (
          <ul className={styles.list}>
            {fanOf.map(({ creator, newPost }) => (
              <li key={creator.creatorId}>
                <SwitchRow
                  label={creator.pageName}
                  description={t('choices.newPost', { pageHost: creator.pageHost })}
                  checked={shown(creator, newPost)}
                  aria-busy={wanted?.creatorId === creator.creatorId || undefined}
                  onChange={(event) => void change(creator, event.target.checked)}
                />
              </li>
            ))}
          </ul>
        )}
        {problem !== null && (
          <p className={styles.error} role="alert">
            {problem}
          </p>
        )}
      </Card>
    </div>
  );
}
