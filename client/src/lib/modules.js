/**
 * The modules RankScope is made of, as the screens see them. The server's list and the rules for who may
 * use what are `server/src/services/auth/access.js`; a person's access arrives with `/api/auth/state`.
 */

export const MODULES = [
  { id: 'seo', label: 'SEO, AEO & GEO', home: '/' },
  { id: 'marketing', label: 'Digital marketing', home: '/marketing/brand' },
  { id: 'calling', label: 'AI calling', home: '/calling' },
  { id: 'messaging', label: 'Messaging', home: null, soon: true },
];

export const LEVELS = ['read', 'write', 'approve', 'manage'];
export const LEVEL_NAMES = { read: 'View', write: 'Edit', approve: 'Approve', manage: 'Manage' };
export const LEVEL_HINTS = {
  read: 'sees everything in the module',
  write: 'can also make changes',
  approve: 'can also approve, publish and run what costs money',
  manage: "can also change the module's own settings",
};
const RANK = { read: 0, write: 1, approve: 2, manage: 3, admin: 4 };

export const moduleLabel = (id) => MODULES.find((module) => module.id === id)?.label ?? id;

/**
 * The module a screen belongs to, or null for what every module shares (the agent report, help, settings).
 * Pure; mirrors the server's `moduleFor` for API paths.
 */
export function moduleForPath(pathname = '/') {
  if (/^\/calling(\/|$)/.test(pathname)) return 'calling';
  if (/^\/(marketing|content)(\/|$)/.test(pathname)) return 'marketing';
  if (/^\/messaging(\/|$)/.test(pathname)) return 'messaging';
  if (/^\/(report|docs|settings|app-settings|users|join|reset-password|soon)(\/|$)/.test(pathname)) return null;
  // The dashboard, sites, crawls, search, visibility, competitors, off-page, audits and the content pipeline
  return 'seo';
}

/**
 * May `access` (from /api/auth/state) do what `level` needs in `module`? `null` access means sign-in is not
 * the app's (the proxy modes): everything, as before. Pure; the same rule as the server's `canDo`.
 */
export function accessAllows(access, module, level = 'read') {
  if (!access) return true;
  if (access.admin) return true;
  if (level === 'admin') return false;
  const need = RANK[level] ?? RANK.write;
  if (module) return (RANK[access.modules?.[module]] ?? -1) >= need;
  return Object.values(access.modules ?? {}).some((held) => (RANK[held] ?? -1) >= need);
}

/** The first module this access can open, for a person whose landing page is not theirs. Pure. */
export const firstModule = (access) => MODULES.find((module) => module.home && accessAllows(access, module.id, 'read')) ?? null;
