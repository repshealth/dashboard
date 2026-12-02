import type { Metadata } from 'next';
import MetaOverviewPage from '@/components/agency/MetaOverview';

export const metadata: Metadata = { title: 'Meta ads overview · Agency' };

export default function AgencyMetaOverviewPage() {
  return <MetaOverviewPage />;
}
