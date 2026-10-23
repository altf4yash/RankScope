/**
 * Who may make which request, by role. Pure.
 *
 *   viewer    reads everything
 *   editor    + writes: content, plans, tools, leads, links, crawls, brand
 *   approver  + approves, rejects, schedules and publishes; runs what spends (sweeps, automation runs)
 *   admin     + users, app settings (keys), connections and channels, sites and their automation settings
 *
 * One table in one place, so the server and the screen cannot disagree about what a role can do, and
 * a new route is "write" (an editor's) unless it is listed here.
 */

export const ROLE_RANK = { viewer: 0, editor: 1, approver: 2, admin: 3 };
export const LEVEL_RANK = { read: 0, write: 1, approve: 2, admin: 3 };
export const LEVEL_LABEL = { read: 'read', write: 'make changes', approve: 'approve and publish', admin: 'manage the workspace' };

const S = '/api/sites/[^/]+';

/** Requests that need more than an editor, method and path. Checked in order; first match wins. */
const RULES = [
  // Admin
  ['admin', /^(GET|POST|PATCH|PUT|DELETE) \/api\/users(\/|$)/],
  ['admin', /^(GET|PUT) \/api\/admin\/settings(\/[^/]+\/value)?$/],
  ['admin', /^POST \/api\/sites\/?$/],
  ['admin', new RegExp(`^(PATCH|DELETE) ${S}/?$`)],
  ['admin', new RegExp(`^PUT ${S}/automation$`)],
  // When, how often and how a site's AI agent calls people
  ['admin', new RegExp(`^PUT ${S}/calling/profile$`)],
  // "Write with AI" for a call purpose: it only fills that form (admins save it), and it spends
  ['admin', new RegExp(`^POST ${S}/calling/purposes/draft$`)],
  ['admin', new RegExp(`^POST ${S}/calling/personas/suggest$`)],
  // Accepting a review suggestion saves a purpose's brief: the same level as saving the calling settings
  ['admin', new RegExp(`^POST ${S}/calling/suggestions/[^/]+/accept$`)],
  // The site's n8n secret, for the panel's backend .env
  ['admin', new RegExp(`^GET ${S}/calling/backend-settings$`)],
  // How a site receives what it publishes: where articles go, and the secret that sends them
  ['admin', new RegExp(`^(PUT|POST) ${S}/publishing(/test)?$`)],
  ['admin', new RegExp(`^(POST|PUT|PATCH|DELETE) ${S}/marketing/(connections|channels)(/|$)`)],
  // Approve and publish
  ['approve', new RegExp(`^POST ${S}/marketing/content/[^/]+/(approve|reject|withdraw|schedule|publish|unschedule|retry|posted|removed|restore|republish)$`)],
  ['approve', new RegExp(`^POST ${S}/pipeline/drafts/[^/]+/publish$`)],
  // A reply posted on the brand's behalf (the Inbox)
  ['approve', new RegExp(`^POST ${S}/marketing/inbox/[^/]+/send$`)],
  ['approve', new RegExp(`^POST ${S}/pipeline/published/[^/]+/withdraw$`)],
  // Spends money on a schedule nobody else reviews
  ['approve', new RegExp(`^POST ${S}/(visibility/sweep|automation/run)$`)],
  // A real phone call from the AI agent, which costs money and rings a person
  ['approve', new RegExp(`^POST ${S}/calling/(test|calls/[^/]+/call-now)$`)],
  // Connecting an advisor to a customer now is a real call, like "Call now"
  ['approve', new RegExp(`^POST ${S}/calling/callbacks/[^/]+/now$`)],
];

/** Requests that are a viewer's although they are POST/DELETE: they change nothing but the person's own conversation. */
const READ = [new RegExp(`^POST ${S}/assistant/ask$`), new RegExp(`^DELETE ${S}/assistant$`)];

/** Requests anyone may make, signed in or not. */
const PUBLIC = [/^\/api\/health$/, /^\/api\/auth(\/|$)/, /^\/api\/public\//, /^\/api\/hooks\//];

export const isPublic = (path) => PUBLIC.some((pattern) => pattern.test(path));

/** The level a request needs. Pure. */
export function levelFor(method, path) {
  const verb = String(method).toUpperCase();
  const key = `${verb === 'HEAD' ? 'GET' : verb} ${path.replace(/\/+$/, '') || '/'}`;
  for (const [level, pattern] of RULES) if (pattern.test(key)) return level;
  if (READ.some((pattern) => pattern.test(key))) return 'read';
  return verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS' ? 'read' : 'write';
}

export const allows = (role, level) => (ROLE_RANK[role] ?? -1) >= LEVEL_RANK[level];

/** What a role can do, for the screen. Pure. */
export const abilities = (role) => Object.fromEntries(Object.keys(LEVEL_RANK).map((level) => [level, allows(role, level)]));
