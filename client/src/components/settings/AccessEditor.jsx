import { useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { LEVEL_HINTS, LEVEL_NAMES, LEVELS, MODULES } from '@/lib/modules';
import { cn } from '@/lib/utils';

/**
 * What one person can use: super admin (everything, including people, keys and sites), or a level per module
 * for all sites or chosen ones. The server checks the same thing (services/auth/access.js).
 *
 * `value`: `{ admin, modules: { seo: 'write' | '' … }, sites: null | [siteId…] }`.
 */

const field = 'h-8 rounded-md border border-input bg-background px-2 text-[13px]';

/** A starting point for someone new: Edit in every module that exists, all sites. */
export const NEW_ACCESS = { admin: false, modules: { seo: 'write', marketing: 'write', calling: 'write' }, sites: null };

/** A user's access as the editor holds it. Pure. */
export const editableAccess = (access) => ({
  admin: Boolean(access?.admin),
  modules: Object.fromEntries(MODULES.map((module) => [module.id, access?.admin ? 'manage' : (access?.modules?.[module.id] ?? '')])),
  sites: access?.admin ? null : (access?.sites ?? null),
});

/** What the server is sent: `{ role: 'admin' }` or `{ access }`. Pure. */
export const accessBody = (value) =>
  value.admin
    ? { role: 'admin' }
    : { access: { modules: Object.fromEntries(Object.entries(value.modules).filter(([, level]) => level)), sites: value.sites } };

/** Why this access cannot be saved yet, or null. Pure. */
export const accessProblem = (value) => {
  if (value.admin) return null;
  if (!Object.values(value.modules).some(Boolean)) return 'Give at least one module, or make them a super admin.';
  if (value.sites && !value.sites.length) return 'Choose at least one site, or all sites.';
  return null;
};

/** "Super admin", or "AI calling: Edit · Digital marketing: View · 1 site". Pure. */
export function accessText(access, sites = []) {
  if (!access) return '';
  if (access.admin) return 'Super admin: everything';
  const parts = MODULES.filter((module) => access.modules?.[module.id]).map((module) => `${module.label}: ${LEVEL_NAMES[access.modules[module.id]]}`);
  const where = access.sites == null ? 'all sites' : access.sites.map((id) => sites.find((site) => site.id === id)?.name ?? 'a removed site').join(', ');
  return parts.length ? `${parts.join(' · ')} — ${where}` : 'No modules';
}

export function AccessEditor({ value, onChange, sites = [], disabled = false }) {
  const set = (patch) => onChange({ ...value, ...patch });
  // Two editors can be on one screen (Add someone, and a person's dialog): each needs its own radio group
  const group = useId();
  return (
    <div className="space-y-3">
      <label className="flex items-start gap-2.5 text-[13px]">
        <Switch checked={value.admin} disabled={disabled} onCheckedChange={(admin) => set({ admin })} />
        <span>
          <span className="font-medium">Super admin</span>
          <span className="block text-xs text-muted-foreground">Every module on every site, plus people, keys, sites and automation.</span>
        </span>
      </label>

      {!value.admin && (
        <>
          <div className="divide-y rounded-md border">
            {MODULES.map((module) => {
              const level = value.modules[module.id] ?? '';
              return (
                <div key={module.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">
                      {module.label}
                      {module.soon && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] font-normal text-muted-foreground">coming</span>}
                    </div>
                    <div className="text-xs text-muted-foreground">{level ? LEVEL_HINTS[level] : 'cannot open it'}</div>
                  </div>
                  <select
                    aria-label={`${module.label} access`}
                    value={level}
                    disabled={disabled}
                    onChange={(event) => set({ modules: { ...value.modules, [module.id]: event.target.value } })}
                    className={cn(field, 'w-32')}
                  >
                    <option value="">No access</option>
                    {LEVELS.map((name) => (
                      <option key={name} value={name}>
                        {LEVEL_NAMES[name]}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <span className="font-medium">Sites</span>
              <label className="flex items-center gap-1.5">
                <input type="radio" name={group} checked={value.sites == null} disabled={disabled} onChange={() => set({ sites: null })} /> All sites
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name={group} checked={value.sites != null} disabled={disabled} onChange={() => set({ sites: value.sites ?? [] })} /> Only these
              </label>
            </div>
            {value.sites != null && (
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-md border px-3 py-2">
                {sites.map((site) => (
                  <label key={site.id} className="flex items-center gap-1.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={value.sites.includes(site.id)}
                      disabled={disabled}
                      onChange={(event) => set({ sites: event.target.checked ? [...value.sites, site.id] : value.sites.filter((id) => id !== site.id) })}
                    />
                    {site.name}
                  </label>
                ))}
                {!sites.length && <span className="text-xs text-muted-foreground">No sites yet.</span>}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
