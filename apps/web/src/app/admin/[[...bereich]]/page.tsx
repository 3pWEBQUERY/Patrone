import type { Metadata } from 'next';
import { loadPlatformConfig } from '@aera/config';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { requireSession } from '../../../auth/server';
import { SECURITY_PATH } from '../../../auth/session';
import { Admin } from '../../../components/admin/Admin';
import {
  ADMIN_PATH,
  adminAreaOfSlugs,
  areasFor,
  documentNumberOf,
  NUMBER_PARAM,
  paymentTabOfSlugs,
  PAYOUT_REVIEW_PARAM,
  REPORT_PARAM,
  reportIdOf,
} from '../../../components/admin/model';

interface AdminPageProps {
  params: Promise<{ bereich?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/**
 * The admin area (PRD A-1 to A-9, F-49, F-75): the queue with the reviews
 * before a first payout for the moderation, and support, payments, figures,
 * switches, system messages and the log for the admin. Without a
 * platform role the area does not exist; a role needs a confirmed second
 * factor (F-07). The API checks all of it again on every call.
 */
export default async function AdminPage({ params, searchParams }: AdminPageProps) {
  const session = await requireSession();
  const role = session.user.platformRole;
  if (role === null) notFound();
  if (session.session.secondFactor !== 'confirmed') redirect(SECURITY_PATH);
  const [{ bereich = [] }, query] = await Promise.all([params, searchParams]);
  const area = adminAreaOfSlugs(bereich);
  if (area === null || !areasFor(role).includes(area)) redirect(ADMIN_PATH);
  const platform = loadPlatformConfig();
  // The queue opens one report or one page's review at a time; a report first.
  const reportId = area === 'queue' ? reportIdOf(query[REPORT_PARAM]) : null;
  const payoutReviewId =
    area === 'queue' && reportId === null ? reportIdOf(query[PAYOUT_REVIEW_PARAM]) : null;
  return (
    <Admin
      role={role}
      userId={session.user.id}
      email={session.user.email}
      csrfToken={session.csrfToken}
      area={area}
      paymentTab={paymentTabOfSlugs(bereich) ?? 'find'}
      number={documentNumberOf(query[NUMBER_PARAM])}
      reportId={reportId}
      payoutReviewId={payoutReviewId}
      platform={{ domain: platform.domain, webOrigin: platform.webOrigin }}
    />
  );
}
