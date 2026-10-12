import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Check, Loader2, Trash2, Workflow, X } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FixList } from '@/components/pipeline/FixList';
import { FocusBar } from '@/components/pipeline/FocusBar';
import { LiveStatus } from '@/components/pipeline/LiveStatus';
import { NextUpCard } from '@/components/pipeline/NextUpCard';
import { PublishedList } from '@/components/pipeline/PublishedList';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, PageTitle, ScoreCell, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { confirmAction } from '@/components/confirm';

/**
 * The content pipeline: the agent picks a gap, writes against it, scores what it wrote, and leaves it
 * in a review queue.
 *
 * Nothing on this screen publishes. Insurance is YMYL content, so approval is a human step and
 * "approved" means "cleared to publish", not "live".
 */

const LAST_SITE_KEY = 'rankscope.pipeline.site';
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

const STATUS_TONE = { draft: 'info', approved: 'success', rejected: 'neutral', published: 'success' };

/** What the gap was, and what was written to fill it. The raw enum names collide and explain nothing. */
const KIND_LABEL = { page: 'Missing page', topic: 'Missing topic', query: 'Lost question' };
const FORMAT_LABEL = { page: 'site page', blog: 'blog article', linkedin: 'LinkedIn post', youtube: 'video script' };

export function PipelinePage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/pipeline/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Content pipeline" />
        <EmptyState
          icon={Workflow}
          title="No sites yet"
          description="Add a site, find its competitors, and the agent can start drafting against the gaps."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SitePipeline key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SitePipeline({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((s) => s.id === siteId);
  const [data, setData] = useState(null);
  const [fixes, setFixes] = useState(null);
  const [focus, setFocus] = useState(null);
  const [published, setPublished] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [tab, setTab] = useState('next');

  const load = useCallback(async () => {
    try {
      const [report, fixReport, focusReport, publishReport] = await Promise.all([
        api.pipeline(siteId),
        api.pipelineFixes(siteId),
        api.siteFocus(siteId),
        // Optional: the queue still renders if the live-check view cannot load
        api.publishedList(siteId).catch(() => null),
      ]);
      setData(report);
      setPublished(publishReport);
      setFixes(fixReport);
      setFocus(focusReport);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  const write = async (queueIndex) => {
    setBusy('write');
    try {
      const draft = await api.createDraft(siteId, queueIndex == null ? {} : { queueIndex });
      await load();
      setTab('queue');
      toast.success(
        `Drafted "${draft.title}" · SEO ${draft.scores?.seo?.score ?? '—'} AEO ${draft.scores?.aeo?.score ?? '—'} GEO ${draft.scores?.geo?.score ?? '—'}`,
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  /** Changing the focus re-ranks the queue, so the whole report is reloaded rather than patched. */
  const changeFocus = async (category) => {
    setBusy('focus');
    try {
      await api.setSiteFocus(siteId, category);
      await load();
      toast.success(category ? `Competing in ${category} first` : 'Focus widened to every category');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const review = async (draft, status) => {
    setBusy(`review:${draft.id}`);
    try {
      await api.reviewDraft(siteId, draft.id, { status });
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  /** Fetches the real page(s) now. The server stores the verdict, so a reload shows it too. */
  const checkLive = async (publication) => {
    setBusy(publication ? `check:${publication.id}` : 'check:all');
    try {
      if (publication) {
        const check = await api.checkPublication(siteId, publication.id);
        toast[check.status === 'live' || check.status === 'removed' ? 'success' : 'warning'](check.detail);
      } else {
        const checks = await api.checkPublications(siteId);
        const live = checks.filter((check) => check.status === 'live').length;
        toast.success(`Checked ${checks.length}: ${live} live on the website`);
      }
      setPublished(await api.publishedList(siteId));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (draft) => {
    if (!(await confirmAction({ title: `Delete the draft "${draft.title ?? 'untitled'}"?`, description: 'The draft and its reviews are removed. This cannot be undone.' }))) return;
    setBusy(`del:${draft.id}`);
    try {
      await api.deleteDraft(siteId, draft.id);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const title = (
    <PageTitle
      title="Content pipeline"
      description={
        data
          ? `${site?.name ?? ''} · ${data.counts.draft} in review, ${data.counts.approved} approved`
          : site?.name
      }
      actions={
        sites.length > 1 && (
          <Select value={siteId} onValueChange={(id) => navigate(`/pipeline/${id}`)}>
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
        )
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load the pipeline</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {title}
        <Skeleton className="h-96 rounded-lg" />
      </>
    );
  }

  return (
    <>
      {title}

      {!data.configured && (
        <Alert>
          <AlertTriangle className="size-4" />
          <AlertTitle>No AI provider configured</AlertTitle>
          <AlertDescription>
            The agent can choose what to write, but not write it. Add an API key for the AI provider in{' '}
            <Link to="/settings?section=ai" className="text-primary hover:underline">Settings → AI</Link>.
          </AlertDescription>
        </Alert>
      )}

      <MetricRow>
        <Metric info="Drafts written and scored, waiting for a person." label="In review" value={data.counts.draft} hint="waiting for a person" />
        <Metric label="Approved" value={data.counts.approved} hint="cleared to publish, not live" />
        <Metric info="Content gaps still open in the competitor queue, which the agent can write next." label="Gaps left" value={data.nextUp.queueSize - data.nextUp.alreadyDrafted} hint={`${data.nextUp.queueSize} in the queue`} />
        <Metric info="AI spend on drafts this month, from the spend ledger." label="Spent" value={usd(data.costUsd)} hint="every draft is a paid model call" />
      </MetricRow>

      <FocusBar
        focus={data.nextUp.focus}
        categories={focus?.categories ?? []}
        busy={busy === 'focus'}
        onChange={changeFocus}
      />

      <p className="text-xs text-muted-foreground">
        Drafts are scored by the same rules a live page gets, minus what a draft cannot control (HTTPS, redirects,
        canonicals, images, links). Nothing here publishes: approval means cleared to publish.
      </p>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="next" className="text-[13px]">
            Next up
          </TabsTrigger>
          <TabsTrigger value="queue" className="text-[13px]">
            Review queue
          </TabsTrigger>
          <TabsTrigger value="published" className="text-[13px]">
            Published{published?.publications?.length ? ` (${published.publications.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="fixes" className="text-[13px]">
            Technical fixes
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'next' && <NextUpCard nextUp={data.nextUp} busy={busy === 'write'} onWrite={write} />}
      {tab === 'queue' && (
        <DraftQueue
          drafts={data.drafts}
          siteId={siteId}
          busy={busy}
          onReview={review}
          onRemove={remove}
          liveByDraft={liveByDraft(published)}
        />
      )}
      {tab === 'published' && (
        <PublishedList
          data={published}
          siteId={siteId}
          busy={busy}
          onCheckAll={() => checkLive(null)}
          onCheck={(publication) => checkLive(publication)}
        />
      )}
      {tab === 'fixes' && <FixList data={fixes} />}
    </>
  );
}

/** The live publication behind each published draft, so the queue can say whether it is on the website. */
function liveByDraft(published) {
  const map = new Map();
  for (const row of published?.publications ?? []) {
    if (row.draftId && row.status === 'live') map.set(row.draftId, row);
  }
  return map;
}

function DraftQueue({ drafts, siteId, busy, onReview, onRemove, liveByDraft = new Map() }) {
  if (!drafts.length) {
    return (
      <Panel>
        <div className="p-8">
          <EmptyState
            icon={Workflow}
            title="Nothing drafted yet"
            description="Use “Next up” to have the agent write against the highest-value gap."
          />
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader info="Drafts the agent wrote, scored with the same rules as a crawled page. Open one to review, edit and approve it." title="Review queue" description="Every draft is scored before it reaches this list" />
      <DataTable>
        <thead>
          <tr>
            {/* Without floors these collapse to one word per line on a phone; the table scrolls
                inside its own container, so giving them room costs nothing */}
            <Th className="min-w-[240px]">Draft</Th>
            <Th className="min-w-[110px]" info="A new page, a topic added to an existing page, or a rewrite.">Kind</Th>
            <Th numeric>SEO</Th>
            <Th numeric>AEO</Th>
            <Th numeric>GEO</Th>
            <Th>Status</Th>
            <Th className="w-28" />
          </tr>
        </thead>
        <tbody>
          {drafts.map((draft) => (
            <tr key={draft.id} className="transition-colors hover:bg-muted/40">
              <Td className="align-top">
                <div className="w-0 min-w-full">
                  <Link to={`/pipeline/${siteId}/drafts/${draft.id}`} className="font-medium hover:underline">
                    {draft.title}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {(draft.brief?.rationale ?? []).join(' · ') || timeAgo(draft.createdAt)}
                  </div>
                </div>
              </Td>
              <Td className="align-top">
                {/* "page / page" told a reader nothing: both halves were internal enum names that
                    happen to collide. Say what the gap was and what was written for it instead. */}
                <span className="whitespace-nowrap text-[11px] uppercase tracking-wide text-muted-foreground">
                  {KIND_LABEL[draft.kind] ?? draft.kind}
                </span>
                <div className="whitespace-nowrap text-[11px] text-muted-foreground/70">
                  {FORMAT_LABEL[draft.format] ?? draft.format}
                </div>
              </Td>
              <Td numeric className="align-top">
                <ScoreCell score={draft.scores?.seo?.score} />
              </Td>
              <Td numeric className="align-top">
                <ScoreCell score={draft.scores?.aeo?.score} />
              </Td>
              <Td numeric className="align-top">
                <ScoreCell score={draft.scores?.geo?.score} />
              </Td>
              <Td className="align-top">
                <StateDot tone={STATUS_TONE[draft.status]}>
                  <span className="text-xs">{draft.status}</span>
                </StateDot>
                {draft.status === 'published' && liveByDraft.has(draft.id) && (
                  <LiveStatus check={liveByDraft.get(draft.id).liveCheck} className="mt-0.5 block" />
                )}
              </Td>
              <Td className="align-top">
                <div className="flex items-center justify-end gap-1">
                  {draft.status !== 'approved' && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 text-muted-foreground hover:text-emerald-600"
                      title="Approve (clears it to publish; it does not go live)"
                      needs="write"
                      disabled={busy === `review:${draft.id}`}
                      onClick={() => onReview(draft, 'approved')}
                    >
                      {busy === `review:${draft.id}` ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Check className="size-3.5" />
                      )}
                    </Button>
                  )}
                  {draft.status !== 'rejected' && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 text-muted-foreground"
                      title="Reject"
                      needs="write"
                      onClick={() => onReview(draft, 'rejected')}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground hover:text-destructive"
                    title="Delete"
                    needs="write"
                    disabled={busy === `del:${draft.id}`}
                    onClick={() => onRemove(draft)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Panel>
  );
}
