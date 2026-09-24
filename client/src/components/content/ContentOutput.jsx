import { useState } from 'react';
import { Check, Copy, Download, Gauge } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BAND_TONE, formatMeta } from '@/lib/content';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Generated content: a preview, the raw markdown, and the keyword check the server ran on it. */

function CopyButton({ text, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard needs a secure context; the Markdown tab is still selectable by hand
      toast.error('Could not copy. Select the text in the Markdown tab instead.');
    }
  };

  return (
    <Button size="sm" variant="outline" onClick={copy}>
      {copied ? <Check className="text-emerald-600" /> : <Copy />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

function download(markdown, format) {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${format}-${new Date().toISOString().slice(0, 10)}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

/** The keyword density and placement check the server ran on what was just generated. */
function KeywordReport({ report }) {
  const primary = report?.primary;
  const placements = Object.entries(primary?.placement || {});

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Gauge className="size-4 text-muted-foreground" /> Keyword check
        </CardTitle>
        <CardDescription>Run on the generated copy with the same analyzer that grades crawled pages.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <span>
            <span className="text-muted-foreground">Words:</span>{' '}
            <b className="tabular-nums">{formatNumber(report?.wordCount ?? 0)}</b>
          </span>
          {primary && (
            <>
              <span>
                <span className="text-muted-foreground">Primary:</span> <b>"{primary.term}"</b>
              </span>
              <span>
                <span className="text-muted-foreground">Density:</span>{' '}
                <b className={cn('tabular-nums', BAND_TONE[report.band])}>{primary.density}%</b>
              </span>
              <span className="tabular-nums text-muted-foreground">{primary.count}×</span>
            </>
          )}
        </div>
        <p className={cn('text-sm', BAND_TONE[report?.band])}>{report?.verdict}</p>
        {placements.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-t pt-3">
            {placements.map(([where, present]) => (
              <Badge key={where} variant={present ? 'secondary' : 'outline'} className={cn(!present && 'text-muted-foreground')}>
                {present ? '✓' : '·'} {where}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Renders the preview for whichever format was generated. */
function Preview({ format, content }) {
  if (format === 'linkedin') {
    return (
      <div className="space-y-4">
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hook</h4>
          <p className="whitespace-pre-wrap font-medium">{content.hook}</p>
        </section>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.body}</p>
        <p className="whitespace-pre-wrap text-sm font-medium">{content.callToAction}</p>
        <p className="text-sm text-primary">{(content.hashtags || []).map((tag) => `#${tag}`).join(' ')}</p>
        {content.hookAlternatives?.length > 0 && (
          <section className="border-t pt-3">
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Other hooks to test</h4>
            <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
              {content.hookAlternatives.map((hook) => (
                <li key={hook}>{hook}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  if (format === 'youtube') {
    return (
      <div className="space-y-4">
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Title options</h4>
          <ul className="list-inside list-disc space-y-1 text-sm">
            {(content.titles || []).map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </section>
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hook (0:00–0:15)</h4>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.hook}</p>
        </section>
        <section className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Chapters</h4>
          {(content.chapters || []).map((chapter) => (
            <div key={chapter.timestamp} className="rounded-lg border p-3">
              <div className="flex items-baseline gap-2 text-sm font-semibold">
                <span className="tabular-nums text-muted-foreground">{chapter.timestamp}</span>
                {chapter.title}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{chapter.script}</p>
              {chapter.bRoll && <p className="mt-1 text-xs italic text-muted-foreground">B-roll: {chapter.bRoll}</p>}
            </div>
          ))}
        </section>
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Description</h4>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.description}</p>
        </section>
        <p className="text-sm text-muted-foreground">{(content.tags || []).join(' · ')}</p>
      </div>
    );
  }

  if (format === 'blog') {
    return (
      <div className="space-y-4">
        <dl className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
          {[
            ['SEO title', content.title],
            ['Slug', `/${content.slug}`],
            ['Meta description', content.metaDescription],
          ].map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>

        {content.keyTakeaways?.length > 0 && (
          <div className="rounded-lg border-l-4 border-primary bg-primary/5 p-3">
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-primary">Key takeaways</h4>
            <ul className="list-inside list-disc space-y-1 text-sm">
              {content.keyTakeaways.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>
        )}

        <h2 className="text-lg font-semibold">{content.h1}</h2>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.intro}</p>

        {(content.sections || []).map((section) => (
          <section key={section.heading} className="space-y-2">
            <h3 className="font-semibold">{section.heading}</h3>
            <p className="rounded-lg bg-muted/50 p-3 text-sm leading-relaxed">{section.directAnswer}</p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{section.body}</p>
            {(section.subheadings || []).map((sub) => (
              <div key={sub.heading} className="pl-3">
                <h4 className="text-sm font-semibold">{sub.heading}</h4>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{sub.body}</p>
              </div>
            ))}
          </section>
        ))}

        {content.faq?.length > 0 && (
          <section className="space-y-2">
            <h3 className="font-semibold">Frequently asked questions</h3>
            {content.faq.map((item) => (
              <div key={item.question}>
                <h4 className="text-sm font-semibold">{item.question}</h4>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
              </div>
            ))}
          </section>
        )}

        <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.conclusion}</p>

        {content.internalLinks?.length > 0 && (
          <section className="border-t pt-3">
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Suggested internal links</h4>
            <ul className="space-y-1 text-sm">
              {content.internalLinks.map(({ anchorText, target }) => (
                <li key={anchorText}>
                  <span className="font-medium">"{anchorText}"</span>{' '}
                  <span className="text-muted-foreground">→ {target}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {content.faqJsonLd && (
          <section className="border-t pt-3">
            <div className="mb-1 flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">FAQPage JSON-LD</h4>
              <CopyButton text={JSON.stringify(content.faqJsonLd, null, 2)} label="Copy JSON-LD" />
            </div>
            <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">
              {JSON.stringify(content.faqJsonLd, null, 2)}
            </pre>
          </section>
        )}
      </div>
    );
  }

  // optimize
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Metadata</h4>
        {[
          ['Title', content.before?.title, content.title],
          ['Meta description', content.before?.metaDescription, content.metaDescription],
          ['H1', content.before?.h1, content.h1],
        ].map(([label, before, after]) => (
          <div key={label} className="rounded-lg border p-3 text-sm">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
            <p className="mt-1 text-muted-foreground line-through decoration-red-500/40">{before || '(none)'}</p>
            <p className="mt-0.5 font-medium">{after}</p>
          </div>
        ))}
      </section>

      <section>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rewritten intro</h4>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{content.intro}</p>
      </section>

      {content.headingSuggestions?.length > 0 && (
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Heading changes</h4>
          <ul className="space-y-2 text-sm">
            {content.headingSuggestions.map(({ current, suggested, why }) => (
              <li key={suggested} className="rounded-lg border p-3">
                {current && <div className="text-muted-foreground line-through decoration-red-500/40">{current}</div>}
                <div className="font-medium">{suggested}</div>
                <div className="text-xs text-muted-foreground">{why}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {content.faq?.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">FAQ to add</h4>
          {content.faq.map((item) => (
            <div key={item.question}>
              <h5 className="text-sm font-semibold">{item.question}</h5>
              <p className="text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
            </div>
          ))}
        </section>
      )}

      {content.changes?.length > 0 && (
        <section className="border-t pt-3">
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What changed</h4>
          <ul className="list-inside list-disc space-y-1 text-sm">
            {content.changes.map(({ what, addresses }) => (
              <li key={what}>
                {what} <span className="text-muted-foreground">(fixes: {addresses})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ContentOutput({ result }) {
  const meta = formatMeta(result.format);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                {meta?.icon && <meta.icon className="size-4 text-primary" />}
                {meta?.label ?? result.format}
              </CardTitle>
              <CardDescription className="mt-1 flex flex-wrap gap-3 tabular-nums">
                {result.model && <span>{result.model}</span>}
                {result.usage?.total > 0 && <span>{formatNumber(result.usage.total)} tokens</span>}
                {result.costUsd > 0 && <span>${result.costUsd.toFixed(4)}</span>}
                {result.durationMs > 0 && <span>{(result.durationMs / 1000).toFixed(1)}s</span>}
              </CardDescription>
            </div>
            <div className="flex shrink-0 gap-2">
              <CopyButton text={result.markdown} label="Copy markdown" />
              <Button size="sm" variant="outline" onClick={() => download(result.markdown, result.format)}>
                <Download /> Download
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="preview" className="gap-4">
            <TabsList>
              <TabsTrigger value="preview">Preview</TabsTrigger>
              <TabsTrigger value="markdown">Markdown</TabsTrigger>
            </TabsList>
            <TabsContent value="preview">
              <Preview format={result.format} content={result.content} />
            </TabsContent>
            <TabsContent value="markdown">
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs leading-relaxed">
                {result.markdown}
              </pre>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <KeywordReport report={result.keywordReport} />
    </div>
  );
}
