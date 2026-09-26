import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { QueryTable } from '@/components/search/QueryTable';
import { Metric, MetricRow, Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber, formatPct, formatPosition } from '@/lib/format';

/**
 * What this crawled URL actually ranks for, from Search Console: the join between "what the page
 * says" (the crawl) and "what Google shows it for" (GSC). The gap between the two is usually the brief.
 */
export function PageSearchTab({ siteId, url }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!siteId) return;
    setData(null);
    api.searchPage(siteId, url, 90).then(setData).catch((err) => setError(err.message));
  }, [siteId, url]);

  if (!siteId) {
    return (
      <Alert>
        <Info />
        <AlertDescription>
          This crawl is not linked to a site, so there is no Search Console data to join. Crawl it from its site page to see
          what it ranks for.
        </AlertDescription>
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!data) return <Skeleton className="h-64 rounded-lg" />;

  if (!data.period) {
    return (
      <Alert>
        <Info />
        <AlertDescription>
          No Search Console data for this site yet.{' '}
          <Link to={`/search/${siteId}`} className="underline underline-offset-2">
            Open Search performance
          </Link>{' '}
          to connect and sync it.
        </AlertDescription>
      </Alert>
    );
  }

  const from = data.coverage.from > data.period.from ? data.coverage.from : data.period.from;

  return (
    <div className="space-y-4">
      <MetricRow>
        <Metric label="Queries" value={formatNumber(data.queries.length)} hint={`${from} to ${data.period.to}`} />
        <Metric label="Impressions" value={formatNumber(data.totals.impressions)} />
        <Metric label="Clicks" value={formatNumber(data.totals.clicks)} hint={`CTR ${formatPct(data.totals.ctr)}`} />
        <Metric label="Avg. position" value={formatPosition(data.totals.position)} hint="This page, weighted by impressions" />
      </MetricRow>

      <Panel>
        <PanelHeader
          title="Queries this page ranks for"
          description={
            data.strikingDistance.length
              ? `${data.strikingDistance.length} in striking distance (#8–#20)`
              : 'Positions are this page’s own, not the site’s best result'
          }
        />
        {data.queries.length ? (
          <QueryTable queries={data.queries} siteId={siteId} showPage={false} />
        ) : (
          <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            Google has not shown this URL for any query in the last 90 days. If it should rank, check that it is indexed
            (Search Console → URL inspection) and linked from other pages.
          </div>
        )}
      </Panel>
    </div>
  );
}
