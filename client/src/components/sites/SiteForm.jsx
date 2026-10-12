import { useRef, useState } from 'react';
import { AlertTriangle, Loader2, Save, Wand2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useAssistantFields } from '@/lib/assistant';

/**
 * Add or edit a site.
 *
 * Everything below the domain is context the agent reads in later phases: industry and audience shape
 * how it writes, categories drive the focus category and per-topic keyword tracking, competitors seed
 * the gap analysis. None of it is required to start crawling, so the form never blocks on it.
 *
 * "Read the site" fills it in from the site's own home page. It only ever fills fields that are still
 * empty — what someone has typed is a decision, and a suggestion must not overwrite one.
 */

const EMPTY = { domain: '', name: '', industry: '', audience: '', categories: '', competitors: '', startUrl: '', maxPages: '' };

const toForm = (site) =>
  site
    ? {
        domain: site.domain ?? '',
        name: site.name ?? '',
        industry: site.industry ?? '',
        audience: site.audience ?? '',
        categories: (site.categories ?? []).join(', '),
        competitors: (site.competitors ?? []).join('\n'),
        startUrl: site.crawlDefaults?.startUrl ?? '',
        maxPages: site.crawlDefaults?.maxPages ?? '',
      }
    : EMPTY;

const splitList = (value, separator) =>
  value
    .split(separator)
    .map((entry) => entry.trim())
    .filter(Boolean);

export function SiteForm({ site, onSubmit, onCancel }) {
  const [form, setForm] = useState(() => toForm(site));
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [inspection, setInspection] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const editing = Boolean(site);
  const put = (key) => (value) => setForm((current) => ({ ...current, [key]: String(value) }));
  useAssistantFields([
    { id: 'site.name', label: 'Site: business name', value: form.name, limit: 120, apply: put('name') },
    { id: 'site.industry', label: 'Site: industry', value: form.industry, limit: 120, apply: put('industry') },
    { id: 'site.audience', label: 'Site: audience', value: form.audience, limit: 300, apply: put('audience') },
    { id: 'site.categories', label: 'Site: categories (comma separated)', value: form.categories, limit: 500, apply: put('categories') },
    { id: 'site.competitors', label: 'Site: competitor domains (one per line, domains only)', value: form.competitors, limit: 1000, apply: put('competitors') },
  ], { save: () => persist(), dirty: !editing || JSON.stringify(form) !== JSON.stringify(toForm(site)) });

  /**
   * Reads the home page and fills what is still blank.
   *
   * Empty fields only, on purpose: re-reading a site should never quietly replace an audience
   * somebody wrote by hand with one a model inferred.
   */
  const readSite = async () => {
    if (!form.domain.trim()) return toast.error('Enter a domain first');
    setReading(true);
    try {
      const result = await api.inspectSite(form.domain.trim());
      const { suggestion } = result;

      // Worked out against the current form rather than inside a state updater: the updater runs
      // after this function returns, so counting the fills in there reported zero every time
      const next = { ...form };
      const filled = [];
      const fill = (key, value) => {
        if (!value || form[key].trim()) return;
        next[key] = value;
        filled.push(key);
      };
      fill('name', suggestion.name);
      fill('industry', suggestion.industry);
      fill('audience', suggestion.audience);
      fill('categories', (suggestion.categories ?? []).join(', '));
      fill('startUrl', suggestion.startUrl);

      setForm(next);
      setInspection(result);
      if (filled.length) toast.success(`Filled ${filled.length} field${filled.length === 1 ? '' : 's'} from ${result.domain}`);
      else toast.info('Nothing new to fill — the page said nothing the form does not already have');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReading(false);
    }
  };

  // Saved from the latest form: the assistant's "Apply & save" saves right after applying
  const formRef = useRef(form);
  formRef.current = form;
  const submit = (event) => {
    event.preventDefault();
    persist();
  };
  const persist = async () => {
    const form = formRef.current;
    if (!form.domain.trim()) {
      toast.error('Enter a domain first');
      return false;
    }
    setSaving(true);
    try {
      await onSubmit({
        domain: form.domain,
        name: form.name || form.domain,
        industry: form.industry || null,
        audience: form.audience || null,
        categories: splitList(form.categories, ','),
        competitors: splitList(form.competitors, '\n'),
        // Merged rather than replaced: `crawlDefaults` also carries maxPages, render and targetKeyword
        // Blank pages means the whole site; the server drops the key and validates the range
        crawlDefaults: {
          ...(site?.crawlDefaults ?? {}),
          startUrl: form.startUrl.trim() || null,
          maxPages: String(form.maxPages).trim() || null,
        },
      });
      toast.success(editing ? 'Site updated' : 'Site added');
      if (!editing) {
        setForm(EMPTY);
        setInspection(null);
      }
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <form className="space-y-4" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="domain">Domain</Label>
              <div className="flex gap-2">
                <Input
                  id="domain"
                  value={form.domain}
                  onChange={set('domain')}
                  placeholder="tommyandfurry.com"
                  required
                  // The domain is the identity of the site; changing it would orphan its history
                  disabled={editing}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  needs="admin"
                  disabled={reading || saving || !form.domain.trim()}
                  onClick={readSite}
                  title="Read this site's home page and fill in what is still blank"
                >
                  {reading ? <Loader2 className="animate-spin" /> : <Wand2 />}
                  <span className="hidden sm:inline">Read the site</span>
                </Button>
              </div>
              {editing && <p className="text-xs text-muted-foreground">The domain identifies the site and cannot be changed.</p>}
            </div>
            <Field id="name" label="Name" value={form.name} onChange={set('name')} placeholder="Tommy &amp; Furry" source={inspection?.source?.name} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="industry" label="Industry" value={form.industry} onChange={set('industry')} placeholder="Insurance" source={inspection?.source?.industry} />
            <Field
              id="categories"
              label="Categories"
              value={form.categories}
              onChange={set('categories')}
              placeholder="Motor, Life, Health, Pet"
              source={inspection?.source?.categories}
              hint="Comma separated. These are what the focus category and keyword tracking are grouped by."
            />
          </div>

          <Field
            id="audience"
            label="Audience"
            value={form.audience}
            onChange={set('audience')}
            placeholder="Individuals and families in India buying motor, life, health and pet cover"
            source={inspection?.source?.audience}
          />

          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <Field
              id="startUrl"
              label="Crawl start URL"
              value={form.startUrl}
              onChange={set('startUrl')}
              placeholder={`https://${form.domain.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '') || 'example.com'}/`}
              source={inspection?.source?.startUrl}
              hint="Only needed when the real site is not the apex domain — a scheduled crawl starts here."
            />
            <Field
              id="maxPages"
              label="Pages per crawl"
              type="number"
              min={1}
              value={form.maxPages}
              onChange={set('maxPages')}
              placeholder="Whole site"
              hint="Blank crawls the whole site, up to the server's limit. Lower it only for a very large site."
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="competitors">Competitors</Label>
            <Textarea
              id="competitors"
              value={form.competitors}
              onChange={set('competitors')}
              placeholder={'https://competitor-one.com\nhttps://competitor-two.com'}
              rows={3}
            />
            <p className="text-xs text-muted-foreground">One per line. The agent grows this list as it finds who outranks you.</p>
          </div>

          {inspection?.warnings?.length > 0 && (
            <Alert>
              <AlertTriangle className="size-4" />
              <AlertDescription>{inspection.warnings.join(' ')}</AlertDescription>
            </Alert>
          )}
          {inspection && !inspection.usedAi && (
            <p className="text-xs text-muted-foreground">
              Read from the page&apos;s own markup only. Suggestions are a starting point — check them before saving.
            </p>
          )}

          <div className="flex gap-2">
            <Button type="submit" needs="admin" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              {editing ? 'Save changes' : 'Add site'}
            </Button>
            {onCancel && (
              <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
                <X /> Cancel
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** A labelled input that says where its value came from, when it was suggested rather than typed. */
function Field({ id, label, value, onChange, placeholder, hint, source, ...inputProps }) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id}>{label}</Label>
        {source && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-primary">
            {source}
          </span>
        )}
      </div>
      <Input id={id} value={value} onChange={onChange} placeholder={placeholder} {...inputProps} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
