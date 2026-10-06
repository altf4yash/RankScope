import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FileText, Globe, KeyRound, Loader2, Network, ScanSearch } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const MODES = [
  { value: 'page', label: 'Single page', description: 'Analyze one URL in depth', icon: FileText },
  { value: 'site', label: 'Full website', description: 'Follow internal links & sitemap', icon: Network },
];

const PAGE_LIMITS = ['10', '25', '50', '100', '200'];
const DEPTHS = ['1', '2', '3', '5', '10'];

function OptionSwitch({ id, label, description, checked, onCheckedChange }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border bg-card p-3.5">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/**
 * Starts a crawl job. `compact` renders just the URL bar (used on the dashboard).
 */
export function CrawlForm({ compact = false }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { sites } = useSites();
  const [siteId, setSiteId] = useState(searchParams.get('siteId') ?? '');
  const [url, setUrl] = useState(searchParams.get('url') ?? '');
  const [mode, setMode] = useState('page');
  const [maxPages, setMaxPages] = useState('25');
  const [maxDepth, setMaxDepth] = useState('3');
  const [render, setRender] = useState(false);
  const [respectRobots, setRespectRobots] = useState(true);
  const [useSitemap, setUseSitemap] = useState(true);
  const [targetKeyword, setTargetKeyword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Choosing a site fills in its URL unless the user already typed one
  useEffect(() => {
    if (!siteId || !sites) return;
    const site = sites.find((entry) => entry.id === siteId);
    if (site && !url.trim()) setUrl(site.crawlDefaults?.startUrl || `https://${site.domain}`);
  }, [siteId, sites, url]);

  // A crawl of one of our sites is its audit, so it starts as the whole site at the site's own page
  // setting. Once per site chosen, so it never undoes a change made to the form afterwards
  const [appliedSiteId, setAppliedSiteId] = useState(null);
  useEffect(() => {
    if (!siteId || !sites || appliedSiteId === siteId) return;
    const site = sites.find((entry) => entry.id === siteId);
    if (!site) return;
    setAppliedSiteId(siteId);
    setMode('site');
    setMaxPages(String(site.crawlDefaults?.maxPages ?? PAGE_LIMITS.at(-1)));
  }, [siteId, sites, appliedSiteId]);
  // A site's own setting may not be one of the presets
  const pageLimits = PAGE_LIMITS.includes(maxPages)
    ? PAGE_LIMITS
    : [...PAGE_LIMITS, maxPages].sort((a, b) => Number(a) - Number(b));

  async function handleSubmit(event) {
    event.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      const { jobId } = await api.startCrawl({
        url,
        mode,
        maxPages: Number(maxPages),
        maxDepth: Number(maxDepth),
        render,
        respectRobots,
        useSitemap,
        targetKeyword: targetKeyword.trim() || undefined,
        // Links the crawl to a site we operate, which is what builds its score history
        siteId: siteId || undefined,
      });
      toast.success('Crawl started', { description: url });
      navigate(`/crawls/${jobId}`);
    } catch (err) {
      toast.error('Could not start crawl', { description: err.message });
      setSubmitting(false);
    }
  }

  const urlBar = (
    <div className="flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1">
        <Globe className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
          className="h-11 bg-card pl-9 text-base md:text-sm"
          autoFocus={!compact}
          required
          aria-label="Website URL"
        />
      </div>
      <Button type="submit" className="h-11 px-5" needs="write" disabled={submitting || !url.trim()}>
        {submitting ? <Loader2 className="animate-spin" /> : <ScanSearch />}
        {submitting ? 'Starting…' : 'Start crawl'}
      </Button>
    </div>
  );

  if (compact) {
    return (
      <form onSubmit={handleSubmit} className="space-y-3">
        {urlBar}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Mode:</span>
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setMode(m.value)}
              className={cn(
                'rounded-full border px-2.5 py-1 font-medium transition-colors',
                mode === m.value ? 'border-primary/30 bg-primary/10 text-primary' : 'bg-card hover:bg-muted',
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {sites?.length > 0 && (
        <div className="space-y-2">
          <Label className="text-sm font-medium">
            Site <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Select value={siteId || 'none'} onValueChange={(value) => setSiteId(value === 'none' ? '' : value)}>
            <SelectTrigger className="w-full bg-card">
              <SelectValue placeholder="Not linked to a site" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not linked to a site</SelectItem>
              {sites.map((site) => (
                <SelectItem key={site.id} value={site.id}>
                  {site.name} · {site.domain}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Linking a crawl to a site is what builds its score history and trend over time.
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label className="text-sm font-medium">Website URL</Label>
        {urlBar}
      </div>

      <div className="space-y-2">
        <Label htmlFor="target-keyword" className="text-sm font-medium">
          Target keyword <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <div className="relative">
          <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="target-keyword"
            value={targetKeyword}
            onChange={(e) => setTargetKeyword(e.target.value)}
            placeholder="e.g. running shoes for beginners"
            maxLength={100}
            className="bg-card pl-9"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          The SEO audit checks its density and placement. Left empty, it's detected from each page's title and H1.
        </p>
      </div>

      <div className="space-y-2">
        <Label className="text-sm font-medium">Crawl mode</Label>
        <div className="grid gap-3 sm:grid-cols-2">
          {MODES.map(({ value, label, description, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              aria-pressed={mode === value}
              className={cn(
                'flex items-start gap-3 rounded-xl border bg-card p-4 text-left transition-all',
                mode === value ? 'border-primary ring-3 ring-primary/15' : 'hover:border-foreground/20',
              )}
            >
              <div
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-lg',
                  mode === value ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                <Icon className="size-4.5" />
              </div>
              <div>
                <div className="text-sm font-semibold">{label}</div>
                <div className="text-xs text-muted-foreground">{description}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {mode === 'site' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label className="text-sm font-medium">Max pages</Label>
            <Select value={maxPages} onValueChange={setMaxPages}>
              <SelectTrigger className="w-full bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageLimits.map((n) => (
                  <SelectItem key={n} value={n}>
                    {n} pages
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium">Max link depth</Label>
            <Select value={maxDepth} onValueChange={setMaxDepth}>
              <SelectTrigger className="w-full bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEPTHS.map((n) => (
                  <SelectItem key={n} value={n}>
                    {n} {n === '1' ? 'level' : 'levels'} deep
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Label className="text-sm font-medium">Options</Label>
        <div className="grid gap-3 md:grid-cols-2">
          <OptionSwitch
            id="render"
            label="Render JavaScript"
            description="Use headless Chrome for SPAs (slower)"
            checked={render}
            onCheckedChange={setRender}
          />
          {mode === 'site' && (
            <>
              <OptionSwitch
                id="robots"
                label="Respect robots.txt"
                description="Skip URLs disallowed for crawlers"
                checked={respectRobots}
                onCheckedChange={setRespectRobots}
              />
              <OptionSwitch
                id="sitemap"
                label="Use XML sitemap"
                description="Discover pages from sitemap.xml"
                checked={useSitemap}
                onCheckedChange={setUseSitemap}
              />
            </>
          )}
        </div>
      </div>
    </form>
  );
}
