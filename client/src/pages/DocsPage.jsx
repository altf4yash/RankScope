import { Fragment, useMemo, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, ExternalLink, Lightbulb, PlayCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PageTitle } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useAssistantName } from '@/hooks/useAssistantName';
import { DOC_GROUPS, DOCS, docBySlug } from '@/lib/docs';
import { glossaryTerms } from '@/lib/help';
import { cn } from '@/lib/utils';

/**
 * The help center: `/docs` lists the guides, `/docs/:slug` shows one. The guides are data
 * (`lib/docs.js`); this file only lays them out. Screenshots open full size on a click, and videos
 * play muted inline with their poster frame until pressed.
 */

/** `{assistant}` → the assistant's configured name, everywhere a guide's text is shown. */
function useFill() {
  const name = useAssistantName();
  return (text) => String(text ?? '').replaceAll('{assistant}', name);
}

/** A guide's line: `**bold**` becomes bold; nothing else is interpreted. */
function Rich({ text }) {
  const fill = useFill();
  const parts = fill(text).split(/\*\*(.+?)\*\*/g);
  return parts.map((part, index) => (index % 2 ? <strong key={index} className="font-semibold text-foreground">{part}</strong> : <Fragment key={index}>{part}</Fragment>));
}

const textOf = (doc) =>
  [doc.title, doc.summary, ...doc.sections.flatMap((section) => [section.title, ...[section.text ?? []].flat(), ...(section.steps ?? []), ...(section.items ?? []).flat(), section.tip ?? ''])]
    .join(' ')
    .toLowerCase();

export function DocsPage() {
  const { slug } = useParams();
  if (!slug) return <DocsIndex />;
  const doc = docBySlug(slug);
  if (!doc) {
    return (
      <EmptyState
        icon={BookOpen}
        title="Guide not found"
        description="That guide does not exist, or it has moved."
        action={
          <Button asChild size="sm">
            <Link to="/docs">All guides</Link>
          </Button>
        }
      />
    );
  }
  return <DocArticle key={doc.slug} doc={doc} />;
}

// -----------------------------------------------------------------------------------------------------
// Index

function DocsIndex() {
  const fill = useFill();
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // A few dozen short guides: filtering on every keystroke is cheaper than memoising it
  const matches = DOCS.filter((doc) => {
    const text = fill(textOf(doc)).toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const welcome = docBySlug('welcome');

  return (
    <>
      <PageTitle title="Help center" description="How every screen works, with screenshots and short videos. New here? Start with the tour." />

      <div className="relative mb-6 max-w-xl">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the guides, e.g. “approve a post” or “striking distance”" className="h-10 pl-9 text-sm" aria-label="Search the guides" />
      </div>

      {!words.length && (
        <section className="mb-8 grid gap-5 rounded-xl border bg-card p-4 sm:p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-center">
          <MediaFigure media={welcome.media} bare />
          <div className="min-w-0 space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">Start here</p>
            <h2 className="text-lg font-semibold tracking-tight">{welcome.title}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{welcome.summary} Then set up your first site in six steps.</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link to="/docs/welcome">
                  <PlayCircle className="size-3.5" /> Take the tour
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/docs/first-steps">Set up a site</Link>
              </Button>
            </div>
          </div>
        </section>
      )}

      {DOC_GROUPS.map((group) => {
        const docs = matches.filter((doc) => doc.group === group);
        if (!docs.length) return null;
        return (
          <section key={group} className="mb-7">
            <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {docs.map((doc) => (
                <Link key={doc.slug} to={`/docs/${doc.slug}`} className="group flex min-w-0 gap-3 rounded-lg border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-muted/30">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <doc.icon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-[13px] font-semibold">
                      {fill(doc.title)}
                      {doc.media?.type === 'video' && <PlayCircle className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has a video" />}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{fill(doc.summary)}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}

      {!matches.length && <p className="text-sm text-muted-foreground">No guide mentions “{query}”. Try a shorter word, or ask the assistant at the bottom right.</p>}
    </>
  );
}

// -----------------------------------------------------------------------------------------------------
// One guide

function DocArticle({ doc }) {
  const fill = useFill();
  const index = DOCS.indexOf(doc);
  const previous = DOCS[index - 1];
  const next = DOCS[index + 1];

  return (
    <div className="grid gap-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <GuideNav />

      <article className="min-w-0 max-w-3xl">
        <Link to="/docs" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground lg:hidden">
          <ArrowLeft className="size-3.5" /> All guides
        </Link>
        <PageTitle
          title={fill(doc.title)}
          description={fill(doc.summary)}
          info={null}
          actions={
            doc.open && (
              <Button asChild size="sm" variant="outline">
                <Link to={doc.open}>
                  Open this screen <ExternalLink className="size-3.5" />
                </Link>
              </Button>
            )
          }
        />

        {doc.media && <MediaFigure media={doc.media} />}
        {doc.flow && <FlowDiagram />}

        <div className="mt-6 space-y-8">
          {doc.sections.map((section) => (
            <Section key={section.title} section={section} />
          ))}
          {doc.glossary && <Glossary />}
        </div>

        <nav className="mt-10 grid gap-3 border-t pt-5 sm:grid-cols-2" aria-label="More guides">
          {previous ? <PagerLink doc={previous} direction="previous" /> : <span />}
          {next && <PagerLink doc={next} direction="next" />}
        </nav>
      </article>
    </div>
  );
}

function Section({ section }) {
  const paragraphs = [section.text ?? []].flat();
  return (
    <section className="space-y-3">
      <h2 className="text-[15px] font-semibold tracking-tight">
        <Rich text={section.title} />
      </h2>
      {section.media && <MediaFigure media={section.media} />}
      {paragraphs.map((text) => (
        <p key={text} className="text-sm leading-relaxed text-muted-foreground">
          <Rich text={text} />
        </p>
      ))}
      {section.steps && (
        <ol className="space-y-2.5">
          {section.steps.map((step, index) => (
            <li key={step} className="flex gap-3 text-sm leading-relaxed text-muted-foreground">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary">{index + 1}</span>
              <span className="min-w-0 pt-0.5">
                <Rich text={step} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {section.items && (
        <dl className="divide-y rounded-lg border bg-card">
          {section.items.map(([label, text]) => (
            <div key={label} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
              <dt className="text-[13px] font-medium">
                <Rich text={label} />
              </dt>
              <dd className="min-w-0 text-[13px] leading-relaxed text-muted-foreground">
                <Rich text={text} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {section.tip && (
        <p className="flex gap-2.5 rounded-lg bg-primary/5 px-3.5 py-2.5 text-[13px] leading-relaxed text-foreground/80 ring-1 ring-primary/15">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0">
            <Rich text={section.tip} />
          </span>
        </p>
      )}
    </section>
  );
}

/** Every guide, grouped like the sidebar. Desktop only; phones get "All guides" and the pager. */
function GuideNav() {
  const fill = useFill();
  return (
    <nav className="hidden lg:block" aria-label="Guides">
      <div className="sticky top-16 max-h-[calc(100svh-5rem)] space-y-4 overflow-y-auto pb-6 pr-1">
        <Link to="/docs" className="flex items-center gap-1.5 px-2 text-[13px] font-semibold hover:text-primary">
          <BookOpen className="size-4" /> Help center
        </Link>
        {DOC_GROUPS.map((group) => (
          <div key={group} className="space-y-0.5">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">{group}</p>
            {DOCS.filter((doc) => doc.group === group).map((doc) => (
              <NavLink
                key={doc.slug}
                to={`/docs/${doc.slug}`}
                className={({ isActive }) =>
                  cn('block truncate rounded-md px-2 py-1 text-[13px] transition-colors', isActive ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')
                }
              >
                {fill(doc.title)}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
}

function PagerLink({ doc, direction }) {
  const fill = useFill();
  const next = direction === 'next';
  return (
    <Link to={`/docs/${doc.slug}`} className={cn('group min-w-0 rounded-lg border p-3 transition-colors hover:border-primary/40 hover:bg-muted/30', next && 'sm:col-start-2 sm:text-right')}>
      <span className={cn('flex items-center gap-1 text-[11px] uppercase tracking-wide text-muted-foreground', next && 'sm:justify-end')}>
        {!next && <ArrowLeft className="size-3" />}
        {next ? 'Next' : 'Previous'}
        {next && <ArrowRight className="size-3" />}
      </span>
      <span className="mt-0.5 block truncate text-[13px] font-medium group-hover:text-primary">{fill(doc.title)}</span>
    </Link>
  );
}

// -----------------------------------------------------------------------------------------------------
// Media

/**
 * A screenshot or a walkthrough video in a browser-like frame. A screenshot opens full size on a click;
 * a file that fails to load hides itself rather than leaving a broken frame.
 */
function MediaFigure({ media, bare = false }) {
  const fill = useFill();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const caption = fill(media.caption);

  return (
    <figure className={cn('min-w-0', !bare && 'mt-1')}>
      <div className="overflow-hidden rounded-lg border bg-muted/30 shadow-sm">
        <div className="flex h-6 items-center gap-1.5 border-b bg-muted/50 px-2.5" aria-hidden="true">
          <span className="size-2 rounded-full bg-muted-foreground/25" />
          <span className="size-2 rounded-full bg-muted-foreground/25" />
          <span className="size-2 rounded-full bg-muted-foreground/25" />
        </div>
        {media.type === 'video' ? (
          <video src={media.src} poster={media.poster} controls muted playsInline preload="none" width={1440} height={900} className="block aspect-[16/10] h-auto w-full bg-background" onError={() => setFailed(true)} aria-label={caption}>
            {caption}
          </video>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="block w-full cursor-zoom-in" aria-label={`Open full size: ${caption}`}>
            <img src={media.src} alt={caption} loading="lazy" width={1440} height={900} className="block aspect-[16/10] h-auto w-full object-cover object-top" onError={() => setFailed(true)} />
          </button>
        )}
      </div>
      {!bare && caption && <figcaption className="mt-2 text-xs text-muted-foreground">{caption}</figcaption>}

      {media.type === 'image' && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="p-2 pt-10 sm:max-w-[min(1440px,calc(100%-2rem))]">
            <DialogTitle className="sr-only">{caption}</DialogTitle>
            <img src={media.src} alt={caption} className="mx-auto h-auto max-h-[calc(100dvh-6rem)] w-auto max-w-full rounded-md object-contain" />
            <p className="px-1 pb-1 text-xs text-muted-foreground">{caption}</p>
          </DialogContent>
        </Dialog>
      )}
    </figure>
  );
}

/** The welcome guide's picture of how the parts fit: one loop from reading the site to measuring it. */
const FLOW = [
  ['Crawl', 'Read every page like Google does'],
  ['Score', 'SEO, AEO and GEO checks'],
  ['Find gaps', 'What competitors do better'],
  ['Write', 'Articles and posts that close them'],
  ['Approve', 'A person checks the exact words'],
  ['Publish & measure', 'Post, then track what moved'],
];

function FlowDiagram() {
  return (
    <div className="mt-6 rounded-lg border bg-card p-4">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">How it fits together</p>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {FLOW.map(([title, text], index) => (
          <li key={title} className="relative flex min-w-0 flex-col rounded-md bg-muted/40 p-2.5">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground tabular-nums">{index + 1}</span>
              <span className="min-w-0">{title}</span>
            </span>
            <span className="mt-1 text-xs leading-snug text-muted-foreground">{text}</span>
            {index < FLOW.length - 1 && <ChevronRight className="absolute -right-2.5 top-1/2 z-10 hidden size-4 -translate-y-1/2 text-muted-foreground/60 lg:block" aria-hidden="true" />}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">Then it starts again: the next crawl shows what improved, and the agent picks the next gap.</p>
    </div>
  );
}

function Glossary() {
  const [query, setQuery] = useState('');
  const terms = useMemo(() => glossaryTerms(), []);
  const needle = query.trim().toLowerCase();
  const shown = needle ? terms.filter(({ term, text }) => `${term} ${text}`.toLowerCase().includes(needle)) : terms;
  return (
    <section className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a term…" className="h-8 pl-8 text-[13px]" aria-label="Find a term" />
      </div>
      <dl className="divide-y rounded-lg border bg-card">
        {shown.map(({ term, text }) => (
          <div key={term} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
            <dt className="text-[13px] font-medium">{term}</dt>
            <dd className="min-w-0 text-[13px] leading-relaxed text-muted-foreground">{text}</dd>
          </div>
        ))}
        {!shown.length && <p className="px-4 py-3 text-[13px] text-muted-foreground">No term matches “{query}”.</p>}
      </dl>
    </section>
  );
}
