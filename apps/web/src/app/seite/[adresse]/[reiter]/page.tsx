import type { Metadata } from 'next';
import { pageMetadata, PublicPageScreen } from '../screen';

interface TabPageProps {
  params: Promise<{ adresse: string; reiter: string }>;
}

/**
 * A tab of the page as a view of its own (F-91 point 3): «Mitgliedschaft»,
 * «Beiträge», «Shop» at /mitgliedschaft, /beitraege, /shop. A path that is
 * no tab, or a tab the page does not show, is not found.
 */
export async function generateMetadata({ params }: TabPageProps): Promise<Metadata> {
  const { adresse, reiter } = await params;
  return pageMetadata(adresse, `/${reiter}`);
}

export default async function TabPage({ params }: TabPageProps) {
  const { adresse, reiter } = await params;
  return <PublicPageScreen address={adresse} path={`/${reiter}`} />;
}
