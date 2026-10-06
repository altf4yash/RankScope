import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Globe, Plus, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SiteForm } from '@/components/sites/SiteForm';
import {
  DataTable,
  Delta,
  LinkRow,
  Panel,
  PageTitle,
  RowLink,
  ScoreCell,
  Sparkline,
  Td,
  Th,
  Toolbar,
} from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { timeAgo } from '@/lib/format';

/**
 * The portfolio: every site we operate, with its current scores and trend.
 *
 * A table rather than a grid of cards — the whole point is comparing sites to each other, and rows
 * make that a vertical scan instead of a hunt across boxes.
 */
export function SitesPage() {
  const { sites, error, create } = useSites();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!sites) return null;
    const needle = search.trim().toLowerCase();
    if (!needle) return sites;
    return sites.filter((site) =>
      [site.domain, site.name, site.industry, ...(site.categories ?? [])]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(needle)),
    );
  }, [sites, search]);

  const title = (
    <PageTitle
      title="Sites"
      description="The properties this agent works on. Scores come from the latest crawl of each."
      actions={
        !adding && (
          <Button size="sm" className="h-8" needs="admin" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> Add site
          </Button>
        )
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Could not load sites</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }

  return (
    <>
      {title}

      {adding && (
        <div className="mb-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[13px] font-semibold">New site</h2>
            <Button variant="ghost" size="sm" className="h-7" onClick={() => setAdding(false)}>
              <X className="size-3.5" /> Close
            </Button>
          </div>
          <SiteForm
            onSubmit={async (body) => {
              await create(body);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {!sites && <Skeleton className="h-64 rounded-lg" />}

      {sites && sites.length === 0 && !adding && (
        <EmptyState
          icon={Globe}
          title="No sites yet"
          description="Add the properties you want the agent to work on. Each one keeps its own crawl history, scores and competitors."
          action={
            <Button needs="admin" onClick={() => setAdding(true)}>
              <Plus /> Add your first site
            </Button>
          }
        />
      )}

      {sites && sites.length > 0 && (
        <>
          <Toolbar search={search} onSearch={setSearch} placeholder="Filter sites…" />

          {/* A ten-column table cannot work at 390px, so small screens get a stacked list instead
              of a horizontal scroll that hides the scores — which are the reason to open this page. */}
          <div className="space-y-2 md:hidden">
            {filtered.map((site) => (
              <Link
                key={site.id}
                to={`/sites/${site.id}`}
                className="block rounded-lg border bg-card p-3 transition-colors hover:bg-muted/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{site.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{site.domain}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <ScoreCell score={site.latest?.overall} className="text-lg" />
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">overall</div>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-4 border-t pt-2 text-xs text-muted-foreground">
                  <span>
                    SEO <ScoreCell score={site.latest?.seo} />
                  </span>
                  <span>
                    AEO <ScoreCell score={site.latest?.aeo} />
                  </span>
                  <span>
                    GEO <ScoreCell score={site.latest?.geo} />
                  </span>
                  <span className="ml-auto whitespace-nowrap">{site.latest ? timeAgo(site.latest.createdAt) : 'never'}</span>
                </div>
              </Link>
            ))}
            {filtered.length === 0 && (
              <p className="rounded-lg border bg-card p-6 text-center text-[13px] text-muted-foreground">
                No sites match "{search}".
              </p>
            )}
          </div>

          <Panel className="hidden md:block">
            <DataTable>
              <thead>
                <tr>
                  <Th>Site</Th>
                  <Th>Industry</Th>
                  <Th numeric>SEO</Th>
                  <Th numeric>AEO</Th>
                  <Th numeric>GEO</Th>
                  <Th numeric>Overall</Th>
                  <Th numeric>Δ</Th>
                  <Th>Trend</Th>
                  <Th numeric>Pages</Th>
                  <Th>Last crawl</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((site) => (
                  <LinkRow key={site.id} to={`/sites/${site.id}`}>
                    <Td>
                      <RowLink>
                        <div className="font-medium">{site.name}</div>
                        <div className="text-xs text-muted-foreground">{site.domain}</div>
                      </RowLink>
                    </Td>
                    <Td className="text-muted-foreground">
                      <div className="truncate">{site.industry ?? '—'}</div>
                      {site.categories?.length > 0 && (
                        <div className="truncate text-xs text-muted-foreground/70">{site.categories.join(' · ')}</div>
                      )}
                    </Td>
                    <Td numeric>
                      <ScoreCell score={site.latest?.seo} />
                    </Td>
                    <Td numeric>
                      <ScoreCell score={site.latest?.aeo} />
                    </Td>
                    <Td numeric>
                      <ScoreCell score={site.latest?.geo} />
                    </Td>
                    <Td numeric>
                      <ScoreCell score={site.latest?.overall} className="text-[15px]" />
                    </Td>
                    <Td numeric>
                      <Delta value={site.delta} />
                    </Td>
                    <Td>
                      <Sparkline values={(site.history ?? []).map((point) => point.overall)} />
                    </Td>
                    <Td numeric className="text-muted-foreground">
                      {site.latest?.pagesCrawled ?? '—'}
                    </Td>
                    <Td className="whitespace-nowrap text-muted-foreground">
                      {site.latest ? timeAgo(site.latest.createdAt) : 'never'}
                    </Td>
                  </LinkRow>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <Td className="py-8 text-center text-muted-foreground" colSpan={10}>
                      No sites match "{search}".
                    </Td>
                  </tr>
                )}
              </tbody>
            </DataTable>
          </Panel>

          <p className="mt-3 text-xs text-muted-foreground">
            {filtered.length} of {sites.length} site{sites.length === 1 ? '' : 's'}.{' '}
            <Link to="/crawl/new" className="underline underline-offset-2 hover:text-foreground">
              Run a crawl
            </Link>{' '}
            to refresh scores.
          </p>
        </>
      )}
    </>
  );
}

