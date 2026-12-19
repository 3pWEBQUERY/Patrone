import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getBoughtPost, requireSession } from '../../../../../auth/server';
import { AccountBell } from '../../../../../components/account/AccountBell';
import { AccountNav } from '../../../../../components/account/AccountNav';
import { AuthShell } from '../../../../../components/auth/AuthShell';
import { BoughtPost } from '../../../../../components/library/BoughtPost';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.boughtPost');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * A bought post its creator deleted (F-59): it left the page but stays in the
 * buyer's library. The API answers 404 for anyone who did not buy it.
 */
export default async function BoughtPostPage({
  params,
}: {
  params: Promise<{ creatorId: string; postId: string }>;
}) {
  const session = await requireSession();
  const { creatorId, postId } = await params;
  const [view, t] = await Promise.all([
    getBoughtPost(creatorId, postId),
    getTranslations('fanArea.boughtPost'),
  ]);
  if (view === null) notFound();
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="library" />}
      bell={<AccountBell session={session} />}
    >
      <Display>{t('pageTitle')}</Display>
      <BoughtPost view={view} creatorId={creatorId} />
    </AuthShell>
  );
}
