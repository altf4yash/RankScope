import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Metric, Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber } from '@/lib/format';

/** Site → Off-page SEO at a glance (M9): who links here, and what changed in the last 30 days. */
export function OffPageCard({ site }) {
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .offpageSummary(site.id)
      .then((data) => alive && setSummary(data))
      .catch(() => alive && setSummary({ failed: true }));
    return () => {
      alive = false;
    };
  }, [site.id]);

  const empty = summary && !summary.failed && !summary.total;
  return (
    <Panel>
      <PanelHeader
        title="Off-page SEO"
        description="The sites that link here, checked by the crawler"
        actions={
          <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
            <Link to={`/offpage/${site.id}`}>
              Open <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        }
      />
      {!summary ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Loading…</p>
      ) : summary.failed ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Could not load the backlinks.</p>
      ) : empty ? (
        <p className="px-4 py-3 text-[13px] text-muted-foreground">
          No backlinks collected yet. Add the free Bing Webmaster Tools key, or import a Search Console Links export, on the{' '}
          <Link to={`/offpage/${site.id}`} className="text-primary hover:underline">
            Off-page SEO
          </Link>{' '}
          page.
        </p>
      ) : (
        <div className="grid grid-cols-2 divide-x divide-y sm:grid-cols-4 sm:divide-y-0">
          <Metric label="Linking sites" value={formatNumber(summary.referringDomains)} hint={`${summary.followedDomains} followed`} />
          <Metric label="Average strength" value={summary.averageStrength == null ? '—' : `${summary.averageStrength}/10`} hint="Open PageRank" />
          <Metric info="Websites that started linking to you in the last 30 days." label="New · 30 days" value={formatNumber(summary.newDomains30)} tone={summary.newDomains30 ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
          <Metric info="Links that disappeared in the last 30 days." label="Lost · 30 days" value={formatNumber(summary.lost30)} tone={summary.lost30 ? 'text-red-600 dark:text-red-400' : undefined} hint={summary.unchecked ? `${summary.unchecked} not checked yet` : undefined} />
        </div>
      )}
    </Panel>
  );
}
