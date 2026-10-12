import { ExternalLink, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/InfoTip';
import { Panel } from '@/components/shell';

/**
 * Press Release distribution (M10): outlets that cover the story, each opened for a contact, with the
 * pitch ready to send from the person's own mail app; then the wire services with their cost.
 */

/** The pitch's first line is its subject when it starts "Subject:". */
function splitPitch(pitch) {
  const text = String(pitch ?? '').trim();
  const match = text.match(/^subject:\s*(.+)\n+([\s\S]*)$/i);
  return match ? { subject: match[1].trim(), body: match[2].trim() } : { subject: '', body: text };
}

export function PressOutlets({ output }) {
  const pitch = splitPitch(output.pitch);
  const mailto = (to) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(pitch.subject)}&body=${encodeURIComponent(pitch.body)}`;
  return (
    <div className="space-y-4">
      <Panel>
        <div className="border-b px-4 py-2.5">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            Where to pitch it ({output.outlets.length})
            <InfoTip text="Outlets found by web search for this story, each page opened to find who to write to. Email the pitch from your own mail app; coverage that names you is picked up by the news-mentions task." />
          </h2>
          {output.outletNote && <p className="text-xs text-muted-foreground">{output.outletNote}</p>}
        </div>
        {output.outlets.length ? (
          <ul className="divide-y">
            {output.outlets.map((row) => (
              <li key={row.url} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-2.5 text-[13px]">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="font-medium">{row.name}</div>
                  <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {[row.beat, row.domain].filter(Boolean).join(' · ')}
                    {row.emails[0] ? ` · ${row.emails[0]}` : row.contactUrl ? ' · contact page' : ' · no contact found'}
                  </div>
                  {row.why && <div className="mt-0.5 text-xs text-muted-foreground">{row.why}</div>}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {row.emails[0] && pitch.body && (
                    <Button asChild size="sm" className="h-7">
                      <a href={mailto(row.emails[0])}>
                        <Mail className="size-3.5" /> Email the pitch
                      </a>
                    </Button>
                  )}
                  <Button asChild size="sm" variant="outline" className="h-7">
                    <a href={row.contactUrl ?? row.url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="size-3.5" /> {row.contactUrl ? 'Contact page' : 'Open'}
                    </a>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-4 text-xs text-muted-foreground">No outlets searched for this release.</p>
        )}
      </Panel>
      <Panel>
        <div className="border-b px-4 py-2.5">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            Wire services
            <InfoTip text="Paid distribution posts the release on news sites as a press release (labelled as such). Earned coverage from the outlets above is worth more; a wire is an extra." />
          </h2>
        </div>
        <ul className="divide-y">
          {output.wires.map((wire) => (
            <li key={wire.url} className="flex items-center gap-3 px-4 py-2 text-[13px]">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{wire.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {wire.cost} · {wire.note}
                </span>
              </div>
              <Button asChild size="sm" variant="ghost" className="h-7">
                <a href={wire.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-3.5" /> Open
                </a>
              </Button>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
