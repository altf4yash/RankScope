/**
 * Modules and who may use them. Pure.
 *
 * RankScope is several products in one: SEO (SEO, AEO & GEO), Digital marketing, AI calling and, next,
 * Messaging. A person's access is a level per module, for some or all of the sites:
 *
 *   { admin: false, modules: { seo: 'write', marketing: 'approve', calling: 'read' }, sites: null | [siteId…] }
 *
 *   read     view the module
 *   write    make changes in it
 *   approve  + approve, publish and run what spends money
 *   manage   + the module's own settings (calling hours and voices, publishing connections…)
 *
 * A super admin (role 'admin') has every module on every site, plus the workspace: people, keys, sites and
 * automation. Someone saved before modules existed has no `access`: their old role is read as that level on
 * every module, so nobody lost or gained anything when modules arrived.
 *
 * `moduleFor` maps every API path to its module; `services/auth/policy.js` says the level a request needs.
 * The screen reads the same access (`/api/auth/state`), so a button and the server cannot disagree.
 */

export const MODULES = [
  { id: 'seo', label: 'SEO, AEO & GEO' },
  { id: 'marketing', label: 'Digital marketing' },
  { id: 'calling', label: 'AI calling' },
  // Coming: SMS, RCS and WhatsApp. Access can be given now and works once the module lands
  { id: 'messaging', label: 'Messaging', soon: true },
];
export const MODULE_IDS = MODULES.map((module) => module.id);
export const MODULE_LEVELS = ['read', 'write', 'approve', 'manage'];
export const LEVEL_NAMES = { read: 'View', write: 'Edit', approve: 'Approve', manage: 'Manage' };

const RANK = { read: 0, write: 1, approve: 2, manage: 3, admin: 4 };
const OLD_ROLE_LEVEL = { viewer: 'read', editor: 'write', approver: 'approve' };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The access a user actually has, from their role and saved access. Pure. */
export function resolveAccess(user) {
  if (!user) return { admin: false, modules: {}, sites: [] };
  if (user.role === 'admin') return { admin: true, modules: Object.fromEntries(MODULE_IDS.map((id) => [id, 'manage'])), sites: null };
  if (user.access && typeof user.access === 'object' && user.access.modules) {
    const modules = Object.fromEntries(Object.entries(user.access.modules).filter(([id, level]) => MODULE_IDS.includes(id) && MODULE_LEVELS.includes(level)));
    return { admin: false, modules, sites: Array.isArray(user.access.sites) ? user.access.sites.filter((id) => ID.test(String(id))) : null };
  }
  const level = OLD_ROLE_LEVEL[user.role];
  return { admin: false, modules: level ? Object.fromEntries(MODULE_IDS.map((id) => [id, level])) : {}, sites: null };
}

/**
 * Access as typed on the Users screen, checked. `{ modules: { seo: 'write' | null … }, sites: null | [ids] }`.
 * Returns `{ access }` or `{ error }`. A module set to nothing is left out. Pure.
 */
export function cleanAccess(input, { siteIds = null } = {}) {
  if (!input || typeof input !== 'object') return { error: 'Choose what this person can use.' };
  const modules = {};
  for (const [id, level] of Object.entries(input.modules ?? {})) {
    if (!MODULE_IDS.includes(id)) return { error: `There is no module "${id}".` };
    if (level == null || level === '' || level === 'none') continue;
    if (!MODULE_LEVELS.includes(level)) return { error: `The level for ${labelOf(id)} is one of ${MODULE_LEVELS.map((name) => LEVEL_NAMES[name]).join(', ')}.` };
    modules[id] = level;
  }
  if (!Object.keys(modules).length) return { error: 'Give this person at least one module, or make them a super admin.' };
  let sites = null;
  if (input.sites != null) {
    if (!Array.isArray(input.sites) || !input.sites.length) return { error: 'Choose at least one site, or all sites.' };
    sites = [...new Set(input.sites.map(String))];
    if (sites.some((id) => !ID.test(id)) || (siteIds && sites.some((id) => !siteIds.includes(id)))) return { error: 'One of those sites does not exist.' };
  }
  return { access: { modules, sites } };
}

/** The old role column, kept for the audit trail and older screens: the highest module level. Pure. */
export function roleForAccess(access) {
  const top = Math.max(-1, ...Object.values(access?.modules ?? {}).map((level) => RANK[level] ?? -1));
  return top >= RANK.approve ? 'approver' : top >= RANK.write ? 'editor' : 'viewer';
}

const labelOf = (id) => MODULES.find((module) => module.id === id)?.label ?? id;
export const moduleLabel = labelOf;

const SITE_PATH = /^\/api\/sites\/([^/]+)(?:\/([^/]+))?/;
const SEO_PARTS = new Set(['gsc', 'pagespeed', 'visibility', 'competitors', 'offpage', 'pipeline', 'publishing', 'alerts', 'focus', 'history']);
const PART_MODULE = { calling: 'calling', marketing: 'marketing', messaging: 'messaging' };

/**
 * The module an API path belongs to, or null for what every module shares: the site list and a site's
 * name, the assistant, the agent report and the automation settings. Pure.
 */
export function moduleFor(path) {
  const clean = String(path ?? '').split('?')[0];
  if (/^\/api\/(crawl|analysis|ai)(\/|$)/.test(clean)) return 'seo';
  if (/^\/api\/content(\/|$)/.test(clean)) return 'marketing';
  const site = clean.match(SITE_PATH);
  if (!site || !site[2]) return null;
  if (PART_MODULE[site[2]]) return PART_MODULE[site[2]];
  return SEO_PARTS.has(site[2]) ? 'seo' : null;
}

/** The site an API path is about (`/api/sites/:id/…`), or null. Pure. */
export function siteFor(path) {
  const site = String(path ?? '').split('?')[0].match(SITE_PATH);
  return site && site[1] !== 'inspect' ? decodeURIComponent(site[1]) : null;
}

/**
 * May `access` do what `level` needs in `module`? 'admin' is the workspace's (super admins only); a request
 * of no module needs that level in any module. Pure.
 */
export function canDo(access, module, level) {
  if (!access) return false;
  if (access.admin) return true;
  if (level === 'admin') return false;
  const need = RANK[level] ?? RANK.write;
  if (module) return (RANK[access.modules?.[module]] ?? -1) >= need;
  return Object.values(access.modules ?? {}).some((held) => (RANK[held] ?? -1) >= need);
}

/** May `access` see this site? Pure. */
export const canSeeSite = (access, siteId) => Boolean(access) && (access.admin || access.sites == null || access.sites.includes(siteId));

/** Only the sites `access` may see, from a list of sites. Pure. */
export const visibleSites = (access, sites) => (access?.admin || access?.sites == null ? sites : sites.filter((site) => access.sites.includes(site.id)));
