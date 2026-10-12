import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Flag, Loader2, PenLine, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Panel, PanelHeader, StateDot } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { BuildCampaignDialog } from './BuildCampaignDialog';
import { AreaField, Field, SelectField, TextField, humanize } from './fields';
import { confirmAction } from '@/components/confirm';
import { reveal } from '@/lib/reveal';
import { useRevealOnMount } from '@/lib/reveal';
import { useAssistantFields } from '@/lib/assistant';

/** Campaigns group ideas around one objective. The planner proposes them; people can add their own. */

const STATUS_TONE = { draft: 'info', active: 'success', completed: 'neutral', archived: 'neutral' };

function CampaignEditor({ siteId, campaign, onDone }) {
  // Opens in place of a row, possibly low on the screen: it shows itself whole, cursor in its first field
  const shown = useRevealOnMount();
  const [form, setForm] = useState({
    name: campaign?.name ?? '',
    objective: campaign?.objective ?? '',
    description: campaign?.description ?? '',
    startDate: campaign?.startDate ?? '',
    endDate: campaign?.endDate ?? '',
    status: campaign?.status ?? 'draft',
  });
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const date = (key) => (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim()) && set(key)(String(value).trim());
  useAssistantFields([
    { id: 'campaign.name', label: 'Campaign: name', value: form.name, limit: 120, apply: set('name') },
    { id: 'campaign.objective', label: 'Campaign: objective', value: form.objective, limit: 300, apply: set('objective') },
    { id: 'campaign.description', label: 'Campaign: description', value: form.description, limit: 1000, apply: set('description') },
    { id: 'campaign.startDate', label: 'Campaign: start date (YYYY-MM-DD)', value: form.startDate, limit: 10, apply: date('startDate') },
    { id: 'campaign.endDate', label: 'Campaign: end date (YYYY-MM-DD)', value: form.endDate, limit: 10, apply: date('endDate') },
  ], { save: () => persist(), dirty: true });

  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    const form = formRef.current;
    if (!form.name.trim()) {
      toast.error('A campaign needs a name before it can be saved.');
      return false;
    }
    setSaving(true);
    try {
      const body = { ...form, startDate: form.startDate || null, endDate: form.endDate || null };
      if (campaign) await api.updateCampaign(siteId, campaign.id, body);
      else await api.createCampaign(siteId, body);
      toast.success(campaign ? 'Campaign saved' : 'Campaign added');
      await onDone(true);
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
        <TextField id="campaign-name" label="Name" value={form.name} onChange={set('name')} />
        <TextField id="campaign-objective" label="Objective" value={form.objective} onChange={set('objective')} />
      </div>
      <AreaField id="campaign-description" label="Description" value={form.description} onChange={set('description')} rows={2} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="campaign-start" label="Starts">
          <Input id="campaign-start" type="date" value={form.startDate} onChange={(event) => set('startDate')(event.target.value)} />
        </Field>
        <Field id="campaign-end" label="Ends">
          <Input id="campaign-end" type="date" value={form.endDate} onChange={(event) => set('endDate')(event.target.value)} />
        </Field>
        <SelectField id="campaign-status" label="Status" value={form.status} onChange={(value) => set('status')(value ?? 'draft')} options={['draft', 'active', 'completed', 'archived']} empty={null} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" needs="write" disabled={saving || !form.name.trim()}>
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onDone(false)}>
          <X /> Cancel
        </Button>
      </div>
    </form>
  );
}

/** The brief the campaign agent wrote, shown when a campaign row is expanded. */
function CampaignBrief({ campaign }) {
  const brief = campaign.brief ?? {};
  return (
    <div className="mt-2 w-0 min-w-full space-y-2 rounded-md bg-muted/40 p-3 text-[13px]">
      {brief.audienceInsight && (
        <p>
          <span className="font-medium">Audience insight: </span>
          {brief.audienceInsight}
        </p>
      )}
      {brief.proofPoints?.length > 0 && (
        <div>
          <div className="font-medium">Proof</div>
          <ul className="list-disc pl-4 text-muted-foreground">
            {brief.proofPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
      {brief.hooks?.length > 0 && (
        <div>
          <div className="font-medium">Hooks</div>
          <ul className="list-disc pl-4 text-muted-foreground">
            {brief.hooks.map((hook) => (
              <li key={hook}>{hook}</li>
            ))}
          </ul>
        </div>
      )}
      {brief.cta && (
        <p>
          <span className="font-medium">Call to action: </span>
          {brief.cta}
        </p>
      )}
      {brief.landingPage?.needed && (
        <p>
          <span className="font-medium">Landing page: </span>
          {brief.landingPage.purpose ?? 'needed'}
        </p>
      )}
    </div>
  );
}

export function CampaignsPanel({ siteId, campaigns, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [building, setBuilding] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [writing, setWriting] = useState(null);

  /** Writes every piece of the campaign's content plan; they appear on the Content screen as they finish. */
  const write = async (campaign) => {
    setWriting(campaign.id);
    try {
      const result = await api.writeCampaignContent(siteId, campaign.id);
      toast.success(`Writing ${result.queued.length} piece(s) for “${campaign.name}”. Follow them on the Content screen.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWriting(null);
    }
  };

  const done = async (saved) => {
    setEditing(null);
    if (saved) await onChanged();
  };

  const remove = async (campaign) => {
    if (!(await confirmAction({ title: `Delete the campaign "${campaign.name}"?`, description: 'Its ideas and any content already written are kept. This cannot be undone.' }))) return;
    try {
      await api.removeCampaign(siteId, campaign.id);
      toast.success('Campaign deleted; its ideas are kept');
      await onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Panel>
      <PanelHeader
        info="A goal, a date range and a set of posts built around it. The campaign builder turns a goal into a dated plan."
        title="Campaigns"
        description="Ideas grouped around one objective"
        actions={
          <>
            <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" onClick={() => setEditing('new')}>
              <Plus className="size-3.5" /> Add
            </Button>
            <Button size="sm" className="h-7 text-[13px]" needs="write" onClick={() => setBuilding(true)}>
              <Sparkles className="size-3.5" /> Build with AI
            </Button>
          </>
        }
      />
      {editing === 'new' && <CampaignEditor siteId={siteId} onDone={done} />}
      {!campaigns.length && editing !== 'new' ? (
        <div className="p-6">
          <EmptyState icon={Flag} title="No campaigns yet" description="Build one with AI from an objective and goals, or the planner proposes them when several ideas share an objective." />
        </div>
      ) : (
        <ul className="divide-y">
          {campaigns.map((campaign) =>
            editing === campaign.id ? (
              <li key={campaign.id}>
                <CampaignEditor siteId={siteId} campaign={campaign} onDone={done} />
              </li>
            ) : (
              <li key={campaign.id} id={`campaign-${campaign.id}`} className="flex scroll-mt-20 items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{campaign.name}</span>
                    <StateDot tone={STATUS_TONE[campaign.status]}>
                      <span className="text-xs">{campaign.status}</span>
                    </StateDot>
                    <span className="text-xs text-muted-foreground">
                      {campaign.ideaCount} idea{campaign.ideaCount === 1 ? '' : 's'}
                      {campaign.startDate && ` · ${campaign.startDate} – ${campaign.endDate ?? '…'}`}
                      {campaign.source === 'ai' && (campaign.brief ? ' · built by the campaign agent' : ' · proposed by the planner')}
                    </span>
                  </div>
                  {campaign.objective && <p className="text-[13px]">{campaign.objective}</p>}
                  {campaign.brief?.keyMessage && (
                    <p className="text-[13px]">
                      <span className="text-muted-foreground">Key message: </span>
                      {campaign.brief.keyMessage}
                    </p>
                  )}
                  {campaign.goals?.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {campaign.goals.map((goal) => (
                        <span key={`${goal.metric}-${goal.target}`} className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
                          {humanize(goal.metric)}
                          {goal.target ? `: ${goal.target}` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {campaign.description && <p className="text-xs text-muted-foreground">{campaign.description}</p>}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {campaign.ideaCount > 0 && (
                      <Button size="sm" variant="outline" className="h-7 text-xs" needs="write" disabled={writing === campaign.id} onClick={() => write(campaign)}>
                        {writing === campaign.id ? <Loader2 className="size-3.5 animate-spin" /> : <PenLine className="size-3.5" />} Write content
                      </Button>
                    )}
                    <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
                      <Link to={`/marketing/${siteId}/content?campaign=${campaign.id}`}>View content</Link>
                    </Button>
                    {campaign.brief && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setExpanded(expanded === campaign.id ? null : campaign.id)}>
                        Brief <ChevronDown className={`size-3.5 transition-transform ${expanded === campaign.id ? 'rotate-180' : ''}`} />
                      </Button>
                    )}
                  </div>
                  {expanded === campaign.id && <CampaignBrief campaign={campaign} />}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" needs="write" title="Edit" onClick={() => setEditing(campaign.id)}>
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" needs="write" title="Delete" onClick={() => remove(campaign)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      <BuildCampaignDialog
        siteId={siteId}
        open={building}
        onClose={() => setBuilding(false)}
        onBuilt={async (result) => {
          setBuilding(false);
          setExpanded(result.campaign.id);
          await onChanged();
          requestAnimationFrame(() => reveal(document.getElementById(`campaign-${result.campaign.id}`)));
        }}
      />
    </Panel>
  );
}
