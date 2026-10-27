import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, Loader2, Play, Plus, Radar, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { QuestionManager } from '@/components/visibility/QuestionManager';
import { DataTable, Delta, Metric, MetricRow, Panel, PanelHeader, PageTitle, Td, Th, Toolbar, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * AI visibility: the questions customers ask answer engines, and whether the answer cites us.
 *
 * "Cited" means the answer text points at our page; "read" means the engine retrieved it and then cited
 * someone else. Read-but-not-cited is the near miss: the page exists and lost on content.
 */

const LAST_SITE_KEY = 'rankscope.visibility.site';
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

const usd = (value) => (value == null ? '—' : `$${value < 1 ? value.toFixed(3) : value.toFixed(2)}`);

export function VisibilityPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/visibility/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="AI visibility" />
        <EmptyState
          icon={Radar}
          title="No sites yet"
          description="Add a site first, then track the questions its customers ask answer engines."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading AI visibility…" className="min-h-96" />;
  return <SiteVisibility key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteVisibility({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((s) => s.id === siteId);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.visibility(siteId));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  // Poll while a sweep runs; each question takes a few seconds
  const running = data?.running;
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [running, load]);

  const sweep = async () => {
    setStarting(true);
    try {
      await api.runVisibilitySweep(siteId);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStarting(false);
    }
  };

  const questionCount = data?.queries.length ?? 0;
  const title = (
    <PageTitle
      title="AI visibility"
      description={
        data
          ? `${site?.name ?? ''} · ${questionCount} question${questionCount === 1 ? '' : 's'} asked to ${data.engine}${
              data.schedule && data.schedule !== 'off' ? ` ${data.schedule}` : ''
            }`
          : site?.name
      }
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/visibility/${id}`)}>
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
          <Button size="sm" variant="outline" className="h-8" needs="write" onClick={() => setAdding((value) => !value)}>
            <Plus className="size-3.5" /> Questions
          </Button>
          <Button size="sm" className="h-8" needs="approve" onClick={sweep} disabled={!data?.configured || !questionCount || starting || Boolean(running)}>
            {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
            {running ? `Asking ${running.done}/${running.total}…` : `Run sweep · ~${usd(data?.estimate.usd)}`}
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
          <AlertTriangle />
          <AlertTitle>Could not load AI visibility</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {title}
        <Loading label="Loading AI visibility…" className="min-h-72" />
      </>
    );
  }

  return (
    <>
      {title}
      {!data.configured && (
        <Alert className="mb-5">
          <AlertTriangle />
          <AlertDescription>
            Add a Perplexity API key in <Link to="/settings?section=ai" className="text-primary hover:underline">Settings → AI</Link> to measure AI visibility.
          </AlertDescription>
        </Alert>
      )}
      {adding && (
        <QuestionManager
          siteId={siteId}
          categories={site?.categories ?? []}
          onAdded={load}
          onClose={() => setAdding(false)}
        />
      )}

      {questionCount === 0 && !adding ? (
        <EmptyState
          icon={Radar}
          title="No questions tracked yet"
          description="Track the questions customers ask ChatGPT and Perplexity. Each sweep asks all of them and records whether the answer cites this site, and who it cites instead."
          action={
            <Button size="sm" needs="write" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" /> Add questions
            </Button>
          }
        />
      ) : (
        <>
          {data.latest ? <Summary data={data} /> : <NoSweepYet data={data} />}
          <Questions data={data} siteId={siteId} onChange={load} />
        </>
      )}
    </>
  );
}

function NoSweepYet({ data }) {
  return (
    <Alert className="mb-5">
      <Radar />
      <AlertTitle>No sweep yet</AlertTitle>
      <AlertDescription>
        Run a sweep to ask all {data.estimate.questions} questions (about {usd(data.estimate.usd)}). Results appear as each answer
        comes back.
      </AlertDescription>
    </Alert>
  );
}

function Summary({ data }) {
  const { latest, sweeps } = data;
  const { sweep } = latest;
  const finished = sweeps.filter((s) => s.finishedAt);
  const previous = finished.at(-2);
  const nearMisses = latest.nearMisses.length;

  return (
    <>
      <MetricRow className="mb-5">
        <Metric
          label="Cited in"
          value={`${sweep.cited} / ${sweep.succeeded}`}
          tone={sweep.cited ? 'text-emerald-600 dark:text-emerald-400' : undefined}
          hint={
            previous ? (
              <span>
                <Delta value={sweep.cited - previous.cited} /> vs previous sweep
              </span>
            ) : (
              'answers that link to this site'
            )
          }
        />
        <Metric label="Read, not cited" value={nearMisses} hint="Engine found the page, cited others" />
        <Metric label="Named in answer" value={sweep.mentioned} hint="Brand mentioned in the text" />
        <Metric label="Last sweep" value={timeAgo(sweep.finishedAt)} hint={`${sweep.succeeded} answers · ${usd(sweep.costUsd)}`} />
      </MetricRow>

      {(latest.lost.length > 0 || latest.gained.length > 0) && (
        <Alert className="mb-5" variant={latest.lost.length ? 'destructive' : 'default'}>
          <AlertTriangle />
          <AlertTitle>Changes since the previous sweep</AlertTitle>
          <AlertDescription>
            {latest.lost.length > 0 && <p>No longer cited for: {latest.lost.join('; ')}</p>}
            {latest.gained.length > 0 && <p>Newly cited for: {latest.gained.join('; ')}</p>}
          </AlertDescription>
        </Alert>
      )}

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ShareOfVoice sov={latest.shareOfVoice} />
        <div className="min-w-0 space-y-4">
          <Categories rows={latest.categories} />
          <SweepTrend sweeps={finished} />
        </div>
      </div>
    </>
  );
}

function ShareOfVoice({ sov }) {
  const max = Math.max(1, ...sov.rows.map((row) => row.cited));
  return (
    <Panel>
      <PanelHeader title="Share of voice" description={`Who the answers cite, across ${sov.queries} questions`} />
      <DataTable>
        <thead>
          <tr>
            <Th numeric className="w-10">#</Th>
            <Th>Domain</Th>
            <Th>Cited in</Th>
            <Th numeric className="hidden sm:table-cell">Read in</Th>
            <Th numeric className="hidden sm:table-cell">Best spot</Th>
          </tr>
        </thead>
        <tbody>
          {sov.rows.map((row) => (
            <tr key={row.domain} className={cn(row.ours && 'bg-primary/5 font-medium')}>
              <Td numeric className="text-muted-foreground">
                {row.cited || row.retrieved ? row.rank : '—'}
              </Td>
              <Td className="max-w-[12rem] truncate">
                {row.domain}
                {row.ours && <span className="ml-1.5 text-xs text-primary">you</span>}
              </Td>
              <Td className="w-[40%]">
                <span className="flex items-center gap-2">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <span className={cn('block h-full rounded-full', row.ours ? 'bg-primary' : 'bg-chart-2')} style={{ width: `${(row.cited / max) * 100}%` }} />
                  </span>
                  <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
                    {row.cited} · {Math.round(row.share * 100)}%
                  </span>
                </span>
              </Td>
              <Td numeric className="hidden text-muted-foreground sm:table-cell">
                {row.retrieved}
              </Td>
              <Td numeric className="hidden text-muted-foreground sm:table-cell">
                {row.bestCitedRank ? `#${row.bestCitedRank}` : '—'}
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Panel>
  );
}

function Categories({ rows }) {
  if (!rows.length) return null;
  return (
    <Panel>
      <PanelHeader info="Share of voice split by the site’s categories, to see where you are strong and where competitors win." title="By category" description="Cited / asked, latest sweep" />
      <dl className="divide-y text-[13px]">
        {rows.map((row) => (
          <div key={row.category} className="flex items-center justify-between gap-3 px-4 py-2">
            <dt>{row.category}</dt>
            <dd className="tabular-nums text-muted-foreground">
              <span className={cn('font-medium', row.cited ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground')}>{row.cited}</span> / {row.total}
              {row.retrieved > row.cited && <span className="ml-2 text-xs">({row.retrieved - row.cited} read)</span>}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

/** Cited answers per sweep. Bars on a fixed scale of questions asked, so a flat record looks flat. */
function SweepTrend({ sweeps }) {
  const recent = sweeps.slice(-12);
  return (
    <Panel>
      <PanelHeader info="How often you were cited in each sweep. The trend matters more than any one sweep." title="Over time" description={recent.length > 1 ? `${recent.length} sweeps` : 'Run more sweeps to see a trend'} />
      <div className="flex h-24 items-end gap-1.5 px-4 pb-3 pt-2">
        {recent.map((sweep) => {
          const share = sweep.succeeded ? sweep.cited / sweep.succeeded : 0;
          return (
            <div key={sweep.id} className="flex h-full flex-1 flex-col justify-end" title={`${new Date(sweep.startedAt).toLocaleDateString()}: cited in ${sweep.cited} of ${sweep.succeeded}`}>
              <div className="rounded-sm bg-muted" style={{ height: '100%' }}>
                <div className="h-full origin-bottom rounded-sm bg-primary" style={{ transform: `scaleY(${Math.max(share, 0.02)})` }} />
              </div>
              <span className="mt-1 text-center text-[10px] tabular-nums text-muted-foreground">{sweep.cited}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

const RESULT = {
  cited: { label: (q) => `Cited #${q.latest.citedRank}`, tone: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-500' },
  read: { label: (q) => `Read #${q.latest.retrievedRank}`, tone: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  absent: { label: () => 'Not cited', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/30' },
  error: { label: () => 'Failed', tone: 'text-red-600 dark:text-red-400', dot: 'bg-red-500' },
};
const resultOf = (check) => (!check ? null : check.status === 'error' ? 'error' : check.cited ? 'cited' : check.retrieved ? 'read' : 'absent');

function Questions({ data, siteId, onChange }) {
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null);
  const removeBlocked = useBlockedReason('write');

  const categories = useMemo(() => [...new Set(data.queries.map((q) => q.category).filter(Boolean))], [data.queries]);
  const needle = search.trim().toLowerCase();
  const rows = data.queries.filter(
    (q) => (category === 'all' || q.category === category) && (!needle || q.query.toLowerCase().includes(needle)),
  );

  const remove = async (question) => {
    if (!(await confirmAction({ title: `Stop tracking "${question.query}"?`, description: 'Its past results are kept.', confirmLabel: 'Stop tracking' }))) return;
    try {
      await api.removeVisibilityQuestion(siteId, question.id);
      onChange();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div>
      <Toolbar search={search} onSearch={setSearch} placeholder="Filter questions…">
        {categories.length > 1 && (
          <Tabs value={category} onValueChange={setCategory}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
              {categories.map((name) => (
                <TabsTrigger key={name} value={name} className="text-xs">
                  {name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
      </Toolbar>
      <Panel>
        <DataTable>
          <thead>
            <tr>
              <Th>Question</Th>
              <Th info="Cited, read but not cited, named without a link, or absent, for this question in the last sweep.">Result</Th>
              <Th className="hidden md:table-cell" info="This question’s result in earlier sweeps, oldest first.">History</Th>
              <Th className="hidden lg:table-cell">Cited instead</Th>
              <Th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => {
              const kind = resultOf(q.latest);
              const expanded = open === q.id;
              return (
                <Fragment key={q.id}>
                  <tr className="group cursor-pointer transition-colors hover:bg-muted/40" onClick={() => q.latest && setOpen(expanded ? null : q.id)} aria-expanded={expanded}>
                    <Td className="max-w-[14rem] sm:max-w-[26rem]">
                      <span className="flex items-start gap-1.5 sm:items-center">
                        {q.latest ? (
                          expanded ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <span className="size-3.5 shrink-0" />
                        )}
                        {/* Wraps on phones: a question cut to twenty characters cannot be read at all */}
                        <span className="sm:truncate">{q.query}</span>
                      </span>
                      <span className="mt-0.5 block truncate pl-5 text-xs text-muted-foreground">
                        {[q.category, q.source === 'gsc' ? 'from Search Console' : q.source === 'ai' ? 'suggested' : null].filter(Boolean).join(' · ')}
                        {q.latest?.topCited?.length > 0 && <span className="lg:hidden"> · cited: {q.latest.topCited.join(', ')}</span>}
                      </span>
                    </Td>
                    <Td className={cn('whitespace-nowrap', kind && RESULT[kind].tone)}>{kind ? RESULT[kind].label(q) : <span className="text-muted-foreground">Not asked yet</span>}</Td>
                    <Td className="hidden md:table-cell">
                      <span className="flex gap-1">
                        {q.history.map((h) => (
                          <span key={h.sweepId} className={cn('size-2 rounded-full', RESULT[resultOf(h)].dot)} title={RESULT[resultOf(h)].label({ latest: h })} />
                        ))}
                      </span>
                    </Td>
                    <Td className="hidden max-w-[18rem] truncate text-muted-foreground lg:table-cell">{q.latest?.topCited?.join(', ') || '—'}</Td>
                    <Td>
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground opacity-60 hover:bg-muted hover:text-red-600 group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={Boolean(removeBlocked)}
                        title={removeBlocked ?? undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          remove(q);
                        }}
                        aria-label={`Stop tracking ${q.query}`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </Td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={5} className="border-b bg-muted/20 px-3 py-3">
                        <div className="w-0 min-w-full">
                          <AnswerDetail siteId={siteId} checkId={q.latest.id} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
        {rows.length === 0 && <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No questions match.</div>}
      </Panel>
    </div>
  );
}

/** Answer text with its [n] markers kept, next to the numbered sources, so every claim can be traced. */
function AnswerDetail({ siteId, checkId }) {
  const [check, setCheck] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.visibilityCheck(siteId, checkId).then(setCheck).catch((err) => setError(err.message));
  }, [siteId, checkId]);

  if (error) return <p className="text-xs text-red-600">{error}</p>;
  if (!check) return <Loading label="Loading the answer…" inset className="min-h-40" />;
  if (check.status === 'error') return <p className="text-xs text-red-600">This question failed: {check.error}</p>;

  const cited = new Set([...String(check.answer).matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1])));
  const ours = new Set(check.ourUrls);

  return (
    <div className="grid gap-4 text-[13px] lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0">
        <div className="mb-1 text-xs font-medium text-muted-foreground">
          Answer, {timeAgo(check.createdAt)}
          {check.costUsd != null && ` · ${usd(check.costUsd)}`}
        </div>
        <div className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-md border bg-card px-3 py-2 leading-relaxed">
          {check.answer.replace(/\*\*/g, '')}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-1 text-xs font-medium text-muted-foreground">
          Sources: {formatNumber(check.sources.length)} read, {cited.size} cited
        </div>
        <ol className="max-h-80 divide-y overflow-y-auto rounded-md border bg-card">
          {check.sources.map((source, i) => (
            <li key={source.url} className={cn('flex items-center gap-2 px-3 py-1.5', !cited.has(i + 1) && 'text-muted-foreground', ours.has(source.url) && 'bg-primary/10')}>
              <span className="w-5 shrink-0 text-right text-xs tabular-nums">{i + 1}</span>
              <a href={source.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline" title={source.title ?? source.url}>
                {source.url.replace(/^https?:\/\/(www\.)?/, '')}
              </a>
              {cited.has(i + 1) && <span className="shrink-0 text-[10px] uppercase tracking-wide text-emerald-600 dark:text-emerald-400">cited</span>}
              <ExternalLink className="size-3 shrink-0 opacity-50" />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
