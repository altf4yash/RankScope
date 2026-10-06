import { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { AreaField, ChipGroup, Field, TextField, humanize } from './fields';

/**
 * The campaign builder: an objective and measurable goals in, a brief and a dated content plan out.
 * The plan's pieces land in the ideas backlog with their dates; nothing is written until someone
 * presses "Write content" on the campaign or accepts the week's plan.
 */

const addDays = (iso, days) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

export function BuildCampaignDialog({ siteId, open, onClose, onBuilt }) {
  const [brand, setBrand] = useState(null);
  const [form, setForm] = useState(() => ({
    objective: '',
    name: '',
    startDate: addDays(today(), 3),
    endDate: addDays(today(), 17),
    goals: [{ metric: 'leads', target: '' }],
    channels: [],
    offeringId: '',
    personaId: '',
  }));
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!open || brand) return;
    api
      .marketingBrand(siteId)
      .then((data) => {
        setBrand(data);
        setForm((current) => ({ ...current, channels: current.channels.length ? current.channels : data.profile.contentPreferences?.platforms ?? [] }));
      })
      .catch((err) => toast.error(err.message));
  }, [open, brand, siteId]);

  const setGoal = (index, key, value) => set('goals')(form.goals.map((goal, i) => (i === index ? { ...goal, [key]: value } : goal)));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.buildCampaign(siteId, {
        ...form,
        name: form.name || null,
        goals: form.goals.filter((goal) => goal.metric),
        offeringId: form.offeringId || null,
        personaId: form.personaId || null,
      });
      toast.success(`Built “${result.campaign.name}” with ${result.ideas.length} pieces`);
      onBuilt(result);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const select = (id, label, value, onChange, options, empty) => (
    <Field id={id} label={label}>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm">
        <option value="">{empty}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Build a campaign</DialogTitle>
          <DialogDescription>
            The campaign agent writes the brief (key message, proof, hooks, call to action) and a dated content plan. About 20–40
            seconds and a few cents. Nothing is written or published yet.
          </DialogDescription>
        </DialogHeader>
        <form id="build-campaign-form" className="space-y-4" onSubmit={submit}>
          <AreaField id="campaign-objective" label="Objective" value={form.objective} onChange={set('objective')} rows={2} placeholder="Grow pet insurance enquiries from dog owners in India" />
          <div className="grid gap-3 sm:grid-cols-3">
            <TextField id="campaign-name" label="Name (optional)" value={form.name} onChange={set('name')} placeholder="The agent names it" className="sm:col-span-1" />
            <Field id="campaign-start" label="Starts">
              <Input id="campaign-start" type="date" value={form.startDate} onChange={(event) => set('startDate')(event.target.value)} />
            </Field>
            <Field id="campaign-end" label="Ends">
              <Input id="campaign-end" type="date" value={form.endDate} onChange={(event) => set('endDate')(event.target.value)} />
            </Field>
          </div>

          <Field label="Goals" hint="What the analytics phase will measure this campaign against.">
            <div className="space-y-2">
              {form.goals.map((goal, index) => (
                <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                  <select aria-label="Metric" value={goal.metric} onChange={(event) => setGoal(index, 'metric', event.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                    {(brand?.options.metrics ?? ['leads', 'awareness', 'engagement', 'traffic', 'conversions']).map((metric) => (
                      <option key={metric} value={metric}>
                        {humanize(metric)}
                      </option>
                    ))}
                  </select>
                  <Input aria-label="Target" value={goal.target} onChange={(event) => setGoal(index, 'target', event.target.value)} placeholder="40 enquiries" />
                  <Button type="button" size="icon" variant="ghost" className="size-9 text-muted-foreground hover:text-destructive" aria-label="Remove goal" onClick={() => set('goals')(form.goals.filter((_goal, i) => i !== index))}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
              {form.goals.length < 5 && (
                <Button type="button" size="sm" variant="outline" onClick={() => set('goals')([...form.goals, { metric: 'engagement', target: '' }])}>
                  <Plus className="size-3.5" /> Add goal
                </Button>
              )}
            </div>
          </Field>

          <ChipGroup label="Channels" options={brand?.options.platforms ?? []} value={form.channels} onChange={set('channels')} />
          <div className="grid gap-3 sm:grid-cols-2">
            {select('campaign-offering', 'Offering', form.offeringId, set('offeringId'), brand?.offerings ?? [], 'Any')}
            {select('campaign-persona', 'Audience', form.personaId, set('personaId'), brand?.personas ?? [], 'The site audience')}
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="build-campaign-form" size="sm" needs="write" disabled={busy || !form.objective.trim() || !form.channels.length}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {busy ? 'Building…' : 'Build campaign'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
