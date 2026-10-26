import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Pencil, RotateCcw, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Panel, PanelHeader } from '@/components/shell';
import { SettingsHeader } from '@/components/settings/SettingsHeader';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * App settings (admins): the keys and limits that used to live in server/.env. A value saved here wins
 * over .env. A key that is set shows as dots; Edit fetches that one value (recorded in the audit trail)
 * so it can be read, changed or removed. The list itself never carries a key.
 */

const field = 'h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]';
const DOTS = '••••••••••••••••••••';

const SOURCE = {
  saved: { label: 'Saved here', tone: 'bg-primary/10 text-primary' },
  env: { label: 'From server .env', tone: 'bg-muted text-muted-foreground' },
  default: { label: 'Default', tone: 'bg-muted text-muted-foreground' },
  unset: { label: 'Not set', tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
};

const OTHER = '__other__';

/** A model setting: its known models in a list, and "Other" for an id typed by hand. */
function ChoiceInput({ setting, value, onChange, disabled }) {
  const id = `setting-${setting.key}`;
  const [typing, setTyping] = useState(false);
  const known = setting.choices.some((choice) => choice.value === value);
  const other = typing || (!known && Boolean(value));
  return (
    <div className="space-y-1.5">
      <select
        id={id}
        value={other ? OTHER : value ?? ''}
        disabled={disabled}
        onChange={(event) => {
          setTyping(event.target.value === OTHER);
          if (event.target.value !== OTHER) onChange(event.target.value);
        }}
        className={field}
      >
        {!value && !other && <option value="">Choose a model</option>}
        {setting.choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
        <option value={OTHER}>Other: type a model id</option>
      </select>
      {other && (
        <input
          aria-label={`${setting.label} id`}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={value ?? ''}
          onChange={(event) => onChange(event.target.value)}
          placeholder={setting.fallback != null ? String(setting.fallback) : ''}
          className={cn(field, 'font-mono')}
        />
      )}
    </div>
  );
}

/** The box for one setting while it can be typed in. */
function SettingInput({ setting, value, onChange, disabled }) {
  const id = `setting-${setting.key}`;
  if (setting.choices) return <ChoiceInput setting={setting} value={value} onChange={onChange} disabled={disabled} />;
  if (setting.type === 'select') {
    return (
      <select id={id} value={value ?? ''} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={cn(field, 'sm:w-56')}>
        {setting.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (setting.type === 'serviceAccount') {
    return (
      <textarea
        id={id}
        rows={value ? 8 : 3}
        disabled={disabled}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Paste the whole JSON key file"
        className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[12px]"
      />
    );
  }
  return (
    <input
      id={id}
      type={setting.type === 'number' ? 'number' : 'text'}
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
      min={setting.min ?? undefined}
      max={setting.max ?? undefined}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      placeholder={setting.secret ? 'Paste the key' : setting.fallback != null ? String(setting.fallback) : ''}
      className={cn(field, setting.type === 'number' || setting.type === 'country' ? 'sm:w-32' : setting.secret ? 'font-mono' : '')}
    />
  );
}

/** What removing a saved value goes back to, for the button's tooltip. */
function fallbackWords(setting) {
  if (setting.fallback == null) return 'Remove it';
  if (setting.fallback === 'server/.env') return 'Remove it and use the value in server/.env';
  return `Remove it and use the ${setting.fallbackFrom === 'env' ? '.env value' : 'default'} (${setting.fallback})`;
}

function SettingRow({ setting, draft, setDraft, editing, opening, onEdit, onCancel, busy, onRemove, vault }) {
  const source = SOURCE[setting.source] ?? SOURCE.unset;
  const blocked = setting.secret && !vault;
  // A key that is set shows as dots until Edit; a service account shows its email, which is not secret
  const locked = setting.secret && Boolean(setting.shown) && !editing;
  const savedBy = setting.source === 'saved' && setting.updatedBy ? `Saved by ${setting.updatedBy}${setting.updatedAt ? ` ${timeAgo(setting.updatedAt)}` : ''}` : undefined;

  return (
    <div className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-4">
      <div className="min-w-0 space-y-1">
        <label htmlFor={`setting-${setting.key}`} className="text-[13px] font-medium">
          {setting.label}
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          <span title={savedBy} className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', source.tone)}>
            {source.label}
          </span>
          <code className="text-[10px] text-muted-foreground">{setting.env}</code>
        </div>
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            {locked ? (
              <input
                id={`setting-${setting.key}`}
                readOnly
                value={setting.type === 'serviceAccount' ? setting.shown : DOTS}
                className={cn(field, 'cursor-default font-mono text-muted-foreground', setting.type !== 'serviceAccount' && 'tracking-widest')}
              />
            ) : (
              <SettingInput setting={setting} value={draft} onChange={setDraft} disabled={busy || blocked} />
            )}
          </div>
          {locked && (
            <Button size="sm" variant="outline" className="h-8" disabled={busy || blocked || opening} onClick={onEdit}>
              {opening ? <Loader2 className="animate-spin" /> : <Pencil />} Edit
            </Button>
          )}
          {editing && (
            <>
              {setting.source === 'saved' && (
                <Button size="sm" variant="ghost" className="h-8 text-muted-foreground hover:text-destructive" disabled={busy} title={fallbackWords(setting)} onClick={onRemove}>
                  <Trash2 /> Remove
                </Button>
              )}
              <Button size="sm" variant="ghost" className="h-8" disabled={busy} onClick={onCancel}>
                Cancel
              </Button>
            </>
          )}
          {!setting.secret && setting.source === 'saved' && (
            <Button size="icon" variant="ghost" className="size-8 shrink-0 text-muted-foreground" disabled={busy} title={fallbackWords(setting)} aria-label={fallbackWords(setting)} onClick={onRemove}>
              <RotateCcw />
            </Button>
          )}
        </div>
        {setting.hint && <p className="text-xs text-muted-foreground">{setting.hint}</p>}
      </div>
    </div>
  );
}

/** What a setting's box starts with: its current value, or empty for a key until Edit opens it. */
const initialDraft = (setting) => (setting.secret ? '' : setting.value == null ? '' : String(setting.value));

const PROVIDER_NAMES = { perplexity: 'Perplexity', anthropic: 'Anthropic (Claude)', openai: 'OpenAI', gemini: 'Gemini' };

/**
 * Which AI each kind of job uses right now, worked out by the server with the same rules the jobs use,
 * so it changes as keys are added. Three rules: the chosen provider for most work; Perplexity always for
 * trends and AI visibility; the toolkit and the final check kept away from a model that searches the web.
 */
function AiRouting({ ai }) {
  if (!ai) return null;
  const engine = (entry, extra) =>
    entry.ready ? (
      <span className="font-medium text-foreground">
        {PROVIDER_NAMES[entry.provider] ?? entry.provider}
        {entry.model && <span className="font-normal text-muted-foreground"> · {entry.model}</span>}
        {extra}
      </span>
    ) : (
      <span className="font-medium text-amber-700 dark:text-amber-400">{PROVIDER_NAMES[entry.provider] ?? entry.provider}: no key yet, add it below</span>
    );
  const rows = [
    {
      job: 'Most AI work',
      what: 'Posts, plans, campaigns, drafts, AI Insights, brand and site suggestions. Follows "AI provider".',
      uses: engine(ai.main),
    },
    {
      job: 'Trends and AI visibility',
      what: 'Always Perplexity, whatever the provider: they need live web search.',
      uses: engine(ai.search, ai.search.visibilityModel ? <span className="font-normal text-muted-foreground"> (sweeps: {ai.search.visibilityModel})</span> : null),
    },
    {
      job: 'Tools and Final check',
      what: 'Kept away from a model that searches while it writes: it slipped other companies\' names and sources into posts.',
      uses: ai.careful.fallback ? (
        <span>
          {engine(ai.careful)}
          <span className="block text-muted-foreground">No other key, so Perplexity with code checks on names and figures. Add an Anthropic, OpenAI or Gemini key to switch.</span>
        </span>
      ) : (
        engine(ai.careful)
      ),
    },
  ];
  return (
    <div className="border-b px-4 py-3">
      <div className="mb-2 text-[13px] font-medium">Which AI does what</div>
      <dl className="divide-y rounded-md border text-xs">
        {rows.map((row) => (
          <div key={row.job} className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-4">
            <dt className="min-w-0">
              <div className="font-medium">{row.job}</div>
              <div className="text-muted-foreground">{row.what}</div>
            </dt>
            <dd className="min-w-0 self-center">{row.uses}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function GroupPanel({ group, settings, vault, ai, onSaved }) {
  const [drafts, setDrafts] = useState(() => Object.fromEntries(settings.map((setting) => [setting.key, initialDraft(setting)])));
  // Keys opened with Edit, and the value each one had when opened (to tell whether it changed)
  const [opened, setOpened] = useState({});
  const [opening, setOpening] = useState(null);
  const [busy, setBusy] = useState(false);

  // Only what was actually changed is sent: a key left as it was is kept
  const changes = useMemo(() => {
    const out = {};
    for (const setting of settings) {
      const draft = (drafts[setting.key] ?? '').trim();
      if (!draft) continue;
      if (setting.secret) {
        if (setting.key in opened ? draft !== opened[setting.key].trim() : !setting.shown) out[setting.key] = drafts[setting.key];
      } else if (draft !== initialDraft(setting).trim()) {
        out[setting.key] = drafts[setting.key];
      }
    }
    return out;
  }, [drafts, opened, settings]);

  const setDraft = (key, value) => setDrafts((current) => ({ ...current, [key]: value }));

  const edit = async (setting) => {
    setOpening(setting.key);
    try {
      const { value } = await api.revealAppSetting(setting.key);
      setOpened((current) => ({ ...current, [setting.key]: value }));
      setDraft(setting.key, value);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setOpening(null);
    }
  };

  const cancel = (setting) => {
    setOpened(({ [setting.key]: _closed, ...rest }) => rest);
    setDraft(setting.key, initialDraft(setting));
  };

  const save = async (next) => {
    setBusy(true);
    try {
      const fresh = await api.saveAppSettings(next);
      // Only this group's boxes start again from what was saved; another group's unsaved edits stay
      const mine = new Set(settings.map((setting) => setting.key));
      setDrafts(Object.fromEntries(fresh.settings.filter((setting) => mine.has(setting.key)).map((setting) => [setting.key, initialDraft(setting)])));
      setOpened({});
      onSaved(fresh);
      toast.success('Saved. It applies now; no restart needed.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const count = Object.keys(changes).length;
  return (
    // The bar under the panel sticks to the bottom of the screen while it has unsaved changes, so a long
    // group is saved from where the change was made rather than from its header
    <div>
      <Panel>
        <PanelHeader
          title={group.label}
          actions={
            <Button size="sm" className="h-8" disabled={busy || !count} onClick={() => save(changes)}>
              {busy ? <Loader2 className="animate-spin" /> : <Save />} Save{count ? ` (${count})` : ''}
            </Button>
          }
        />
        {/* Under the header rather than in it: the header truncates to one line on a phone */}
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">{group.description}</p>
        {group.id === 'ai' && <AiRouting ai={ai} />}
        <div className="divide-y">
          {settings.map((setting) => (
            <SettingRow
              key={setting.key}
              setting={setting}
              vault={vault}
              busy={busy}
              draft={drafts[setting.key]}
              setDraft={(value) => setDraft(setting.key, value)}
              editing={setting.key in opened}
              opening={opening === setting.key}
              onEdit={() => edit(setting)}
              onCancel={() => cancel(setting)}
              onRemove={async () => (await confirmAction({ title: `Remove the saved ${setting.label}?`, description: `${fallbackWords(setting)}. Anything that uses it stops working until a value is set again.`, confirmLabel: 'Remove' })) && save({ [setting.key]: null })}
            />
          ))}
        </div>
      </Panel>
      {count > 0 && (
        // bottom-20: clears the assistant's floating button (bottom-5, 48px tall), which would cover Save
        <div className="sticky bottom-20 z-20 mt-2 flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 shadow-lg">
          <span className="min-w-0 truncate text-[13px]">
            {count} unsaved {count === 1 ? 'change' : 'changes'} in {group.label}
          </span>
          <Button size="sm" className="h-8 shrink-0" disabled={busy} onClick={() => save(changes)}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Save
          </Button>
        </div>
      )}
    </div>
  );
}

const SECTION_TEXT = {
  seo: 'Search Console, PageSpeed, off-page SEO (Bing Webmaster Tools, Open PageRank), the crawler and AI visibility.',
  marketing: 'Publishing through n8n, stock and premium media, and the website\'s blog renderer.',
  ai: 'Which AI writes, and its keys.',
  calling: 'The AI voice agent: which engine it runs, the Smartflo keys it calls with, and its token.',
};

/** A section's App settings groups alone, inside another screen (Users → Panel sign-in). Admins only. */
export function SectionGroups({ section }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api
      .appSettings()
      .then(setData)
      .catch((err) => toast.error(err.message));
  }, []);
  if (!data) return null;
  return data.groups
    .filter((group) => group.section === section)
    .map((group) => {
      const settings = data.settings.filter((setting) => setting.group === group.id);
      return settings.length ? <GroupPanel key={group.id} group={group} settings={settings} vault={data.vault} ai={data.ai} onSaved={setData} /> : null;
    });
}

/** One section of Settings: the App settings groups that belong to it. A value saved here wins over server/.env. */
export function AppSettingsSection({ section }) {
  const { appMode, can } = useAuth();
  const [data, setData] = useState(null);
  // Admins only, and only with sign-in inside the app: the proxy's login has no roles to check
  const allowed = appMode && can('admin');

  const load = useCallback(async () => {
    try {
      setData(await api.appSettings());
    } catch (err) {
      toast.error(err.message);
    }
  }, []);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);

  if (!appMode) {
    return (
      <>
        <SettingsHeader section={section} />
        <EmptyState title="Needs sign-in inside the app" description="App settings are for admins, and roles exist only with IDENTITY_MODE=app in server/.env. Until then, keys stay in server/.env." />
      </>
    );
  }
  if (!allowed) {
    return (
      <>
        <SettingsHeader section={section} />
        <EmptyState title="Admins only" description="Ask an admin to change keys and limits." />
      </>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <SettingsHeader section={section} />
        <Skeleton className="h-96 rounded-lg" />
      </div>
    );
  }
  const groupsHere = data.groups.filter((group) => (group.section ?? 'seo') === section);

  return (
    <div className="space-y-4">
      <SettingsHeader section={section} description={`${SECTION_TEXT[section] ?? ''} A value saved here wins over server/.env and applies at once.`} />
      {!data.vault && (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-3 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            VAULT_KEY is not set in server/.env, so keys cannot be stored safely here. Limits can still be changed. Set it (<code>openssl rand -base64 32</code>) and restart the app.
          </span>
        </p>
      )}
      {groupsHere.map((group) => {
        const settings = data.settings.filter((setting) => setting.group === group.id);
        return settings.length ? <GroupPanel key={group.id} group={group} settings={settings} vault={data.vault} ai={data.ai} onSaved={setData} /> : null;
      })}
      <p className="text-xs text-muted-foreground">
        Kept in server/.env on purpose: the database address, VAULT_KEY, how people sign in (IDENTITY_MODE), the app's public address and the n8n address.
      </p>
    </div>
  );
}
