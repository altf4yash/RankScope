import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Copy, Download, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { IssueList } from '@/components/analysis/IssueList';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, PageTitle, StateDot, Td, Th } from '@/components/shell';
import { KeyValue } from '@/components/shared';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { scoreTone } from '@/components/shell';
import { cn } from '@/lib/utils';

/**
 * One draft in full: what the agent wrote, why it chose this, and how its own rules graded it.
 *
 * The brief is shown alongside the copy rather than behind a link, because reviewing a draft means
 * judging it against what it was for — an article that reads well and answers the wrong question is
 * the failure mode this whole phase is trying to avoid.
 */

const STATUS_TONE = { draft: 'info', approved: 'success', rejected: 'neutral', published: 'success' };

export function DraftDetailPage() {
  const { siteId, draftId } = useParams();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('content');

  useEffect(() => {
    let cancelled = false;
    api
      .getDraft(siteId, draftId)
      .then((data) => !cancelled && setDraft(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [siteId, draftId]);

  const review = async (status) => {
    setBusy(true);
    try {
      setDraft(await api.reviewDraft(siteId, draftId, { status }));
      toast.success(status === 'approved' ? 'Approved — cleared to publish, not live' : `Marked ${status}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.markdown ?? '');
      toast.success('Markdown copied');
    } catch {
      toast.error('Could not copy. Select the text and copy it manually.');
    }
  };

  const download = () => {
    const blob = new Blob([draft.markdown ?? ''], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${draft.content?.slug || 'draft'}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (error) {
    return (
      <>
        <PageTitle title="Draft" />
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load the draft</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!draft) return <Skeleton className="h-96 rounded-lg" />;

  const scores = draft.scores ?? {};
  const evidence = draft.brief?.evidence ?? {};

  return (
    <>
      <PageTitle
        title={draft.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StateDot tone={STATUS_TONE[draft.status]}>{draft.status}</StateDot>
            <span>·</span>
            <span>
              {draft.kind} / {draft.format} · {timeAgo(draft.createdAt)}
            </span>
            {draft.provider && (
              <>
                <span>·</span>
                <span>
                  {draft.provider}/{draft.model}
                  {draft.costUsd ? ` · $${draft.costUsd.toFixed(4)}` : ''}
                </span>
              </>
            )}
          </span>
        }
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => navigate(`/pipeline/${siteId}`)}>
              <ArrowLeft className="size-3.5" />
              Queue
            </Button>
            <Button size="sm" variant="outline" onClick={copy}>
              <Copy className="size-3.5" />
              Copy
            </Button>
            <Button size="sm" variant="outline" onClick={download}>
              <Download className="size-3.5" />
              .md
            </Button>
            {draft.status !== 'rejected' && (
              <Button size="sm" variant="outline" onClick={() => review('rejected')} disabled={busy}>
                <X className="size-3.5" />
                Reject
              </Button>
            )}
            {draft.status !== 'approved' && (
              <Button size="sm" onClick={() => review('approved')} disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Approve
              </Button>
            )}
          </>
        }
      />

      <MetricRow>
        <Metric label="SEO" value={scores.seo?.score ?? '—'} tone={scoreTone(scores.seo?.score)} hint={scores.seo?.grade} />
        <Metric label="AEO" value={scores.aeo?.score ?? '—'} tone={scoreTone(scores.aeo?.score)} hint={scores.aeo?.grade} />
        <Metric label="GEO" value={scores.geo?.score ?? '—'} tone={scoreTone(scores.geo?.score)} hint={scores.geo?.grade} />
        <Metric label="Words" value={formatNumber(scores.wordCount)} hint={`${draft.content?.slug ?? ''}`} />
      </MetricRow>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="content" className="text-[13px]">
            Content
          </TabsTrigger>
          <TabsTrigger value="brief" className="text-[13px]">
            Why this
          </TabsTrigger>
          <TabsTrigger value="scores" className="text-[13px]">
            Scoring
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'content' && (
        <Panel>
          <PanelHeader
            title="Draft"
            description={`${draft.content?.metaDescription ? 'Meta description set' : 'No meta description'} · slug /${draft.content?.slug ?? ''}`}
          />
          <pre className="w-0 min-w-full overflow-x-auto whitespace-pre-wrap break-words p-4 text-[13px] leading-relaxed">
            {draft.markdown}
          </pre>
        </Panel>
      )}

      {tab === 'brief' && <Brief draft={draft} evidence={evidence} />}

      {tab === 'scores' && (
        <div className="space-y-4">
          <Alert>
            <AlertTriangle className="size-4" />
            <AlertTitle>What is not scored</AlertTitle>
            <AlertDescription>
              A draft is graded by the same rules a crawled page is, minus {(scores.excluded ?? []).join(', ')} — HTTPS,
              redirects, canonicals, real images and real links belong to the site, not the writing.
            </AlertDescription>
          </Alert>
          {['seo', 'aeo', 'geo'].map((pillar) => (
            <Panel key={pillar}>
              <PanelHeader
                title={pillar.toUpperCase()}
                description={`${scores[pillar]?.counts?.total ?? 0} issue(s) · score ${scores[pillar]?.score ?? '—'}`}
              />
              <div className="p-4">
                {scores[pillar]?.issues?.length ? (
                  <IssueList issues={scores[pillar].issues} />
                ) : (
                  <p className="text-[13px] text-muted-foreground">No issues on this pillar.</p>
                )}
              </div>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}

function Brief({ draft, evidence }) {
  const rows = [
    ['Target query', evidence.targetQuery],
    ['Topic', evidence.topic],
    ['Page type', evidence.pageType],
    ['Our Google position', evidence.googlePosition == null ? null : `#${Number(evidence.googlePosition).toFixed(0)}`],
    ['Google impressions', evidence.googleImpressions ? formatNumber(evidence.googleImpressions) : null],
    ['Cited instead of us', evidence.citedInstead?.length ? evidence.citedInstead.join(', ') : null],
    ['Competitor coverage', evidence.coverage == null ? null : `${Math.round(evidence.coverage * 100)}%`],
    ['Already read by the engine', evidence.nearMiss ? 'yes — our page is thin, not undiscovered' : null],
    ['Must contain', evidence.mustContain],
  ].filter(([, value]) => value != null && value !== '');

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title="Why the agent chose this" description="Stored with the draft, so the choice stays auditable" />
        <div className="space-y-3 p-4">
          <ul className="space-y-1 text-[13px]">
            {(draft.brief?.rationale ?? []).map((reason) => (
              <li key={reason} className="flex gap-2">
                <span className="text-muted-foreground">·</span>
                {reason}
              </li>
            ))}
          </ul>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <KeyValue key={label} label={label} value={value} />
            ))}
          </div>
          {draft.brief?.keywords?.length > 0 && (
            <KeyValue label="Keywords" value={draft.brief.keywords.join(', ')} />
          )}
        </div>
      </Panel>

      {evidence.competitorPages?.length > 0 && (
        <Panel>
          <PanelHeader title="Competitor pages the brief pointed at" />
          <DataTable>
            <thead>
              <tr>
                <Th>URL</Th>
              </tr>
            </thead>
            <tbody>
              {evidence.competitorPages.map((url) => (
                <tr key={url}>
                  <Td>
                    <a href={url} target="_blank" rel="noreferrer noopener" className="text-xs hover:underline">
                      {url}
                    </a>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}

      {draft.content?.placeholders?.length > 0 && (
        <Panel>
          <PanelHeader
            title="Supply before publishing"
            description="The generator marked these as facts it must not invent"
          />
          <ul className={cn('space-y-1 p-4 text-[13px]')}>
            {draft.content.placeholders.map((item) => (
              <li key={item} className="flex gap-2">
                <span className="text-amber-600 dark:text-amber-400">□</span>
                {item}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel>
        <PanelHeader title="Instructions given to the model" />
        <p className="p-4 text-[13px] leading-relaxed text-muted-foreground">{draft.brief?.notes}</p>
      </Panel>
    </div>
  );
}
