import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/InfoTip';
import { Panel } from '@/components/shell';
import { CopyButton } from './ToolkitResults';

/** Comment Drafter's find mode (M10): conversations to join, each with comments to copy and a link to open it. */
export function ConversationsResult({ output }) {
  return (
    <Panel>
      <div className="border-b px-4 py-2.5">
        <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
          {output.targets.length} conversation{output.targets.length === 1 ? '' : 's'} to join{output.topic ? ` about “${output.topic}”` : ''}
          <InfoTip text="Recent public discussions found by web search where your audience asks about this topic. Open one, paste a comment and post it yourself: no platform lets an app comment on other people’s posts. Comments never pitch or carry links." />
        </h2>
        {output.note && <p className="text-xs text-muted-foreground">{output.note}</p>}
      </div>
      <ul className="divide-y">
        {output.targets.map((target) => (
          <li key={target.id} className="space-y-2 px-4 py-3 text-[13px]">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1 basis-60">
                <div className="font-medium [overflow-wrap:anywhere]">{target.title}</div>
                <div className="text-xs text-muted-foreground">
                  {target.where}
                  {target.summary ? ` · ${target.summary}` : ''}
                </div>
              </div>
              <Button asChild size="sm" variant="outline" className="h-7">
                <a href={target.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-3.5" /> Open
                </a>
              </Button>
            </div>
            {target.options.map((option, index) => (
              <div key={index} className="flex items-start justify-between gap-2 rounded-md bg-muted/40 px-3 py-2">
                <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{option}</p>
                <CopyButton text={option} />
              </div>
            ))}
            {target.why && <p className="text-xs text-muted-foreground">{target.why}</p>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
