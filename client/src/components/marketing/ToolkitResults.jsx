import { createContext, useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, Copy, FileInput, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DataTable, Panel, PanelHeader, Td, Th, scoreTone } from '@/components/shell';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { PlatformBadge } from './PlanCalendar';
import { DirectoryKitResult } from './DirectoryKit';
import { BacklinkPlannerResult } from './BacklinkPlanner';
import { SocialProfilesResult } from './SocialProfiles';
import { KeywordMapResult } from './KeywordMap';
import { PressOutlets } from './PressOutlets';
import { ConversationsResult } from './Conversations';

/** The run a result belongs to, so a ready-to-paste post can be sent to Content from wherever it is shown. */
export const ToolRunContext = createContext(null);

/** Platforms whose plain post can become a content piece (the server's IMPORTABLE_PLATFORMS). */
const IMPORTABLE = new Set(['facebook', 'instagram', 'linkedin', 'x', 'google_business']);

/**
 * Sends a ready-to-paste post to Content, where it is reviewed and waits for approval like any piece.
 * Shown only for a post on a platform the content engine publishes as a plain post.
 */
function SendToContent({ block }) {
  const run = useContext(ToolRunContext);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  // Only posts: a DM reply, a comment on someone else's post or a bio is not a piece to publish
  if (!run || !block.post || !IMPORTABLE.has(block.platform)) return null;
  const open = (id) => navigate(`/marketing/${run.siteId}/content?open=${id}`);
  if (sent) {
    return (
      <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 text-primary" onClick={() => open(sent.id)}>
        <Check className="size-3.5" /> In Content
      </Button>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 shrink-0"
      needs="write"
      disabled={busy}
      title="Make it a content piece: reviewed, then approved and published like any other"
      onClick={async () => {
        setBusy(true);
        try {
          const piece = await api.importContent(run.siteId, { platform: block.platform, text: block.text, source: run.toolName });
          setSent(piece);
          toast.success(piece.status === 'pending_approval' ? 'In Content, waiting for approval' : 'In Content as a draft: it needs a fix before approval', { action: { label: 'Open', onClick: () => open(piece.id) } });
        } catch (err) {
          toast.error(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FileInput className="size-3.5" />} Send to Content
    </Button>
  );
}

/**
 * How the M7 toolkit's answers are shown. Most tools answer in sections (text, bullets, a table,
 * ready-to-paste copy); the scored and structured ones (Humaniser, Virality Engine, Story Builder, Grid
 * Planner, Persona Builder, Lead Qualifier, Directory Kit, Backlink Planner) have their own view.
 *
 * What the app measured is shown as the app's: lengths against limits, phrases that read as AI, figures
 * a rewrite added or dropped. None of it is the model grading itself.
 */

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    toast.error('Could not copy; select the text instead');
  }
}

export function CopyButton({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 shrink-0"
      onClick={async () => {
        await copyText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {label}
    </Button>
  );
}

function Note({ tone = 'warning', children }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-xs', tone === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-400')}>
      <AlertTriangle className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Phrases the app found that read as AI or template, quoted. */
function Tells({ tells }) {
  if (!tells?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-[11px] text-muted-foreground">Reads as AI:</span>
      {tells.map((tell) => (
        <span key={tell.text} title={tell.why} className="max-w-full truncate rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">
          {tell.text}
        </span>
      ))}
    </div>
  );
}

/** What a rewrite added or dropped, which a person pasting it would not notice. */
function Guards({ value }) {
  if (!value) return null;
  return (
    <>
      {value.addedFigures?.length > 0 && <Note tone="danger">Adds a figure you did not give: {value.addedFigures.join(', ')}. Check it or take it out.</Note>}
      {value.addedNames?.length > 0 && <Note tone="danger">Adds a name you did not use: {value.addedNames.join(', ')}.</Note>}
      {value.lostFigures?.length > 0 && <Note>Drops a figure from your text: {value.lostFigures.join(', ')}.</Note>}
      {value.lostLinks?.length > 0 && <Note>Drops a link from your text: {value.lostLinks.join(', ')}.</Note>}
    </>
  );
}

/** One ready-to-paste block, with what the app measured about it. */
export function CopyBlock({ block, children }) {
  return (
    <div className="min-w-0 space-y-2 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {block.platform && <PlatformBadge platform={block.platform} />}
          <span className="min-w-0 break-words text-[13px] font-medium">{block.label}</span>
          {block.length != null && (
            <span className={cn('text-[11px] tabular-nums', block.over ? 'font-medium text-red-600 dark:text-red-400' : 'text-muted-foreground')}>
              {block.length.toLocaleString('en-IN')}
              {block.limit ? ` / ${block.limit.toLocaleString('en-IN')}` : ''} chars
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <SendToContent block={block} />
          <CopyButton text={block.text} />
        </div>
      </div>
      <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{block.text}</p>
      <Tells tells={block.tells} />
      {block.over && <Note tone="danger">Over the {block.limit.toLocaleString('en-IN')}-character limit: the platform will cut or refuse it.</Note>}
      {block.invented?.length > 0 && <Note tone="danger">Uses a figure not in what you gave: {block.invented.join(', ')}.</Note>}
      {block.removed && <Note>{block.removed}</Note>}
      {block.unmarkedQuote && <Note>{block.unmarkedQuote}</Note>}
      {block.hashtags && !block.hashtags.ok && <Note>{block.hashtags.count} hashtags; this platform works best with {block.hashtags.range[0]}–{block.hashtags.range[1]}.</Note>}
      {children}
    </div>
  );
}

function SimpleTable({ columns, rows }) {
  return (
    <div className="w-0 min-w-full overflow-x-auto rounded-md border">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} className="whitespace-nowrap border-b bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index} className="align-top">
              {cells.map((cell, column) => (
                <td key={column} className={cn('border-b px-2.5 py-1.5', column === 0 ? 'min-w-[120px] font-medium' : 'min-w-[160px]')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Bullets = ({ items, className }) =>
  items?.length ? (
    <ul className={cn('list-disc space-y-1 pl-5 text-[13px]', className)}>
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  ) : null;

/** The shared shape: a summary, then headed sections. */
export function SectionsResult({ output }) {
  return (
    <div className="space-y-4">
      {output.summary && <p className="rounded-md border bg-card p-4 text-[13px] leading-relaxed">{output.summary}</p>}
      {output.sections.map((section, index) => (
        <Panel key={index}>
          <PanelHeader title={section.heading} />
          <div className="space-y-3 p-4">
            {section.text && <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{section.text}</p>}
            <Bullets items={section.bullets} />
            {section.table && <SimpleTable columns={section.table.columns} rows={section.table.rows} />}
            {section.copy.length > 0 && (
              <div className={cn('grid gap-3', section.copy.length > 1 && 'lg:grid-cols-2')}>
                {section.copy.map((block, blockIndex) => (
                  <CopyBlock key={blockIndex} block={block} />
                ))}
              </div>
            )}
          </div>
        </Panel>
      ))}
      {output.jsonLd && (
        <Panel>
          <PanelHeader title="Structured data for your website" actions={<CopyButton text={output.jsonLd} />} />
          <p className="px-4 pt-3 text-xs text-muted-foreground">Built by the app from your verified facts. Replace the [placeholders] with your real profile links, then add it to the home page.</p>
          <pre className="m-4 mt-2 overflow-x-auto rounded-md bg-muted/50 p-3 text-xs">{output.jsonLd}</pre>
        </Panel>
      )}
    </div>
  );
}

function Score({ label, value, hint }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn('text-3xl font-semibold tabular-nums', scoreTone(value))}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function HumaniseResult({ output }) {
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title="How natural it reads" description="Counted by the app from the phrases it finds: 100 with none, 10 off for each." />
        <div className="flex flex-wrap gap-8 p-4">
          <Score label="Yours" value={output.before.score} hint={`${output.before.count} phrase${output.before.count === 1 ? '' : 's'} found`} />
          <Score label="Rewrite" value={output.rewrite.score} hint={`${output.rewrite.tells.length} left`} />
        </div>
      </Panel>
      {output.tells.length > 0 && (
        <Panel>
          <PanelHeader title="What reads as AI" description="Each one is quoted from your text." />
          <ul className="divide-y">
            {output.tells.map((tell, index) => (
              <li key={index} className="space-y-0.5 px-4 py-2 text-[13px]">
                <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-400">{tell.text}</span>
                <span className="ml-2 text-muted-foreground">{tell.why}</span>
                {tell.fix && <div className="text-xs">Instead: {tell.fix}</div>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <CopyBlock block={{ label: 'Rewrite', platform: output.platform, post: true, ...output.rewrite, tells: output.rewrite.tells }}>
        <Guards value={output.rewrite} />
      </CopyBlock>
      {output.variants.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          {output.variants.map((variant, index) => (
            <CopyBlock key={index} block={{ label: `${variant.label} · ${variant.score}`, platform: output.platform, post: true, ...variant }}>
              <Guards value={variant} />
            </CopyBlock>
          ))}
        </div>
      )}
    </div>
  );
}

function Signals({ signals }) {
  return (
    <ul className="space-y-1.5">
      {signals.map((signal) => (
        <li key={signal.id} className="flex min-w-0 items-start gap-1.5 text-[13px]">
          <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', signal.passed ? 'bg-emerald-500' : 'bg-amber-500')} />
          <span className="min-w-0">
            <span className="font-medium">{signal.label}</span>
            <span className="block text-xs text-muted-foreground">{signal.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ViralityResult({ output }) {
  return (
    <div className="space-y-4">
      {output.verdict && <p className="rounded-md border bg-card p-4 text-[13px]">{output.verdict}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title={<span>Your draft · <span className={scoreTone(output.before.score)}>{output.before.score}</span></span>} description="Scored by the app on the final check's signals" />
          <div className="space-y-3 p-4">
            <Signals signals={output.before.signals} />
            <Tells tells={output.before.tells} />
          </div>
        </Panel>
        {output.rewrite && (
          <Panel>
            <PanelHeader title={<span>Rewrite · <span className={scoreTone(output.rewrite.score)}>{output.rewrite.score}</span></span>} description="The same signals" />
            <div className="p-4">
              <Signals signals={output.rewrite.signals} />
            </div>
          </Panel>
        )}
      </div>
      {output.fixes.length > 0 && (
        <Panel>
          <PanelHeader title="What to fix" />
          <ol className="list-decimal space-y-1 py-3 pl-9 pr-4 text-[13px]">
            {output.fixes.map((fix) => (
              <li key={fix}>{fix}</li>
            ))}
          </ol>
        </Panel>
      )}
      {output.rewrite && (
        <CopyBlock block={{ label: 'Stronger version', platform: output.platform, post: true, text: output.rewrite.text, tells: output.rewrite.tells }}>
          {output.worse && <Note tone="danger">The rewrite scores lower than your draft. Keep yours, or take only the fixes above.</Note>}
          <Guards value={output.rewrite} />
        </CopyBlock>
      )}
    </div>
  );
}

function StoriesResult({ output }) {
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title={output.title || 'Story'} description={`${output.frames.length} frames${output.postTime ? ` · post ${output.postTime}` : ''}`} />
        <div className="flex gap-3 overflow-x-auto p-4">
          {output.frames.map((frame) => (
            <div key={frame.n} className="flex aspect-[9/16] w-40 shrink-0 flex-col gap-2 rounded-xl border bg-muted/40 p-3">
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {frame.n} · {frame.type}
              </div>
              <div className={cn('flex flex-1 items-center text-sm font-semibold leading-snug', frame.tooLong && 'text-red-600 dark:text-red-400')}>{frame.text}</div>
              {frame.sticker !== 'None' && (
                <div className="rounded-md bg-background p-1.5 text-[11px] shadow-sm">
                  <span className="font-medium">{frame.sticker}</span>
                  {frame.stickerContent && <span className="block text-muted-foreground">{frame.stickerContent}</span>}
                </div>
              )}
            </div>
          ))}
        </div>
        <ul className="divide-y border-t">
          {output.frames.map((frame) => (
            <li key={frame.n} className="space-y-1 px-4 py-2 text-[13px]">
              <span className="font-medium">Frame {frame.n}:</span> {frame.visual}
              {frame.note && <div className="text-xs text-muted-foreground">{frame.note}</div>}
              {frame.tooLong && <Note>{frame.words} words of on-screen text: keep it to 12 or fewer.</Note>}
              {frame.unsupported && <Note>{frame.unsupported} Removed.</Note>}
            </li>
          ))}
        </ul>
      </Panel>
      {output.short && <Note>{output.short}</Note>}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Save to a Highlight" />
          <p className="p-4 text-[13px]">
            <span className="font-medium">{output.highlight.name}</span>
            {output.highlight.cover && <span className="text-muted-foreground"> · cover: {output.highlight.cover}</span>}
          </p>
        </Panel>
        <CopyBlock block={{ label: 'DM to everyone who replies', ...output.dmFollowup }} />
      </div>
    </div>
  );
}

function GridResult({ output }) {
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title={output.theme || 'Grid'} description="Tile 1 is top-left, the newest post" />
        <div className="p-4">
          <div className="grid max-w-md grid-cols-3 gap-1 rounded-md border bg-border p-1">
            {output.tiles.map((tile) => (
              <div key={tile.slot} className="flex aspect-[4/5] flex-col justify-between overflow-hidden p-2" style={{ background: tile.bg, color: tile.fg }}>
                <span className="text-[9px] font-medium uppercase tracking-wide opacity-80">{tile.format}</span>
                <span className="text-xs font-bold leading-tight sm:text-sm">{tile.headline}</span>
                <span className="text-[9px] opacity-70">
                  {tile.slot}
                  {tile.leadCapture ? ' · lead' : ''}
                </span>
              </div>
            ))}
          </div>
          {output.warnings.length > 0 && <div className="mt-3 space-y-1">{output.warnings.map((line) => <Note key={line}>{line}</Note>)}</div>}
        </div>
      </Panel>
      <Panel>
        <PanelHeader title="Tile by tile" />
        <ul className="divide-y">
          {output.tiles.map((tile) => (
            <li key={tile.slot} className="space-y-0.5 px-4 py-2 text-[13px]">
              <span className="font-medium">
                {tile.slot}. {tile.format}: {tile.headline}
              </span>
              <div className="text-muted-foreground">{tile.visual}</div>
              {tile.captionHook && <div>Caption starts: “{tile.captionHook}”</div>}
              {tile.fgFixed && <Note>The suggested text colour was unreadable on its background; changed to {tile.fg}.</Note>}
              {tile.longHeadline && <Note>Headline is over 6 words.</Note>}
            </li>
          ))}
        </ul>
      </Panel>
      <Bullets items={output.notes} className="text-muted-foreground" />
    </div>
  );
}

function PersonasResult({ output }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {output.basedOn ? `Built from ${output.basedOn} lead${output.basedOn === 1 ? '' : 's'}, sent as patterns only.` : 'Built from the brand only: a starting hypothesis to check against real leads.'}
        {output.removed ? ` ${output.removed} line${output.removed === 1 ? '' : 's'} naming a sensitive trait ${output.removed === 1 ? 'was' : 'were'} removed.` : ''}
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        {output.personas.map((persona) => (
          <Panel key={persona.name}>
            <PanelHeader title={persona.name} description={[persona.segment, persona.share, persona.exists ? 'already on the brand' : null].filter(Boolean).join(' · ')} />
            <div className="space-y-2 p-4 text-[13px]">
              {persona.who && <p>{persona.who}</p>}
              {[
                ['Wants', persona.goals],
                ['Worries', persona.worries],
                ['Acts when', persona.triggers],
                ['Content that works', persona.content],
                ['Words they use', persona.words],
              ]
                .filter(([, list]) => list?.length)
                .map(([label, list]) => (
                  <div key={label}>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
                    <Bullets items={list} />
                  </div>
                ))}
              {persona.objections.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Objections</div>
                  {persona.objections.map((row) => (
                    <p key={row.objection}>
                      <span className="font-medium">“{row.objection}”</span> {row.answer}
                    </p>
                  ))}
                </div>
              )}
              {persona.channels.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {persona.channels.map((channel) => (
                    <PlatformBadge key={channel} platform={channel} />
                  ))}
                </div>
              )}
              {persona.closing && <p className="rounded-md bg-muted/40 p-2">How to close: {persona.closing}</p>}
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}

const INTENT_TONE = { hot: 'bg-red-500/10 text-red-600 dark:text-red-400', warm: 'bg-amber-500/10 text-amber-700 dark:text-amber-400', cold: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' };

function QualifyResult({ output }) {
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title={output.name || output.handle || 'Lead'} description={`${output.segment}${output.segmentKnown ? '' : ' (not one of your personas)'} · ${output.need}`} actions={<span className={cn('rounded-full px-2 py-0.5 text-xs font-medium uppercase', INTENT_TONE[output.intent])}>{output.intent}</span>} />
        <div className="space-y-3 p-4 text-[13px]">
          {output.summary && <p>{output.summary}</p>}
          {output.redFlags.length > 0 && <div className="space-y-1">{output.redFlags.map((flag) => <Note key={flag} tone="danger">{flag}</Note>)}</div>}
          {output.questions.length > 0 && (
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ask them</div>
              <Bullets items={output.questions} />
            </div>
          )}
          {output.capture.length > 0 && (
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Collect before handing over</div>
              <Bullets items={output.capture} />
            </div>
          )}
          {output.handoff && <p className="text-muted-foreground">Hand over: {output.handoff}</p>}
        </div>
      </Panel>
      <CopyBlock block={{ label: 'Reply to send now', platform: output.platform, ...output.nextMessage }} />
    </div>
  );
}

function DirectoryResult({ output }) {
  // Version 2: the catalog with each directory's own form; older runs keep the view they were made for
  if (output.version === 2) return <DirectoryKitResult output={output} />;
  const napText = Object.values(output.nap).join('\n');
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title="Name, address and phone" actions={<CopyButton text={napText} />} />
        <p className="px-4 pt-3 text-xs text-muted-foreground">Use these exactly, character for character, on every listing. From Brand → Facts.</p>
        <dl className="grid gap-x-4 gap-y-1 p-4 pt-2 text-[13px] sm:grid-cols-[100px_minmax(0,1fr)]">
          {Object.entries(output.nap).map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="capitalize text-muted-foreground">{key}</dt>
              <dd className={cn('min-w-0 break-words', output.napMissing.includes(key) && 'text-amber-700 dark:text-amber-400')}>{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-3">
        {Object.entries(output.descriptions).map(([key, entry]) => (
          <CopyBlock key={key} block={{ label: `${key[0].toUpperCase()}${key.slice(1)} description`, ...entry }} />
        ))}
      </div>
      <Panel>
        <PanelHeader title={`Directories (${output.directories.length})`} description={output.dropped ? `Highest priority first · ${output.dropped} left out (no real domain, or repeated)` : 'Highest priority first'} />
        <DataTable>
          <thead>
            <tr>
              <Th className="min-w-[160px]">Directory</Th>
              <Th className="min-w-[90px]">Priority</Th>
              <Th className="hidden min-w-[260px] md:table-cell">What to fill</Th>
            </tr>
          </thead>
          <tbody>
            {output.directories.map((row) => (
              <tr key={row.url} className="align-top">
                <Td>
                  <div className="font-medium">{row.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {row.url} · {row.type} · {row.cost}
                    {row.tracked ? ' · in the tracker' : ''}
                  </div>
                  <div className="mt-1 text-xs md:hidden">{row.fill}</div>
                </Td>
                <Td className="text-[13px]">{row.priority}</Td>
                <Td className="hidden text-[13px] md:table-cell">{row.fill}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Categories and keywords" />
          <div className="flex flex-wrap gap-1.5 p-4">
            {[...output.categories, ...output.keywords].map((entry) => (
              <span key={entry} className="rounded-full border px-2 py-0.5 text-[11px]">
                {entry}
              </span>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="Consistency rules" />
          <Bullets items={output.rules} className="p-4 pl-9" />
        </Panel>
      </div>
    </div>
  );
}

function BacklinksResult({ output }) {
  // Version 2: real pages with their contacts and tracker steps; older runs keep the view they were made for
  if (output.version === 2) return <BacklinkPlannerResult output={output} />;
  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title={`Opportunities (${output.opportunities.length})`} description={`For ${output.target}`} />
        <DataTable>
          <thead>
            <tr>
              <Th className="min-w-[180px]">Site</Th>
              <Th className="min-w-[80px]">Effort</Th>
              <Th className="hidden min-w-[260px] md:table-cell">How</Th>
            </tr>
          </thead>
          <tbody>
            {output.opportunities.map((row, index) => (
              <tr key={index} className="align-top">
                <Td>
                  <div className="font-medium">{row.site}</div>
                  <div className="text-xs text-muted-foreground">{row.type}</div>
                  <div className="mt-1 text-xs md:hidden">{row.how}</div>
                </Td>
                <Td className="text-[13px]">{row.effort}</Td>
                <Td className="hidden text-[13px] md:table-cell">{row.how}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </Panel>
      {output.outreach.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          {output.outreach.map((row, index) => (
            <CopyBlock key={index} block={{ label: `${row.for}: ${row.subject}`, text: `Subject: ${row.subject}\n\n${row.body}`, tells: row.tells }} />
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {output.linkableAsset && (
          <Panel>
            <PanelHeader title="Something worth linking to" />
            <p className="p-4 text-[13px]">{output.linkableAsset}</p>
          </Panel>
        )}
        <Panel>
          <PanelHeader title="Never" description="Always included" />
          <Bullets items={output.avoid} className="p-4 pl-9" />
        </Panel>
      </div>
    </div>
  );
}

export const TOOLKIT_RENDERERS = {
  humanise: HumaniseResult,
  virality: ViralityResult,
  stories: StoriesResult,
  grid: GridResult,
  personas: PersonasResult,
  qualify: QualifyResult,
  directory: DirectoryResult,
  backlinks: BacklinksResult,
  // Version 2 reads the live profiles; older runs answered in the sections shape
  // Version 2 adds the outlets and wire services under the release
  pr: ({ output }) => (
    <div className="space-y-4">
      <SectionsResult output={output} />
      {output.version === 2 && <PressOutlets output={output} />}
    </div>
  ),
  comment: ({ output }) => (output.version === 2 ? <ConversationsResult output={output} /> : <SectionsResult output={output} />),
  keywords: ({ output }) => (output.version === 2 ? <KeywordMapResult output={output} /> : <SectionsResult output={output} />),
  socialseo: ({ output }) => (output.version === 2 ? <SocialProfilesResult output={output} /> : <SectionsResult output={output} />),
};
