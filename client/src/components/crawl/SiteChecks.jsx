import { FileCode2, Lock, Map as MapIcon } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckRow } from '@/components/shared';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';

const yesNo = (value, { warnOnFalse = false } = {}) => {
  if (value === true) return 'pass';
  if (value === false) return warnOnFalse ? 'warn' : 'fail';
  return 'na';
};

function CheckCard({ icon: Icon, title, info, passed, summary, children }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            passed ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600',
          )}
        >
          <Icon className="size-4.5" />
        </div>
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-1.5">
            {title}
            <InfoTip text={info} />
          </CardTitle>
          <CardDescription className="truncate">{summary}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="divide-y">{children}</CardContent>
    </Card>
  );
}

export function SiteChecks({ siteChecks }) {
  if (!siteChecks) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-52 rounded-xl" />
        ))}
      </div>
    );
  }

  const { https, robots, sitemap } = siteChecks;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <CheckCard
        icon={Lock}
        title="HTTPS & Security"
        info="A secure connection, a valid certificate, HTTP sent on to HTTPS, and HSTS. Google prefers secure pages and browsers warn on insecure ones."
        passed={https.passed}
        summary={https.passed ? 'Secure connection configured' : 'HTTPS setup needs attention'}
      >
        <CheckRow state={yesNo(https.usesHttps)} label="Served over HTTPS" />
        <CheckRow state={yesNo(https.validCertificate)} label="Valid SSL certificate" />
        <CheckRow state={yesNo(https.httpRedirectsToHttps)} label="HTTP redirects to HTTPS" />
        <CheckRow state={yesNo(https.hsts, { warnOnFalse: true })} label="HSTS header" />
      </CheckCard>

      <CheckCard
        icon={FileCode2}
        title="robots.txt"
        info="The file that tells crawlers what they may read. A wrong rule can hide the whole site from Google or AI."
        passed={robots.exists && !robots.blocksAllCrawlers}
        summary={robots.exists ? robots.url : `Not found${robots.status ? ` (HTTP ${robots.status})` : ''}`}
      >
        <CheckRow state={yesNo(robots.exists)} label="robots.txt present" />
        <CheckRow
          state={robots.exists ? yesNo(!robots.blocksAllCrawlers) : 'na'}
          label="Site is crawlable"
          detail={robots.blocksAllCrawlers ? 'Disallow: /' : null}
        />
        <CheckRow
          state={robots.exists ? yesNo(robots.sitemaps.length > 0, { warnOnFalse: true }) : 'na'}
          label="Declares sitemap"
          detail={robots.sitemaps.length || null}
        />
        <CheckRow state="na" label="Disallow rules" detail={robots.exists ? robots.disallowRules : '—'} />
      </CheckCard>

      <CheckCard
        icon={MapIcon}
        title="XML Sitemap"
        info="The list of pages you want indexed. It helps search engines find new and deep pages quickly."
        passed={sitemap.exists}
        summary={sitemap.exists ? sitemap.url : 'No sitemap found'}
      >
        <CheckRow state={yesNo(sitemap.exists)} label="Sitemap found" detail={sitemap.foundVia} />
        <CheckRow
          state={sitemap.exists ? yesNo(sitemap.urlCount > 0) : 'na'}
          label="URLs listed"
          detail={sitemap.exists ? formatNumber(sitemap.urlCount) : null}
        />
        <CheckRow
          state="na"
          label="Type"
          detail={sitemap.type === 'index' ? `Index (${sitemap.childSitemaps.length} sitemaps)` : sitemap.type || '—'}
        />
        <CheckRow
          state="na"
          label="Last modified"
          detail={sitemap.lastModified ? new Date(sitemap.lastModified).toLocaleDateString() : '—'}
        />
      </CheckCard>
    </div>
  );
}
