/**
 * The level each request needs. Pure.
 *
 *   read     views (every GET)
 *   write    makes changes: content, plans, tools, leads, links, crawls, brand (every other request)
 *   approve  + approves, rejects, schedules and publishes; runs what spends (sweeps, automation runs)
 *   manage   + a module's own settings: calling hours and voices, publishing connections and channels
 *   admin    the workspace: people, app settings (keys), sites and their automation (super admins only)
 *
 * Which module a request is in, and who holds which level of it, is `access.js`. One table in one place,
 * so the server and the screen cannot disagree, and a new route is "write" unless it is listed here.
 */

export const ROLE_RANK = { viewer: 0, editor: 1, approver: 2, admin: 4 };
export const LEVEL_RANK = { read: 0, write: 1, approve: 2, manage: 3, admin: 4 };
export const LEVEL_LABEL = { read: 'view', write: 'make changes in', approve: 'approve and publish in', manage: 'manage the settings of', admin: 'manage the workspace' };

const S = '/api/sites/[^/]+';

/** Requests that need more than an editor, method and path. Checked in order; first match wins. */
const RULES = [
  // Admin
  ['admin', /^(GET|POST|PATCH|PUT|DELETE) \/api\/users(\/|$)/],
  ['admin', /^(GET|PUT) \/api\/admin\/settings(\/[^/]+\/value)?$/],
  ['admin', /^POST \/api\/sites\/?$/],
  // Reading a new site's home page for the add-a-site form
  ['admin', /^POST \/api\/sites\/inspect$/],
  ['admin', new RegExp(`^(PATCH|DELETE) ${S}/?$`)],
  ['admin', new RegExp(`^PUT ${S}/automation$`)],
  // A module's own settings (manage)
  // When, how often and how a site's AI agent calls people
  ['manage', new RegExp(`^PUT ${S}/calling/profile$`)],
  // "Write with AI" for a call purpose: it only fills that form (managers save it), and it spends
  ['manage', new RegExp(`^POST ${S}/calling/purposes/draft$`)],
  ['manage', new RegExp(`^POST ${S}/calling/personas/suggest$`)],
  // Accepting a review suggestion saves a purpose's brief: the same level as saving the calling settings
  ['manage', new RegExp(`^POST ${S}/calling/suggestions/[^/]+/accept$`)],
  // The site's n8n secret, for the panel's backend .env
  ['manage', new RegExp(`^GET ${S}/calling/backend-settings$`)],
  // How a site receives what it publishes: where articles go, and the secret that sends them
  ['manage', new RegExp(`^(PUT|POST) ${S}/publishing(/test)?$`)],
  ['manage', new RegExp(`^(POST|PUT|PATCH|DELETE) ${S}/marketing/(connections|channels)(/|$)`)],
  // The site's MSG91 AuthKey and numbers, and the webhook address (it carries the site's token)
  ['manage', new RegExp(`^PUT ${S}/messaging/settings$`)],
  ['manage', new RegExp(`^GET ${S}/messaging/webhook$`)],
  // A template submitted to Meta (it is reviewed against the brand's WhatsApp account), or recorded as registered on DLT
  ['manage', new RegExp(`^POST ${S}/messaging/studio/[^/]+/submit$`)],
  // A learning finding accepted can change the sending hours (a setting)
  ['manage', new RegExp(`^POST ${S}/messaging/learning/[^/]+/accept$`)],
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
  // A real WhatsApp or SMS to a person, which costs money
  ['approve', new RegExp(`^POST ${S}/messaging/test$`)],
  // A reply sent to a customer on WhatsApp, and a call booked for them with the AI calling agent
  ['approve', new RegExp(`^POST ${S}/messaging/conversations/[^/]+/(reply|callback)$`)],
  // A campaign or journey approved (or started again) sends to many people, each message paid for
  ['approve', new RegExp(`^POST ${S}/messaging/(campaigns|journeys)/[^/]+/(approve|resume)$`)],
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
