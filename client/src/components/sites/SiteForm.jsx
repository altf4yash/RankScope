import { useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/**
 * Add or edit a site.
 *
 * Everything below the domain is context the agent reads in later phases: industry and audience shape
 * how it writes, categories drive per-topic keyword tracking, competitors seed the gap analysis.
 * None of it is required to start crawling, so the form never blocks on it.
 */

const EMPTY = { domain: '', name: '', industry: '', audience: '', categories: '', competitors: '' };

const toForm = (site) =>
  site
    ? {
        domain: site.domain ?? '',
        name: site.name ?? '',
        industry: site.industry ?? '',
        audience: site.audience ?? '',
        categories: (site.categories ?? []).join(', '),
        competitors: (site.competitors ?? []).join('\n'),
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
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const editing = Boolean(site);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        domain: form.domain,
        name: form.name || form.domain,
        industry: form.industry || null,
        audience: form.audience || null,
        categories: splitList(form.categories, ','),
        competitors: splitList(form.competitors, '\n'),
      });
      toast.success(editing ? 'Site updated' : 'Site added');
      if (!editing) setForm(EMPTY);
    } catch (err) {
      toast.error(err.message);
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
              <Input
                id="domain"
                value={form.domain}
                onChange={set('domain')}
                placeholder="tommyandfurry.com"
                required
                // The domain is the identity of the site; changing it would orphan its history
                disabled={editing}
              />
              {editing && <p className="text-xs text-muted-foreground">The domain identifies the site and cannot be changed.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={form.name} onChange={set('name')} placeholder="Tommy &amp; Furry" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="industry">Industry</Label>
              <Input id="industry" value={form.industry} onChange={set('industry')} placeholder="Insurance" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="categories">Categories</Label>
              <Input id="categories" value={form.categories} onChange={set('categories')} placeholder="Motor, Life, Health, Pet" />
              <p className="text-xs text-muted-foreground">Comma separated. Keyword tracking is grouped by these.</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audience">Audience</Label>
            <Input
              id="audience"
              value={form.audience}
              onChange={set('audience')}
              placeholder="Individuals and families in India buying motor, life, health and pet cover"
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

          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>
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
