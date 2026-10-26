# Configuration

RankScope reads its settings from two places:

- **`server/.env`**: only what has to be on the server (below). [`server/.env.example`](../server/.env.example)
  lists exactly these.
- **App settings** (sidebar → App settings, admins only): API keys and limits. They are stored in the
  database (`app_settings`, migration 016). Keys are encrypted with `VAULT_KEY` and show as dots;
  **Edit** shows one key so it can be changed or removed (each look is recorded in the audit log). A change applies at once, with no restart.

A value saved in App settings wins. When nothing is saved, the matching `.env` variable is used, then
the built-in default. So an existing `.env` keeps working, and keys can move into the app whenever you like.
"Use the .env value" on a setting removes the saved one.

## In `server/.env`

| Variable | What it is |
|---|---|
| `DATABASE_URL` | MySQL, e.g. `mysql://user:password@localhost:3306/rankscope`. Empty: in-memory store, nothing survives a restart. |
| `VAULT_KEY` | 32 bytes (`openssl rand -base64 32`). Encrypts App settings keys and connected accounts. It cannot be in the database because it protects what is there. Changing it means saving the keys and reconnecting the accounts. |
| `PUBLIC_BASE_URL` | How people reach the app, e.g. `https://seo-ai.regtechapi.in`. Makes the sign-in cookie HTTPS-only and builds invite links. |
| `IDENTITY_MODE` | `app`: sign-in inside the app. `basic`: Apache's Basic auth names the person (the default when unset). `header` / `none` exist too. Kept out of the app because a wrong value saved from a screen could lock everyone out. |
| `N8N_URL` | The n8n on this server, e.g. `http://localhost:5678`. Server-only on purpose: nobody using the app can point it at an internal address. |

### Sign-in (`IDENTITY_MODE=app`)

On a start where nobody can sign in, the app creates the default admin. The username is **Admin** (any
case) and the password is **Admin@123**. Its first sign-in opens only one screen, "Choose your password",
and nothing else works until a new password is saved (at least 10 characters). **Sign in and change it
right after the first deploy**, because everyone knows the default.

After that, the **Users** page adds people with a password or an invite link, sets anyone's password
(it works at once; only the default admin is made to change theirs), changes roles, and disables accounts. If nobody can sign in at all, the app creates the default
admin again on the next start.

### Forgot the admin password

On the server, in the project folder: `npm run reset-admin`. It puts **Admin** back on **Admin@123** (to be
changed at the next sign-in), lifts any lockout and ends its sessions. `npm run reset-admin -- --user=aniket` does
the same for another account (and makes it an admin); `-- --password=Temp-1234` sets a different starting password.

## In App settings

| Setting | Replaces | Default |
|---|---|---|
| AI provider | `AI_PROVIDER` | `gemini` |
| Perplexity / Anthropic / Gemini / OpenAI API key | `PERPLEXITY_API_KEY` … `OPENAI_API_KEY` | none |
| Perplexity / Anthropic / Gemini / OpenAI model | `PERPLEXITY_MODEL` … | `sonar-pro`, `claude-sonnet-5`, `gemini-3.6-flash`, `gpt-4o` |
| Search Console service account (paste the JSON key) | `GSC_KEY_FILE` (a file path) | none |
| PageSpeed API key | `PAGESPEED_API_KEY` | none |
| n8n API key (for "Set up n8n") | `N8N_API_KEY` | none |
| n8n editor address ("Open in n8n") | `N8N_EDITOR_URL` | `N8N_URL` |
| Pixabay API key (stock photos and videos for the Media studio) | `PIXABAY_API_KEY` | none |
| Bing Webmaster Tools API key (Off-page SEO: the pages linking to the site; free) | `BING_WEBMASTER_API_KEY` | none |
| Open PageRank API key (Off-page SEO: how strong a linking site is, 0–10; free, 30,000 domains a month) | `OPEN_PAGERANK_API_KEY` | none |
| Cloudflare account ID (free AI photos, Workers AI) | `CLOUDFLARE_ACCOUNT_ID` | none |
| Cloudflare API token (Workers AI permission) | `CLOUDFLARE_API_TOKEN` | none |
| Cloudflare photo model | `CLOUDFLARE_IMAGE_MODEL` | `@cf/black-forest-labs/flux-2-klein-4b` |
| Cloudflare backup account ID (used only when the main account's daily allowance is used up) | `CLOUDFLARE_ACCOUNT_ID_2` | none |
| Cloudflare backup API token | `CLOUDFLARE_API_TOKEN_2` | none |
| fal.ai API key (premium AI photos and opening clips) | `FAL_KEY` | none |
| Sarvam AI API key (Indian voices for videos, paid per character within the premium budget) | `SARVAM_API_KEY` | none |
| fal.ai photo model / video model (fal endpoint ids) | `FAL_IMAGE_MODEL`, `FAL_VIDEO_MODEL` | Seedream 5.0 Lite, Veo 3.1 Fast |
| fal.ai design model (AI-designed posts) | `FAL_DESIGN_MODEL` | Seedream 5.0 Lite (drawn once, once more only after a hard defect; no automatic backup model) |
| fal.ai music model (AI-made background music for videos) | `FAL_MUSIC_MODEL` | Lyria 2 |
| ElevenLabs API key (premium voice and background music) | `ELEVENLABS_API_KEY` | none |
| Blog renderer ping address and token | `REVALIDATE_URL`, `REVALIDATE_TOKEN` | none (no ping) |
| Panel sign-in (Settings → Users): the panel backend's API address, its shared secret (the one its AI calling routes use), and the site panel staff see | `PANEL_API_URL`, `PANEL_SECRET`, `PANEL_SITE_ID` | none (panel staff cannot sign in) |
| Most pages per crawl | `CRAWLER_MAX_PAGES_LIMIT` | 200 |
| Pages fetched at once | `CRAWLER_CONCURRENCY` | 3 |
| Pause between fetches (ms) | `CRAWLER_DELAY_MS` | 250 |
| Perplexity model for visibility sweeps | `VISIBILITY_MODEL` | `sonar` |
| Visibility country (also the default market for plans) | `VISIBILITY_COUNTRY` | `IN` |
| Most questions per sweep | `VISIBILITY_MAX_QUERIES` | 60 |

### Which AI does what

App settings → AI shows this live, worked out with the same rules the jobs use (`aiRouting()` in
`services/ai/aiClient.js`). Each provider uses the one model set for it.

| Job | Uses |
|---|---|
| Most AI work: posts, plans, campaigns, pipeline drafts, AI Insights, brand and site suggestions, lead follow-up plans | The **AI provider**. With no key for it, these fall back to rule-based results or say a key is needed. They never borrow another provider's key. |
| Trend research, AI visibility sweeps | **Always Perplexity**, whatever the provider: they need live web search. No Perplexity key: trends are skipped, sweeps are off. |
| Marketing → Tools, the Final check | When the provider is Perplexity: the first of **Anthropic, OpenAI, Gemini** that has a key, because a model that searches while it writes slipped other companies' names and sources into posts. With none, Perplexity, with code checks on added names and figures. |

Recommended: provider **Perplexity** plus an **Anthropic** key (live search where it helps, Claude where it must
not research). Or provider **Anthropic** with a Perplexity key, if Claude should write everything.

## Rarely changed (`.env` only, all optional)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `5000` | The API port. Keep it reachable only through the proxy. |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Browser origins allowed in development (Vite). Not needed in production. |
| `IDENTITY_HEADER` | `x-remote-user` | `header` mode: the header the proxy sets. |
| `IDENTITY_DEV_USER` | none | `basic` mode without a proxy (your laptop): your name instead of "anonymous". |
| `SESSION_DAYS` | `14` | `app` mode: days a session lasts without use. |
| `SECURE_COOKIES` | on when `PUBLIC_BASE_URL` is https | `app` mode: HTTPS-only session cookie. |
| `N8N_APP_URL` | `http://localhost:PORT` | How n8n reaches the app to report back. Only needed when n8n runs on another machine. |
| `MEDIA_DIR` | `server/uploads/media` | Where images and videos uploaded from a computer are kept (served at `/api/public/media/<random name>`). Back it up with the database. |
| `FFMPEG_PATH` | `ffmpeg` on PATH | The ffmpeg the video engine runs. Linux: `apt install ffmpeg`. Windows: winget's Gyan.FFmpeg is found on its own. |
| `PUBLIC_API_TOKEN` | none | Requires a bearer token on `/api/public/*` (the website's content feed). |
| `CRAWLER_USER_AGENT` | `RankScopeBot/0.1 (…)` | The crawler's user agent. |
| `CRAWLER_TIMEOUT_MS` | `15000` | Per-page fetch timeout. |
| `ALLOW_PRIVATE_URLS` | `false` | Lets the crawler fetch localhost/private addresses. Local test fixtures only. |
| `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_BUDGET_MS` | `60000`, `3`, `45000` | AI call timeout, retries, and one agent's total retry budget. |
| `GSC_SYNC` | on | `off` stops the scheduler (a test machine). |
| `GSC_SYNC_EVERY_HOURS` | `24` | How old a site's Search Console data may get before the next pull. |

**Removed:** `SETUP_TOKEN` (replaced by the default admin), `ZOHO_*` and `ZAPIER_MCP_URL` (connectors
removed). They can be deleted from any `.env`; the app ignores them.
