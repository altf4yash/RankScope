import 'dotenv/config';

const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const config = {
  port: num(process.env.PORT, 5000),
  clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  crawler: {
    userAgent:
      process.env.CRAWLER_USER_AGENT ||
      'RankScopeBot/0.1 (+https://github.com/your-org/seo-aeo-geo-agent)',
    // Product token used when matching robots.txt user-agent groups
    robotsAgent: 'RankScopeBot',
    timeoutMs: num(process.env.CRAWLER_TIMEOUT_MS, 15000),
    concurrency: num(process.env.CRAWLER_CONCURRENCY, 3),
    delayMs: num(process.env.CRAWLER_DELAY_MS, 250),
    maxPagesLimit: num(process.env.CRAWLER_MAX_PAGES_LIMIT, 200),
    maxDepthLimit: 10,
    maxRedirects: 5,
    maxBodyBytes: 10 * 1024 * 1024,
    allowPrivateUrls: process.env.ALLOW_PRIVATE_URLS === 'true',
  },
  database: {
    // Empty means "use the in-memory store"; see store/index.js for the fallback behaviour
    url: (process.env.DATABASE_URL || '').trim(),
  },
  google: {
    // Service account JSON key, relative to server/. The account must be added as a user on each
    // Search Console property; there is no OAuth flow and no refresh token to store.
    keyFile: (process.env.GSC_KEY_FILE || '').trim(),
    pagespeedApiKey: (process.env.PAGESPEED_API_KEY || '').trim(),
  },
  revalidate: {
    // The website's blog renderer. Publishing pings it so a new article is live at once rather than
    // within its refresh interval. Unset means no ping, which only costs that immediacy.
    url: (process.env.REVALIDATE_URL || '').trim(),
    token: (process.env.REVALIDATE_TOKEN || '').trim(),
  },
  identity: {
    // Who is making a request. The app has no login of its own: the reverse proxy authenticates, and
    // the app records the username it was handed so approvals and the audit trail name a person.
    //   basic  - the username from the proxy's Basic auth header (Apache forwards it by default)
    //   header - a header the proxy sets, e.g. `RequestHeader set X-Remote-User %{REMOTE_USER}s`
    //   none   - everyone is anonymous
    // Only trust either when the API port is reachable through the proxy alone.
    mode: (process.env.IDENTITY_MODE || 'basic').trim().toLowerCase(),
    header: (process.env.IDENTITY_HEADER || 'x-remote-user').trim().toLowerCase(),
    // Local development has no proxy; this names the person instead of "anonymous"
    devUser: (process.env.IDENTITY_DEV_USER || '').trim(),
  },
  vault: {
    // Encrypts connector credentials at rest (AES-256-GCM). 32 bytes, base64 or hex:
    // `openssl rand -base64 32`. Changing it makes stored tokens unreadable, so accounts must reconnect.
    key: (process.env.VAULT_KEY || '').trim(),
  },
  n8n: {
    // The n8n instance every site's workflows live on, e.g. http://localhost:5678 when it runs on this
    // server. Set by whoever runs the server, never typed into the app, so the screen cannot point the
    // app at an arbitrary internal address. Each site stores only its webhook path and secret.
    url: (process.env.N8N_URL || '').trim().replace(/\/+$/, ''),
    // How n8n reaches this app to report results and send metrics or leads. On the same server, the
    // API directly (no proxy login in the way); otherwise the app's public URL.
    appUrl: (process.env.N8N_APP_URL || '').trim().replace(/\/+$/, ''),
  },
  zohoSocial: {
    // One OAuth client per deployment, from https://api-console.zoho.com (type "Server-based
    // Applications"). Each site connects its own Zoho Social account through it; the tokens that
    // result are per site and live in the vault, never here.
    clientId: (process.env.ZOHO_CLIENT_ID || '').trim(),
    clientSecret: (process.env.ZOHO_CLIENT_SECRET || '').trim(),
    // Must match the redirect URI registered on the client exactly. Defaults to this server's callback.
    redirectUri: (process.env.ZOHO_REDIRECT_URI || '').trim(),
  },
  zapier: {
    // Zapier MCP's one endpoint (Streamable HTTP). Each site connects with its own connection token,
    // created at mcp.zapier.com and stored in the vault; the token is never configured here.
    mcpUrl: (process.env.ZAPIER_MCP_URL || 'https://mcp.zapier.com/api/v1/connect').trim(),
  },
  // Where people reach this app (the proxy's URL), for OAuth redirects. Falls back to the request's host.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
  publicApi: {
    // `/api/public/*` serves published articles to the website's build. It is public content by
    // definition, so the token is optional: set PUBLIC_API_TOKEN to require a bearer token anyway
    // (the website's CI holds it as a secret), leave it empty to keep the endpoints open.
    token: (process.env.PUBLIC_API_TOKEN || '').trim(),
  },
  visibility: {
    // The cheapest Sonar model: it is what most Perplexity users get, which is the point of measuring it
    model: (process.env.VISIBILITY_MODEL || 'sonar').trim(),
    // Answers differ by market; our three sites sell in India
    country: (process.env.VISIBILITY_COUNTRY || 'IN').trim().toUpperCase(),
    // Hard cap per sweep, so a runaway query list cannot run up a bill
    maxQueries: num(process.env.VISIBILITY_MAX_QUERIES, 60),
    // No `schedule` here: whether sweeps run is each site's Settings choice (off by default), and
    // VISIBILITY_SCHEDULE in .env is ignored
    // Measured on sonar, 2026-09-26: $0.005 request fee + ~$0.0005 of tokens
    estimatedCostPerQuery: 0.0055,
  },
  gsc: {
    // Daily pull. The scheduler wakes hourly and syncs any site older than this.
    syncEveryHours: num(process.env.GSC_SYNC_EVERY_HOURS, 24),
    // `GSC_SYNC=off` disables the scheduler (manual sync still works), e.g. while testing
    schedulerEnabled: process.env.GSC_SYNC !== 'off',
  },
  ai: {
    // 'gemini' | 'anthropic' | 'openai'. Each provider is a small adapter over its REST API.
    provider: (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase(),
    timeoutMs: num(process.env.AI_TIMEOUT_MS, 60000),
    // Gemini's free tier answers 503 'high demand' often enough that a single retry is not enough
    maxRetries: num(process.env.AI_MAX_RETRIES, 3),
    // Hard ceiling on one agent's retries. A user is watching a spinner, so past this a deterministic
    // fallback beats a better answer that arrives a minute later.
    budgetMs: num(process.env.AI_BUDGET_MS, 45000),
    gemini: {
      apiKey: process.env.GEMINI_API_KEY || '',
      model: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
    },
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY || '',
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
    },
    openai: {
      apiKey: process.env.OPENAI_API_KEY || '',
      model: process.env.OPENAI_MODEL || 'gpt-4o',
    },
    perplexity: {
      apiKey: process.env.PERPLEXITY_API_KEY || '',
      model: process.env.PERPLEXITY_MODEL || 'sonar-pro',
    },
  },
};
