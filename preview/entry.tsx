// Entry for the single-file HTML preview. Uses the same screens and components as the
// Next.js app; only routing is swapped for the shims in ./shims.
import { createRoot } from 'react-dom/client';
import AppShell from '@/components/AppShell';
import LeadsView from '@/components/leads/LeadsView';
import WebsiteView from '@/components/website/WebsiteView';
import AgencyOverview from '@/components/agency/AgencyOverview';
import Approvals from '@/components/agency/Approvals';
import OnboardingAnswers from '@/components/agency/OnboardingAnswers';
import AgencyEmails from '@/components/agency/AgencyEmails';
import EmailsView from '@/components/emails/EmailsView';
import AgencyMeetings from '@/components/agency/AgencyMeetings';
import MeetingsView from '@/components/meetings/MeetingsView';
import AgencyTasks from '@/components/agency/AgencyTasks';
import TasksView from '@/components/tasks/TasksView';
import FunnelsView from '@/components/funnels/FunnelsView';
import AdsView from '@/components/ads/AdsView';
import LaunchSetupPage from '@/components/agency/LaunchSetupPage';
import LoginsPage from '@/components/agency/LoginsPage';
import MetaConnection from '@/components/agency/MetaConnection';
import MetaOverviewPage from '@/components/agency/MetaOverview';
import WebsiteOverviewPage from '@/components/agency/WebsiteOverview';
import LoginPage from '@/app/login/page';
import OnboardingScreen from '@/components/onboarding/OnboardingScreen';
import { usePathname } from './shims/navigation';

function Screen() {
  const path = usePathname();
  if (path === '/agency') return <AgencyOverview />;
  if (path === '/agency/approvals') return <Approvals />;
  if (path === '/agency/onboarding') return <OnboardingAnswers />;
  if (path === '/agency/emails') return <AgencyEmails />;
  if (path.startsWith('/emails')) return <EmailsView />;
  if (path === '/agency/meetings') return <AgencyMeetings />;
  if (path === '/agency/tasks') return <AgencyTasks />;
  if (path === '/agency/launch') return <LaunchSetupPage />;
  if (path === '/agency/logins') return <LoginsPage />;
  if (path === '/agency/meta') return <MetaConnection />;
  if (path === '/agency/ads-overview') return <MetaOverviewPage />;
  if (path === '/agency/website-overview') return <WebsiteOverviewPage />;
  if (path.startsWith('/tasks')) return <TasksView />;
  if (path.startsWith('/funnels')) return <FunnelsView />;
  if (path.startsWith('/ads')) return <AdsView />;
  if (path.startsWith('/meetings')) return <MeetingsView />;
  return path.startsWith('/website') ? <WebsiteView /> : <LeadsView />;
}

function App() {
  const path = usePathname();
  if (path === '/login') return <LoginPage />;
  if (path === '/onboarding') return <OnboardingScreen />;
  return (
    <AppShell>
      <Screen />
    </AppShell>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
