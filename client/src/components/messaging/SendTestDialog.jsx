import { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Send, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loading } from '@/components/shell';
import { api } from '@/lib/api';
import { fillMessage, sampleValues, variableLabels } from '@/lib/messageSamples';
import { cn } from '@/lib/utils';

/**
 * Send one real message to your own phone, from a template the app already knows: WhatsApp templates approved
 * on the number (read from MSG91), SMS templates approved on DLT and added to MSG91 (from Templates). Sample
 * values fill themselves from what the template says, the message is shown as it will read, and the last
 * number is remembered. Nothing to copy from MSG91's panel.
 */

const LAST_NUMBER_KEY = 'rankscope.messaging.testNumber';
const remembered = () => {
  try {
    return localStorage.getItem(LAST_NUMBER_KEY) ?? '';
  } catch {
    return '';
  }
};
const remember = (number) => {
  try {
    localStorage.setItem(LAST_NUMBER_KEY, number);
  } catch {
    // Private windows: nothing to remember
  }
};

export function SendTestDialog({ open, onOpenChange, siteId, status, topic, onSent }) {
  const [channel, setChannel] = useState(status.ready.whatsapp ? 'whatsapp' : 'sms');
  const [lists, setLists] = useState(null);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [to, setTo] = useState(remembered);
  const [values, setValues] = useState([]);
  const [sending, setSending] = useState(false);

  const load = async (refresh = false) => {
    setLoading(true);
    const [wa, studio] = await Promise.allSettled([status.ready.whatsapp ? api.messagingTemplates(siteId, { refresh }) : Promise.resolve({ templates: [] }), api.messagingStudio(siteId)]);
    const studioRows = studio.status === 'fulfilled' ? studio.value.templates : [];
    const saved = Object.fromEntries(studioRows.filter((row) => row.channel === 'whatsapp').map((row) => [row.name, row]));
    setLists({
      whatsapp: (wa.status === 'fulfilled' ? wa.value.templates : [])
        .filter((template) => template.status === 'APPROVED')
        .map((template) => ({ name: template.name, body: template.body, count: template.variables, samples: saved[template.name]?.samples ?? [], meanings: saved[template.name]?.meanings ?? [] })),
      sms: studioRows
        .filter((row) => row.channel === 'sms' && row.status === 'approved')
        .map((row) => ({ name: row.name, body: row.body, count: row.variableCount, samples: row.samples ?? [], meanings: row.meanings ?? [], msg91TemplateId: row.msg91TemplateId })),
      error: wa.status === 'rejected' ? wa.reason?.message : null,
    });
    setLoading(false);
  };

  useEffect(() => {
    if (open && !lists) load();
    // Loading once per opening is enough: Refresh reads MSG91 again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const list = lists?.[channel] ?? [];
  const chosen = list.find((template) => template.name === name) ?? null;

  // A template picked (or the channel switched) starts with its sample values filled in
  useEffect(() => {
    if (!chosen) return setValues([]);
    setValues(sampleValues({ body: chosen.body, count: chosen.count, samples: chosen.samples, topic }));
  }, [chosen, topic]);

  useEffect(() => {
    if (lists && !list.some((template) => template.name === name)) setName(list.find((template) => channel === 'whatsapp' || template.msg91TemplateId)?.name ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists, channel]);

  const preview = useMemo(() => (chosen ? fillMessage(chosen.body, values) : ''), [chosen, values]);
  const labels = useMemo(() => (chosen ? variableLabels({ body: chosen.body, count: chosen.count, meanings: chosen.meanings }) : []), [chosen]);
  const notInMsg91 = channel === 'sms' && chosen && !chosen.msg91TemplateId;
  const ready = channel === 'whatsapp' ? status.ready.whatsapp : status.ready.sms;

  const send = async () => {
    setSending(true);
    try {
      const body =
        channel === 'sms'
          ? { channel: 'sms', to, templateId: chosen.msg91TemplateId, variables: Object.fromEntries(values.map((value, index) => [`var${index + 1}`, value])) }
          : { channel: 'whatsapp', to, template: chosen.name, params: values };
      const result = await api.sendTestMessage(siteId, body);
      remember(to);
      if (result.status === 'sent') {
        toast.success('Sent. Its delivery report updates the status under Messages.');
        onOpenChange(false);
        onSent?.();
      } else if (result.status === 'blocked') toast.error(result.message?.error ?? 'This number opted out.');
      else if (result.status === 'unknown') toast.warning(`${result.message?.error ?? 'MSG91 did not answer in time.'} Check MSG91 → Logs before sending again.`);
      else toast.error(result.message?.error ?? 'MSG91 refused it.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Send a test</DialogTitle>
          <DialogDescription>One real message to your own phone, from an approved template. It costs what MSG91 charges for one message.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              ['whatsapp', 'WhatsApp', status.ready.whatsapp],
              ['sms', 'SMS', status.ready.sms],
            ].map(([id, label, on]) => (
              <button
                key={id}
                type="button"
                onClick={() => setChannel(id)}
                className={cn('rounded-full border px-3 py-1 text-xs', channel === id ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted', !on && 'opacity-60')}
              >
                {label}
              </button>
            ))}
            <button type="button" onClick={() => load(true)} disabled={loading} className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" aria-label="Read the templates again">
              {loading ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} Refresh
            </button>
          </div>

          {!ready && <p className="text-xs text-amber-700 dark:text-amber-400">{channel === 'sms' ? 'SMS needs the DLT sender ID in Settings.' : 'WhatsApp needs the AuthKey and number in Settings.'}</p>}

          {!lists ? (
            <Loading label="Reading your templates…" inset />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Template</Label>
                  <Select value={name || undefined} onValueChange={setName} disabled={!list.length}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={list.length ? 'Choose a template' : channel === 'sms' ? 'No approved SMS template yet' : 'No approved WhatsApp template'} />
                    </SelectTrigger>
                    <SelectContent>
                      {list.map((template) => (
                        <SelectItem key={template.name} value={template.name}>
                          {template.name}
                          {channel === 'sms' && !template.msg91TemplateId ? ' (not in MSG91 yet)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">To (your mobile)</Label>
                  <Input value={to} onChange={(event) => setTo(event.target.value)} placeholder="e.g. 9876543210" inputMode="tel" />
                </div>
              </div>
              {lists.error && channel === 'whatsapp' && <p className="text-xs text-amber-700 dark:text-amber-400">Could not read the WhatsApp templates from MSG91: {lists.error}</p>}
              {notInMsg91 && <p className="text-xs text-amber-700 dark:text-amber-400">This SMS template is not in MSG91 yet: press "Add to MSG91" on it in Templates (it takes a second).</p>}

              {chosen && chosen.count > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs">Values</Label>
                    <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setValues(sampleValues({ body: chosen.body, count: chosen.count, samples: [], topic }))}>
                      <Wand2 className="size-3.5" /> Fill sample
                    </Button>
                  </div>
                  {values.map((value, index) => (
                    <div key={index} className="grid items-center gap-2 sm:grid-cols-[minmax(0,9rem)_1fr]">
                      <Label className="truncate text-xs text-muted-foreground" title={labels[index]}>
                        {labels[index]}
                      </Label>
                      <Input value={value} onChange={(event) => setValues((current) => current.map((item, at) => (at === index ? event.target.value : item)))} aria-label={`Value ${index + 1}`} />
                    </div>
                  ))}
                </div>
              )}

              {chosen && (
                <div className="rounded-lg bg-muted/40 px-3 py-2">
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">They will read</p>
                  <p className="text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">{preview}</p>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={sending}>
            Cancel
          </Button>
          <Button needs="approve" onClick={send} disabled={!ready || !chosen || notInMsg91 || !to.trim() || values.some((value) => !String(value).trim()) || sending}>
            {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
