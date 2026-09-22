import { useNavigate } from 'react-router-dom';
import { CheckCircle2, FileText, Network, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScoreTrio } from '@/components/analysis/ScoreOverview';
import { JobStatusBadge } from '@/components/shared';
import { duration, formatNumber, hostnameOf, timeAgo } from '@/lib/format';

function CheckDot({ ok, label }) {
  if (ok == null) return <span className="text-muted-foreground/50">—</span>;
  return (
    <span className="inline-flex items-center gap-1" title={`${label}: ${ok ? 'OK' : 'Missing'}`}>
      {ok ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <XCircle className="size-3.5 text-red-500" />}
      <span className="text-xs text-muted-foreground">{label}</span>
    </span>
  );
}

export function JobsTable({ jobs, compact = false, onDelete }) {
  const navigate = useNavigate();

  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="pl-4">Website</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Pages</TableHead>
            <TableHead className="text-right">Scores</TableHead>
            {!compact && <TableHead>Site checks</TableHead>}
            {!compact && <TableHead className="text-right">Duration</TableHead>}
            <TableHead className="text-right">Started</TableHead>
            {onDelete && <TableHead className="w-10" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((job) => {
            const ModeIcon = job.options.mode === 'site' ? Network : FileText;
            return (
              <TableRow key={job.id} className="cursor-pointer" onClick={() => navigate(`/crawls/${job.id}`)}>
                <TableCell className="max-w-[280px] pl-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <ModeIcon className="size-4 text-muted-foreground" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-medium">{hostnameOf(job.url)}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {job.options.mode === 'site' ? 'Full website' : 'Single page'}
                        {job.options.render && ' · JS rendered'}
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <JobStatusBadge status={job.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(job.pagesCrawled)}</TableCell>
                <TableCell className="text-right">
                  <ScoreTrio scores={{ seo: job.analysis?.seo?.score, aeo: job.analysis?.aeo?.score, geo: job.analysis?.geo?.score }} />
                </TableCell>
                {!compact && (
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <CheckDot ok={job.siteChecks?.https} label="HTTPS" />
                      <CheckDot ok={job.siteChecks?.robots} label="Robots" />
                      <CheckDot ok={job.siteChecks?.sitemap} label="Sitemap" />
                    </div>
                  </TableCell>
                )}
                {!compact && (
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {duration(job.startedAt, job.finishedAt)}
                  </TableCell>
                )}
                <TableCell className="text-right text-muted-foreground">{timeAgo(job.createdAt)}</TableCell>
                {onDelete && (
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete crawl"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(job);
                      }}
                    >
                      <Trash2 className="text-muted-foreground" />
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
