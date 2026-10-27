import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { AppLayout } from '@/components/layout/AppLayout';
import { AuthGate, JoinPage, ResetPasswordPage } from '@/components/auth/AuthScreens';
import { AgentReportPage } from '@/pages/AgentReportPage';
import { EmptyState } from '@/components/shared';
import { AiInsightsPage } from '@/pages/AiInsightsPage';
import { AeoGeoAuditPage, SeoAuditPage } from '@/pages/AuditPage';
import { ComingSoonPage } from '@/pages/ComingSoonPage';
import { CompetitorsPage } from '@/pages/CompetitorsPage';
import { OffPagePage } from '@/pages/OffPagePage';
import { CallingPage } from '@/pages/CallingPage';
import { MessagingPage } from '@/pages/MessagingPage';
import { FEATURES } from '@/lib/features';
import { CrawlDetailPage } from '@/pages/CrawlDetailPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { DocsPage } from '@/pages/DocsPage';
import { DraftDetailPage } from '@/pages/DraftDetailPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { MarketingBrandPage } from '@/pages/MarketingBrandPage';
import { MarketingContentPage } from '@/pages/MarketingContentPage';
import { MarketingPerformancePage } from '@/pages/MarketingPerformancePage';
import { MarketingPlanPage } from '@/pages/MarketingPlanPage';
import { MarketingPublishingPage } from '@/pages/MarketingPublishingPage';
import { MarketingToolsPage } from '@/pages/MarketingToolsPage';
import { MarketingLeadsPage } from '@/pages/MarketingLeadsPage';
import { MarketingLinksPage } from '@/pages/MarketingLinksPage';
import { NewCrawlPage } from '@/pages/NewCrawlPage';
import { PageDetailPage } from '@/pages/PageDetailPage';
import { PipelinePage } from '@/pages/PipelinePage';
import { SearchPage } from '@/pages/SearchPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { VisibilityPage } from '@/pages/VisibilityPage';
import { SiteDetailPage } from '@/pages/SiteDetailPage';
import { SitesPage } from '@/pages/SitesPage';

function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      description="The page you are looking for does not exist."
      action={
        <Button asChild>
          <Link to="/">Go to dashboard</Link>
        </Button>
      }
    />
  );
}

export default function App() {
  return (
    <Routes>
      {/* One-use links work before anyone is signed in */}
      <Route path="join" element={<JoinPage />} />
      <Route path="reset-password" element={<ResetPasswordPage />} />
      <Route
        element={
          <AuthGate>
            <AppLayout />
          </AuthGate>
        }
      >
        {/* Users and App settings are sections of the one Settings screen now */}
        <Route path="users" element={<Navigate to="/settings?section=users" replace />} />
        <Route path="app-settings" element={<Navigate to="/settings?section=seo" replace />} />
        <Route index element={<DashboardPage />} />
        <Route path="crawl/new" element={<NewCrawlPage />} />
        <Route path="sites" element={<SitesPage />} />
        <Route path="report" element={<AgentReportPage />} />
        <Route path="report/:siteId" element={<AgentReportPage />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="docs/:slug" element={<DocsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/:siteId" element={<SettingsPage />} />
        <Route path="sites/:siteId" element={<SiteDetailPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="search/:siteId" element={<SearchPage />} />
        <Route path="visibility" element={<VisibilityPage />} />
        <Route path="visibility/:siteId" element={<VisibilityPage />} />
        <Route path="pipeline" element={<PipelinePage />} />
        <Route path="pipeline/:siteId" element={<PipelinePage />} />
        <Route path="pipeline/:siteId/drafts/:draftId" element={<DraftDetailPage />} />
        <Route path="marketing" element={<MarketingBrandPage />} />
        <Route path="marketing/brand" element={<MarketingBrandPage />} />
        <Route path="marketing/plan" element={<MarketingPlanPage />} />
        <Route path="marketing/content" element={<MarketingContentPage />} />
        <Route path="marketing/publishing" element={<MarketingPublishingPage />} />
        <Route path="marketing/performance" element={<MarketingPerformancePage />} />
        <Route path="marketing/tools" element={<MarketingToolsPage />} />
        <Route path="marketing/leads" element={<MarketingLeadsPage />} />
        <Route path="marketing/links" element={<MarketingLinksPage />} />
        <Route path="marketing/:siteId" element={<MarketingBrandPage />} />
        <Route path="marketing/:siteId/brand" element={<MarketingBrandPage />} />
        <Route path="marketing/:siteId/plan" element={<MarketingPlanPage />} />
        <Route path="marketing/:siteId/content" element={<MarketingContentPage />} />
        <Route path="marketing/:siteId/publishing" element={<MarketingPublishingPage />} />
        <Route path="marketing/:siteId/performance" element={<MarketingPerformancePage />} />
        <Route path="marketing/:siteId/tools" element={<MarketingToolsPage />} />
        <Route path="marketing/:siteId/leads" element={<MarketingLeadsPage />} />
        <Route path="marketing/:siteId/links" element={<MarketingLinksPage />} />
        <Route path="competitors" element={<CompetitorsPage />} />
        <Route path="competitors/:siteId" element={<CompetitorsPage />} />
        <Route path="offpage" element={<OffPagePage />} />
        <Route path="offpage/:siteId" element={<OffPagePage />} />
        <Route path="calling" element={FEATURES.calling ? <CallingPage /> : <Navigate to="/" replace />} />
        <Route path="calling/:siteId" element={FEATURES.calling ? <CallingPage /> : <Navigate to="/" replace />} />
        <Route path="messaging" element={<MessagingPage />} />
        <Route path="messaging/:siteId" element={<MessagingPage />} />
        <Route path="crawls" element={<HistoryPage />} />
        <Route path="crawls/:jobId" element={<CrawlDetailPage />} />
        <Route path="crawls/:jobId/pages/:pageId" element={<PageDetailPage />} />
        <Route path="seo" element={<SeoAuditPage />} />
        <Route path="aeo-geo" element={<AeoGeoAuditPage />} />
        <Route path="ai" element={<AiInsightsPage />} />
        {/* Content Studio was retired: its formats live in Marketing → Content, page optimisation on each crawled page */}
        <Route path="content" element={<Navigate to="/marketing/content" replace />} />
        <Route path="soon/aeo-geo" element={<Navigate to="/aeo-geo" replace />} />
        <Route path="soon/ai-insights" element={<Navigate to="/ai" replace />} />
        <Route path="soon/content" element={<Navigate to="/marketing/content" replace />} />
        <Route path="soon/:feature" element={<ComingSoonPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
