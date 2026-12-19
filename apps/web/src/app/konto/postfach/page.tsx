import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getMyInbox, getMyPageMessages, requireSession } from '../../../auth/server';
import { AccountBell } from '../../../components/account/AccountBell';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';
import { FanInbox } from '../../../components/inbox/FanInbox';
import { PageMessages } from '../../../components/inbox/PageMessages';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.inbox');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * The signed-in fan's conversations with pages (BAUPLAN section 24; PRD D-1
 * to D-4; F-73; F-06: no template, built from the studio's «Community»):
 * paid messages with their deadline, the answers, attachments to open or
 * unlock, and writing on. The e-mails about an answer lead here; those of a
 * broadcast lead to what the page sent, «Von {Seite}» (`?von=`; F-93).
 */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ seite?: string | string[]; von?: string | string[] }>;
}) {
  const session = await requireSession();
  const [view, senders, t, query] = await Promise.all([
    getMyInbox(),
    getMyPageMessages(),
    getTranslations('fanArea.inbox'),
    searchParams,
  ]);
  const { domain, webOrigin } = loadPlatformConfig();
  const { seite, von } = query;
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="inbox" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <FanInbox
        initial={view}
        csrfToken={session.csrfToken}
        platform={{ domain, webOrigin }}
        openCreatorId={typeof seite === 'string' ? seite : null}
      />
      <PageMessages
        initial={senders}
        csrfToken={session.csrfToken}
        platform={{ domain, webOrigin }}
        openCreatorId={typeof von === 'string' ? von : null}
      />
    </AuthShell>
  );
}
