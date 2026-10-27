import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { hostnameOf } from '@/lib/format';

const kindOf = (job) => job.owner?.kind ?? (job.siteId ? 'site' : 'adhoc');

/**
 * One website, whatever the crawl was for. A site's crawls group by the site (its domain can change),
 * a competitor's by its domain, and a one-off crawl by the host it crawled.
 */
const websiteKey = (job) => {
  const kind = kindOf(job);
  if (kind === 'site') return `site:${job.siteId}`;
  if (kind === 'competitor' && job.owner?.domain) return `competitor:${job.owner.domain}`;
  return `url:${hostnameOf(job.url)}`;
};

const newestFirst = (jobs) => [...jobs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

const crawlDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/**
 * The job a report page opens on: the latest crawl of one of our sites. A one-off crawl (a test URL,
 * a site that was removed) or a competitor must never be the default just because it finished last:
 * the SEO screen once opened on a 42 for "motion-test-….invalid".
 */
export function defaultJobId(jobs) {
  const sorted = newestFirst(jobs);
  return (
    sorted.find((j) => kindOf(j) === 'site')?.id ||
    sorted.find((j) => kindOf(j) !== 'competitor')?.id ||
    sorted[0]?.id ||
    null
  );
}

/**
 * Crawl picker for report pages: first the website (its latest crawl), then, only when it has more than
 * one, which of its crawls. Listing every crawl of every website in one menu buried our site under its
 * own history and under test crawls.
 */
export function CrawlPicker({ jobs, value, onChange, label }) {
  const byWebsite = new Map();
  for (const job of newestFirst(jobs)) {
    const key = websiteKey(job);
    if (!byWebsite.has(key)) byWebsite.set(key, []);
    byWebsite.get(key).push(job);
  }
  const websites = [...byWebsite.entries()].map(([key, crawls]) => ({ key, kind: kindOf(crawls[0]), crawls, latest: crawls[0] }));

  const groups = [
    { title: 'Our sites', items: websites.filter((w) => w.kind === 'site') },
    { title: 'Competitors', items: websites.filter((w) => w.kind === 'competitor') },
    { title: 'One-off crawls', items: websites.filter((w) => w.kind !== 'site' && w.kind !== 'competitor') },
  ].filter((group) => group.items.length);

  const selected = jobs.find((j) => j.id === value);
  const website = selected ? websites.find((w) => w.key === websiteKey(selected)) : null;

  return (
    <>
      <Select value={website?.key ?? ''} onValueChange={(key) => onChange(byWebsite.get(key)[0].id)}>
        <SelectTrigger className="w-full bg-card sm:w-64" aria-label="Choose a website">
          <SelectValue placeholder="Choose a website" />
        </SelectTrigger>
        <SelectContent>
          {groups.map((group, index) => (
            <SelectGroup key={group.title}>
              {index > 0 && <SelectSeparator />}
              <SelectLabel>{group.title}</SelectLabel>
              {group.items.map((w) => (
                <SelectItem key={w.key} value={w.key}>
                  {hostnameOf(w.latest.url)} · {label(w.latest)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>

      {website && website.crawls.length > 1 && (
        <Select value={value ?? ''} onValueChange={onChange}>
          <SelectTrigger className="w-full bg-card sm:w-56" aria-label="Choose which crawl">
            <SelectValue placeholder="Choose a crawl" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>
                {website.crawls.length} crawls of {hostnameOf(website.latest.url)}
              </SelectLabel>
              {website.crawls.map((j, index) => (
                <SelectItem key={j.id} value={j.id}>
                  {index === 0 ? 'Latest · ' : ''}
                  {crawlDate(j.createdAt)} · {label(j)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </>
  );
}
