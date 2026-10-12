import { useState } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * The "i" next to a tool or a section: rest the pointer on it (or tap it, on a phone) to read what it
 * is for. Only the icon itself opens it, after a short delay, and focus alone never does, so moving
 * across the screen or clicking a tab never pops anything up.
 */
export function InfoTip({ text, className, side = 'top', label = 'What is this?' }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <Tooltip open={open} onOpenChange={setOpen} delayDuration={450}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          // Radix opens a tooltip on focus; a click elsewhere that lands focus here must not
          onFocus={(event) => event.preventDefault()}
          onClick={(event) => {
            // Radix closes a tooltip on click; here a click (a tap) toggles it instead
            event.preventDefault();
            event.stopPropagation();
            setOpen((current) => !current);
          }}
          className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/60 align-middle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-72 text-left leading-snug">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
