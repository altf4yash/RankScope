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
import { hostnameOf, timeAgo } from '@/lib/format';

const isCompetitor = (job) => job.owner?.kind === 'competitor';

/**
 * The job a report page opens on: our latest crawl. Competitor crawls are analyzed too, but one of
 * them must never be the default just because it finished last.
 */
export function defaultJobId(jobs) {
  return jobs.find((j) => !isCompetitor(j))?.id || jobs[0]?.id || null;
}

/** Crawl picker for report pages, with our sites and competitors in separate groups. */
export function CrawlPicker({ jobs, value, onChange, label }) {
  const groups = [
    { title: 'Our sites', items: jobs.filter((j) => !isCompetitor(j)) },
    { title: 'Competitors', items: jobs.filter(isCompetitor) },
  ].filter((group) => group.items.length);

  return (
    <Select value={value ?? ''} onValueChange={onChange}>
      <SelectTrigger className="w-full bg-card sm:w-80" aria-label="Choose a crawl">
        <SelectValue placeholder="Choose a crawl" />
      </SelectTrigger>
      <SelectContent>
        {groups.map((group, index) => (
          <SelectGroup key={group.title}>
            {index > 0 && <SelectSeparator />}
            <SelectLabel>{group.title}</SelectLabel>
            {group.items.map((j) => (
              <SelectItem key={j.id} value={j.id}>
                {hostnameOf(j.url)} · {label(j)} · {timeAgo(j.createdAt)}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
