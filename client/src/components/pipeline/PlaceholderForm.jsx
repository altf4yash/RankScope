import { useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Panel, PanelHeader } from '@/components/shell';

/**
 * The facts the generator refused to invent, and the form that fills them.
 *
 * Each one sits in the copy as an inline `[[token]]`. Left alone it would publish as that literal
 * text on a live insurance page, so publishing is blocked until every field here has an answer.
 * The sentence each fact belongs to is shown, because "IRDAI registration number" out of context is
 * a question a reviewer can answer wrongly.
 */
export function PlaceholderForm({ fields, busy, onFill }) {
  const [values, setValues] = useState({});

  if (!fields?.length) {
    return (
      <Panel>
        <PanelHeader info="Facts the draft needs and the AI must not invent. Fill them in before approving." title="Facts to supply" description="Nothing outstanding" />
        <p className="flex items-center gap-2 px-4 py-4 text-[13px] text-muted-foreground">
          <Check className="size-4 text-emerald-600" />
          The generator did not need any figures it could not verify.
        </p>
      </Panel>
    );
  }

  const answered = Object.entries(values).filter(([, value]) => String(value ?? '').trim());
  const submit = (event) => {
    event.preventDefault();
    if (!answered.length) return;
    onFill(Object.fromEntries(answered)).then(() => setValues({}));
  };

  return (
    <Panel>
      <PanelHeader
        info="Facts the draft needs and the AI must not invent. Fill them in before approving."
        title="Facts to supply"
        description={`${fields.length} thing${fields.length === 1 ? '' : 's'} the generator would not invent — publishing is blocked until each is filled`}
      />
      <form onSubmit={submit} className="space-y-4 p-4">
        {fields.map((field) => (
          <div key={field.id} className="space-y-1.5">
            <label htmlFor={`ph-${field.id}`} className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
              {field.label}
              {!field.declared && (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                  undeclared
                </span>
              )}
              {!field.inCopy && (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="size-3" />
                  no place in the copy — add it by hand
                </span>
              )}
            </label>
            {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
            {field.context && (
              <p className="w-0 min-w-full rounded bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
                {field.context}
              </p>
            )}
            <Input
              id={`ph-${field.id}`}
              value={values[field.id] ?? ''}
              onChange={(event) => setValues((prev) => ({ ...prev, [field.id]: event.target.value }))}
              placeholder={field.inCopy ? 'The real value…' : 'Not placed in the copy'}
              disabled={!field.inCopy}
              className="h-8 text-[13px]"
            />
          </div>
        ))}

        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" needs="write" disabled={busy || !answered.length}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            Fill {answered.length || ''} {answered.length === 1 ? 'fact' : 'facts'}
          </Button>
          <p className="text-xs text-muted-foreground">Saved into the copy, then the draft is scored again.</p>
        </div>
      </form>
    </Panel>
  );
}
