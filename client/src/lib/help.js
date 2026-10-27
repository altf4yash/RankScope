/**
 * The app's help text, in one place: what each screen is for, and what the terms on it mean.
 *
 * `PageTitle` reads `helpForPath` and the sidebar reads the same text, so every screen explains itself.
 * `PanelHeader`, `Metric`, `StatCard` and `Th` look their label up in `TERMS`, so a known term carries
 * its "i" wherever it appears. Only words that mean the same thing everywhere belong in `TERMS`; a
 * label that means something particular on one screen gets its own `info` where it is used.
 */

/** What each screen is for, matched against the URL. The first match wins, so specific routes come first. */
const PAGES = [
  [/^\/$/, 'Every site at a glance: average scores, the latest crawls, and what needs attention first.'],
  [/^\/report(\/|$)/, 'What the agents did on their own, what they published, and what is waiting for a person, in plain words.'],
  [/^\/sites\/[^/]+/, 'One site: its score history, what the agents know about it, its crawls, publishing and off-page summary.'],
  [/^\/sites\/?$/, 'The websites the agent looks after. Each has its industry, categories and Search Console link; scores come from the latest crawl.'],
  [/^\/search(\/|$)/, 'Google Search Console data: the searches you appear for, how often you are shown and clicked, your position, and the near-wins worth working on.'],
  [/^\/visibility(\/|$)/, 'Whether AI assistants cite your site when people ask the questions that matter to you, and which sites they cite instead. Measured by asking Perplexity your tracked questions.'],
  [/^\/competitors(\/|$)/, 'The sites AI answers cite instead of you, crawled and compared with yours, and the pages, topics and keywords you are missing, in priority order.'],
  [/^\/calling(\/|$)/, 'AI calling: the voice agent calls each new enquiry through Tata Smartflo, answers only from the knowledge base built from your website, retries missed calls within calling hours and sends a WhatsApp and SMS follow-up. Every call is checked for figures or names the knowledge base does not contain.'],
  [/^\/messaging(\/|$)/, 'Messaging: WhatsApp and SMS through your MSG91 account. The Inbox holds every conversation: the agent drafts replies from the site\'s knowledge, code checks them, and a person sends them within WhatsApp\'s 24-hour window. Templates drafts WhatsApp and SMS templates, checks them against Meta\'s and DLT\'s rules and tracks their approval. Campaigns send an approved template to many people, Journeys send a few messages over time after an event, and Learning shows what works. Each message shows its status as MSG91 reports it. A number that replies STOP gets nothing more until it replies START.'],
  [/^\/offpage(\/|$)/,'Off-page SEO: who links to your site, how strong those sites are, links that disappeared, news mentions, and directory listings. Every link is checked by the crawler.'],
  [/^\/crawls?\/[^/]+\/pages\//, 'Everything the crawler read on one page: meta tags, headings, content, images, links and structured data, with its SEO, AEO and GEO checks.'],
  [/^\/crawls?\/new/, 'Crawl any website: the crawler reads its pages like a search engine would, then scores them for SEO, AEO and GEO.'],
  [/^\/crawls?\/[^/]+/, 'One crawl: the pages read, site-wide checks (HTTPS, robots.txt, sitemap, AI crawlers) and the SEO, AEO and GEO audit.'],
  [/^\/crawls\/?$/, 'Every crawl of your sites and competitors, with how many pages were read and the scores each crawl produced.'],
  [/^\/seo(\/|$)/, 'The SEO audit of a crawl: technical and on-page checks, ranked by impact, each with the fix.'],
  [/^\/aeo-geo(\/|$)/, 'How ready your pages are to be quoted: AEO (answer engines like Google’s answer boxes) and GEO (generative AI like ChatGPT and Perplexity).'],
  [/^\/ai(\/|$)/, 'An AI reading of the audit: a short summary, the quick wins and the bigger fixes, in priority order.'],
  [/^\/pipeline\/[^/]+\/drafts\//, 'One article the agent wrote: its scores (measured with the same rules as a crawled page), why it chose the topic, and what a reviewer must check.'],
  [/^\/pipeline(\/|$)/, 'The agent picks a content gap, writes the article, scores it with the real audit rules and sends it here for review. Nothing publishes without approval.'],
  [/^\/marketing(\/[^/]+)?\/plan\/?$/, 'Research and the content calendar: ranked opportunities, live trends, ideas and campaigns. The planning agent drafts next week; a person accepts it.'],
  [/^\/marketing(\/[^/]+)?\/content\/?$/, 'Every piece the content agent wrote, with its quality and compliance review, pictures or video, and approval. Only approved pieces can be published.'],
  [/^\/marketing(\/[^/]+)?\/publishing\/?$/, 'The posting queue and the connected accounts (through n8n). Approved pieces are scheduled and sent here; failures are retried only when it is safe.'],
  [/^\/marketing(\/[^/]+)?\/performance\/?$/, 'Results from the platforms: followers, views, likes and watch time, the agent’s own predictions against what each post got, what it learned and changed, each post against its targets, and how close each account is to monetisation.'],
  [/^\/marketing(\/[^/]+)?\/tools\/?$/, 'The marketing toolkit, filled in from your own data. The agent recommends what to run now; you only add what it cannot know.'],
  [/^\/marketing(\/[^/]+)?\/leads\/?$/, 'Everyone who enquired, their stage, and follow-ups timed by rule (business hours, at most one a day). Nothing here sends a message by itself.'],
  [/^\/marketing(\/[^/]+)?\/links\/?$/, 'Places that should link to you (directories, outreach, coverage) and whether the link is really there, checked by the crawler.'],
  [/^\/marketing(\/|$)/, 'What the marketing agents know about the business: profile, voice, offerings, audience, verified facts and brand kit. Every agent reads it.'],
  [/^\/docs(\/|$)/, 'Guides to every screen, with screenshots and short videos: what it is for, what is on it, and how to do the common jobs.'],
  [/^\/settings(\/|$)/,'What runs on its own and how often (per site), the monthly spend cap, keys and limits, and who can use the app.'],
];

export const helpForPath = (pathname) => PAGES.find(([pattern]) => pattern.test(pathname))?.[1] ?? null;

/** Terms that mean the same thing on every screen. Keys are lower-case labels. */
const TERMS = {
  // Scores
  seo: 'Search engine optimisation score (0–100): technical health and on-page basics that help Google rank a page.',
  aeo: 'Answer engine optimisation score (0–100): how easily a page can be quoted as a direct answer (clear questions and answers, FAQ markup, concise definitions).',
  geo: 'Generative engine optimisation score (0–100): how likely AI assistants are to trust and cite a page (sources, statistics, author, dates, entity clarity, AI crawler access).',
  overall: 'The average of the SEO, AEO and GEO scores, each weighed the same.',
  'avg. overall': 'The average overall score across your sites (overall = the average of SEO, AEO and GEO).',
  'site score': 'The overall score from the latest crawl: the average of SEO, AEO and GEO.',
  voice: 'How the writing reads: sentence variety, stock phrases, hedging, passive voice and specifics. Shown for drafts only and kept out of the overall score.',
  score: 'Priority score: higher means more worth doing, weighing demand, impact and effort.',
  // Search Console
  clicks: 'Times someone clicked through to your site from Google Search.',
  'clicks from google': 'Times someone clicked through to your site from Google Search.',
  impressions: 'Times your site was shown in Google results, whether or not anyone clicked.',
  'impr.': 'Impressions: times your site was shown in Google results, whether or not anyone clicked.',
  'impr. 28d': 'Impressions in the last 28 days: times the page was shown in Google results.',
  ctr: 'Click-through rate: clicks divided by impressions. Low CTR with good position usually means the title or description is not inviting.',
  position: 'Average position in Google results (1 is the top). Pages beyond 10 are on page two or later.',
  'avg. position': 'Average position in Google results (1 is the top). Pages beyond 10 are on page two or later.',
  'average position': 'Average position in Google results (1 is the top). Pages beyond 10 are on page two or later.',
  'our position': 'Where your site ranks in Google for this search today (1 is the top).',
  queries: 'The searches people typed when Google showed your site.',
  'striking distance': 'Searches where you rank 8–20: close to page one, so a small improvement can bring a big jump in clicks.',
  'brand vs non-brand': 'Searches that include your brand name come from people who already know you. Non-brand searches are new people finding you, the real measure of SEO growth.',
  // Page speed
  'page speed': 'Google PageSpeed Insights (Lighthouse) on your most-visited pages. Slow pages rank and convert worse.',
  'perf.': 'Lighthouse performance score (0–100) on mobile.',
  lcp: 'Largest Contentful Paint: how long the main content takes to appear. Good is under 2.5 seconds.',
  cls: 'Cumulative Layout Shift: how much the page jumps while loading. Good is under 0.1.',
  // AI visibility
  'share of voice': 'Of the answers to your tracked questions, how often each site is cited. Your share against competitors is the measure of AI visibility.',
  'cited in': 'Answers that cite this site as a source, out of the tracked questions in the last sweep.',
  'read in': 'Answers where the AI read this site while researching, cited or not.',
  'read, not cited': 'The AI read your page but cited someone else: the nearest misses, and the easiest to win.',
  'named in answer': 'Answers that mention your brand by name, even without a link.',
  'best spot': 'The highest position this site reached in an answer’s list of sources.',
  'cited instead': 'The sites the AI cited for this question while not citing you.',
  'last sweep': 'When the tracked questions were last asked. Each sweep costs about $0.0055 a question.',
  // Off-page
  strength: 'Open PageRank (0–10) of the linking site: a free measure of how authoritative it is. A link from a stronger site is worth more.',
  'average strength': 'The average Open PageRank (0–10) of the sites linking to you.',
  'linking sites': 'Different websites with at least one live link to your site. Ten links from one site count once.',
  'sites linking here': 'Different websites with at least one live link to your site.',
  'live links': 'Links the crawler opened and found still pointing at your site.',
  'anchor text': 'The clickable words of the link. Search engines read it as a hint of what your page is about.',
  'strength of linking sites': 'How your linking sites spread across Open PageRank strength (0–10).',
  'what the links say': 'The words other sites use to link to you: your brand, a topic, a bare URL or something generic.',
  'sites ai answers trust': 'Sites AI assistants cite for your questions. A link or mention there is the most direct way to be cited yourself.',
  followed: 'A normal link that passes value to your site. Links marked nofollow, ugc or sponsored do not.',
  nofollow: 'Links marked nofollow, ugc or sponsored: search engines are asked not to pass value through them.',
  // Competitors
  'page gap': 'Kinds of pages competitors have and you do not (a pricing page, a claims guide), with how many of them have it.',
  'keyword gap': 'Searches and AI questions where competitors are found and you are not.',
  'content gap': 'Topics competitors cover that your pages do not.',
  coverage: 'Share of crawled competitors that have this page.',
  'top priority': 'The single most valuable gap to close next, by impact and how many competitors have it.',
  // Crawl
  'pages crawled': 'Pages the crawler read on this run.',
  'avg. response time': 'How long the server took to answer, on average. Over a second slows every visitor and crawler.',
  'avg. word count': 'Average visible words per page. Thin pages (under ~300 words) rarely rank or get cited.',
  'images missing alt': 'Images without alt text. Search engines and screen readers cannot tell what they show.',
  'missing alt': 'Images without alt text. Search engines and screen readers cannot tell what they show.',
  'missing dimensions': 'Images without width and height, which makes the page jump while it loads (layout shift).',
  'lazy loaded': 'Images that load only when scrolled to, which speeds up the first view.',
  'text / html ratio': 'Visible text as a share of the page’s code. Very low means mostly code and little content.',
  'empty anchors': 'Links with no text, which tell search engines and screen readers nothing.',
  'structured data': 'Schema.org markup (JSON-LD) that tells search engines and AI exactly what the page is: an article, a product, an FAQ, a business.',
  hreflang: 'Tags that tell Google which language or country each version of a page is for.',
  'heading outline': 'The page’s H1–H6 structure. One H1, then H2s and H3s in order, helps search engines and AI understand it.',
  'social previews': 'Open Graph and Twitter tags: the title, description and picture shown when the page is shared.',
  'ai crawler access': 'Whether robots.txt lets AI crawlers (GPTBot, PerplexityBot, Google-Extended…) read the site. Blocked crawlers cannot cite you.',
  // Marketing
  'pending approval': 'Pieces written and reviewed, waiting for a person to approve the exact wording.',
  'needs changes': 'Pieces the quality or compliance review flagged, or a reviewer rejected.',
  'posts on target': 'Published posts that reached every per-post target (views, likes…), out of the posts measured so far.',
  'monetisation readiness': 'How close each account is to the platform’s thresholds for earning (followers, watch hours). Thresholds change; check each platform’s rules.',
  'spent on writing': 'What the content agent has spent on AI writing this month, from the spend ledger (deleting a piece does not refund it).',
  'spent this month': 'Paid tasks run this calendar month, across this site.',
  'monthly cap': 'The most paid tasks may spend in a month. A run that would cross it does not start.',
  'spend cap': 'The most paid tasks may spend in a month. A run that would cross it does not start.',
  'at this schedule': 'What the paid tasks would cost in a month at the frequencies set below.',
  'due now': 'Tasks whose time has come; the scheduler checks every 15 minutes.',
};

/** The help text for a label, if it is a known term. Only plain-string labels are looked up. */
export const termHelp = (label) => (typeof label === 'string' ? TERMS[label.trim().toLowerCase()] ?? null : null);

/** Words the glossary writes as the app does (SEO, AI, Google…): `TERMS` keys are lower-case. */
const PROPER = { seo: 'SEO', aeo: 'AEO', geo: 'GEO', ctr: 'CTR', lcp: 'LCP', cls: 'CLS', ai: 'AI', google: 'Google', html: 'HTML' };
const glossaryLabel = (label) => {
  const words = label.replace(/[a-z]+/g, (word) => PROPER[word] ?? word);
  return words[0].toUpperCase() + words.slice(1);
};

/**
 * Every term once, A–Z, for the help center's glossary. Labels that share one text ("impressions",
 * "impr.") are one entry under the first, longest-spelled label.
 */
export function glossaryTerms() {
  const seen = new Map();
  for (const [label, text] of Object.entries(TERMS)) {
    const current = seen.get(text);
    if (!current || label.length > current.length) seen.set(text, label);
  }
  return [...seen].map(([text, label]) => ({ term: glossaryLabel(label), text })).sort((a, b) => a.term.localeCompare(b.term));
}
