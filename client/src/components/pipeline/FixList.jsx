import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, PencilLine, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader, StateDot } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { pathOf } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Technical fixes as code, grouped by the page they belong to.
 *
 * The distinction the UI has to carry is paste-ready versus needs-writing: a viewport tag is the same
 * on every site and can be pasted without thought, while a meta description seeded from the page's
 * first sentences is a starting point that still needs a human to write the snippet. Showing both as
 * "here is your fix" would get truncated prose shipped as a description.
 */

function CodeBlock({ code }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the code and copy it manually.');
    }
  };

  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-md bg-muted/60 p-3 pr-10 text-[12px] leading-relaxed">
        <code>{code}</code>
      </pre>
      <Button size="icon" variant="ghost" className="absolute right-1 top-1 size-7" onClick={copy} title="Copy">
        {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
      </Button>
    </div>
  );
}

function PageFixes({ page }) {
  const [open, setOpen] = useState(false);
  const ready = page.fixes.filter((fix) => !fix.needsWriting).length;

  return (
    <div className="border-b last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
      >
        {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{page.title || pathOf(page.url)}</div>
          <div className="truncate text-xs text-muted-foreground">{pathOf(page.url)}</div>
        </div>
        <StateDot tone={ready === page.fixes.length ? 'success' : 'warning'}>
          <span className="text-xs">
            {page.fixes.length} fix{page.fixes.length === 1 ? '' : 'es'}
            {ready < page.fixes.length && `, ${ready} paste-ready`}
          </span>
        </StateDot>
      </button>

      {open && (
        <div className="w-0 min-w-full space-y-4 px-4 pb-4">
          {page.fixes.map((fix) => (
            <div key={fix.ruleId} className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium">{fix.title}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                  {fix.pillar}
                </span>
                {fix.needsWriting ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                    <PencilLine className="size-3" />
                    needs a human sentence
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400">paste-ready</span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{fix.problem}</p>
              <CodeBlock code={fix.code} />
              {fix.note && <p className="text-xs text-muted-foreground">{fix.note}</p>}
            </div>
          ))}
          <a
            href={page.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-xs hover:underline"
          >
            Open the page
            <ExternalLink className="size-2.5" />
          </a>
        </div>
      )}
    </div>
  );
}

export function FixList({ data }) {
  if (!data?.job) {
    return (
      <Panel>
        <div className="p-8">
          <EmptyState
            icon={Wrench}
            title="No crawl to read fixes from"
            description="Fixes are derived from this site's newest crawl. Crawl the site (linked to it, from the site page) and they appear here."
          />
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader
        info="Problems a draft cannot fix (speed, markup, robots), each with code to paste into the site."
        title="Technical fixes"
        description={
          data.totalFixes
            ? `${data.totalFixes} fix${data.totalFixes === 1 ? '' : 'es'} across ${data.pages.length} page${
                data.pages.length === 1 ? '' : 's'
              } · ${data.readyToPaste} can be pasted as-is`
            : 'Nothing to emit code for on the newest crawl'
        }
      />
      {!data.pages.length ? (
        <p className="px-4 py-6 text-[13px] text-muted-foreground">
          Every issue on the newest crawl is one that needs a decision rather than a tag. See the SEO and AEO/GEO
          audits for those.
        </p>
      ) : (
        <div className={cn('divide-y')}>
          {data.pages.map((page) => (
            <PageFixes key={page.pageId} page={page} />
          ))}
        </div>
      )}
    </Panel>
  );
}
