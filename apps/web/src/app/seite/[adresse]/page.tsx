import type { Metadata } from 'next';
import { pageMetadata, PublicPageScreen } from './screen';

interface PublicPageProps {
  params: Promise<{ adresse: string }>;
}

/** The page at <address>.<domain> (PRD S-1): «Start» (F-91 point 3). */
export async function generateMetadata({ params }: PublicPageProps): Promise<Metadata> {
  return pageMetadata((await params).adresse, '/');
}

export default async function PublicPage({ params }: PublicPageProps) {
  return <PublicPageScreen address={(await params).adresse} path="/" />;
}
