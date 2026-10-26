import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Settings from server/.env. Most of them can also be saved on the App settings screen
 * (services/settings), which writes over the values here at startup; see docs/CONFIG.md.
 */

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
    // The same key pasted on the App settings screen (services/settings); wins over keyFile when set
    serviceAccountJson: '',
    pagespeedApiKey: (process.env.PAGESPEED_API_KEY || '').trim(),
  },
  revalidate: {
    // The website's blog renderer. Publishing pings it so a new article is live at once rather than
    // within its refresh interval. Unset means no ping, which only costs that immediacy.
    url: (process.env.REVALIDATE_URL || '').trim(),
    token: (process.env.REVALIDATE_TOKEN || '').trim(),
  },
  media: {
    // Free stock photos and videos for the visuals the marketing agent makes (Media studio, M8)
    pixabayApiKey: (process.env.PIXABAY_API_KEY || '').trim(),
    // Free AI photos: Cloudflare Workers AI (10,000 "neurons" a day free; FLUX.2 klein uses ~200 a photo)
    cloudflareAccountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
    cloudflareApiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
    // A backup account, used only when the main one's daily allowance is used up
    cloudflareAccountId2: (process.env.CLOUDFLARE_ACCOUNT_ID_2 || '').trim(),
    cloudflareApiToken2: (process.env.CLOUDFLARE_API_TOKEN_2 || '').trim(),
    cloudflareImageModel: '@cf/black-forest-labs/flux-2-klein-4b',
    // Premium media (paid, behind each site's monthly budget): fal.ai for AI photos and video clips,
    // ElevenLabs for the voice and background music
    falApiKey: (process.env.FAL_KEY || '').trim(),
    falImageModel: 'fal-ai/bytedance/seedream/v5/lite/text-to-image',
    falVideoModel: 'fal-ai/veo3.1/fast',
    // AI-designed posts (media/designed.js): the first model, then the backup when a design fails its checks
    falDesignModel: 'fal-ai/bytedance/seedream/v5/lite/text-to-image',
    // Background music made by AI for a video (video/music.js): one 30-second instrumental, looped
    falMusicModel: 'fal-ai/lyria2',
    elevenLabsApiKey: (process.env.ELEVENLABS_API_KEY || '').trim(),
    // Sarvam AI: Indian voices (English and ten Indian languages), paid per character in rupees
    sarvamApiKey: (process.env.SARVAM_API_KEY || '').trim(),
    // Uploaded images and videos (served at /api/public/media). Back it up with the database.
    dir: process.env.MEDIA_DIR ? path.resolve(process.env.MEDIA_DIR) : fileURLToPath(new URL('../../uploads/media/', import.meta.url)),
  },
  offpage: {
    // M9 Off-page SEO, both free: Bing Webmaster Tools lists the pages linking to a verified site;
    // Open PageRank scores how strong a domain is (0–10)
    bingApiKey: (process.env.BING_WEBMASTER_API_KEY || '').trim(),
    openPageRankApiKey: (process.env.OPEN_PAGERANK_API_KEY || '').trim(),
  },
  identity: {
    // Who is making a request. The app has no login of its own: the reverse proxy authenticates, and
    // the app records the username it was handed so approvals and the audit trail name a person.
    //   basic  - the username from the proxy's Basic auth header (Apache forwards it by default)
    //   header - a header the proxy sets, e.g. `RequestHeader set X-Remote-User %{REMOTE_USER}s`
    //   none   - everyone is anonymous
    //   app    - sign-in inside the app: passwords, sessions, invites and roles (services/auth). The
    //            proxy's Basic auth can then be removed; the app still must not be reachable around it.
    //            While nobody can sign in, a default admin "Admin" / "Admin@123" is created, and must
    //            choose a new password at its first sign-in
    // Only trust basic/header when the API port is reachable through the proxy alone.
    mode: (process.env.IDENTITY_MODE || 'basic').trim().toLowerCase(),
    header: (process.env.IDENTITY_HEADER || 'x-remote-user').trim().toLowerCase(),
    // Local development has no proxy; this names the person instead of "anonymous". Ignored in app mode
    devUser: (process.env.IDENTITY_DEV_USER || '').trim(),
    // App mode: how long a session lasts without use, in days
    sessionDays: Math.max(1, Number(process.env.SESSION_DAYS) || 14),
    // App mode: send the session cookie over HTTPS only. Defaults to on when PUBLIC_BASE_URL is https
    secureCookies: process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'true' : /^https:/i.test(process.env.PUBLIC_BASE_URL || ''),
  },
  // Panel staff sign in with their panel email and password (services/auth/panel.js). Set in Settings → Users
  panel: {
    // The panel backend's API, e.g. https://api.example.com/api (RankScope calls …/rankscope/login there)
    apiUrl: (process.env.PANEL_API_URL || '').trim(),
    // The secret the backend checks in X-RankScope-Secret (the same one its AI calling routes use)
    secret: (process.env.PANEL_SECRET || '').trim(),
    // The site panel staff see; empty = every site
    siteId: (process.env.PANEL_SITE_ID || '').trim(),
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
    // Optional: n8n's own API key (n8n → Settings → n8n API). With it, RankScope builds each site's
    // workflow and credentials in n8n itself; without it, the workflow is downloaded and imported by hand
    apiKey: (process.env.N8N_API_KEY || '').trim(),
    // Where a person opens n8n's editor (https://n8n.regtechapi.in on the server); defaults to N8N_URL
    editorUrl: (process.env.N8N_EDITOR_URL || process.env.N8N_URL || '').trim().replace(/\/+$/, ''),
  },
  // Where people reach this app (the proxy's URL), for invite and reset links. Falls back to the request's host.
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
  // M11: the AI assistant. Each question is a few AI calls; the cap stops a site spending more than this a day
  assistant: {
    dailyUsd: num(process.env.ASSISTANT_DAILY_USD, 2),
    // What the assistant is called, on every screen and in its own answers (Settings → AI → Assistant name)
    name: 'Coffee',
  },
  // The AI calling agent. Every value is an App setting (Settings → AI calling); these are only the defaults
  calling: {
    // Smartflo's API token (Bearer), and the Click-to-Call Support key whose destination is the VOICE Bot
    smartfloToken: '',
    smartfloApiKey: '',
    // The number customers see; empty uses the one set on the Smartflo key
    callerId: '',
    // Which voice engine the agent runs: 'pipeline' (Sarvam speech + a knowledge-base lookup before every
    // answer + Claude; the primary, chosen 2026-10-13) or 'realtime' (OpenAI Realtime, kept as the alternative)
    engine: 'pipeline',
    // engine 'muktam': Muktam AI dials and talks on its own number; its API key and the agent's ID
    muktamApiKey: '',
    muktamAgentId: '',
    // Optional: a second Muktam agent with a male voice, which calls customers whose names read as a woman's
    muktamAgentIdMale: '',
    // The language Muktam listens for first (it follows the customer after that): an ISO code, e.g. en, hi
    muktamLanguage: 'en',
    // How many calls may ring or talk at once (the phone lines the dialler has); uploaded and agents'
    // leads wait their turn, and the next starts when one ends
    callsAtOnce: 2,
    // The shared secret the voice agent sends to RankScope (the same value goes in its own .env)
    agentToken: '',
    realtimeModel: 'gpt-realtime-2.1',
    pipelineModel: 'claude-haiku-4-5',
    // The voice agent's per-call options, sent with each call's session (Settings → AI calling), so its own .env
    // keeps only what it needs to start: the Sarvam voices per gender, speech-to-text, the realtime voice, the rate
    voiceFemale: 'priya',
    voiceMale: 'shubh',
    sttModel: 'saaras:v3',
    sttMode: 'translate',
    highVad: 'off',
    openaiVoice: 'marin',
    usdInr: 88,
  },
};
