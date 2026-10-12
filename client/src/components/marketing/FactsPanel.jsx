import { useRef, useState } from 'react';
import { BadgeCheck, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DataTable, Panel, PanelHeader, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { timeAgo } from '@/lib/format';
import { TextField } from './fields';
import { confirmAction } from '@/components/confirm';
import { useRevealOnMount } from '@/lib/reveal';
import { useAssistantFields } from '@/lib/assistant';

/**
 * Verified facts: what only the business can supply, and what an AI must never invent — a licence
 * number, a support phone number, a starting price.
 *
 * Only verified facts reach the agents. Verification is a person's statement, stamped with their
 * name, and editing the value clears it: a changed licence number is unverified until someone checks it.
 */

const KEY = /^[a-z0-9][a-z0-9-]{0,48}$/;
const keyFrom = (label) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 49);

function FactEditor({ initial, onSave, onCancel }) {
  // Opens in place of a row, possibly low on the screen: it shows itself whole, cursor in its first field
  const shown = useRevealOnMount();
  const [form, setForm] = useState(() => ({
    key: initial?.key ?? '',
    label: initial?.label ?? '',
    value: initial?.value ?? '',
    source: initial?.source ?? '',
    verified: Boolean(initial?.verifiedAt),
  }));
  const [saving, setSaving] = useState(false);
  const set = (field) => (value) =>
    setForm((current) => {
      const next = { ...current, [field]: value };
      // A new fact's key follows its label until someone types a key of their own
      if (field === 'label' && !initial && (!current.key || current.key === keyFrom(current.label))) next.key = keyFrom(value);
      return next;
    });
  const validKey = KEY.test(form.key);
  // The assistant can word the label and the source; the value it may fill only from what the business gave
  useAssistantFields([
    { id: 'fact.label', label: 'Fact: what it is', value: form.label, limit: 120, apply: set('label') },
    { id: 'fact.value', label: 'Fact: value', value: form.value, limit: 500, fact: true, apply: set('value') },
    { id: 'fact.source', label: 'Fact: where it can be checked', value: form.source, limit: 300, apply: set('source') },
  ], { save: () => persist(), dirty: true });

  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    const form = formRef.current;
    if (!form.label.trim() || !form.value.trim() || !KEY.test(form.key)) {
      toast.error('A fact needs what it is and its value before it can be saved.');
      return false;
    }
    setSaving(true);
    try {
      await onSave(form.key, {
        label: form.label,
        value: form.value,
        source: form.source || null,
        verified: form.verified,
      });
      toast.success(form.verified ? 'Fact saved and verified' : 'Fact saved — the agents will not use it until it is verified');
      onCancel();
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const submit = (event) => {
    event.preventDefault();
    persist();
  };

  return (
    <form ref={shown} className="scroll-mt-20 space-y-3 border-b bg-muted/20 p-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="fact-label" label="What it is" value={form.label} onChange={set('label')} placeholder="IRDAI broker licence number" />
        <TextField
          id="fact-key"
          label="Key"
          value={form.key}
          onChange={initial ? () => {} : set('key')}
          hint={
            initial
              ? 'The key cannot change.'
              : validKey || !form.key
                ? 'Matches the [[token]] a draft leaves for this fact.'
                : 'Lowercase letters, digits and hyphens only.'
          }
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="fact-value" label="Value" value={form.value} onChange={set('value')} />
        <TextField id="fact-source" label="Where it can be checked" value={form.source} onChange={set('source')} placeholder="Licence certificate, page URL…" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={form.verified} onCheckedChange={set('verified')} />
        I have checked this value is correct
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" needs="write" disabled={saving || !form.label.trim() || !form.value.trim() || !validKey}>
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          <X /> Cancel
        </Button>
      </div>
    </form>
  );
}

export function FactsPanel({ facts, onSave, onRemove }) {
  const [editing, setEditing] = useState(null);

  const remove = async (fact) => {
    if (!(await confirmAction({ title: `Remove "${fact.label}"?`, description: 'The agents stop using this fact. This cannot be undone.', confirmLabel: 'Remove' }))) return;
    try {
      await onRemove(fact.key);
      toast.success(`Removed "${fact.label}"`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Panel>
      <PanelHeader
        info="Only verified facts reach the agents. Editing a value clears its verification until someone checks it again."
        title="Verified facts"
        description="Facts the AI must never invent. Only verified ones are given to the agents."
        actions={
          <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" onClick={() => setEditing('new')}>
            <Plus className="size-3.5" /> Add
          </Button>
        }
      />
      {editing === 'new' && <FactEditor onSave={onSave} onCancel={() => setEditing(null)} />}
      {!facts.length && editing !== 'new' ? (
        <div className="p-6">
          <EmptyState
            icon={BadgeCheck}
            title="No facts yet"
            description="Add the licence number, support contacts and prices drafts keep asking for."
          />
        </div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th className="min-w-[180px]">Fact</Th>
              <Th className="min-w-[160px]">Value</Th>
              <Th className="min-w-[140px]">Verified</Th>
              <Th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {facts.map((fact) =>
              editing === fact.key ? (
                <tr key={fact.key}>
                  <td colSpan={4} className="p-0">
                    {/* w-0 min-w-full: a form in a table cell must not widen the table past a phone screen */}
                    <div className="w-0 min-w-full whitespace-normal">
                      <FactEditor initial={fact} onSave={onSave} onCancel={() => setEditing(null)} />
                    </div>
                  </td>
                </tr>
              ) : (
                <tr key={fact.key} className="transition-colors hover:bg-muted/40">
                  <Td className="align-top">
                    <div className="font-medium">{fact.label}</div>
                    <code className="text-[11px] text-muted-foreground">[[{fact.key}]]</code>
                  </Td>
                  <Td className="align-top">
                    <div className="w-0 min-w-full break-words">{fact.value}</div>
                    {fact.source && <div className="text-[11px] text-muted-foreground">{fact.source}</div>}
                  </Td>
                  <Td className="align-top">
                    {fact.verifiedAt ? (
                      <StateDot tone="success">
                        <span className="text-xs">
                          {fact.verifiedBy} · {timeAgo(fact.verifiedAt)}
                        </span>
                      </StateDot>
                    ) : (
                      <StateDot tone="warning">
                        <span className="text-xs">Not verified</span>
                      </StateDot>
                    )}
                  </Td>
                  <Td className="align-top">
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" needs="write" title="Edit" onClick={() => setEditing(fact.key)}>
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        needs="write"
                        title="Remove"
                        onClick={() => remove(fact)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </Td>
                </tr>
              ),
            )}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}
