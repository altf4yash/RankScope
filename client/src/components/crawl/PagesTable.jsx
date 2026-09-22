import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScoreTrio } from '@/components/analysis/ScoreOverview';
import { HttpStatusBadge } from '@/components/shared';
import { formatMs, formatNumber, pathOf } from '@/lib/format';

export function PagesTable({ jobId, pages }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter((p) => p.url.toLowerCase().includes(q) || (p.title || '').toLowerCase().includes(q));
  }, [pages, query]);

  return (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by URL or title…"
          className="bg-card pl-9"
        />
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="pl-4">Page</TableHead>
              <TableHead>Scores</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Words</TableHead>
              <TableHead className="text-right">H1</TableHead>
              <TableHead className="text-right">Images</TableHead>
              <TableHead className="text-right">Links</TableHead>
              <TableHead>Schema</TableHead>
              <TableHead className="text-right">Response</TableHead>
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                  {pages.length === 0 ? 'Waiting for the first page…' : 'No pages match your filter.'}
                </TableCell>
              </TableRow>
            )}
            {filtered.map((page) => (
              <TableRow
                key={page.id}
                className="cursor-pointer"
                onClick={() => navigate(`/crawls/${jobId}/pages/${page.id}`)}
              >
                <TableCell className="max-w-[340px] pl-4">
                  <div className="truncate font-medium">
                    {page.title || <span className="text-muted-foreground italic">Untitled</span>}
                  </div>
                  <div className="truncate font-mono text-xs text-muted-foreground" title={page.url}>
                    {pathOf(page.url)}
                  </div>
                  {page.error && <div className="truncate text-xs text-red-600">{page.error}</div>}
                </TableCell>
                <TableCell>
                  <ScoreTrio scores={{ seo: page.seoScore, aeo: page.aeoScore, geo: page.geoScore }} />
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1.5">
                    <HttpStatusBadge status={page.status} error={page.error} />
                    {page.indexable === false && (
                      <Badge variant="outline" className="border-amber-500/20 bg-amber-500/10 text-amber-700">
                        noindex
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(page.wordCount)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <span className={page.h1Count === 0 || page.h1Count > 1 ? 'font-medium text-amber-600' : ''}>
                    {formatNumber(page.h1Count)}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatNumber(page.imageCount)}
                  {page.imagesMissingAlt > 0 && (
                    <span className="ml-1 text-xs text-amber-600" title="Missing alt text">
                      ({page.imagesMissingAlt} no alt)
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {page.internalLinks == null ? '—' : `${page.internalLinks} / ${page.externalLinks}`}
                </TableCell>
                <TableCell className="max-w-[160px]">
                  {page.schemaTypes?.length ? (
                    <div className="truncate text-xs" title={page.schemaTypes.join(', ')}>
                      {page.schemaTypes.slice(0, 2).join(', ')}
                      {page.schemaTypes.length > 2 && ` +${page.schemaTypes.length - 2}`}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">None</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {formatMs(page.responseTimeMs)}
                </TableCell>
                <TableCell>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Links column shows internal / external. Showing {filtered.length} of {pages.length} pages.
      </p>
    </div>
  );
}
