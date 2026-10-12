import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Copy, ExternalLink, Info, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { OptimizePageDialog } from '@/components/analysis/OptimizePageDialog';
import { PagePillarTab } from '@/components/analysis/PagePillarTab';
import { ScoreBadge } from '@/components/analysis/ScoreRing';
import { PageSearchTab } from '@/components/search/PageSearchTab';
import { EmptyState, HttpStatusBadge, KeyValue, StatCard, StatRow } from '@/components/shared';
import { api } from '@/lib/api';
import { formatBytes, formatMs, formatNumber, pathOf } from '@/lib/format';
import { PILLARS } from '@/lib/pillars';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';

function LengthHint({ length, min, max }) {
  if (!length) return null;
  const ok = length >= min && length <= max;
  return (
    <span className={cn('ml-2 text-xs', ok ? 'text-emerald-600' : 'text-amber-600')}>
      {length} chars {ok ? '' : `(recommended ${min}–${max})`}
    </span>
  );
}

function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        toast.success('Copied to clipboard');
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check /> : <Copy />} {label}
    </Button>
  );
}

function OverviewTab({ page }) {
  const { meta } = page;
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Meta tags <InfoTip text="The title and description Google shows in results, plus canonical and robots tags that control indexing." className="ml-1" /></CardTitle>
          <CardDescription>What search engines read from the head</CardDescription>
        </CardHeader>
        <CardContent>
          <dl>
            <KeyValue
              label="Title"
              value={meta.title && (<>{meta.title}<LengthHint length={meta.titleLength} min={30} max={60} /></>)}
            />
            <KeyValue
              label="Meta description"
              value={meta.description && (<>{meta.description}<LengthHint length={meta.descriptionLength} min={70} max={160} /></>)}
            />
            <KeyValue label="Canonical" value={meta.canonical} mono />
            <KeyValue label="Meta robots" value={meta.robots} mono />
            <KeyValue label="Viewport" value={meta.viewport} mono />
            <KeyValue label="Language" value={meta.lang} />
            <KeyValue label="Charset" value={meta.charset} />
            <KeyValue label="Keywords" value={meta.keywords} />
            <KeyValue label="Author" value={meta.author} />
            <KeyValue label="Published" value={meta.publishedTime} />
            <KeyValue label="Modified" value={meta.modifiedTime} />
          </dl>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Technical</CardTitle>
            <CardDescription>HTTP response and indexability</CardDescription>
          </CardHeader>
          <CardContent>
            <dl>
              <KeyValue label="Final URL" value={page.finalUrl} mono />
              <KeyValue label="Status" value={<HttpStatusBadge status={page.status} />} />
              <KeyValue
                label="Indexable"
                value={
                  page.indexability?.indexable ? (
                    <span className="text-emerald-600">Yes</span>
                  ) : (
                    <span className="text-amber-600">No — {page.indexability?.reasons.join('; ')}</span>
                  )
                }
              />
              <KeyValue
                label="Redirects"
                value={
                  page.redirectChain?.length
                    ? page.redirectChain.map((r) => `${r.status} → ${r.location}`).join('\n')
                    : 'None'
                }
                mono
              />
              <KeyValue label="Content type" value={page.contentType} mono />
              <KeyValue label="X-Robots-Tag" value={page.headers?.['x-robots-tag']} mono />
              <KeyValue label="Server" value={page.headers?.server} />
              <KeyValue label="Rendering" value={page.renderedWithJs ? `Headless Chrome (${formatMs(page.renderTimeMs)})` : 'Raw HTML'} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Social previews <InfoTip text="Open Graph and Twitter tags: the title, description and picture shown when the page is shared." className="ml-1" /></CardTitle>
            <CardDescription>Open Graph & Twitter Card tags</CardDescription>
          </CardHeader>
          <CardContent>
            {Object.keys(meta.openGraph).length + Object.keys(meta.twitter).length === 0 ? (
              <p className="text-sm text-muted-foreground">No social meta tags found.</p>
            ) : (
              <dl>
                {Object.entries(meta.openGraph).map(([key, value]) => (
                  <KeyValue key={`og-${key}`} label={`og:${key}`} value={value} />
                ))}
                {Object.entries(meta.twitter).map(([key, value]) => (
                  <KeyValue key={`tw-${key}`} label={`twitter:${key}`} value={value} />
                ))}
              </dl>
            )}
          </CardContent>
        </Card>

        {meta.hreflang.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>hreflang <InfoTip text="Tags telling Google which language or country each version of the page is for." className="ml-1" /></CardTitle>
            </CardHeader>
            <CardContent>
              <dl>
                {meta.hreflang.map((h) => (
                  <KeyValue key={`${h.lang}-${h.href}`} label={h.lang} value={h.href} mono />
                ))}
              </dl>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function HeadingsTab({ headings }) {
  if (!headings.items.length) return <EmptyState title="No headings found" description="This page has no H1–H6 elements." />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Heading outline <InfoTip text="The H1–H6 structure. One H1, then H2s and H3s in order, helps search engines and AI follow the page." className="ml-1" /></CardTitle>
        <CardDescription className="flex flex-wrap gap-2 pt-1">
          {Object.entries(headings.counts).map(([tag, count]) => (
            <Badge key={tag} variant="outline" className={cn('uppercase', tag === 'h1' && count !== 1 && 'border-amber-500/30 text-amber-700')}>
              {tag}: {count}
            </Badge>
          ))}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        {headings.items.map((h, i) => (
          <div key={i} className="flex items-baseline gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50" style={{ paddingLeft: `${(h.level - 1) * 20 + 8}px` }}>
            <span
              className={cn(
                'w-7 shrink-0 rounded px-1 text-center font-mono text-[10px] font-semibold uppercase',
                h.level === 1 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
            >
              {h.tag}
            </span>
            <span className={cn('text-sm', h.level === 1 && 'font-semibold', !h.text && 'italic text-muted-foreground')}>
              {h.text || '(empty heading)'}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function ContentTab({ page }) {
  const { content } = page;
  return (
    <div className="space-y-6">
      <StatRow>
        <StatCard label="Word count" value={formatNumber(content.wordCount)} hint={page.rawWordCount != null ? `${formatNumber(page.rawWordCount)} before JS rendering` : undefined} />
        <StatCard label="Reading time" value={`${content.readingTimeMinutes} min`} />
        <StatCard label="Paragraphs" value={formatNumber(content.paragraphCount)} hint={`~${content.avgParagraphWords} words each`} />
        <StatCard label="Text / HTML ratio" value={`${content.textToHtmlRatio}%`} hint={`${formatBytes(page.sizeBytes)} HTML`} />
      </StatRow>
      <Card>
        <CardHeader>
          <CardTitle>Extracted text</CardTitle>
          <CardDescription>
            {content.hasMainElement ? 'From the <main> element' : 'From <body> (no <main> element found)'} · {content.listCount} lists · {content.tableCount} tables
            {content.textTruncated && ' · truncated'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-h-[480px] overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed">
            {content.text || <span className="text-muted-foreground">No text content.</span>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ImagesTab({ images }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Images" value={formatNumber(images.total)} />
        <StatCard label="Missing alt" value={formatNumber(images.missingAlt)} tone={images.missingAlt ? 'danger' : 'success'} />
        <StatCard label="Missing dimensions" value={formatNumber(images.missingDimensions)} tone={images.missingDimensions ? 'warning' : 'success'} />
        <StatCard label="Lazy loaded" value={formatNumber(images.lazyLoaded)} />
      </div>
      {images.items.length === 0 ? (
        <EmptyState title="No images" description="This page has no <img> elements." />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="w-16 pl-4">Preview</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Alt text</TableHead>
                <TableHead>Size</TableHead>
                <TableHead>Loading</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {images.items.map((img, i) => (
                <TableRow key={i}>
                  <TableCell className="pl-4">
                    {img.src?.startsWith('http') ? (
                      <img src={img.src} alt="" loading="lazy" className="size-10 rounded border bg-muted object-cover" />
                    ) : (
                      <div className="size-10 rounded border bg-muted" />
                    )}
                  </TableCell>
                  <TableCell className="max-w-[320px] truncate font-mono text-xs" title={img.src}>
                    {img.src || '—'}
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    {!img.hasAlt ? (
                      <Badge variant="outline" className="border-red-500/20 bg-red-500/10 text-red-700">Missing</Badge>
                    ) : img.altEmpty ? (
                      <Badge variant="outline">Empty (decorative)</Badge>
                    ) : (
                      <span className="line-clamp-2 text-sm">{img.alt}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {img.width && img.height ? `${img.width}×${img.height}` : '—'}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{img.loading || 'eager'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function LinksTab({ links }) {
  const [filter, setFilter] = useState('all');
  const items = useMemo(
    () => (filter === 'all' ? links.items : links.items.filter((l) => l.type === filter)),
    [links.items, filter],
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Internal links" value={formatNumber(links.internal)} hint={`${links.uniqueInternal} unique`} />
        <StatCard label="External links" value={formatNumber(links.external)} hint={`${links.uniqueExternal} unique`} />
        <StatCard label="Nofollow" value={formatNumber(links.nofollow)} />
        <StatCard label="Empty anchors" value={formatNumber(links.emptyAnchor)} tone={links.emptyAnchor ? 'warning' : 'success'} />
      </div>
      <Tabs value={filter} onValueChange={setFilter}>
        <TabsList>
          <TabsTrigger value="all">All ({links.total})</TabsTrigger>
          <TabsTrigger value="internal">Internal ({links.internal})</TabsTrigger>
          <TabsTrigger value="external">External ({links.external})</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="pl-4">Anchor text</TableHead>
              <TableHead>URL</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Attributes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((link, i) => (
              <TableRow key={i}>
                <TableCell className="max-w-[240px] truncate pl-4">
                  {link.text || <span className="italic text-amber-600">empty</span>}
                </TableCell>
                <TableCell className="max-w-[380px] truncate font-mono text-xs">
                  <a href={link.url} target="_blank" rel="noreferrer" className="hover:text-primary hover:underline">
                    {link.type === 'internal' ? pathOf(link.url) : link.url}
                  </a>
                </TableCell>
                <TableCell>
                  <Badge variant={link.type === 'internal' ? 'secondary' : 'outline'}>{link.type}</Badge>
                </TableCell>
                <TableCell className="space-x-1">
                  {link.nofollow && <Badge variant="outline">nofollow</Badge>}
                  {link.sponsored && <Badge variant="outline">sponsored</Badge>}
                  {link.ugc && <Badge variant="outline">ugc</Badge>}
                  {link.newTab && <Badge variant="outline">new tab</Badge>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {(links.other.mailto > 0 || links.other.tel > 0) && (
        <p className="text-xs text-muted-foreground">
          Also found {links.other.mailto} mailto and {links.other.tel} tel links.
        </p>
      )}
    </div>
  );
}

function SchemaTab({ schema }) {
  if (!schema.hasSchema && schema.jsonLdCount === 0) {
    return (
      <EmptyState
        icon={Info}
        title="No structured data"
        description="No JSON-LD, Microdata or RDFa markup was found. Schema markup is key for rich results and AI answer engines."
      />
    );
  }
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Detected types <InfoTip text="The schema.org types found on the page (Article, FAQPage, Organization…). They tell search engines and AI what the page is." className="ml-1" /></CardTitle>
          <CardDescription>
            {schema.jsonLdCount} JSON-LD block(s) · {schema.microdata.length} Microdata type(s) · {schema.rdfa.length} RDFa type(s)
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {schema.types.map((type) => (
            <Badge key={type} variant="secondary">{type}</Badge>
          ))}
        </CardContent>
      </Card>
      {schema.jsonLd.map((block, i) => (
        <Card key={i}>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-sm">JSON-LD block {i + 1}</CardTitle>
            {block.valid ? (
              <CopyButton value={JSON.stringify(block.data, null, 2)} />
            ) : (
              <Badge variant="outline" className="border-red-500/20 bg-red-500/10 text-red-700">Invalid JSON</Badge>
            )}
          </CardHeader>
          <CardContent>
            <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/30 p-4 font-mono text-xs leading-relaxed">
              {block.valid ? JSON.stringify(block.data, null, 2) : `${block.error}\n\n${block.raw}`}
            </pre>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function PageDetailPage() {
  const { jobId, pageId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'seo';
  const selectTab = (value) => setSearchParams({ tab: value }, { replace: true, preventScrollReset: true });
  const [optimizing, setOptimizing] = useState(false);

  useEffect(() => {
    setData(null);
    api.getPage(jobId, pageId).then(setData).catch((err) => setError(err.message));
  }, [jobId, pageId]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Could not load page</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-10 w-96" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  const { page } = data;
  const backLink = (
    <Link to={`/crawls/${jobId}`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-3" /> Back to crawl
    </Link>
  );

  return (
    <>
      <PageTitle
        eyebrow={backLink}
        title={page.meta?.title || pathOf(page.url)}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <HttpStatusBadge status={page.status} error={page.error} />
            <a href={page.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all hover:text-foreground">
              {page.url} <ExternalLink className="size-3 shrink-0" />
            </a>
            {page.responseTimeMs != null && <span>· {formatMs(page.responseTimeMs)}</span>}
          </span>
        }
        actions={
          <>
            {/* Optimising needs the page's own copy and findings, so a page that failed to load has nothing to rewrite */}
            {!page.error && page.meta && (
              <Button size="sm" needs="write" onClick={() => setOptimizing(true)}>
                <Wand2 /> Optimize this page
              </Button>
            )}
            <CopyButton value={JSON.stringify(page, null, 2)} label="Copy JSON" />
          </>
        }
      />
      <OptimizePageDialog jobId={jobId} pageId={pageId} url={page.url} open={optimizing} onClose={() => setOptimizing(false)} />

      {page.warnings?.map((w) => (
        <Alert key={w} className="mb-4">
          <Info />
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}

      {page.error ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>This page could not be analyzed</AlertTitle>
          <AlertDescription>{page.error}</AlertDescription>
        </Alert>
      ) : (
        <Tabs value={tab} onValueChange={selectTab} className="gap-4">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList>
              {PILLARS.map(({ key, label }) => (
                <TabsTrigger key={key} value={key}>
                  {label}
                  {data[key]?.score != null && <ScoreBadge score={data[key].score} className="ml-1 min-w-0 px-1 py-0 text-[10px]" />}
                </TabsTrigger>
              ))}
              <TabsTrigger value="search">Search</TabsTrigger>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="headings">Headings ({page.headings.total})</TabsTrigger>
              <TabsTrigger value="content">Content</TabsTrigger>
              <TabsTrigger value="images">Images ({page.images.total})</TabsTrigger>
              <TabsTrigger value="links">Links ({page.links.total})</TabsTrigger>
              <TabsTrigger value="schema">Schema ({page.schema.types.length})</TabsTrigger>
              <TabsTrigger value="raw">Raw JSON</TabsTrigger>
            </TabsList>
          </div>
          {PILLARS.map(({ key }) => (
            <TabsContent key={key} value={key}><PagePillarTab pillar={key} analysis={data[key]} /></TabsContent>
          ))}
          <TabsContent value="search">
            <PageSearchTab siteId={data.job?.siteId} url={page.finalUrl || page.url} />
          </TabsContent>
          <TabsContent value="overview"><OverviewTab page={page} /></TabsContent>
          <TabsContent value="headings"><HeadingsTab headings={page.headings} /></TabsContent>
          <TabsContent value="content"><ContentTab page={page} /></TabsContent>
          <TabsContent value="images"><ImagesTab images={page.images} /></TabsContent>
          <TabsContent value="links"><LinksTab links={page.links} /></TabsContent>
          <TabsContent value="schema"><SchemaTab schema={page.schema} /></TabsContent>
          <TabsContent value="raw">
            <pre className="max-h-[70vh] overflow-auto rounded-xl border bg-card p-4 font-mono text-xs leading-relaxed">
              {JSON.stringify(page, null, 2)}
            </pre>
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
