import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, ExternalLink, Megaphone, Search, TrendingUp } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber, pathOf } from '@/lib/format';

const KINDS = {
  boost: { icon: TrendingUp, label: 'Already working' },
  occasion: { icon: CalendarClock, label: 'Coming up' },
  search: { icon: Search, label: 'Search' },
};

/**
 * Performance → Paid ads (the user, 2026-10-26): the ad tools for the brand's channels with direct links, and what to
 * run there, decided by the server's code from the brand's own numbers (dashboard/ads.js). Nothing here spends.
 */
export function PaidAds({ siteId }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(null);
    api
      .paidAds(siteId)
      .then((next) => alive && setData(next))
      .catch((err) => alive && setFailed(err.message));
    return () => {
      alive = false;
    };
  }, [siteId]);

  const tools = Object.fromEntries((data?.tools ?? []).map((tool) => [tool.id, tool]));

  return (
    <Panel>
      <PanelHeader
        info="Where to run ads, and what to run, worked out from your own results: posts already beating your typical post, occasion posts coming up, and searches the site nearly ranks for. Nothing here spends money: you set the budget in the ad tool."
        title="Paid ads"
        description="What is worth paying to show more people, and where"
      />
      <div className="space-y-4 p-4">
        {failed ? (
          <p className="text-[13px] text-red-600 dark:text-red-400">{failed}</p>
        ) : !data ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {data.tools.map((tool) => (
                <div key={tool.id} className="flex min-w-0 flex-col justify-between gap-2 rounded-lg border p-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">{tool.name}</div>
                    <p className="text-xs text-muted-foreground">{tool.covers}</p>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
                    <a href={tool.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                      Open <ExternalLink className="size-3" />
                    </a>
                    <a href={tool.learn} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:underline">
                      How it works <ExternalLink className="size-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>

            {data.suggestions.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">
                Nothing to promote yet. Suggestions appear once posts have results to compare (3 measured posts on a platform), an occasion post is planned
                within three weeks, or Search Console shows searches on page 2.
              </p>
            ) : (
              <ul className="space-y-2">
                {data.suggestions.map((item) => {
                  const kind = KINDS[item.kind] ?? { icon: Megaphone, label: 'Idea' };
                  const Icon = kind.icon;
                  const tool = tools[item.tool];
                  return (
                    <li key={item.id} className="min-w-0 space-y-1.5 rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                          <Icon className="size-3" /> {kind.label}
                        </span>
                        {item.platform !== 'search' && <PlatformBadge platform={item.platform} />}
                        <span className="font-medium">{item.type}</span>
                        <span className="text-muted-foreground">· {item.objective}</span>
                      </div>
                      {item.title && (
                        <Link to={`/marketing/${siteId}/content?status=all&open=${item.contentId}`} className="block text-[13px] font-medium [overflow-wrap:anywhere] hover:underline">
                          {item.title}
                        </Link>
                      )}
                      <p className="text-xs text-muted-foreground">{item.why}</p>
                      {item.queries?.length > 0 && (
                        <ul className="space-y-0.5 text-xs">
                          {item.queries.map((query) => (
                            <li key={query.query} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                              <span className="font-medium [overflow-wrap:anywhere]">“{query.query}”</span>
                              <span className="tabular-nums text-muted-foreground">
                                {formatNumber(query.impressions)} impressions · position {query.position ?? '—'}
                              </span>
                              {query.page && <span className="min-w-0 truncate text-muted-foreground">→ {pathOf(query.page)}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="text-xs">{item.how}</p>
                      {tool && (
                        <a href={tool.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                          Set it up in {tool.name} <ExternalLink className="size-3" />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
