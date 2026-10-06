import { useState } from 'react';
import { AlertTriangle, Copy, Download, Loader2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * "Optimize this page": rewrite one crawled page from its own SEO/AEO/GEO findings.
 *
 * Moved here from Content Studio when that was retired in favour of the marketing content engine. It
 * belongs on the page itself: the page, its issues and its keyword data are already on this screen.
 * Nothing is saved; the result is copied or downloaded and applied to the site by a person.
 */

const TONES = ['professional', 'conversational', 'authoritative', 'friendly', 'technical'];
const BAND_TONE = { ok: 'text-emerald-600', low: 'text-amber-600', high: 'text-red-600', none: 'text-muted-foreground' };

function Section({ title, children }) {
  return (
    <section className="space-y-1.5">
      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}

function Result({ result }) {
  const content = result.content ?? {};
  const fit = content.keywordFit;
  const report = result.keywordReport;
  const primary = report?.primary;

  return (
    <div className="space-y-4 text-[13px]">
      {fit && fit.matches === false && (
        <Alert>
          <AlertTriangle className="size-4" />
          <AlertTitle>The keyword does not fit this page</AlertTitle>
          <AlertDescription>
            {fit.reason} {fit.recommendation}
          </AlertDescription>
        </Alert>
      )}

      <Section title="Metadata">
        {[
          ['Title', content.before?.title, content.title],
          ['Meta description', content.before?.metaDescription, content.metaDescription],
          ['H1', content.before?.h1, content.h1],
        ].map(([label, before, after]) => (
          <div key={label} className="rounded-md border p-2.5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
            <p className="mt-1 text-muted-foreground line-through decoration-red-500/40">{before || '(none)'}</p>
            <p className="mt-0.5 font-medium">{after}</p>
          </div>
        ))}
      </Section>

      {content.intro && (
        <Section title="Rewritten intro">
          <p className="whitespace-pre-wrap leading-relaxed">{content.intro}</p>
        </Section>
      )}

      {content.headingSuggestions?.length > 0 && (
        <Section title="Heading changes">
          <ul className="space-y-2">
            {content.headingSuggestions.map(({ current, suggested, why }) => (
              <li key={suggested} className="rounded-md border p-2.5">
                {current && <div className="text-muted-foreground line-through decoration-red-500/40">{current}</div>}
                <div className="font-medium">{suggested}</div>
                <div className="text-xs text-muted-foreground">{why}</div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {content.faq?.length > 0 && (
        <Section title="FAQ to add">
          {content.faq.map((item) => (
            <div key={item.question}>
              <div className="font-medium">{item.question}</div>
              <p className="leading-relaxed text-muted-foreground">{item.answer}</p>
            </div>
          ))}
        </Section>
      )}

      {content.changes?.length > 0 && (
        <Section title="What changed">
          <ul className="list-disc space-y-1 pl-4">
            {content.changes.map(({ what, addresses }) => (
              <li key={what}>
                {what} <span className="text-muted-foreground">(fixes: {addresses})</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report && (
        <Section title="Keyword check">
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Words <b className="tabular-nums">{formatNumber(report.wordCount ?? 0)}</b>
            </span>
            {primary && (
              <>
                <span>
                  Primary <b>“{primary.term}”</b>
                </span>
                <span>
                  Density <b className={cn('tabular-nums', BAND_TONE[report.band])}>{primary.density}%</b>
                </span>
              </>
            )}
          </p>
          <p className={cn(BAND_TONE[report.band])}>{report.verdict}</p>
        </Section>
      )}

      <p className="text-xs text-muted-foreground">
        {result.provider}/{result.model}
        {result.costUsd > 0 && ` · $${result.costUsd.toFixed(4)}`}
        {result.durationMs > 0 && ` · ${(result.durationMs / 1000).toFixed(1)}s`}
      </p>
    </div>
  );
}

export function OptimizePageDialog({ jobId, pageId, url, open, onClose }) {
  const [form, setForm] = useState({ keywords: '', tone: 'professional', notes: '' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const run = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      setResult(await api.optimizePage({ jobId, pageId, keywords: form.keywords, tone: form.tone, notes: form.notes || null }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    navigator.clipboard
      .writeText(result.markdown)
      .then(() => toast.success('Copied'))
      .catch(() => toast.error('Could not copy'));

  const download = () => {
    const blob = new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = `optimize-${new Date().toISOString().slice(0, 10)}.md`;
    link.click();
    URL.revokeObjectURL(href);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Optimize this page</DialogTitle>
          <DialogDescription>
            Rewrites the title, description, H1, intro and headings of <span className="break-all">{url}</span> from its own
            SEO, AEO and GEO findings. Nothing is saved or published; copy the result to the site yourself.
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <form id="optimize-form" className="space-y-3" onSubmit={run}>
            <div className="space-y-1.5">
              <label htmlFor="optimize-keywords" className="text-sm font-medium">
                Target keyword (optional)
              </label>
              <Input id="optimize-keywords" value={form.keywords} onChange={set('keywords')} placeholder="Leave empty to use the page's own" />
              <p className="text-xs text-muted-foreground">If it does not fit the page, the rewrite says so rather than bending the page to it.</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="optimize-tone" className="text-sm font-medium">
                Tone
              </label>
              <select id="optimize-tone" value={form.tone} onChange={set('tone')} className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm">
                {TONES.map((tone) => (
                  <option key={tone} value={tone}>
                    {tone.charAt(0).toUpperCase() + tone.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="optimize-notes" className="text-sm font-medium">
                Notes (optional)
              </label>
              <Textarea id="optimize-notes" rows={2} value={form.notes} onChange={set('notes')} placeholder="Keep the brand name in the title" />
            </div>
          </form>
        ) : (
          <Result result={result} />
        )}

        <DialogFooter className="sticky -bottom-5 -mx-5 -mb-5 border-t bg-background px-5 py-3">
          {!result ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" form="optimize-form" size="sm" needs="write" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <Wand2 />}
                {busy ? 'Rewriting… (up to a minute)' : 'Optimize'}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" size="sm" className="sm:mr-auto" onClick={() => setResult(null)}>
                Try again
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={download}>
                <Download /> Download
              </Button>
              <Button type="button" size="sm" onClick={copy}>
                <Copy /> Copy markdown
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
