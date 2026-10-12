import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Copy, Download, Loader2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { IssueList } from '@/components/analysis/IssueList';
import { LiveBanner } from '@/components/pipeline/LiveStatus';
import { PlaceholderForm } from '@/components/pipeline/PlaceholderForm';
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
  const [preview, setPreview] = useState(null);
  const [publication, setPublication] = useState(null);
  const [checking, setChecking] = useState(false);

  // The preview carries the placeholder fields and what is blocking publication. Loaded alongside the
  // draft rather than behind the Publish button, so a reviewer sees the outstanding facts immediately.
  const load = useCallback(async () => {
    const [full, view, published] = await Promise.all([
      api.getDraft(siteId, draftId),
      api.previewPublication(siteId, draftId).catch(() => null),
      api.publishedList(siteId).catch(() => null),
    ]);
    setDraft(full);
    setPreview(view);
    // The live publication made from this draft, if there is one: it carries the last website check
    setPublication(
      (published?.publications ?? []).find((row) => row.draftId === draftId && row.status === 'live') ?? null,
    );
  }, [siteId, draftId]);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  const fill = async (fills) => {
    setBusy(true);
    try {
      const result = await api.fillPlaceholders(siteId, draftId, fills);
      await load();
      toast.success(
        result.remaining.length
          ? `Filled ${result.applied.length} — ${result.remaining.length} still outstanding`
          : `Filled ${result.applied.length}. Nothing outstanding.`,
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    try {
      const result = await api.publishDraft(siteId, draftId);
      await load();
      toast.success(`Published /blog/${result.publication.slug}. Checking the website shortly.`);
      // The server looks at the real page 10–90s after a publish; pick its verdict up without a reload
      for (const delay of [15_000, 100_000]) setTimeout(() => load().catch(() => {}), delay);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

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

  const checkLive = async () => {
    if (!publication) return;
    setChecking(true);
    try {
      const check = await api.checkPublication(siteId, publication.id);
      setPublication({ ...publication, liveCheck: check });
      toast[check.status === 'live' ? 'success' : 'warning'](check.detail);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setChecking(false);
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
  const blocking = preview?.blocking ?? [];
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
              <Button size="sm" variant="outline" needs="write" onClick={() => review('rejected')} disabled={busy}>
                <X className="size-3.5" />
                Reject
              </Button>
            )}
            {draft.status !== 'approved' && draft.status !== 'published' && (
              <Button size="sm" needs="write" onClick={() => review('approved')} disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Approve
              </Button>
            )}
            {(draft.status === 'approved' || draft.status === 'published') && (
              <Button
                size="sm"
                needs="approve"
                onClick={publish}
                disabled={busy || blocking.length > 0}
                // Blocked rather than hidden: the reviewer should see why, not wonder where it went
                title={
                  blocking.length
                    ? `Fill the outstanding facts first: ${blocking.join(', ')}`
                    : 'Publish to the content API; live on the next site build'
                }
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                {draft.status === 'published' ? 'Republish' : 'Publish'}
              </Button>
            )}
          </>
        }
      />

      {draft.status === 'published' && publication && (
        <LiveBanner publication={publication} busy={checking} onCheck={checkLive} />
      )}

      {blocking.length > 0 && (
        <Alert>
          <AlertTriangle className="size-4" />
          <AlertTitle>
            {blocking.length} fact{blocking.length === 1 ? '' : 's'} still to supply
          </AlertTitle>
          <AlertDescription>
            The generator refused to invent {blocking.join(', ')}. They would publish as literal
            <code className="mx-1 rounded bg-muted px-1">[[tokens]]</code>
            on the page, so publishing is blocked. Fill them in under <strong>Facts</strong>.
          </AlertDescription>
        </Alert>
      )}

      <MetricRow>
        <Metric label="SEO" value={scores.seo?.score ?? '—'} tone={scoreTone(scores.seo?.score)} hint={scores.seo?.grade} />
        <Metric label="AEO" value={scores.aeo?.score ?? '—'} tone={scoreTone(scores.aeo?.score)} hint={scores.aeo?.grade} />
        <Metric label="GEO" value={scores.geo?.score ?? '—'} tone={scoreTone(scores.geo?.score)} hint={scores.geo?.grade} />
        <Metric
          label="Voice"
          value={scores.voice?.score ?? '—'}
          tone={scoreTone(scores.voice?.score)}
          hint={scores.voice ? `${scores.voice.metrics?.sentences ?? 0} sentences` : 'not scored'}
        />
      </MetricRow>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="content" className="text-[13px]">
            Content
          </TabsTrigger>
          <TabsTrigger value="facts" className="text-[13px]">
            Facts
            {blocking.length > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                {blocking.length}
              </span>
            )}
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
            description={`${formatNumber(scores.wordCount)} words · ${draft.content?.metaDescription ? 'meta description set' : 'no meta description'} · slug /${draft.content?.slug ?? ''}`}
          />
          <pre className="w-0 min-w-full overflow-x-auto whitespace-pre-wrap break-words p-4 text-[13px] leading-relaxed">
            {draft.markdown}
          </pre>
        </Panel>
      )}

      {tab === 'facts' && <PlaceholderForm fields={preview?.placeholders ?? []} busy={busy} onFill={fill} />}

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
          {scores.revision && <Rewrite revision={scores.revision} />}
          {PILLAR_TABS.map(({ key, title, description }) => (
            <Panel key={key}>
              <PanelHeader
                title={title}
                description={`${scores[key]?.counts?.total ?? 0} issue(s) · score ${scores[key]?.score ?? '—'}${
                  description ? ` · ${description}` : ''
                }`}
              />
              <div className="p-4">
                {key === 'voice' && scores.voice?.metrics && <VoiceMetrics metrics={scores.voice.metrics} />}
                {scores[key]?.issues?.length ? (
                  <IssueList issues={scores[key].issues} />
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

/** SEO/AEO/GEO come from the page rules; voice is graded from the prose and needs saying so. */
const PILLAR_TABS = [
  { key: 'seo', title: 'SEO' },
  { key: 'aeo', title: 'AEO' },
  { key: 'geo', title: 'GEO' },
  { key: 'voice', title: 'Voice', description: 'how it reads, not how it is marked up' },
];

/** What the voice rules actually measured, so the verdict is checkable rather than an opinion. */
function VoiceMetrics({ metrics }) {
  const items = [
    ['Sentences', metrics.sentences],
    ['Average length', `${metrics.meanSentence} words`],
    ['Variation', `±${metrics.sentenceStdev} words`],
    ['Under 10 words', metrics.shortSentences],
    ['Over 30 words', metrics.longSentences],
    ['Paragraphs', metrics.paragraphs],
  ];
  return (
    <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 border-b pb-4 text-[13px] sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="truncate font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The record of the second pass.
 *
 * Shown whether or not it was kept: a rewrite that scored worse and was thrown away is the most
 * useful thing on this panel, because it is the case where the agent spent money and changed nothing.
 */
function Rewrite({ revision }) {
  const delta = (before, after) => {
    const change = (after ?? 0) - (before ?? 0);
    return `${before ?? '—'} → ${after ?? '—'}${change ? ` (${change > 0 ? '+' : ''}${change})` : ''}`;
  };
  return (
    <Panel>
      <PanelHeader
        title={revision.applied ? 'Rewritten once' : 'Rewrite discarded'}
        description={
          revision.applied
            ? `${revision.notes?.length ?? 0} issue(s) handed back to the model; the second attempt scored better and is what you are reading`
            : `${revision.notes?.length ?? 0} issue(s) handed back, but the second attempt scored worse — the first one was kept`
        }
      />
      <div className="grid gap-3 p-4 text-[13px] sm:grid-cols-2">
        <KeyValue label="Overall" value={delta(revision.before?.overall, revision.after?.overall)} />
        <KeyValue label="Voice" value={delta(revision.before?.voice, revision.after?.voice)} />
      </div>
    </Panel>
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
        <PanelHeader info="The evidence behind the topic: the gap, the competitors that cover it, and the searches or questions it can win." title="Why the agent chose this" description="Stored with the draft, so the choice stays auditable" />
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
          <PanelHeader info="Pages the writer was told to cover at least as well. They are read for structure, never copied." title="Competitor pages the brief pointed at" />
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
            info="Facts the draft needs and the AI must not invent (prices, licence numbers, contacts). Fill them in, or add them to Brand → Facts."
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
        <PanelHeader info="The exact brief the writer received: the gap, the evidence and the rules. Useful to see why a draft came out as it did." title="Instructions given to the model" />
        <p className="p-4 text-[13px] leading-relaxed text-muted-foreground">{draft.brief?.notes}</p>
      </Panel>
    </div>
  );
}
