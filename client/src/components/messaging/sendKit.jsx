import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';

/**
 * What campaigns and journeys share: the approved templates a site can send (WhatsApp from MSG91, SMS from
 * the studio once it has its MSG91 ID), a chooser for one, what fills each of its variables, and whether the
 * scheduler's sending task is on.
 */

/** `{ whatsapp: [{ name, variables, category }], sms: [...], error }`, loaded once per site. */
export function useSendableTemplates(siteId) {
  const [state, setState] = useState({ whatsapp: null, sms: null, error: null });
  useEffect(() => {
    let live = true;
    Promise.allSettled([api.messagingTemplates(siteId), api.messagingStudio(siteId)]).then(([wa, studio]) => {
      if (!live) return;
      const whatsapp = wa.status === 'fulfilled' ? wa.value.templates.filter((template) => template.status === 'APPROVED').map(({ name, variables, category }) => ({ name, variables, category })) : [];
      const sms =
        studio.status === 'fulfilled'
          ? studio.value.templates.filter((template) => template.channel === 'sms' && template.status === 'approved' && template.msg91TemplateId).map(({ name, variableCount }) => ({ name, variables: variableCount, category: 'service-implicit' }))
          : [];
      setState({ whatsapp, sms, error: wa.status === 'rejected' ? wa.reason?.message ?? 'Could not read the templates from MSG91.' : null });
    });
    return () => {
      live = false;
    };
  }, [siteId]);
  return state;
}

/** Whether the scheduler's `campaigns` task is on for the site: true | false | null (unknown). */
export function useSendingOn(siteId) {
  const [on, setOn] = useState(null);
  useEffect(() => {
    let live = true;
    api
      .automation(siteId)
      .then((plan) => live && setOn(!plan.paused && plan.schedules?.campaigns && plan.schedules.campaigns !== 'off'))
      .catch(() => live && setOn(null));
    return () => {
      live = false;
    };
  }, [siteId]);
  return on;
}

export function SendingOffNote({ siteId, on }) {
  if (on !== false) return null;
  return (
    <p className="flex items-start gap-1.5 border-b bg-amber-500/5 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 size-3 shrink-0" />
      <span>
        Sending is switched off: approved campaigns and journeys wait until{' '}
        <Link to={`/settings/${siteId}`} className="font-medium underline">
          Settings → Automation → Send messaging campaigns
        </Link>{' '}
        is on.
      </span>
    </p>
  );
}

export function TemplateChooser({ channel, value, onChange, templates, disabled }) {
  const list = (channel === 'sms' ? templates.sms : templates.whatsapp) ?? [];
  return (
    <div className="min-w-0 space-y-1">
      <Label className="text-xs">Template (approved)</Label>
      <Select value={value || undefined} onValueChange={onChange} disabled={disabled || !list.length}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder={templates[channel] == null ? 'Loading…' : list.length ? 'Choose a template' : channel === 'sms' ? 'No approved SMS template with an MSG91 ID yet' : 'No approved WhatsApp template'} />
        </SelectTrigger>
        <SelectContent>
          {list.map((template) => (
            <SelectItem key={template.name} value={template.name}>
              {template.name} ({template.variables} variable{template.variables === 1 ? '' : 's'}
              {template.category && channel === 'whatsapp' ? `, ${String(template.category).toLowerCase()}` : ''})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const SOURCE_LABEL = { name: "The person's first name", category: "Their enquiry's category", column: 'A column of the list', text: 'This text' };

/** One row per variable: where its value comes from. `columns` are the list's, when the audience is a list. */
export function VariableMapEditor({ count, value = [], onChange, columns = [], allowColumns = true }) {
  if (!count) return null;
  const rows = Array.from({ length: count }, (_, index) => value[index] ?? { source: index === 0 ? 'name' : 'text', value: '' });
  const set = (index, patch) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const sources = allowColumns ? ['name', 'category', 'column', 'text'] : ['name', 'category', 'text'];
  return (
    <div className="space-y-2">
      <Label className="text-xs">What fills each variable</Label>
      {rows.map((row, index) => (
        <div key={index} className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
          <span className="text-xs font-medium">{`{{${index + 1}}}`}</span>
          <Select value={row.source} onValueChange={(source) => set(index, { source, value: '' })}>
            <SelectTrigger className="w-full" aria-label={`Source of variable ${index + 1}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sources.map((source) => (
                <SelectItem key={source} value={source}>
                  {SOURCE_LABEL[source]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {row.source === 'text' ? (
            <Input value={row.value} onChange={(event) => set(index, { value: event.target.value })} placeholder="e.g. our pet insurance plans" aria-label={`Text for variable ${index + 1}`} />
          ) : row.source === 'column' ? (
            columns.length ? (
              <Select value={row.value || undefined} onValueChange={(column) => set(index, { value: column })}>
                <SelectTrigger className="w-full" aria-label={`Column for variable ${index + 1}`}>
                  <SelectValue placeholder="Choose a column" />
                </SelectTrigger>
                <SelectContent>
                  {columns.map((column) => (
                    <SelectItem key={column} value={column}>
                      {column}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input value={row.value} onChange={(event) => set(index, { value: event.target.value })} placeholder="Column name in the list" aria-label={`Column for variable ${index + 1}`} />
            )
          ) : (
            <span className="text-xs text-muted-foreground">{row.source === 'name' ? 'Missing names read "there".' : 'From AI calling\'s enquiry.'}</span>
          )}
        </div>
      ))}
    </div>
  );
}

/** The columns of a pasted list's first line, as the server reads them. */
export function listColumns(text) {
  const first = String(text ?? '').split(/\r?\n/).find((line) => line.trim());
  if (!first || !/[a-z]/i.test(first)) return [];
  return first.split(/[,;\t]/).map((cell, index) => cell.trim().replace(/^"|"$/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `column_${index + 1}`);
}

export const inr = (value) => `₹${Number(value ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
