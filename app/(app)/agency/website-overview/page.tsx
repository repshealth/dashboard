import type { Metadata } from 'next';
import WebsiteOverviewPage from '@/components/agency/WebsiteOverview';

export const metadata: Metadata = { title: 'Website overview · Agency' };

export default function AgencyWebsiteOverviewPage() {
  return <WebsiteOverviewPage />;
}
