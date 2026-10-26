import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { cn } from '@/lib/utils';

/**
 * Site → Publishing (Phase 11b): how articles from the content pipeline reach this site. One of four
 * methods, chosen per site; admins set it. A saved secret is never shown again: it can be replaced or
 * removed, and switching method drops it so a token cannot be sent somewhere it was not meant for.
 */

const field = 'h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]';

export function PublishingCard({ site }) {
  const blocked = useBlockedReason('manage');
  const [data, setData] = useState(null);
  const [type, setType] = useState('content-api');
  const [settings, setSettings] = useState({});
  const [secret, setSecret] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(null);

  const adopt = useCallback((next) => {
    setData(next);
    setType(next.current.type);
    setSettings(next.current);
    setSecret('');
    setReplacing(false);
  }, []);

  useEffect(() => {
    api.publishSettings(site.id).then(adopt).catch((err) => toast.error(err.message));
  }, [site.id, adopt]);

  const adapter = data?.adapters.find((entry) => entry.id === type);
  const switching = data && type !== data.current.type;
  const dirty = useMemo(() => {
    if (!data || !adapter) return false;
    if (switching || secret.trim()) return true;
    return adapter.fields.some((entry) => String(settings[entry.key] ?? '') !== String(data.current[entry.key] ?? ''));
  }, [data, adapter, switching, secret, settings]);

  const run = async (name, work) => {
    setBusy(name);
    try {
      await work();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const save = (extra = {}) =>
    run('save', async () => {
      const body = { type, settings: Object.fromEntries(adapter.fields.map((entry) => [entry.key, settings[entry.key] ?? ''])), ...(secret.trim() ? { secret: secret.trim() } : {}), ...extra };
      adopt(await api.savePublishSettings(site.id, body));
      toast.success('Publishing saved');
    });

  const test = () =>
    run('test', async () => {
      const result = await api.testPublishSettings(site.id);
      (result.ok ? toast.success : toast.error)(result.message);
    });

  if (!data) return null;
  const showSecretInput = adapter?.secretLabel && (!data.hasSecret || switching || replacing);

  return (
    <Panel className="mb-5">
      <PanelHeader
        info="How approved articles reach this website: the site pulls them (content API), a webhook, GitHub, or by hand."
        title="Publishing"
        description={`How approved articles from the content pipeline reach ${site.domain}`}
        actions={
          <Button size="sm" variant="outline" className="h-8" needs="manage" disabled={Boolean(busy) || dirty || Boolean(data.problem)} title={dirty ? 'Save first, then test' : undefined} onClick={test}>
            {busy === 'test' ? <Loader2 className="animate-spin" /> : <Send />} Send a test
          </Button>
        }
      />
      <div className="space-y-4 p-4">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="Publish method">
          {data.adapters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="radio"
              aria-checked={type === entry.id}
              disabled={Boolean(blocked)}
              title={blocked ?? undefined}
              onClick={() => {
                setType(entry.id);
                setSettings(entry.id === data.current.type ? data.current : { type: entry.id });
                setSecret('');
              }}
              className={cn(
                'rounded-md border p-3 text-left disabled:cursor-not-allowed',
                type === entry.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50',
              )}
            >
              <div className="flex items-center gap-1.5 text-[13px] font-medium">
                {entry.label}
                {entry.id === data.current.type && <span className="rounded bg-primary/10 px-1.5 text-[10px] font-medium text-primary">current</span>}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{entry.description}</p>
            </button>
          ))}
        </div>

        {adapter && (adapter.fields.length > 0 || adapter.secretLabel) && (
          <div className="grid gap-3 sm:grid-cols-2">
            {adapter.fields.map((entry) => (
              <div key={entry.key} className="min-w-0 space-y-1">
                <label htmlFor={`publish-${entry.key}`} className="text-[13px] font-medium">
                  {entry.label}
                  {entry.required && <span className="text-muted-foreground"> (needed)</span>}
                </label>
                {entry.type === 'select' ? (
                  <select id={`publish-${entry.key}`} disabled={Boolean(blocked)} value={settings[entry.key] ?? entry.options[0]} onChange={(event) => setSettings({ ...settings, [entry.key]: event.target.value })} className={field}>
                    {entry.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`publish-${entry.key}`}
                    disabled={Boolean(blocked)}
                    value={settings[entry.key] ?? ''}
                    placeholder={entry.placeholder ?? ''}
                    onChange={(event) => setSettings({ ...settings, [entry.key]: event.target.value })}
                    className={field}
                  />
                )}
                {entry.hint && <p className="text-xs text-muted-foreground">{entry.hint}</p>}
              </div>
            ))}
            {adapter.secretLabel && (
              <div className="min-w-0 space-y-1">
                <label htmlFor="publish-secret" className="text-[13px] font-medium">
                  {adapter.secretLabel}
                  {adapter.secretRequired ? <span className="text-muted-foreground"> (needed)</span> : <span className="text-muted-foreground"> (optional)</span>}
                </label>
                {showSecretInput ? (
                  <input id="publish-secret" type="password" autoComplete="off" disabled={Boolean(blocked) || !data.vault} value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={data.vault ? 'Paste it' : 'VAULT_KEY is not set on the server'} className={cn(field, 'font-mono')} />
                ) : (
                  <div className="flex gap-2">
                    <input id="publish-secret" readOnly value="••••••••••••••••" className={cn(field, 'font-mono tracking-widest text-muted-foreground')} />
                    <Button size="sm" variant="outline" className="h-8" needs="manage" onClick={() => setReplacing(true)}>
                      Replace
                    </Button>
                    {!adapter.secretRequired && (
                      <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" needs="manage" disabled={Boolean(busy)} onClick={() => save({ secret: null })}>
                        Remove
                      </Button>
                    )}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">Stored encrypted and never shown again.</p>
              </div>
            )}
          </div>
        )}

        {type === 'content-api' && (
          <p className="text-xs text-muted-foreground">
            The website reads published articles from <code className="rounded bg-muted px-1">/api/public</code>.
            {!settings.pingUrl && (data.globalPing ? ' With no ping address here, the one in Settings → Marketing is used.' : ' With no ping address, the site picks changes up on its own refresh (about a minute).')}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" className="h-8" needs="manage" disabled={Boolean(busy) || !dirty} onClick={() => save()}>
            {busy === 'save' ? <Loader2 className="animate-spin" /> : <Save />} Save
          </Button>
          {!dirty &&
            (data.problem ? (
              <span className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-3.5" /> {data.problem}
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-emerald-500" /> Publishing to this site uses {data.adapters.find((entry) => entry.id === data.current.type)?.label}.
              </span>
            ))}
          {switching && data.hasSecret && <span className="text-xs text-muted-foreground">Switching method removes the saved {data.adapters.find((entry) => entry.id === data.current.type)?.secretLabel?.toLowerCase()}.</span>}
        </div>
      </div>
    </Panel>
  );
}
