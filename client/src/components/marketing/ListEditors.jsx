import { useRef, useState } from 'react';
import { Loader2, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Panel, PanelHeader, StateDot } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { AreaField, ChipGroup, SelectField, TextField, fromLines, toLines } from './fields';
import { confirmAction } from '@/components/confirm';
import { useRevealOnMount } from '@/lib/reveal';
import { pickChoices, useAssistantFields } from '@/lib/assistant';

/**
 * Offerings and personas: short lists edited in place.
 *
 * Both work the same way — a list, one inline editor at a time, and the website's suggestions shown
 * beside the list with an "Add" button each, so accepting a suggestion is a decision per item rather
 * than a bulk import nobody reads.
 */

/** Runs a save and reports it; returns whether it worked so the editor knows to close. */
async function attempt(action, success) {
  try {
    await action();
    if (success) toast.success(success);
    return true;
  } catch (err) {
    toast.error(err.message);
    return false;
  }
}

function SuggestionBox({ items, label, onAdd, busy }) {
  if (!items.length) return null;
  return (
    <div className="space-y-2 border-b bg-primary/5 px-4 py-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
        <Sparkles className="size-3.5" /> Suggested from the website — add the ones that are right
      </p>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <Button key={item.name} size="sm" variant="outline" className="h-7 text-xs" needs="write" disabled={busy} onClick={() => onAdd(item)}>
            <Plus className="size-3" /> {label(item)}
          </Button>
        ))}
      </div>
    </div>
  );
}

const notAlreadyIn = (existing) => (item) =>
  !existing.some((entry) => entry.name.toLowerCase() === item.name.toLowerCase());

// ---------------------------------------------------------------------------------------------------
// Offerings

const offeringForm = (offering = {}) => ({
  name: offering.name ?? '',
  category: offering.category ?? null,
  description: offering.description ?? '',
  benefits: toLines(offering.benefits),
  audience: offering.audience ?? '',
  url: offering.url ?? '',
  active: offering.active ?? true,
});

const offeringBody = (form) => ({
  name: form.name,
  category: form.category,
  description: form.description || null,
  benefits: fromLines(form.benefits),
  audience: form.audience || null,
  url: form.url || null,
  active: form.active,
});

function OfferingEditor({ initial, categories, onSave, onCancel }) {
  // Opens in place of a row, possibly low on the screen: it shows itself whole, cursor in its first field
  const shown = useRevealOnMount();
  const [form, setForm] = useState(() => offeringForm(initial));
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  useAssistantFields([
    { id: 'offering.name', label: 'Offering: name', value: form.name, limit: 120, apply: set('name') },
    { id: 'offering.category', label: 'Offering: category', value: form.category ?? '', options: categories, apply: set('category') },
    { id: 'offering.description', label: 'Offering: description', value: form.description, limit: 1000, apply: set('description') },
    { id: 'offering.benefits', label: 'Offering: benefits (one per line, only claims the business can back up)', value: form.benefits, limit: 1500, apply: set('benefits') },
    { id: 'offering.audience', label: 'Offering: who it is for', value: form.audience, limit: 300, apply: set('audience') },
    // A page address must be a real one: from the crawl or the person, never composed
    { id: 'offering.url', label: 'Offering: page URL', value: form.url, limit: 500, fact: true, apply: set('url') },
  ], { save: () => persist(), dirty: true });

  // Saved from the latest form: the assistant's "Apply & save" saves right after applying
  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    if (!formRef.current.name.trim()) {
      toast.error('An offering needs a name before it can be saved.');
      return false;
    }
    setSaving(true);
    const ok = await onSave(offeringBody(formRef.current));
    setSaving(false);
    if (ok) onCancel();
    return ok;
  };
  const submit = (event) => {
    event.preventDefault();
    persist();
  };

  return (
    <form ref={shown} className="scroll-mt-20 space-y-3 border-b bg-muted/20 p-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="offering-name" label="Name" value={form.name} onChange={set('name')} placeholder="Dog insurance" />
        <SelectField
          id="offering-category"
          label="Category"
          value={form.category}
          onChange={set('category')}
          options={categories}
          empty={categories.length ? 'None' : 'No categories on this site'}
        />
      </div>
      <AreaField id="offering-description" label="Description" value={form.description} onChange={set('description')} rows={2} />
      <AreaField id="offering-benefits" label="Benefits" value={form.benefits} onChange={set('benefits')} hint="One per line. Only claims the business can back up." rows={3} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="offering-audience" label="Who it is for" value={form.audience} onChange={set('audience')} />
        <TextField id="offering-url" label="Page URL" value={form.url} onChange={set('url')} placeholder="https://…" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={form.active} onCheckedChange={set('active')} /> Promote this offering
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" needs="write" disabled={saving || !form.name.trim()}>
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          <X /> Cancel
        </Button>
      </div>
    </form>
  );
}

export function OfferingsPanel({ offerings, categories, suggestions = [], onCreate, onUpdate, onRemove }) {
  const [editing, setEditing] = useState(null); // 'new' | offering id
  const [busy, setBusy] = useState(false);
  const pending = suggestions.filter(notAlreadyIn(offerings));

  const add = async (item) => {
    setBusy(true);
    await attempt(() => onCreate(item), `Added "${item.name}"`);
    setBusy(false);
  };

  return (
    <Panel>
      <PanelHeader
        info="What the business sells. The planner picks topics around these and the tools write offers from them."
        title="Products and services"
        description="What the agents promote. Inactive ones are kept but never promoted."
        actions={
          <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" onClick={() => setEditing('new')}>
            <Plus className="size-3.5" /> Add
          </Button>
        }
      />
      <SuggestionBox items={pending} label={(item) => item.name} onAdd={add} busy={busy} />
      {editing === 'new' && (
        <OfferingEditor
          categories={categories}
          onSave={(body) => attempt(() => onCreate(body), 'Offering added')}
          onCancel={() => setEditing(null)}
        />
      )}
      {!offerings.length && editing !== 'new' && (
        <div className="p-6">
          <EmptyState title="No offerings yet" description="Add what the business sells, or draft them from the website." />
        </div>
      )}
      <ul className="divide-y">
        {offerings.map((offering) =>
          editing === offering.id ? (
            <li key={offering.id}>
              <OfferingEditor
                initial={offering}
                categories={categories}
                onSave={(body) => attempt(() => onUpdate(offering.id, body), 'Offering saved')}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li key={offering.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{offering.name}</span>
                  {offering.category && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{offering.category}</span>
                  )}
                  {!offering.active && (
                    <StateDot tone="neutral">
                      <span className="text-xs text-muted-foreground">not promoted</span>
                    </StateDot>
                  )}
                </div>
                {offering.description && <p className="text-[13px] text-muted-foreground">{offering.description}</p>}
                {offering.benefits.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                    {offering.benefits.map((benefit) => (
                      <li key={benefit}>{benefit}</li>
                    ))}
                  </ul>
                )}
              </div>
              <RowActions
                onEdit={() => setEditing(offering.id)}
                onRemove={async () => (await confirmAction({ title: `Remove "${offering.name}"?`, description: 'The agents stop writing about it. This cannot be undone.', confirmLabel: 'Remove' })) && attempt(() => onRemove(offering.id), `Removed "${offering.name}"`)}
              />
            </li>
          ),
        )}
      </ul>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------
// Personas

const personaForm = (persona = {}) => ({
  name: persona.name ?? '',
  description: persona.description ?? '',
  goals: toLines(persona.goals),
  pains: toLines(persona.pains),
  objections: toLines(persona.objections),
  channels: persona.channels ?? [],
});

const personaBody = (form) => ({
  name: form.name,
  description: form.description || null,
  goals: fromLines(form.goals),
  pains: fromLines(form.pains),
  objections: fromLines(form.objections),
  channels: form.channels,
});

function PersonaEditor({ initial, platforms, onSave, onCancel }) {
  // Opens in place of a row, possibly low on the screen: it shows itself whole, cursor in its first field
  const shown = useRevealOnMount();
  const [form, setForm] = useState(() => personaForm(initial));
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  useAssistantFields([
    { id: 'persona.name', label: 'Persona: name', value: form.name, limit: 80, apply: set('name') },
    { id: 'persona.description', label: 'Persona: who they are', value: form.description, limit: 1000, apply: set('description') },
    { id: 'persona.goals', label: 'Persona: what they want (one per line)', value: form.goals, limit: 1000, apply: set('goals') },
    { id: 'persona.pains', label: 'Persona: what frustrates them (one per line)', value: form.pains, limit: 1000, apply: set('pains') },
    { id: 'persona.objections', label: 'Persona: why they hesitate (one per line)', value: form.objections, limit: 1000, apply: set('objections') },
    {
      id: 'persona.channels',
      label: `Persona: where to reach them (comma separated, from: ${platforms.join(', ')})`,
      value: form.channels.join(', '),
      apply: (value) => set('channels')(pickChoices(value, platforms)),
    },
  ], { save: () => persist(), dirty: true });

  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    if (!formRef.current.name.trim()) {
      toast.error('A persona needs a name before it can be saved.');
      return false;
    }
    setSaving(true);
    const ok = await onSave(personaBody(formRef.current));
    setSaving(false);
    if (ok) onCancel();
    return ok;
  };
  const submit = (event) => {
    event.preventDefault();
    persist();
  };

  return (
    <form ref={shown} className="scroll-mt-20 space-y-3 border-b bg-muted/20 p-4" onSubmit={submit}>
      <TextField id="persona-name" label="Name" value={form.name} onChange={set('name')} placeholder="First-time dog parent" />
      <AreaField id="persona-description" label="Who they are" value={form.description} onChange={set('description')} rows={2} />
      <div className="grid gap-3 sm:grid-cols-3">
        <AreaField id="persona-goals" label="What they want" value={form.goals} onChange={set('goals')} hint="One per line." rows={3} />
        <AreaField id="persona-pains" label="What frustrates them" value={form.pains} onChange={set('pains')} hint="One per line." rows={3} />
        <AreaField id="persona-objections" label="Why they hesitate" value={form.objections} onChange={set('objections')} hint="One per line." rows={3} />
      </div>
      <ChipGroup label="Where to reach them" options={platforms} value={form.channels} onChange={set('channels')} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" needs="write" disabled={saving || !form.name.trim()}>
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          <X /> Cancel
        </Button>
      </div>
    </form>
  );
}

export function PersonasPanel({ personas, platforms, suggestions = [], onCreate, onUpdate, onRemove }) {
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const pending = suggestions.filter(notAlreadyIn(personas));

  const add = async (item) => {
    setBusy(true);
    await attempt(() => onCreate(item), `Added "${item.name}"`);
    setBusy(false);
  };

  return (
    <Panel>
      <PanelHeader
        info="Who buys, what they want and what stops them. Content and tools write for these people."
        title="Audience personas"
        description="Who the content is for, in more detail than the site's one-line audience."
        actions={
          <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" onClick={() => setEditing('new')}>
            <Plus className="size-3.5" /> Add
          </Button>
        }
      />
      <SuggestionBox items={pending} label={(item) => item.name} onAdd={add} busy={busy} />
      {editing === 'new' && (
        <PersonaEditor platforms={platforms} onSave={(body) => attempt(() => onCreate(body), 'Persona added')} onCancel={() => setEditing(null)} />
      )}
      {!personas.length && editing !== 'new' && (
        <div className="p-6">
          <EmptyState title="No personas yet" description="Describe who buys, what they want and what stops them." />
        </div>
      )}
      <ul className="divide-y">
        {personas.map((persona) =>
          editing === persona.id ? (
            <li key={persona.id}>
              <PersonaEditor
                initial={persona}
                platforms={platforms}
                onSave={(body) => attempt(() => onUpdate(persona.id, body), 'Persona saved')}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li key={persona.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="font-medium">{persona.name}</div>
                {persona.description && <p className="text-[13px] text-muted-foreground">{persona.description}</p>}
                <div className="grid gap-2 text-xs sm:grid-cols-3">
                  <TagList title="Wants" items={persona.goals} />
                  <TagList title="Frustrated by" items={persona.pains} />
                  <TagList title="Hesitates because" items={persona.objections} />
                </div>
              </div>
              <RowActions
                onEdit={() => setEditing(persona.id)}
                onRemove={async () => (await confirmAction({ title: `Remove the persona "${persona.name}"?`, description: 'The agents stop writing for it. This cannot be undone.', confirmLabel: 'Remove' })) && attempt(() => onRemove(persona.id), `Removed "${persona.name}"`)}
              />
            </li>
          ),
        )}
      </ul>
    </Panel>
  );
}

function TagList({ title, items }) {
  if (!items?.length) return null;
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</div>
      <ul className="list-disc pl-4 text-muted-foreground">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function RowActions({ onEdit, onRemove }) {
  return (
    <div className="flex shrink-0 gap-1">
      <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" needs="write" title="Edit" onClick={onEdit}>
        <Pencil className="size-3.5" />
      </Button>
      <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" needs="write" title="Remove" onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}
