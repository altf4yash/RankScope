/**
 * Every setting the App settings screen manages. Pure.
 *
 * A setting's `key` is also where it lives in `config` (`ai.perplexity.apiKey` is
 * `config.ai.perplexity.apiKey`), so the code that reads config does not change: a saved value is
 * written over the one that came from server/.env. `env` names the variable it replaces, which still
 * works as the fallback.
 *
 * Not here on purpose — they stay in server/.env:
 *   DATABASE_URL     needed to reach the database these settings live in
 *   VAULT_KEY        encrypts the secrets below; it cannot sit next to them
 *   IDENTITY_MODE    a wrong value saved from a screen could lock everyone out
 *   PUBLIC_BASE_URL  cookies and links depend on it; fixed when the server is set up
 *   N8N_URL          only whoever runs the server may aim the app at an internal address
 */

/**
 * Groups are shown in sections of the one Settings screen: `seo`, `marketing` and `ai` (alongside the
 * Automation and Users sections, which are not settings of this registry).
 */
export const SECTIONS = [
  { id: 'seo', label: 'SEO' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'ai', label: 'AI' },
  { id: 'calling', label: 'AI calling' },
];

export const GROUPS = [
  { id: 'ai', section: 'ai', label: 'AI', description: 'Which AI writes, and the keys it uses. Perplexity is also used for trends and AI visibility whatever the provider.' },
  { id: 'google', section: 'seo', label: 'Google', description: 'Search Console and PageSpeed.' },
  { id: 'offpage', section: 'seo', label: 'Off-page SEO', description: 'Both free. Bing Webmaster Tools lists the pages that link to your site; Open PageRank scores how strong each linking site is.' },
  { id: 'crawler', section: 'seo', label: 'Crawler', description: 'Limits for every crawl, including scheduled and competitor crawls.' },
  { id: 'visibility', section: 'seo', label: 'AI visibility', description: 'Perplexity questions asked in each sweep.' },
  { id: 'n8n', section: 'n8n', label: 'n8n', description: 'One n8n carries both agents: Marketing posts and reads results through it, and AI calling takes new enquiries and writes call results back through it. Each site connects on Marketing → Publishing. The n8n address itself is a server setting (N8N_URL); these are optional.' },
  { id: 'media', section: 'marketing', label: 'Media', description: 'Stock photos and videos (free), and the premium AI services for photos, video clips, voice and music (paid, within each site\'s monthly budget in its brand kit).' },
  { id: 'website', section: 'marketing', label: 'Website', description: 'The blog renderer is pinged when an article is published or withdrawn, so it shows at once.' },
  { id: 'panel', section: 'users', label: 'Panel sign-in', description: 'Panel staff sign in here with their panel email and password; what they can use is set in the panel (Company Users → Assign Permissions → RankScope), or here on their row. Their password is checked by the panel and never stored here.' },
  { id: 'calling', section: 'calling', label: 'AI calling', description: 'The voice agent that calls each new enquiry through Tata Smartflo and answers only from the site\'s knowledge base. Each site\'s calling hours and follow-ups are on its Calling page; turning calls on is Settings → Automation.' },
];

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

// The models a model setting offers in its list (`choices`); another id can still be typed ("Other"),
// and is checked by the setting's own type as before
const CLOUDFLARE_MODELS = [
  { value: '@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 klein 4B: best all round, about 40 a day (recommended)' },
  { value: '@cf/black-forest-labs/flux-2-klein-9b', label: 'FLUX.2 klein 9B: cleanest people and animals, only about 7 a day' },
  { value: '@cf/leonardo/phoenix-1.0', label: 'Leonardo Phoenix 1.0: most cinematic, only about 4 a day' },
  { value: '@cf/black-forest-labs/flux-1-schnell', label: 'FLUX.1 schnell: fast, square photos only' },
];
const FAL_PHOTO_MODELS = [
  { value: 'fal-ai/bytedance/seedream/v5/lite/text-to-image', label: 'Seedream 5.0 Lite: about $0.035 a photo (recommended)' },
  { value: 'fal-ai/nano-banana', label: 'Nano Banana: about $0.04 a photo' },
  { value: 'fal-ai/imagen4/preview/ultra', label: 'Imagen 4 Ultra: about $0.06 a photo' },
];
// Each model's cost for one AI call here (about 3,000 tokens in, a 1,500-token answer), from its price per
// million tokens in / out, so a person sees what a choice costs rather than a token rate. Measured against
// the spend ledger: content cost about $0.034 a piece on Sonar Pro. Prices checked 2026-10-14.
// Sonnet 5.5 and Opus 5.5 are left out on purpose: they refuse the forced tool call the Anthropic adapter uses
// for JSON (providers.js), so they need that changed first
const ANTHROPIC_MODELS = [
  { value: 'claude-sonnet-5', label: 'Claude Sonnet 5: strong writing · about $0.02 a call (recommended)' }, // $2 / $10
  { value: 'claude-opus-5', label: 'Claude Opus 5: best quality · about $0.05 a call' }, // $5 / $25
  { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5: fastest · about $0.01 a call' }, // $1 / $5
];
const GEMINI_MODELS = [
  // $0.75 / $3.75 until 31 Dec 2026, then $1.50 / $7.50
  { value: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash: fast, good all round · about $0.01 a call (recommended)' },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite: simpler tasks · under $0.01 a call' },
  { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview): best reasoning · about $0.02 a call' },
];
const OPENAI_MODELS = [
  { value: 'gpt-5.4', label: 'GPT-5.4: good quality · about $0.03 a call (recommended)' }, // $2.50 / $15
  { value: 'gpt-5.5', label: 'GPT-5.5: best quality · about $0.06 a call' }, // $5 / $30
  { value: 'gpt-5.4-nano', label: 'GPT-5.4 nano: simpler tasks · under $0.01 a call' }, // $0.20 / $1.25
  { value: 'gpt-4o', label: 'GPT-4o: older · about $0.02 a call' }, // $2.50 / $10
];
// Sonar answers are backed by live web search (a fee per search on top of the tokens): sources for content,
// and what people see in Perplexity
const PERPLEXITY_MODELS = [
  { value: 'sonar-pro', label: 'Sonar Pro: deeper search, more sources · about $0.04 a call (recommended)' }, // $3 / $15
  { value: 'sonar', label: 'Sonar: lighter search · about $0.01 a call' }, // $1 / $1
  { value: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro: thinks before it answers · about $0.03 a call' }, // $2 / $8
];
// What one AI call is, shown under every model setting
const PER_CALL = 'A call is one request to the AI. A social post or a tool run is usually one call; an article is a few (writing, and a rewrite when the review asks for one); planning a week is a few more. What was actually spent is on Settings → Automation.';
const VISIBILITY_MODELS = [
  { value: 'sonar', label: 'Sonar: what most Perplexity users get · about $0.0055 a question (recommended)' },
  { value: 'sonar-pro', label: 'Sonar Pro: the paid Perplexity answer · about $0.02 a question' },
];
// AI-designed posts: the model draws the whole design with its headline, which code then checks word by word
// (media/designed.js). Tested side by side on 2026-10-21: both drew every word right; Nano Banana Pro kept the
// logo and footer bands clear and drew the most agency-like layouts, Seedream once crowded the logo.
const FAL_DESIGN_MODELS = [
  { value: 'fal-ai/bytedance/seedream/v5/lite/text-to-image', label: 'Seedream 5.0 Lite: about $0.035 a design (recommended first try)' },
  { value: 'fal-ai/nano-banana-pro', label: 'Nano Banana Pro: about $0.15 a design, the most polished layouts' },
];
const FAL_MUSIC_MODELS = [{ value: 'fal-ai/lyria2', label: 'Lyria 2 (Google): about $0.10 a video, instrumental (recommended)' }];
const FAL_VIDEO_MODELS = [
  { value: 'fal-ai/veo3.1/fast', label: 'Veo 3.1 Fast: about $0.15 a second (recommended)' },
  { value: 'fal-ai/veo3.1', label: 'Veo 3.1: about $0.40 a second' },
];

export const SETTINGS = [
  { key: 'ai.provider', group: 'ai', label: 'AI provider', type: 'select', options: ['perplexity', 'anthropic', 'gemini', 'openai'], env: 'AI_PROVIDER' },
  { key: 'ai.perplexity.apiKey', group: 'ai', label: 'Perplexity API key', type: 'secret', env: 'PERPLEXITY_API_KEY' },
  { key: 'ai.perplexity.model', group: 'ai', label: 'Perplexity model', type: 'model', env: 'PERPLEXITY_MODEL', choices: PERPLEXITY_MODELS, hint: PER_CALL },
  { key: 'ai.anthropic.apiKey', group: 'ai', label: 'Anthropic API key', type: 'secret', env: 'ANTHROPIC_API_KEY' },
  { key: 'ai.anthropic.model', group: 'ai', label: 'Anthropic model', type: 'model', env: 'ANTHROPIC_MODEL', choices: ANTHROPIC_MODELS, hint: PER_CALL },
  { key: 'ai.gemini.apiKey', group: 'ai', label: 'Gemini API key', type: 'secret', env: 'GEMINI_API_KEY' },
  { key: 'ai.gemini.model', group: 'ai', label: 'Gemini model', type: 'model', env: 'GEMINI_MODEL', choices: GEMINI_MODELS, hint: PER_CALL },
  { key: 'ai.openai.apiKey', group: 'ai', label: 'OpenAI API key', type: 'secret', env: 'OPENAI_API_KEY' },
  { key: 'ai.openai.model', group: 'ai', label: 'OpenAI model', type: 'model', env: 'OPENAI_MODEL', choices: OPENAI_MODELS, hint: PER_CALL },
  {
    key: 'assistant.name',
    group: 'ai',
    label: 'Assistant name',
    type: 'text',
    env: 'ASSISTANT_NAME',
    pattern: /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,29}$/u,
    patternHint: '1 to 30 letters, numbers, spaces, dots, apostrophes or dashes.',
    hint: 'What the assistant is called on the "Ask …" button, in its panel and in its own answers. Takes effect at once.',
  },
  { key: 'assistant.dailyUsd', group: 'ai', label: 'Assistant: most to spend per site per day (USD)', type: 'number', min: 0, max: 100, env: 'ASSISTANT_DAILY_USD', hint: 'Each question costs about $0.01–$0.05. 0 turns the assistant off.' },

  {
    key: 'google.serviceAccountJson',
    group: 'google',
    label: 'Search Console service account',
    type: 'serviceAccount',
    env: 'GSC_KEY_FILE',
    hint: 'Paste the JSON key file of the Google Cloud service account. Then add its email as a user on each Search Console property.',
  },
  { key: 'google.pagespeedApiKey', group: 'google', label: 'PageSpeed API key', type: 'secret', env: 'PAGESPEED_API_KEY' },

  {
    key: 'offpage.bingApiKey',
    group: 'offpage',
    label: 'Bing Webmaster Tools API key',
    type: 'secret',
    env: 'BING_WEBMASTER_API_KEY',
    hint: 'Free. bing.com/webmasters → sign in → Add site → "Import from Google Search Console". Then Settings (gear) → API access → API key → Generate, and paste it here.',
  },
  {
    key: 'offpage.openPageRankApiKey',
    group: 'offpage',
    label: 'Open PageRank API key',
    type: 'secret',
    env: 'OPEN_PAGERANK_API_KEY',
    hint: 'Free (30,000 domains a month). domcop.com/openpagerank → sign up → copy the API key.',
  },

  { key: 'n8n.apiKey', group: 'n8n', label: 'n8n API key', type: 'secret', env: 'N8N_API_KEY', hint: 'n8n → Settings → n8n API. With it, "Set up n8n" builds each site\'s workflow in n8n.' },
  { key: 'n8n.editorUrl', group: 'n8n', label: 'n8n editor address', type: 'url', env: 'N8N_EDITOR_URL', hint: 'Where people open n8n, e.g. https://n8n.regtechapi.in. Used for "Open in n8n" links.' },

  { key: 'media.pixabayApiKey', group: 'media', label: 'Pixabay API key', type: 'secret', env: 'PIXABAY_API_KEY', hint: 'Free: sign in at pixabay.com, then open pixabay.com/api/docs; the key is under Parameters.' },
  { key: 'media.cloudflareAccountId', group: 'media', label: 'Cloudflare account ID', type: 'text', env: 'CLOUDFLARE_ACCOUNT_ID', pattern: /^[a-f0-9]{32}$/, patternHint: '32 letters and numbers (dash.cloudflare.com → Account home: the ⋯ menu beside the account → Copy account ID).', hint: 'Free AI photos (Workers AI, about 40 a day on the free plan).' },
  { key: 'media.cloudflareApiToken', group: 'media', label: 'Cloudflare API token', type: 'secret', env: 'CLOUDFLARE_API_TOKEN', hint: 'dash.cloudflare.com → AI → Workers AI → Use REST API → Create a Workers AI API Token.' },
  { key: 'media.cloudflareAccountId2', group: 'media', label: 'Cloudflare backup account ID', type: 'text', env: 'CLOUDFLARE_ACCOUNT_ID_2', pattern: /^[a-f0-9]{32}$/, patternHint: '32 letters and numbers, from the backup Cloudflare account.', hint: 'Optional. Used only when the main account\'s daily allowance is used up, until it resets (05:30 India time).' },
  { key: 'media.cloudflareApiToken2', group: 'media', label: 'Cloudflare backup API token', type: 'secret', env: 'CLOUDFLARE_API_TOKEN_2', hint: 'Optional. The backup account\'s Workers AI API token.' },
  { key: 'media.cloudflareImageModel', group: 'media', label: 'Cloudflare photo model', type: 'text', env: 'CLOUDFLARE_IMAGE_MODEL', choices: CLOUDFLARE_MODELS, pattern: /^@cf\/[a-z0-9][a-z0-9._/-]{2,120}$/i, patternHint: 'a Workers AI model id, e.g. @cf/black-forest-labs/flux-2-klein-4b.', hint: 'Free within each account\'s daily allowance; a heavier model makes fewer photos a day.' },
  { key: 'media.falApiKey', group: 'media', label: 'fal.ai API key', type: 'secret', env: 'FAL_KEY', hint: 'Premium AI photos and video clips. fal.ai → Dashboard → Keys. Pay as you go.' },
  { key: 'media.falImageModel', group: 'media', label: 'fal.ai photo model', type: 'model', env: 'FAL_IMAGE_MODEL', choices: FAL_PHOTO_MODELS, hint: 'Paid, within each site\'s monthly premium budget.' },
  { key: 'media.falDesignModel', group: 'media', label: 'fal.ai design model', type: 'model', env: 'FAL_DESIGN_MODEL', choices: FAL_DESIGN_MODELS, hint: 'AI-designed posts and carousels (Brand kit → Automatic photos): tried first. Every word it draws is checked; a design that fails goes to the backup model.' },
  { key: 'media.falMusicModel', group: 'media', label: 'fal.ai music model', type: 'model', env: 'FAL_MUSIC_MODEL', choices: FAL_MUSIC_MODELS, hint: 'Background music for videos when the brand kit chooses "An original track made by AI". Paid, within each site\'s monthly premium budget.' },
  { key: 'media.falVideoModel', group: 'media', label: 'fal.ai video model', type: 'model', env: 'FAL_VIDEO_MODEL', choices: FAL_VIDEO_MODELS, hint: 'The AI opening clip of a video. Paid, within each site\'s monthly premium budget.' },
  { key: 'media.sarvamApiKey', group: 'media', label: 'Sarvam AI API key', type: 'secret', env: 'SARVAM_API_KEY', hint: 'Indian voices for videos (English, Hindi, Marathi and more), about ₹2 a Reel. dashboard.sarvam.ai → API keys.' },
  { key: 'media.elevenLabsApiKey', group: 'media', label: 'ElevenLabs API key', type: 'secret', env: 'ELEVENLABS_API_KEY', hint: 'Premium voice and background music. elevenlabs.io → Developers → API keys.' },

  { key: 'revalidate.url', group: 'website', label: 'Blog renderer ping address', type: 'url', env: 'REVALIDATE_URL', hint: 'Empty: no ping; a new article shows within the renderer\'s own refresh (about a minute).' },
  { key: 'revalidate.token', group: 'website', label: 'Blog renderer ping token', type: 'secret', env: 'REVALIDATE_TOKEN' },

  { key: 'crawler.maxPagesLimit', group: 'crawler', label: 'Most pages per crawl', type: 'number', min: 1, max: 2000, env: 'CRAWLER_MAX_PAGES_LIMIT' },
  { key: 'crawler.concurrency', group: 'crawler', label: 'Pages fetched at once', type: 'number', min: 1, max: 10, env: 'CRAWLER_CONCURRENCY' },
  { key: 'crawler.delayMs', group: 'crawler', label: 'Pause between fetches (ms)', type: 'number', min: 0, max: 10000, env: 'CRAWLER_DELAY_MS' },

  { key: 'visibility.model', group: 'visibility', label: 'Perplexity model for sweeps', type: 'model', env: 'VISIBILITY_MODEL', choices: VISIBILITY_MODELS, hint: 'A sweep asks every tracked question once, so its cost is the price a question times the number of questions.' },
  { key: 'visibility.country', group: 'visibility', label: 'Country', type: 'country', env: 'VISIBILITY_COUNTRY', hint: 'Two letters, e.g. IN. Answers differ by market; also the default market for marketing plans.' },
  { key: 'visibility.maxQueries', group: 'visibility', label: 'Most questions per sweep', type: 'number', min: 1, max: 500, env: 'VISIBILITY_MAX_QUERIES', hint: 'Each question costs about $0.0055.' },

  {
    key: 'calling.engine',
    group: 'calling',
    label: 'Voice engine',
    type: 'select',
    options: ['pipeline', 'realtime', 'muktam'],
    env: 'CALLING_ENGINE',
    hint: 'pipeline (recommended): Sarvam hears and speaks, the knowledge base is searched before every answer, Claude answers from what was found. realtime: OpenAI Realtime, one model hears, thinks and speaks, with the knowledge in its instructions. The keys for both go in the voice agent\'s own .env. muktam: Muktam AI dials and talks on its own number with the agent built in its dashboard (needs the Muktam API key and agent ID below); RankScope still decides when to call. Takes effect on the next call.',
  },
  { key: 'panel.apiUrl', group: 'panel', label: 'Panel API address', type: 'text', env: 'PANEL_API_URL', pattern: /^https?:\/\/[^\s]+$/, patternHint: 'The panel backend\'s API address, starting with https://.', hint: 'The address the panel itself calls, ending in /api. RankScope checks a panel email and password at …/rankscope/login there.' },
  { key: 'panel.secret', group: 'panel', label: 'Panel shared secret', type: 'secret', env: 'PANEL_SECRET', hint: 'The same secret the panel backend uses for AI calling (AI calling → Setup, step 5 shows it).' },
  { key: 'panel.siteId', group: 'panel', label: 'Site panel staff see', type: 'text', env: 'PANEL_SITE_ID', pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, patternHint: 'A site ID: open the site in RankScope and copy the long ID from the address bar.', hint: 'Panel staff see only this site (a super admin can widen one person on their row). Empty: every site.' },
  { key: 'calling.muktamApiKey', group: 'calling', label: 'Muktam API key', type: 'secret', env: 'MUKTAM_API_KEY', hint: 'Muktam → Webhook Trigger node → Get your API key. Only used when the engine is muktam.' },
  { key: 'calling.muktamAgentId', group: 'calling', label: 'Muktam agent ID', type: 'text', env: 'MUKTAM_AGENT_ID', pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, patternHint: 'The ID at the end of the Webhook Trigger\'s API endpoint, e.g. 5e454ef4-7c94-4124-8b84-b1d750ba4dfc.', hint: 'The last part of the agent\'s API endpoint (…/api/v1/public/agent/<this>). Only used when the engine is muktam.' },
  { key: 'calling.muktamAgentIdMale', group: 'calling', label: 'Muktam agent ID (male voice)', type: 'text', env: 'MUKTAM_AGENT_ID_MALE', pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, patternHint: 'The ID at the end of that agent\'s API endpoint.', hint: 'Optional: a copy of the agent with a male voice. It calls customers whose names read as a woman\'s (a best guess from the first name); everyone else, and every name that could be either, gets the main agent. Leave empty for one voice for everyone.' },
  { key: 'calling.muktamLanguage', group: 'calling', label: 'Muktam starting language', type: 'select', options: ['en', 'hi', 'mr', 'gu', 'ta', 'te', 'kn', 'bn'], env: 'MUKTAM_LANGUAGE', hint: 'The language Muktam listens for first; it switches when the customer speaks another (en English, hi Hindi, mr Marathi, gu Gujarati, ta Tamil, te Telugu, kn Kannada, bn Bengali). Keep the greeting in the same language.' },
  { key: 'calling.callsAtOnce', group: 'calling', label: 'Calls at a time', type: 'number', min: 1, max: 20, env: 'CALLING_CALLS_AT_ONCE', hint: 'How many calls may ring or talk at once: the phone lines your plan has (Muktam\'s unlimited plan: 2). Uploaded and agents\' leads wait their turn, and the next one starts as soon as a call ends, within calling hours. A website enquiry is always called at once.' },
  { key: 'calling.smartfloToken', group: 'calling', label: 'Smartflo API token', type: 'secret', env: 'SMARTFLO_API_TOKEN', hint: 'Smartflo → API Connect → API token. Sent as the Bearer token on every call request.' },
  { key: 'calling.smartfloApiKey', group: 'calling', label: 'Click-to-Call Support API key (AI)', type: 'secret', env: 'SMARTFLO_C2C_API_KEY', hint: 'Smartflo → API Connect → Click to Call Support API → Generate New API Key, with your VOICE Bot as the destination. A separate key from the one staff calls use.' },
  { key: 'calling.callerId', group: 'calling', label: 'Caller ID', type: 'text', env: 'SMARTFLO_CALLER_ID', pattern: /^\d{10,13}$/, patternHint: '10 to 13 digits, e.g. 1600XXXXXX.', hint: 'Optional: the number customers see. Insurers and intermediaries must make service calls from a 1600-series number.' },
  { key: 'calling.agentToken', group: 'calling', label: 'Voice agent token', type: 'secret', env: 'CALLING_AGENT_TOKEN', hint: 'Any long random text. Put the same value in the voice agent\'s .env (RANKSCOPE_AGENT_TOKEN); RankScope refuses the agent without it.' },
  { key: 'calling.realtimeModel', group: 'calling', label: 'Realtime model', type: 'model', env: 'CALLING_REALTIME_MODEL', choices: [{ value: 'gpt-realtime-2.1', label: 'gpt-realtime-2.1: best voice and understanding (recommended)' }, { value: 'gpt-realtime-2.1-mini', label: 'gpt-realtime-2.1-mini: about a third of the cost' }] },
  { key: 'calling.voiceFemale', group: 'calling', label: 'Voice agent: female voice', type: 'model', env: 'SARVAM_SPEAKER_FEMALE', choices: [{ value: 'priya', label: 'priya' }, { value: 'ritu', label: 'ritu' }, { value: 'neha', label: 'neha' }, { value: 'kavya', label: 'kavya' }, { value: 'shreya', label: 'shreya' }, { value: 'ishita', label: 'ishita' }, { value: 'simran', label: 'simran' }, { value: 'pooja', label: 'pooja' }], hint: 'A Sarvam Bulbul v3 voice for calls with the female voice (our own voice agent; Muktam uses the voice set in its agent). Sarvam does not label its voices; try one on a test call.' },
  { key: 'calling.voiceMale', group: 'calling', label: 'Voice agent: male voice', type: 'model', env: 'SARVAM_SPEAKER_MALE', choices: [{ value: 'shubh', label: 'shubh (the default)' }, { value: 'aditya', label: 'aditya' }, { value: 'rahul', label: 'rahul' }, { value: 'rohan', label: 'rohan' }, { value: 'amit', label: 'amit' }, { value: 'kabir', label: 'kabir' }, { value: 'varun', label: 'varun' }], hint: 'A Sarvam Bulbul v3 voice for calls with the male voice: customers whose names read as a woman\'s.' },
  { key: 'calling.sttModel', group: 'calling', label: 'Voice agent: speech-to-text model', type: 'model', env: 'SARVAM_STT_MODEL', choices: [{ value: 'saaras:v3', label: 'saaras:v3: hears any Indian language (recommended)' }] },
  { key: 'calling.sttMode', group: 'calling', label: 'Voice agent: what the agent reads', type: 'select', options: ['translate', 'transcribe'], env: 'SARVAM_STT_MODE', hint: 'translate (recommended): what the customer says reaches the agent in English, which is what the knowledge base is written in; the agent still answers in their language.' },
  { key: 'calling.highVad', group: 'calling', label: 'Voice agent: high speech sensitivity', type: 'select', options: ['off', 'on'], env: 'SARVAM_HIGH_VAD', hint: 'off (recommended): on a phone line, on took noise for speech, cut the agent off and split the customer\'s words.' },
  { key: 'calling.openaiVoice', group: 'calling', label: 'Realtime engine voice', type: 'model', env: 'OPENAI_VOICE', choices: [{ value: 'marin', label: 'marin' }, { value: 'cedar', label: 'cedar' }], hint: 'Only used by the realtime engine.' },
  { key: 'calling.usdInr', group: 'calling', label: 'Rupees per US dollar (call costs)', type: 'number', min: 50, max: 200, env: 'USD_INR', hint: 'Sarvam bills in rupees; each call\'s cost is shown in dollars at this rate.' },
  { key: 'calling.pipelineModel', group: 'calling', label: 'Pipeline model (Claude)', type: 'model', env: 'CALLING_PIPELINE_MODEL', choices: [{ value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5: fastest (recommended for calls)' }, { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5: better answers, slower' }] },
];

export const settingByKey = (key) => SETTINGS.find((setting) => setting.key === key) ?? null;

/** Secrets are sealed in the database and never shown again. */
export const isSecret = (setting) => setting.type === 'secret' || setting.type === 'serviceAccount';

export const getPath = (object, key) => key.split('.').reduce((value, part) => (value == null ? undefined : value[part]), object);

export function setPath(object, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  const parent = parts.reduce((value, part) => (value[part] ??= {}), object);
  parent[last] = value;
}

/** Reads and checks what was typed for a setting. Throws an Error with a message for the screen. Pure. */
export function parseValue(setting, raw) {
  const text = typeof raw === 'string' ? raw.trim() : raw;
  switch (setting.type) {
    case 'secret': {
      const value = String(text ?? '');
      if (value.length < 8 || value.length > 4000 || /\s/.test(value)) throw new Error(`${setting.label}: paste the whole key (8 or more characters, no spaces).`);
      return value;
    }
    case 'serviceAccount': {
      let key;
      try {
        key = typeof text === 'string' ? JSON.parse(text) : text;
      } catch {
        throw new Error(`${setting.label}: that is not valid JSON. Paste the whole key file.`);
      }
      if (key?.type !== 'service_account' || !key.client_email || !key.private_key) {
        throw new Error(`${setting.label}: that JSON is not a service-account key (it needs "type": "service_account", "client_email" and "private_key").`);
      }
      return JSON.stringify(key);
    }
    case 'select':
      if (!setting.options.includes(text)) throw new Error(`${setting.label} is one of ${setting.options.join(', ')}.`);
      return text;
    case 'model':
      if (!MODEL.test(String(text ?? ''))) throw new Error(`${setting.label}: a model name is letters, numbers, dots, dashes, colons or slashes.`);
      return text;
    case 'text': {
      // Plain text checked against the setting's own pattern (an account id, a model path)
      const value = String(text ?? '');
      if (!setting.pattern.test(value)) throw new Error(`${setting.label}: ${setting.patternHint}`);
      return value;
    }
    case 'country': {
      const code = String(text ?? '').toUpperCase();
      if (!/^[A-Z]{2}$/.test(code)) throw new Error(`${setting.label}: two letters, e.g. IN.`);
      return code;
    }
    case 'url': {
      let url;
      try {
        url = new URL(String(text ?? ''));
      } catch {
        throw new Error(`${setting.label}: that is not a web address.`);
      }
      if (!/^https?:$/.test(url.protocol)) throw new Error(`${setting.label}: the address starts with http:// or https://.`);
      return url.toString().replace(/\/+$/, '');
    }
    case 'number': {
      const value = Number(text);
      if (!Number.isInteger(value) || value < setting.min || value > setting.max) throw new Error(`${setting.label}: a whole number from ${setting.min} to ${setting.max}.`);
      return value;
    }
    default:
      throw new Error(`${setting.label} cannot be set here.`);
  }
}

/** What the screen may show of a secret: its last four characters, or a service account's email. Pure. */
export function maskSecret(setting, value) {
  if (!value) return null;
  if (setting.type === 'serviceAccount') {
    try {
      return JSON.parse(value).client_email ?? 'set';
    } catch {
      return 'set';
    }
  }
  return String(value).length > 12 ? `ends in ${String(value).slice(-4)}` : 'set';
}
