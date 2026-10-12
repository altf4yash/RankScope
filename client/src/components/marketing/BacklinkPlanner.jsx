import { useContext, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, Loader2, Mail, Search, Swords } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/InfoTip';
import { Panel } from '@/components/shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { CopyButton, ToolRunContext } from './ToolkitResults';
import { Pager, TrackActions, TrackStatus, rangeLabel, useTrackerLinks } from './TrackerKit';

/**
 * The Backlink Planner's result: real pages that would link to the site, each opened to find who to
 * write to, with an email written from that page, one click to send it from the person's own mail
 * app, and the place's status in the link tracker. Pages of 15.
 */

const PAGE_SIZE = 15;
const STATUS_WORDS = { submitted: 'Contacted', live: 'Linked' };
const SOURCE_TONE = { mention: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', cited: 'bg-primary/10 text-primary', search: 'bg-muted text-muted-foreground', platform: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' };
const STATUS_FILTERS = [
  ['all', 'All'],
  ['open', 'Not contacted yet'],
  ['submitted', 'Contacted'],
  ['live', 'Linked'],
];

/** A follow-up a week from today, as the tracker stores it. */
const inAWeek = () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

/** The person's own mail app, with the email already written. */
const mailto = (to, outreach) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(outreach?.subject ?? '')}&body=${encodeURIComponent(outreach?.body ?? '')}`;

function contactWord(row) {
  if (row.source === 'platform') return 'sign up to answer';
  if (row.contact.emails.length) return 'email found';
  if (row.contact.contactUrl) return 'contact page';
  return row.readable === false ? 'page blocks our crawler' : 'no contact found';
}

function OpportunityRow({ row, link, siteId, target, open, onToggle, onChanged, onRival }) {
  const email = row.contact.emails[0] ?? null;
  const [marking, setMarking] = useState(false);
  /** A competitor will not link: tracked on the Competitors screen, it is left out here and in every later run. */
  const markRival = async () => {
    setMarking(true);
    try {
      await api.addCompetitor(siteId, row.domain);
      toast.success(`${row.domain} is now a tracked competitor and is left out of link opportunities`);
      onRival(row.domain);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setMarking(false);
    }
  };
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 basis-full items-start gap-2 text-left sm:basis-0">
          <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium [overflow-wrap:anywhere]">{row.name}</span>
              <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', SOURCE_TONE[row.source])}>{row.sourceLabel}</span>
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {row.type} · {row.domain} · effort {row.effort.toLowerCase()}
              {row.strength != null ? ` · strength ${row.strength}/10` : ''} · {contactWord(row)}
            </span>
          </span>
        </button>
        <span className="pl-6 pt-0.5 sm:pl-0">
          <TrackStatus link={link} label={STATUS_WORDS} />
        </span>
        <Button asChild size="sm" variant="outline" className="h-7">
          <a href={row.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-3.5" /> Open page
          </a>
        </Button>
      </div>

      {open && (
        <div className="mt-3 w-0 min-w-full space-y-3 rounded-md border bg-muted/20 p-3 text-[13px]">
          {row.why && <p className="text-muted-foreground">{row.why}</p>}
          {row.pageTitle && (
            <p>
              <span className="text-xs font-medium text-muted-foreground">The page: </span>
              {row.pageTitle}
            </p>
          )}
          {row.source !== 'platform' && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Contact:</span>
              {row.contact.emails.map((address) => (
                <a key={address} href={mailto(address, row.outreach)} className="text-primary underline-offset-2 hover:underline">
                  {address}
                </a>
              ))}
              {row.contact.contactUrl && (
                <a href={row.contact.contactUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">
                  Contact page ↗
                </a>
              )}
              {row.contact.guidelinesUrl && (
                <a href={row.contact.guidelinesUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">
                  Contributor guidelines ↗
                </a>
              )}
              {!row.contact.emails.length && !row.contact.contactUrl && <span className="text-muted-foreground">None on the page: open it and look for an author or editor.</span>}
            </div>
          )}
          {row.outreach && (
            <div className="space-y-2 rounded-md border bg-background p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 text-xs">
                  <span className="text-muted-foreground">Subject: </span>
                  <span className="font-medium [overflow-wrap:anywhere]">{row.outreach.subject}</span>
                </div>
                <div className="flex gap-1.5">
                  <CopyButton text={`${row.outreach.subject}\n\n${row.outreach.body}`} />
                  {email && (
                    <Button asChild size="sm" className="h-7">
                      <a href={mailto(email, row.outreach)}>
                        <Mail className="size-3.5" /> Email it
                      </a>
                    </Button>
                  )}
                </div>
              </div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.outreach.body}</p>
              {row.angle && <p className="text-xs text-muted-foreground">Why it works: {row.angle}</p>}
            </div>
          )}
          <TrackActions
            siteId={siteId}
            link={link}
            create={{
              siteName: row.name,
              siteUrl: row.domain,
              type: row.type,
              target,
              contact: email ?? row.contact.contactUrl ?? undefined,
              // A resource page or an article naming us is where the link will appear: the crawler watches it
              url: row.watch ? row.url : undefined,
              notes: [row.sourceLabel, row.angle, `Page: ${row.url}`].filter(Boolean).join(' · '),
            }}
            step={{ label: row.source === 'platform' ? 'Mark signed up' : 'Mark contacted', patch: { status: 'submitted', followUpAt: inAWeek() }, done: 'follow-up set for a week from today' }}
            placeholder="The page with your link, once it is up"
            onChanged={onChanged}
          />
          {row.source !== 'platform' && (
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="write" disabled={marking} onClick={markRival} title="A business that sells what you sell will not link to you. It is added to Competitors and left out from now on.">
              {marking ? <Loader2 className="animate-spin" /> : <Swords />} It’s a competitor
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export function BacklinkPlannerResult({ output }) {
  const { siteId } = useContext(ToolRunContext) ?? {};
  const { byDomain, reload } = useTrackerLinks(siteId);
  // Competitors tracked on the Competitors screen, by registrable part of the domain
  const [rivals, setRivals] = useState(() => new Set());
  useEffect(() => {
    if (!siteId) return;
    api
      .competitors(siteId)
      .then((data) => setRivals(new Set((data.competitors ?? data.tracked ?? []).filter((row) => row.kind === 'competitor' && row.status === 'tracked').map((row) => row.domain))))
      .catch(() => {});
  }, [siteId]);
  const isRival = (domain) => [...rivals].some((rival) => domain === rival || domain.endsWith(`.${rival}`) || rival.endsWith(`.${domain}`));
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [source, setSource] = useState('all');
  const [contactOnly, setContactOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    return output.opportunities.filter((row) => {
      if (isRival(row.domain)) return false;
      const state = byDomain.get(row.domain)?.status ?? 'none';
      if (status === 'open' && ['submitted', 'live'].includes(state)) return false;
      if ((status === 'submitted' || status === 'live') && state !== status) return false;
      if (source !== 'all' && row.source !== source) return false;
      if (contactOnly && !row.contact.emails.length) return false;
      return !words || `${row.name} ${row.domain} ${row.type}`.toLowerCase().includes(words);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [output.opportunities, byDomain, query, status, source, contactOnly, rivals]);
  useEffect(() => setPage(1), [query, status, source, contactOnly]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const select = 'h-8 rounded-md border border-input bg-background px-2 text-[13px]';
  const by = output.counts.bySource;

  return (
    <div className="space-y-4">
      <Panel>
        <div className="px-4 py-3">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold">
            {output.counts.total} link opportunities for {output.target.replace(/^https?:\/\//, '')}
            <InfoTip text="From four real sources: articles that already name you, sites AI answers cite for your questions, pages found by web search, and journalist-request platforms. Each page was opened to find who to write to and whether it already links to you." />
          </div>
          <div className="text-xs text-muted-foreground">
            {by.mention} mention you · {by.cited} cited by AI · {by.search} by web search · {by.platform} platforms · {output.counts.withContact} with an email
          </div>
        </div>
        {output.alreadyLinking?.length > 0 && <div className="border-t px-4 py-2 text-xs text-emerald-700 dark:text-emerald-400">Already linking to you (left out): {output.alreadyLinking.join(', ')}</div>}
        {output.discovery?.note && <div className="border-t px-4 py-2 text-xs text-muted-foreground">{output.discovery.note}</div>}
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search opportunities" className="h-8 pl-8 text-[13px]" />
          </div>
          <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)} className={select}>
            {STATUS_FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select aria-label="Source" value={source} onChange={(event) => setSource(event.target.value)} className={select}>
            <option value="all">Every source</option>
            <option value="mention">Mentions you</option>
            <option value="cited">Cited by AI</option>
            <option value="search">Found by web search</option>
            <option value="platform">Journalist platforms</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={contactOnly} onChange={(event) => setContactOnly(event.target.checked)} /> With an email
          </label>
          <span className="ml-auto text-xs text-muted-foreground">{rangeLabel(page, PAGE_SIZE, rows.length)}</span>
        </div>
        <ul className="divide-y">
          {shown.map((row) => (
            <OpportunityRow
              key={row.id}
              row={row}
              link={byDomain.get(row.domain)}
              siteId={siteId}
              target={output.target}
              open={open === row.id}
              onToggle={() => setOpen(open === row.id ? null : row.id)}
              onChanged={reload}
              onRival={(domain) => setRivals((current) => new Set([...current, domain]))}
            />
          ))}
        </ul>
        <Pager page={page} pages={pages} onPage={setPage} />
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        {output.expertTopics?.length > 0 && (
          <Panel>
            <div className="px-4 py-3 text-[13px]">
              <div className="flex items-center gap-1.5 font-semibold">
                Topics to offer journalists
                <InfoTip text="What the business can credibly comment on. Use these when answering on the journalist platforms above." />
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {output.expertTopics.map((topic) => (
                  <li key={topic}>{topic}</li>
                ))}
              </ul>
            </div>
          </Panel>
        )}
        {output.linkableAsset && (
          <Panel>
            <div className="px-4 py-3 text-[13px]">
              <div className="flex items-center gap-1.5 font-semibold">
                Something worth linking to
                <InfoTip text="Original data or a report earns links on its own: journalists cite it without being asked." />
              </div>
              <p className="mt-2 text-muted-foreground">{output.linkableAsset}</p>
            </div>
          </Panel>
        )}
      </div>
      <Panel>
        <div className="px-4 py-3 text-[13px]">
          <div className="font-semibold">Never</div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {output.avoid.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </Panel>
    </div>
  );
}
