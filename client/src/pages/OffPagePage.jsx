import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Download, ExternalLink, KeyRound, Loader2, Network, Newspaper, Plus, RefreshCw, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, PageTitle, StateDot, Td, Th, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Off-page SEO (M9): the links that point at a site, found by Bing Webmaster Tools, a Search Console
 * export, the link tracker and news mentions, each one opened by our crawler to confirm it. All free.
 */

const LAST_SITE_KEY = 'rankscope.offpage.site';
const remember = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Storage blocked: remembering the site is only a convenience
  }
};
const recall = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};

const STATUS = {
  live: { tone: 'success', label: 'Live' },
  unchecked: { tone: 'neutral', label: 'Not checked yet' },
  unreachable: { tone: 'warning', label: 'Page did not open' },
  lost: { tone: 'danger', label: 'Lost' },
};
const KIND = { dofollow: 'Followed', nofollow: 'Nofollow', none: 'No link', check: '—' };
const ORIGIN = { bing: 'Bing', gsc: 'Search Console', tracker: 'Link tracker', news: 'News' };
const BANDS = [
  { id: 'strong', label: 'Strong (6+)', tone: 'bg-emerald-500' },
  { id: 'good', label: 'Good (4–6)', tone: 'bg-emerald-400' },
  { id: 'fair', label: 'Fair (2–4)', tone: 'bg-amber-400' },
  { id: 'weak', label: 'Weak (under 2)', tone: 'bg-muted-foreground/40' },
];
const ANCHORS = [
  { id: 'brand', label: 'Brand name' },
  { id: 'url', label: 'Web address' },
  { id: 'keyword', label: 'Keyword' },
  { id: 'generic', label: '"Click here" and the like' },
  { id: 'other', label: 'Other words' },
  { id: 'empty', label: 'No text (image)' },
];
const FILTERS = ['all', 'live', 'lost', 'unchecked', 'unreachable'];
const PAGE = 50;

export function OffPagePage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/offpage/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Off-page SEO" />
        <EmptyState
          icon={Network}
          title="No sites yet"
          description="Add a site first. Its backlinks are collected from Bing Webmaster Tools and Search Console."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading off-page SEO…" className="min-h-96" />;
  return <SiteOffPage key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteOffPage({ siteId, sites }) {
  const navigate = useNavigate();
  const { can, appMode } = useAuth();
  const site = sites.find((s) => s.id === siteId);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [filter, setFilter] = useState('all');
  const [shown, setShown] = useState(PAGE);
  const [tab, setTab] = useState('backlinks');
  const fileInput = useRef(null);

  const load = useCallback(async () => {
    try {
      setData(await api.offpage(siteId));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  const run = async (key, action, message) => {
    setBusy(key);
    try {
      const result = await action();
      if (result?.offpage) setData(result.offpage);
      else await load();
      if (message) toast.success(message(result));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const sync = () =>
    run('sync', () => api.syncOffpage(siteId), (result) => {
      const bing = result.synced.bing;
      const parts = [bing ? (bing.error ? `Bing: ${bing.error}` : `Bing: ${bing.added} new`) : 'Bing not set up', `${result.checked.checked} checked`];
      if (result.checked.lost) parts.push(`${result.checked.lost} lost`);
      return parts.join(' · ');
    });

  const importFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const text = await file.text();
    run('import', () => api.importLinksExport(siteId, text), (result) => `${result.imported.added} new linking page(s) from ${result.imported.rows} in the file. Press "Collect & check" to check them.`);
  };

  const mentions = () =>
    run('mentions', () => api.scanMentions(siteId), (result) =>
      result.mentions.throttled
        ? 'The news search asked us to wait a little. Try again in a minute.'
        : `${result.mentions.articles} article(s) found · ${result.mentions.linked} link here · ${result.mentions.unlinked} unlinked mention(s) added to the link tracker`,
    );

  const rows = useMemo(() => (data?.backlinks ?? []).filter((row) => filter === 'all' || row.status === filter), [data, filter]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((name) => [name, name === 'all' ? data?.backlinks.length ?? 0 : (data?.backlinks ?? []).filter((row) => row.status === name).length])), [data]);

  const title = (
    <PageTitle
      title="Off-page SEO"
      description={site ? `${site.name} · the sites that link to you, checked by our crawler` : null}
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/offpage/${id}`)}>
              <SelectTrigger size="sm" className="h-8 w-40 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" onChange={importFile} />
          <Button size="sm" variant="outline" needs="write" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)} title="Search Console → Links → Latest links → Export (CSV)">
            {busy === 'import' ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Import export
          </Button>
          <Button size="sm" needs="write" onClick={sync} disabled={Boolean(busy)}>
            {busy === 'sync' ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Collect &amp; check
          </Button>
        </>
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load off-page data</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {title}
        <Loading label="Loading off-page SEO…" className="min-h-96" />
      </>
    );
  }

  const { profile, setup } = data;
  const missing = [!setup.bing && 'Bing Webmaster Tools', !setup.openPageRank && 'Open PageRank'].filter(Boolean);
  const canSetUp = !appMode || can('admin');

  return (
    <div className="space-y-4">
      {title}

      {missing.length > 0 && (
        <Alert>
          <KeyRound className="size-4" />
          <AlertTitle>{missing.join(' and ')} not set up yet (both free)</AlertTitle>
          <AlertDescription>
            <span>
              {!setup.bing && 'Bing Webmaster Tools finds the pages that link to you. '}
              {!setup.openPageRank && 'Open PageRank scores how strong each linking site is. '}
              {canSetUp ? (
                <Link to="/settings?section=seo" className="font-medium underline">
                  Add the keys in Settings → SEO
                </Link>
              ) : (
                'An admin adds the keys in Settings → SEO'
              )}
              .
              {!setup.bing && ' Until then, import a Search Console Links export.'}
            </span>
          </AlertDescription>
        </Alert>
      )}

      {data.total === 0 ? (
        <EmptyState
          icon={Network}
          title="No backlinks collected yet"
          description="Three free ways to fill this: add the Bing Webmaster Tools key (Settings → SEO) and press Collect & check; import Search Console's Links export (Links → Latest links → Export); or mark links live in the link tracker."
          action={
            <Button size="sm" variant="outline" needs="write" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
              <Upload className="size-3.5" /> Import a Search Console export
            </Button>
          }
        />
      ) : (
        <>
          <MetricRow className="lg:grid-cols-5">
            <Metric label="Linking sites" value={formatNumber(profile.referringDomains)} hint={`${profile.followedDomains} with followed links`} />
            <Metric label="Live links" value={formatNumber(profile.liveLinks)} hint={`${profile.nofollowLinks} nofollow · ${profile.unchecked} not checked yet`} />
            <Metric
              label="Average strength"
              value={profile.averageStrength == null ? '—' : `${profile.averageStrength}/10`}
              hint={profile.scoredDomains ? `Open PageRank, ${profile.scoredDomains} site(s) scored` : setup.openPageRank ? 'Scored at the next collect' : 'Needs the Open PageRank key'}
            />
            <Metric info="Websites that started linking to you in the last 30 days." label="New sites · 30 days" value={formatNumber(profile.newDomains30)} tone={profile.newDomains30 ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
            <Metric info="Links that disappeared in the last 30 days. Each one raises an alert so you can ask for it back." label="Lost · 30 days" value={formatNumber(profile.lost30)} tone={profile.lost30 ? 'text-red-600 dark:text-red-400' : undefined} hint={profile.lost30 ? 'Ask those sites to restore them' : 'Nothing lost'} />
          </MetricRow>

          {profile.notes.length > 0 && (
            <Panel>
              <ul className="space-y-1 px-4 py-3 text-[13px]">
                {profile.notes.map((note) => (
                  <li key={note} className="flex gap-2">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel>
              <PanelHeader title="Strength of linking sites" description="Open PageRank, 0–10" />
              <Bars rows={BANDS.map((band) => ({ label: band.label, value: profile.bands[band.id] ?? 0, tone: band.tone }))} empty={setup.openPageRank ? 'Scored at the next collect.' : 'Add the Open PageRank key to see this.'} />
            </Panel>
            <Panel>
              <PanelHeader title="What the links say" description="Anchor text of live links" />
              <Bars rows={ANCHORS.map((kind) => ({ label: kind.label, value: profile.anchorKinds[kind.id] ?? 0, tone: kind.id === 'keyword' ? 'bg-amber-400' : 'bg-primary' }))} />
            </Panel>
            <Panel>
              <PanelHeader info="Your pages with the most links pointing at them: usually the best ones to link onward from." title="Most linked pages" description="Your pages with the most links" />
              {profile.topPages.length ? (
                <ul className="divide-y text-[13px]">
                  {profile.topPages.map((page) => (
                    <li key={page.url} className="flex items-center justify-between gap-3 px-4 py-1.5">
                      <a href={page.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline">
                        {page.url.replace(/^https?:\/\//, '')}
                      </a>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{page.links}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-3 text-xs text-muted-foreground">Shown once links are checked.</p>
              )}
            </Panel>
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-1.5" role="tablist">
        {[
          ['backlinks', `Backlinks (${data.total})`],
          ['opportunities', `Opportunities (${data.cited.rows.filter((row) => !row.linksHere).length})`],
          ['listings', `Listings (${data.listings.rows.length})`],
          ['outreach', 'Outreach'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn('rounded-md px-2.5 py-1 text-[13px]', tab === id ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'backlinks' && (
        <Panel>
          <PanelHeader
            info="Every linking page found (Bing Webmaster Tools, a Search Console export, the link tracker, news), each opened by the crawler to confirm."
            title="Pages that link to you"
            description="Strongest live links first. Each is opened by our crawler: a link added by JavaScript is not seen."
            actions={
              <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
                <a href={api.backlinksCsvUrl(siteId)}>
                  <Download className="size-3.5" /> CSV
                </a>
              </Button>
            }
          />
          <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
            {FILTERS.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  setFilter(name);
                  setShown(PAGE);
                }}
                className={cn('rounded-full border px-2.5 py-0.5 text-xs', filter === name ? 'border-primary bg-primary/5 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}
              >
                {name === 'all' ? 'All' : STATUS[name].label} · {counts[name]}
              </button>
            ))}
          </div>
          {rows.length ? (
            <>
              <DataTable>
                <thead>
                  <tr>
                    <Th>Linking page</Th>
                    <Th numeric>Strength</Th>
                    <Th>Status</Th>
                    <Th>Link</Th>
                    <Th>Anchor text</Th>
                    <Th info="Where the link was reported: Bing, a Search Console export, the link tracker or news.">Found by</Th>
                    <Th info="When the crawler last opened the page to confirm the link is still there.">Checked</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((row) => (
                    <tr key={row.id}>
                      <Td className="max-w-[18rem]">
                        <div className="truncate font-medium">{row.sourceDomain}</div>
                        <a href={row.sourceUrl} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground hover:underline">
                          <span className="truncate">{row.sourceUrl.replace(/^https?:\/\/[^/]+/, '') || '/'}</span>
                          <ExternalLink className="size-3 shrink-0" />
                        </a>
                      </Td>
                      <Td numeric>{row.pageRank == null ? '—' : row.pageRank}</Td>
                      <Td>
                        <StateDot tone={STATUS[row.status]?.tone}>{STATUS[row.status]?.label ?? row.status}</StateDot>
                        {row.status === 'lost' && row.lostAt && <div className="text-xs text-muted-foreground">{timeAgo(row.lostAt)}</div>}
                      </Td>
                      <Td className="whitespace-nowrap">{KIND[row.linkType] ?? row.linkType}</Td>
                      <Td className="max-w-[14rem] truncate text-muted-foreground">{row.anchor || '—'}</Td>
                      <Td className="whitespace-nowrap text-muted-foreground">{ORIGIN[row.origin] ?? row.origin}</Td>
                      <Td className="whitespace-nowrap text-muted-foreground">{row.checkedAt ? timeAgo(row.checkedAt) : 'not yet'}</Td>
                      <Td>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs"
                          needs="write"
                          disabled={Boolean(busy)}
                          onClick={() => run(`check:${row.id}`, () => api.checkBacklinks(siteId, [row.id]), (result) => (result.checked.live ? 'The link is there' : result.checked.lost ? 'The link is gone' : 'Checked'))}
                        >
                          {busy === `check:${row.id}` ? <Loader2 className="size-3.5 animate-spin" /> : 'Check'}
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {rows.length > shown && (
                <div className="border-t px-4 py-2">
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setShown((value) => value + PAGE)}>
                    Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{data.total ? 'None in this filter.' : 'No backlinks yet.'}</p>
          )}
        </Panel>
      )}

      {tab === 'opportunities' && <Opportunities siteId={siteId} data={data} busy={busy} run={run} />}

      {tab === 'listings' && <Listings siteId={siteId} data={data} busy={busy} run={run} />}

      {tab === 'outreach' && (
        <Panel>
          <PanelHeader info="Sites to ask for a link, who to write to, and when to follow up." title="Outreach" description="The link tracker holds every site to ask for a link, with its contact and follow-up date" />
          <div className="grid gap-4 px-4 py-3 text-[13px] sm:grid-cols-3">
            <OutreachFact label="In the link tracker" value={data.outreach.tracked} />
            <OutreachFact label="Unlinked mentions to ask about" value={data.outreach.unlinkedMentions} tone={data.outreach.unlinkedMentions ? 'text-amber-600 dark:text-amber-400' : undefined} />
            <OutreachFact label="Follow-ups due" value={data.outreach.followUpsDue} tone={data.outreach.followUpsDue ? 'text-red-600 dark:text-red-400' : undefined} />
          </div>
          <div className="flex flex-wrap gap-2 border-t px-4 py-3">
            <Button size="sm" variant="outline" needs="write" onClick={mentions} disabled={Boolean(busy)}>
              {busy === 'mentions' ? <Loader2 className="size-3.5 animate-spin" /> : <Newspaper className="size-3.5" />} Find news mentions
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to={`/marketing/${siteId}/links`}>Open the link tracker</Link>
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link to={`/marketing/${siteId}/tools`}>Backlink Planner and Directory Kit</Link>
            </Button>
          </div>
        </Panel>
      )}
    </div>
  );
}

function Opportunities({ siteId, data, busy, run }) {
  const [chosen, setChosen] = useState([]);
  const rows = data.cited.rows;
  const open = rows.filter((row) => !row.linksHere && !row.tracked);
  const toggle = (domain) => setChosen((current) => (current.includes(domain) ? current.filter((entry) => entry !== domain) : [...current, domain]));
  if (!data.cited.sweeps) {
    return (
      <Panel>
        <PanelHeader title="Sites AI answers trust" />
        <p className="px-4 py-4 text-[13px] text-muted-foreground">
          Run an <Link to={`/visibility/${siteId}`} className="underline">AI visibility</Link> sweep first. The sites ChatGPT and Perplexity cite for your questions are the best places to be mentioned.
        </p>
      </Panel>
    );
  }
  return (
    <Panel>
      <PanelHeader
        title="Sites AI answers trust"
        description={`Cited for your questions in the last ${data.cited.sweeps} AI visibility sweep(s). A mention there helps Google and AI answers at once.`}
        actions={
          <Button
            size="sm"
            needs="write"
            disabled={!chosen.length || Boolean(busy)}
            onClick={() => run('track', () => api.trackCitedSources(siteId, chosen), (result) => {
              setChosen([]);
              return `${result.added.added} added to the link tracker${result.added.skipped ? ` (${result.added.skipped} already there)` : ''}`;
            })}
          >
            {busy === 'track' ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Track {chosen.length || ''}
          </Button>
        }
      />
      {rows.length ? (
        <DataTable>
          <thead>
            <tr>
              <Th className="w-8" />
              <Th>Site</Th>
              <Th numeric>Cited</Th>
              <Th numeric>Strength</Th>
              <Th>For questions like</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.domain}>
                <Td>
                  {!row.linksHere && !row.tracked && (
                    <input type="checkbox" aria-label={`Track ${row.domain}`} checked={chosen.includes(row.domain)} onChange={() => toggle(row.domain)} className="size-3.5 accent-primary" />
                  )}
                </Td>
                <Td className="whitespace-nowrap font-medium">
                  {row.domain}
                  {row.kind === 'competitor' && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">competitor</span>}
                </Td>
                <Td numeric>{row.cited}</Td>
                <Td numeric>{row.pageRank == null ? '—' : row.pageRank}</Td>
                <Td className="max-w-[22rem] truncate text-muted-foreground">{row.queries.join(' · ')}</Td>
                <Td className="whitespace-nowrap">
                  {row.linksHere ? <StateDot tone="success">Links to you</StateDot> : row.tracked ? <StateDot tone="info">In the tracker</StateDot> : <StateDot tone="warning">Not yet</StateDot>}
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <p className="px-4 py-4 text-[13px] text-muted-foreground">No cited sites in the recent sweeps.</p>
      )}
      {open.length > 0 && <p className="border-t px-4 py-2 text-xs text-muted-foreground">Competitors are listed for context; ask the reference sites (news, guides, directories) first.</p>}
    </Panel>
  );
}

/** One fact on a listing: matches, differs, or cannot be compared (the brand has no value for it). */
function NapCell({ value, wanted }) {
  if (!wanted) return <span className="text-muted-foreground">—</span>;
  if (value == null) return <span className="text-muted-foreground">not checked</span>;
  if (value === true || value === 'match') return <StateDot tone="success">Same</StateDot>;
  if (value === 'partial') return <StateDot tone="warning">Partly</StateDot>;
  return <StateDot tone="danger">Different</StateDot>;
}

/**
 * Directory listings (local SEO): each should show the business exactly as Brand → Facts does. Listings come from
 * the link tracker (type Directory); one with its page address can be checked.
 */
function Listings({ siteId, data, busy, run }) {
  const { nap, rows } = data.listings;
  const withPage = rows.filter((row) => row.url);
  return (
    <Panel>
      <PanelHeader
        info="Your business listings, checked for the same name, address and phone as Brand → Facts. Mismatches confuse Google and AI."
        title="Directory listings"
        description="Google trusts a business more when its name, address and phone are the same everywhere"
        actions={
          <Button
            size="sm"
            needs="write"
            disabled={!withPage.length || Boolean(busy)}
            title={withPage.length ? 'Open each listing page and compare' : 'Add the listing page address in the link tracker first'}
            onClick={() => run('listings', () => api.checkListings(siteId), (result) => `${result.listings.checked} checked · ${result.listings.consistent} the same · ${result.listings.different} different`)}
          >
            {busy === 'listings' ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Check listings
          </Button>
        }
      />
      <div className="space-y-1 border-b px-4 py-2 text-xs">
        <div className="text-muted-foreground">Compared with Brand → Facts:</div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span><span className="text-muted-foreground">Name:</span> {nap.name ?? '—'}</span>
          <span><span className="text-muted-foreground">Address:</span> {nap.address ?? <span className="text-amber-700 dark:text-amber-400">not in Facts</span>}</span>
          <span><span className="text-muted-foreground">Phone:</span> {nap.phone ?? <span className="text-amber-700 dark:text-amber-400">not in Facts</span>}</span>
        </div>
        {(!nap.address || !nap.phone) && (
          <p className="text-amber-700 dark:text-amber-400">
            Add the address and phone in{' '}
            <Link to={`/marketing/${siteId}/brand`} className="underline">
              Brand → Facts
            </Link>{' '}
            (the registered address, exactly as on your Google Business Profile), or they cannot be compared.
          </p>
        )}
      </div>
      {rows.length ? (
        <DataTable>
          <thead>
            <tr>
              <Th>Directory</Th>
              <Th>Link</Th>
              <Th>Name</Th>
              <Th>Address</Th>
              <Th>Phone</Th>
              <Th info="When the crawler last opened the page to confirm the link is still there.">Checked</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <Td className="max-w-[16rem]">
                  <div className="truncate font-medium">{row.siteName}</div>
                  {row.url ? (
                    <a href={row.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground hover:underline">
                      <span className="truncate">{row.url.replace(/^https?:\/\//, '')}</span>
                      <ExternalLink className="size-3 shrink-0" />
                    </a>
                  ) : (
                    <div className="text-xs text-muted-foreground">{row.status === 'todo' ? 'Not listed yet' : 'No page address yet'}</div>
                  )}
                </Td>
                <Td className="whitespace-nowrap">{row.url ? KIND[row.linkType] ?? row.linkType : '—'}</Td>
                <Td className="whitespace-nowrap"><NapCell value={row.nap?.name ?? null} wanted={Boolean(nap.name) && Boolean(row.url)} /></Td>
                <Td className="whitespace-nowrap"><NapCell value={row.nap?.address ?? null} wanted={Boolean(nap.address) && Boolean(row.url)} /></Td>
                <Td className="whitespace-nowrap"><NapCell value={row.nap?.phone ?? null} wanted={Boolean(nap.phone) && Boolean(row.url)} /></Td>
                <Td className="whitespace-nowrap text-muted-foreground">{row.checkedAt ? timeAgo(row.checkedAt) : 'not yet'}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <p className="px-4 py-4 text-[13px] text-muted-foreground">
          No directories in the link tracker yet. Run the{' '}
          <Link to={`/marketing/${siteId}/tools`} className="underline">
            Directory Kit
          </Link>{' '}
          and add its directories to the tracker; once a listing is up, paste its page address there.
        </p>
      )}
    </Panel>
  );
}

function OutreachFact({ label, value, tone }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 text-xl font-semibold tabular-nums', tone)}>{formatNumber(value)}</div>
    </div>
  );
}

function Bars({ rows, empty = 'Nothing yet.' }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.some((row) => row.value)) return <p className="px-4 py-3 text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2 px-4 py-3 text-[13px]">
      {rows.map((row) => (
        <li key={row.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
          <span className="truncate">{row.label}</span>
          <span className="tabular-nums text-muted-foreground">{row.value}</span>
          <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <span className={cn('block h-full rounded-full', row.tone)} style={{ width: `${(row.value / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
