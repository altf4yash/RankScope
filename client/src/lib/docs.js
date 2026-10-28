import {
  BookOpen,
  Bot,
  CalendarDays,
  ClipboardList,
  FileSearch,
  FileText,
  Gauge,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  Link2,
  Megaphone,
  MessageCircleQuestion,
  MessageSquareText,
  Network,
  Radar,
  Rocket,
  Send,
  Settings2,
  Sparkles,
  Swords,
  Telescope,
  TrendingUp,
  UserRoundPlus,
  Wand2,
  Workflow,
} from 'lucide-react';

/**
 * The help center's guides (`/docs`), one entry per screen plus the getting-started pages.
 *
 * Written for the people who use the dashboard, not for developers: plain words, what each screen is
 * for, what is on it, and how to do the common jobs. Screenshots and walkthrough videos live in
 * `client/public/guide/` and are captured from the real app (see docs/HELP_CENTER.md to refresh them).
 *
 * Text conventions: `**bold**` is rendered bold, and `{assistant}` becomes the assistant's name (an App
 * setting, never written here). Examples stay neutral: every site can be any business.
 */

const media = (name) => `/guide/${name}`;
const shot = (name, caption) => ({ type: 'image', src: media(`${name}.webp`), caption });
const video = (name, caption) => ({ type: 'video', src: media(`${name}.mp4`), poster: media(`${name}-poster.webp`), caption });

export const DOC_GROUPS = ['Getting started', 'Workspace', 'Analysis', 'Create', 'Marketing', 'Messaging', 'Admin', 'Reference'];

export const DOCS = [
  // ------------------------------------------------------------------------------------------------
  // Getting started
  {
    slug: 'welcome',
    group: 'Getting started',
    icon: Rocket,
    title: 'Welcome to RankScope',
    summary: 'What the dashboard does, how its parts fit together, and a short narrated tour.',
    media: video('tour', 'A quick tour: the sidebar, the main screens, and where to find things.'),
    flow: true,
    sections: [
      {
        title: 'What RankScope does',
        text: [
          'RankScope, from RegTech API, looks after your websites the way a small marketing team would. It **reads your site** like Google does, **scores it** for search engines and AI assistants, **finds what competitors do better**, **writes content** to close those gaps, and **measures the results**.',
          'Agents do the routine work on their own. Anything that goes out to the public — an article, a social post — **waits for a person to approve it**. Nothing is published behind your back.',
        ],
      },
      {
        title: 'The three scores',
        items: [
          ['SEO', 'Search engine optimisation: can Google find, read and rank your pages?'],
          ['AEO', 'Answer engine optimisation: can your pages be quoted as a direct answer (Google’s answer boxes, voice assistants)?'],
          ['GEO', 'Generative engine optimisation: will AI assistants like ChatGPT and Perplexity trust and cite your pages?'],
        ],
        tip: 'Every score runs from 0 to 100. Green is good (80+), amber needs work (50–79), red is a problem (below 50).',
      },
      {
        title: 'Finding your way around',
        items: [
          ['Workspace', 'Your sites and their numbers: Dashboard, Agent report, Search performance, AI visibility, Competitors, Off-page SEO and Crawls.'],
          ['Analysis', 'The audit of a crawl: SEO, AEO & GEO, and AI Insights.'],
          ['Create', 'The content pipeline, where the agent writes articles that close gaps.'],
          ['Marketing', 'The marketing agent: brand, plan, content, publishing, performance, tools, leads and links.'],
          ['Settings', 'What runs on its own, spending limits, keys and users. Pinned at the bottom of the sidebar.'],
        ],
        tip: 'Every screen has a small “i” next to its title that explains it, and the “?” button in the top bar opens the guide for the screen you are on.',
      },
    ],
  },
  {
    slug: 'first-steps',
    group: 'Getting started',
    icon: BookOpen,
    title: 'Set up a site, step by step',
    summary: 'The order that gets a new site from nothing to a working agent.',
    sections: [
      {
        title: 'The setup checklist',
        steps: [
          '**Add the site** on the Sites screen (admins only). Name, address, industry and categories — the form can fill most of it from the home page.',
          '**Crawl it.** Press “Crawl now” on the site, or use “New crawl” in the top bar. The first crawl gives you the SEO, AEO and GEO scores.',
          '**Connect Google Search Console** so Search performance shows real clicks and rankings (see the Search performance guide).',
          '**Fill in the brand.** Marketing → Brand → “Draft from website” writes a first version; check it and add the facts only you know.',
          '**Discover competitors** on the Competitors screen, so the agent knows who to compare you with.',
          '**Switch on automation** in Settings → Automation: pick what runs daily, weekly or monthly, and set a monthly spending cap.',
        ],
      },
      {
        title: 'What happens next',
        text: [
          'From then on the agents keep the data fresh, suggest what to write, and put finished work in front of you for approval. The **Agent report** is the best place to check in once a week.',
        ],
        tip: 'A new site costs nothing until someone switches on a task that spends. Every paid task is off by default.',
      },
    ],
  },
  {
    slug: 'assistant',
    group: 'Getting started',
    icon: Sparkles,
    title: 'Ask {assistant}, the assistant',
    summary: 'A helper on every screen: ask about your numbers, get the next step, or have it fill a form.',
    media: video('assistant', 'Opening {assistant} and asking about the screen you are on.'),
    sections: [
      {
        title: 'Where to find it',
        text: ['Press **Ask {assistant}** at the bottom right of any screen. It knows which site and screen you are looking at, so you can ask “what should I fix first here?” without explaining.'],
      },
      {
        title: 'What it can do',
        items: [
          ['Answer questions', '“How many clicks did we get last week?”, “Which competitor is cited most?” — answered from your real data.'],
          ['Explain', '“What does striking distance mean?”, “Why is our GEO score low?”'],
          ['Fill in forms', 'On screens like Brand or Tools it can suggest values. You see them first, then press Apply (or Apply & save).'],
          ['Take actions', 'Like running a tool or writing a piece. It always asks you to confirm before it changes anything.'],
        ],
      },
      {
        title: 'What it will not do',
        text: [
          'It never saves a fact about your business that you did not confirm, and it never publishes anything. When it needs something only you know (a licence number, a phone number), it asks you with a question card.',
        ],
        tip: 'Each question costs a little AI spend, capped per day in Settings → AI.',
      },
    ],
  },
  {
    slug: 'roles',
    group: 'Getting started',
    icon: KeyRound,
    title: 'Users, roles and approvals',
    summary: 'Who can do what, and why some buttons are greyed out.',
    sections: [
      {
        title: 'The four roles',
        items: [
          ['Viewer', 'Can see everything, change nothing.'],
          ['Editor', 'Can make changes: write and edit content, plans, tools, leads, links, crawls and the brand.'],
          ['Approver', 'Everything an editor can do, plus approve, reject, schedule and publish — and run tasks that spend money.'],
          ['Admin', 'Everything, plus users, keys and App settings, sites, publishing connections and automation.'],
        ],
      },
      {
        title: 'Greyed-out buttons',
        text: ['If your role is not allowed to do something, its button is disabled. Hover over it to see which role it needs. Ask an admin if you need more access.'],
      },
      {
        title: 'Signing in',
        steps: [
          'An admin invites you from Settings → Users. You get a one-time link.',
          'Open the link, choose a username and a password (10+ characters, not an obvious one).',
          'Forgot it? Ask an admin for a reset link. Five wrong passwords in a row lock the account for 15 minutes.',
        ],
      },
      {
        title: 'Why approvals matter',
        text: ['An approval is tied to the **exact wording** that was approved. If anyone edits a piece afterwards, or changes its picture, the approval is cleared and it needs approving again. That way nothing reaches the public that a person has not seen.'],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Workspace
  {
    slug: 'dashboard',
    group: 'Workspace',
    icon: LayoutDashboard,
    title: 'Dashboard',
    summary: 'Every site at a glance: average scores, the latest crawls, and the trend.',
    open: '/',
    paths: [/^\/$/],
    media: shot('dashboard', 'The dashboard: totals across your sites, recent crawls and each site’s score.'),
    sections: [
      {
        title: 'What is on it',
        items: [
          ['Top row', 'How many sites, their average overall score, how many crawls have run, and how many pages were analysed.'],
          ['Recent crawls', 'The latest crawls of your sites and competitors, with their SEO, AEO and GEO scores. Click a row to open it.'],
          ['Sites', 'Each site with a small trend line of its score. “Manage” opens the Sites screen.'],
        ],
      },
      {
        title: 'Reading the colours',
        text: ['Green (80+) is healthy, amber (50–79) needs work, red (below 50) is a problem. A crawl marked **Competitor** is someone else’s site, crawled so the agent can compare.'],
      },
    ],
  },
  {
    slug: 'agent-report',
    group: 'Workspace',
    icon: ClipboardList,
    title: 'Agent report',
    summary: 'What the agents did on their own this week, what moved, and what is waiting for you.',
    open: '/report',
    paths: [/^\/report(\/|$)/],
    media: shot('report', 'The agent report: headline numbers, what needs you, and everything the agents did.'),
    sections: [
      {
        title: 'The best weekly check-in',
        text: ['If you only open one screen a week, open this one. Switch between **Week** and **Month** at the top, and pick the site on the right.'],
      },
      {
        title: 'What is on it',
        items: [
          ['Headline numbers', 'Clicks from Google, average position, how often AI answers cite you, the site score and how many sites link to you — each compared with the period before.'],
          ['Needs you', 'Posts waiting for approval and alerts (for example a search that has stopped showing you). Dismiss an alert with the ×.'],
          ['Published', 'Articles and posts that went out in the period.'],
          ['What it did on its own', 'Every scheduled run, with the reason it runs and what it spent.'],
        ],
        tip: '“Look for alerts” checks right away instead of waiting for the daily check.',
      },
    ],
  },
  {
    slug: 'sites',
    group: 'Workspace',
    icon: Globe,
    title: 'Sites',
    summary: 'The websites the agent looks after, and each one’s history, context and publishing setup.',
    open: '/sites',
    paths: [/^\/sites(\/|$)/],
    media: shot('site-detail', 'One site: its scores, score history, what the agent knows about it, and how it publishes.'),
    sections: [
      {
        title: 'Adding a site',
        steps: [
          'Go to **Sites** and press **Add site** (admins only).',
          'Type the address. The form reads the home page and suggests the name, industry, audience and categories — check them.',
          'Save. Then press **Crawl now** on the site to get its first scores.',
        ],
      },
      {
        title: 'One site’s page',
        items: [
          ['Scores', 'Overall, SEO, AEO and GEO from the latest crawl.'],
          ['Score history', 'How the scores moved crawl by crawl.'],
          ['Agent context', 'Industry, audience, categories and competitors. Every agent reads this, so keep it accurate.'],
          ['Off-page SEO', 'A summary of who links to the site.'],
          ['Publishing', 'How approved articles reach the website: Content API (the site reads them), Webhook, GitHub, or By hand.'],
        ],
        tip: '“Send a test” checks the publishing setup without publishing anything real.',
      },
    ],
  },
  {
    slug: 'search-performance',
    group: 'Workspace',
    icon: TrendingUp,
    title: 'Search performance',
    summary: 'Your real Google numbers: searches you appear for, clicks, position and near-wins.',
    open: '/search',
    paths: [/^\/search(\/|$)/],
    media: shot('search', 'Search performance: clicks, impressions, the trend, brand vs non-brand and striking distance.'),
    sections: [
      {
        title: 'Connecting Google Search Console',
        steps: [
          'In Google Search Console, open your property → Settings → Users and permissions.',
          'Add the app’s service account email as a user (Restricted is enough). Until a site is connected, this screen shows that email with a **Copy** button.',
          'Back here, press **Sync now**. Data appears within a minute, starting from the day the property was verified in Google.',
        ],
      },
      {
        title: 'What is on it',
        items: [
          ['Clicks, impressions, CTR, position', 'How often you were shown, clicked, the click rate, and your average place (1 is the top).'],
          ['Clicks and impressions', 'The daily trend for the period chosen at the top.'],
          ['Brand vs non-brand', 'Searches with your name come from people who know you; non-brand searches are new people finding you — the real measure of SEO growth.'],
          ['Striking distance', 'Searches where you rank 8–20. Close to page one, so a small improvement can bring a big jump in clicks. Start here.'],
          ['Queries and pages', 'Every search and every page, with their numbers. Expand a row for detail.'],
        ],
        tip: 'Google hides rare searches for privacy, so the named searches add up to less than the site total. That is normal.',
      },
    ],
  },
  {
    slug: 'ai-visibility',
    group: 'Workspace',
    icon: Radar,
    title: 'AI visibility',
    summary: 'Whether AI assistants cite your site for the questions that matter, and who they cite instead.',
    open: '/visibility',
    paths: [/^\/visibility(\/|$)/],
    media: shot('visibility', 'AI visibility: how often you are cited, share of voice, and results by category.'),
    sections: [
      {
        title: 'How it works',
        text: ['You keep a list of questions your customers ask. A **sweep** asks each one to an AI answer engine (Perplexity) and records which websites the answer cites. Over time you see whether your work is getting you quoted.'],
      },
      {
        title: 'What is on it',
        items: [
          ['Cited in', 'How many answers linked to your site, out of the questions asked.'],
          ['Read, not cited', 'The AI read your page but cited someone else — the nearest misses and the easiest to win.'],
          ['Named in answer', 'Answers that mention your brand by name, even without a link.'],
          ['Share of voice', 'Which sites the answers cite most. Your row is marked “you”.'],
          ['By category', 'Cited / asked per category, so you can see where you are strong or invisible.'],
        ],
      },
      {
        title: 'Running a sweep',
        steps: [
          'Press **Questions** to add or edit the questions you track.',
          'Press **Run sweep**. The button shows what it will cost before you press it (about half a cent per question).',
          'Or schedule it weekly in Settings → Automation (off by default because it costs money).',
        ],
      },
    ],
  },
  {
    slug: 'competitors',
    group: 'Workspace',
    icon: Swords,
    title: 'Competitors',
    summary: 'Who AI answers cite instead of you, and the pages, topics and keywords you are missing.',
    open: '/competitors',
    paths: [/^\/competitors(\/|$)/],
    media: shot('competitors', 'Competitors: tracked sites, gaps found, and what to do first, ranked by evidence.'),
    sections: [
      {
        title: 'Finding competitors',
        text: ['Press **Discover**. The agent looks at the sites cited in your AI visibility answers and your Search Console data, and lists the real competitors (plus reference sites like news and government pages, kept separate). Tracked competitors are crawled so they can be compared.'],
      },
      {
        title: 'The three tabs',
        items: [
          ['What to do first', 'One ranked list of opportunities, each with a score and the evidence behind it (“4 competitors cited instead of us”).'],
          ['Gaps', 'Page gaps (kinds of pages they have and you do not), content gaps (topics) and keyword gaps (searches and questions).'],
          ['Competitors', 'Each tracked site with its crawl and scores. Mark a site as a competitor, or remove one, here.'],
        ],
        tip: 'The content pipeline writes from this same list, so closing the top gaps is exactly what the agent will propose.',
      },
    ],
  },
  {
    slug: 'offpage',
    group: 'Workspace',
    icon: Network,
    title: 'Off-page SEO',
    summary: 'Who links to your site, how strong those sites are, lost links, mentions and listings.',
    open: '/offpage',
    paths: [/^\/offpage(\/|$)/],
    media: shot('offpage', 'Off-page SEO: backlinks, opportunities, directory listings and outreach.'),
    sections: [
      {
        title: 'Filling it with data (all free)',
        steps: [
          'Add the free **Bing Webmaster Tools** key in Settings → SEO, then press **Collect & check**.',
          'Or import Google Search Console’s Links export: in Search Console, Links → Latest links → Export, then **Import export** here.',
          'Links you mark live in the Links tracker also appear here.',
        ],
      },
      {
        title: 'The tabs',
        items: [
          ['Backlinks', 'Pages that link to you, strongest first. Every link is opened by our crawler to check it is really there.'],
          ['Opportunities', 'Places worth getting a link from, including sites AI answers trust for your topics.'],
          ['Listings', 'Directory listings, checked for the same name, address and phone as your brand facts.'],
          ['Outreach', 'News articles that mention you without a link — the easiest links to ask for.'],
        ],
        tip: 'A link that disappears becomes “Lost” and raises an alert. Rows are never deleted, so you keep the history.',
      },
    ],
  },
  {
    slug: 'crawls',
    group: 'Workspace',
    icon: History,
    title: 'Crawls',
    summary: 'Read any website like a search engine does, then see every page and check.',
    open: '/crawl/new',
    paths: [/^\/crawls?(\/|$)/],
    media: video('new-crawl', 'Starting a crawl: the address, a target keyword, and single page or full website.'),
    sections: [
      {
        title: 'Starting a crawl',
        steps: [
          'Press **New crawl** in the top bar.',
          'Pick the **Site** it belongs to (this builds its score history), and type the address.',
          'Optionally add a **target keyword** — the audit checks where it appears. Left empty, it is detected per page.',
          'Choose **Single page** (one URL in depth) or **Full website** (follows links and the sitemap).',
          'Turn on **Render JavaScript** only for sites built as apps; it is slower.',
          'Press **Start crawl** and watch the progress live.',
        ],
      },
      {
        title: 'Reading a crawl',
        media: shot('crawl-detail', 'One crawl: site-wide checks and the SEO, AEO and GEO audit.'),
        items: [
          ['Site checks', 'HTTPS, robots.txt, sitemap, llms.txt and whether AI crawlers may read the site.'],
          ['Audit tabs', 'SEO, AEO, GEO and AI insights for the whole crawl.'],
          ['Pages', 'Every page read, with its status and scores. Click one to open it.'],
        ],
      },
      {
        title: 'One page',
        media: shot('page-detail', 'One page: its checks per pillar, plus everything the crawler read on it.'),
        text: ['A page shows its SEO, AEO and GEO checks, its Search Console numbers, and tabs for the meta tags, headings, content, images, links, structured data and the raw data. Use it to see exactly why a page scores the way it does. **Optimize this page** has the AI rewrite the page from its own findings; nothing is saved, you copy or download the result and apply it to the site.'],
        tip: 'Fixing a page does not change an old crawl. Crawl again to see the new score.',
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Analysis
  {
    slug: 'seo-audit',
    group: 'Analysis',
    icon: FileSearch,
    title: 'SEO audit',
    summary: 'Technical and on-page checks for a crawl, ranked by impact, each with the fix.',
    open: '/seo',
    paths: [/^\/seo(\/|$)/],
    media: video('seo-audit', 'Reading the SEO audit: the score, the pages that need work, and an issue with its fix.'),
    sections: [
      {
        title: 'How to use it',
        steps: [
          'Pick a crawl in the selector at the top right (the latest is chosen for you).',
          'Look at **Pages needing the most work** — the lowest scores first.',
          'Work down the issues from **High priority**. Open one to see which pages it affects and how to fix it.',
        ],
      },
      {
        title: 'What the score means',
        text: ['The SEO score combines checks on every page (70%) with site-wide checks (30%) like duplicate titles, broken links, robots.txt, the sitemap and HTTPS. High-priority checks weigh the most. Grades run from A (90+) to F.'],
        tip: '39 checks (29 per page, 10 site-wide) run on every crawl, with no AI cost: it is pure rules.',
      },
    ],
  },
  {
    slug: 'aeo-geo',
    group: 'Analysis',
    icon: Telescope,
    title: 'AEO & GEO audit',
    summary: 'How ready your pages are to be quoted by answer engines and AI assistants.',
    open: '/aeo-geo',
    paths: [/^\/aeo-geo(\/|$)/],
    media: shot('aeo-geo', 'The AEO & GEO audit, with a tab for each.'),
    sections: [
      {
        title: 'AEO: answer engines',
        text: ['Checks whether a page can be lifted as a direct answer: headings phrased as questions, short direct answers under them, lists and steps, FAQ markup and clear definitions.'],
      },
      {
        title: 'GEO: generative engines',
        text: ['Checks whether AI assistants are likely to trust and cite a page: sources and statistics, a named author, dates, a clear identity for the business, About and Contact pages, an llms.txt file, and whether AI crawlers are allowed in robots.txt.'],
      },
      {
        title: 'How to use it',
        steps: [
          'Switch between the **AEO** and **GEO** tabs; each shows its score.',
          'Start with the high-priority issues that affect the most pages.',
          'Open an issue to see the affected pages and the fix.',
        ],
      },
    ],
  },
  {
    slug: 'ai-insights',
    group: 'Analysis',
    icon: Bot,
    title: 'AI Insights',
    summary: 'An AI reading of the audit: a short summary, quick wins and bigger fixes.',
    open: '/ai',
    paths: [/^\/ai(\/|$)/],
    media: shot('ai-insights', 'AI Insights for a crawl.'),
    sections: [
      {
        title: 'How to use it',
        steps: [
          'Pick a crawl at the top right.',
          'Press **Generate insights**. The AI reads the SEO, AEO and GEO findings.',
          'Read the summary, then work through **Quick wins** (small effort, real impact) before the **Strategic** work.',
        ],
        tip: 'Generating costs a small amount of AI spend. The result is saved with the crawl, so opening it again is free.',
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Create
  {
    slug: 'content-pipeline',
    group: 'Create',
    icon: Workflow,
    title: 'Content pipeline',
    summary: 'The agent picks a gap, writes the article, scores it, and sends it for review.',
    open: '/pipeline',
    paths: [/^\/pipeline(\/|$)/],
    media: shot('pipeline', 'The content pipeline: what the agent would write next, and why.'),
    sections: [
      {
        title: 'How it works',
        steps: [
          'The agent takes the top gap from the Competitors list (**Next up** shows it, with the evidence).',
          'Press **Write it** — or pick one of the alternatives below it.',
          'The draft is scored with the **same rules as a real crawled page**, plus a writing-quality score. Weak drafts get one automatic rewrite.',
          'It lands in the **Review queue**. Read it, edit it, and approve or reject it.',
          'Approved articles go to the website through the site’s publishing method (see Sites).',
        ],
      },
      {
        title: 'The tabs',
        items: [
          ['Next up', 'What the agent would write next, and why.'],
          ['Review queue', 'Drafts waiting for a person.'],
          ['Published', 'Articles that are live, with a check that they really are on the website.'],
          ['Technical fixes', 'Ready-to-paste code for technical issues the audit found.'],
        ],
        tip: 'The **Focus category** narrows the agent to one category, which is usually the faster way to get cited.',
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Marketing
  {
    slug: 'brand',
    group: 'Marketing',
    icon: Megaphone,
    title: 'Brand',
    summary: 'What the marketing agents know about the business. Every agent reads it.',
    open: '/marketing/brand',
    paths: [/^\/marketing(\/[^/]+)?(\/brand)?\/?$/],
    media: shot('brand', 'The brand: completeness, and what the agents know next to the data the platform holds.'),
    sections: [
      {
        title: 'Why it matters',
        text: ['The better the brand profile, the less a reviewer has to fix. The completeness bar at the top shows what is missing.'],
      },
      {
        title: 'The tabs',
        items: [
          ['Overview', 'The brand next to the evidence the app holds: audit scores, top searches, AI answers, gaps and competitors.'],
          ['Facts', 'Verified facts (licence numbers, founding year, phone, address). Writers may only state facts listed here.'],
          ['Profile & voice', 'Positioning, tone, words to use and avoid, and compliance rules.'],
          ['Offerings', 'Your products and services.'],
          ['Audience', 'The people you sell to (personas).'],
          ['Brand kit', 'Logo, colours, fonts, music for videos, and the budget for paid media.'],
        ],
        tip: '**Draft from website** writes a first version from your site. It only suggests; nothing is saved until you do.',
      },
    ],
  },
  {
    slug: 'plan',
    group: 'Marketing',
    icon: CalendarDays,
    title: 'Plan',
    summary: 'Research and the content calendar. The planning agent drafts; a person accepts.',
    open: '/marketing/plan',
    paths: [/^\/marketing(\/[^/]+)?\/plan\/?$/],
    media: video('plan', 'The plan: a week’s calendar, then ideas, campaigns and research.'),
    sections: [
      {
        title: 'Making a plan',
        steps: [
          'Press **Run research** to collect fresh opportunities and live trends (each trend is backed by a source).',
          'Choose how long (for example **1 week**) and press **Plan**. The agent proposes posts, each tied to an opportunity.',
          'Move, edit or remove posts on the calendar, or add one with **+** on a day.',
          'Accept the plan. Then press **Write this week’s content** to have every post written.',
        ],
      },
      {
        title: 'The tabs',
        items: [
          ['Calendar', 'The week, with each post’s time, platform and format.'],
          ['Ideas', 'Ideas saved for later.'],
          ['Campaigns', 'Groups of posts around one goal.'],
          ['Research', 'The ranked opportunities and trends the plan was built from.'],
        ],
        tip: 'Content is only written from accepted plans, and nothing is published from this screen.',
      },
    ],
  },
  {
    slug: 'content',
    group: 'Marketing',
    icon: FileText,
    title: 'Content',
    summary: 'Every piece the content agent wrote, with its review, pictures or video, and approval.',
    open: '/marketing/content',
    paths: [/^\/marketing(\/[^/]+)?\/content\/?$/],
    media: video('content-review', 'Opening a piece: its text, the quality and compliance review, media, and approval.'),
    sections: [
      {
        title: 'Reviewing and approving',
        steps: [
          'Filter to **Pending approval**.',
          'Click a piece to open it. Read the text, the review score and any warnings.',
          'Edit if needed, add or regenerate pictures, slides or video.',
          'Press **Approve only** to queue it for its scheduled time, or **Approve & publish now** to send it straight away (approvers only). Or **Reject** it with a note saying what to change.',
        ],
      },
      {
        title: 'What the review checks',
        text: ['Every piece is checked by code before it reaches you: length limits, hashtags, required disclaimers (added word for word), figures or company names that are not in your brand facts, and phrases that sound machine-written. **Fail** items must be fixed; **warn** items are worth a look.'],
      },
      {
        title: 'Pictures and video',
        text: ['After writing, the media agent can add a card, slides for a carousel, or a video for a script — drawn from your brand kit with free stock media. Words on pictures are drawn by code so they always match the approved text.'],
        tip: 'Editing a piece after approval clears the approval, so it is always the exact version someone approved that goes out.',
      },
    ],
  },
  {
    slug: 'publishing',
    group: 'Marketing',
    icon: Send,
    title: 'Publishing',
    summary: 'The posting queue and the connected social accounts.',
    open: '/marketing/publishing',
    paths: [/^\/marketing(\/[^/]+)?\/publishing\/?$/],
    media: shot('publishing', 'Publishing: approved pieces, when they go out, and where.'),
    sections: [
      {
        title: 'The two tabs',
        items: [
          ['Queue', 'Approved, scheduled, failed and published pieces. Pick where each piece goes and when.'],
          ['Channels', 'The connected accounts (Facebook, Instagram, LinkedIn, YouTube…). Posting goes through n8n; admins set it up here with one click.'],
        ],
      },
      {
        title: 'When something fails',
        text: ['A failure that is safe to retry is retried automatically. One that is unclear (a timeout — the post may exist) is never retried on its own: it appears under **Needs attention** so a person can check the platform and decide.'],
        tip: 'No connection yet? Use “post by hand”: the app gives you the text and media, you post it, then mark it as published.',
      },
    ],
  },
  {
    slug: 'performance',
    group: 'Marketing',
    icon: Gauge,
    title: 'Performance',
    summary: 'Followers, views and likes from each platform, posts against targets, and monetisation.',
    open: '/marketing/performance',
    paths: [/^\/marketing(\/[^/]+)?\/performance\/?$/],
    media: shot('performance', 'Performance: totals, numbers by platform, and monetisation readiness.'),
    sections: [
      {
        title: 'What is on it',
        items: [
          ['Top row', 'Followers across platforms, views, likes and watch time over 28 days, and posts on target.'],
          ['The agent’s targets', 'What the agent predicts the next seven days of posts will get, how the last four weeks did against their predictions, what works for this audience (formats, topics, hours), and what the agent changed and why.'],
          ['By platform', 'The latest numbers each platform reported.'],
          ['Monetisation readiness', 'How close each account is to the platform’s earning thresholds.'],
          ['Posts against target', 'Each published post against its targets (views, likes, watch minutes).'],
        ],
      },
      {
        title: 'Keeping it up to date',
        text: ['Numbers are collected once a day through n8n. Press **Collect now** to fetch them immediately, **Targets** to set your goals, or **Update numbers** to type them in by hand.'],
      },
      {
        title: 'How the agent improves every day',
        text: [
          'Every planned post gets a prediction, worked out by code from your own results (from your **Targets** until a platform has three measured posts). Two days after a post goes out it is judged against 70% of its prediction, and after seven days against all of it.',
          'It runs on its own once a day (press **Run now** to run it at once). It is on by default because improving every day is what the agent is for; it costs about $0.06 a run, so you can turn it off in Settings → Automation → **Improve marketing every day**. Each run reuses or refreshes the day’s research (live trends, searches, competitor gaps), learns which formats, topics and hours beat your typical post, and changes the posts nobody has approved yet: a better hour, a better format, a stronger topic, and a second take on a post that is behind. What it changes in an accepted plan is written and waits in the approval queue.',
        ],
        tip: 'The agent never approves or publishes anything, and never rewrites a piece already waiting for approval. Only its time can move, which keeps the approval.',
      },
    ],
  },
  {
    slug: 'tools',
    group: 'Marketing',
    icon: Wand2,
    title: 'Tools',
    summary: 'The marketing toolkit, filled in from your own data. Run what it recommends.',
    open: '/marketing/tools',
    paths: [/^\/marketing(\/[^/]+)?\/tools\/?$/],
    media: video('tools', 'Recommended tools: review the inputs the agent filled in, then run.'),
    sections: [
      {
        title: 'Recommended now',
        text: ['The agent reads your brand, plan, drafts, comments, leads, Search Console and links, and lists the tools that have something new to work on — with the inputs already filled in. Press **Run** to run one, **Review** to check its inputs first, or **Run all**.'],
      },
      {
        title: 'Some of the tools',
        items: [
          ['Virality Engine', 'Scores a draft on what drives reach and gives a stronger version.'],
          ['Growth Planner', 'A realistic 90-day follower target from your current numbers.'],
          ['Keyword Mapper', 'Puts the words people search into your bios, captions and titles.'],
          ['Directory Kit & Backlink Planner', 'Real places to get listed or linked, added to the Links tracker.'],
          ['Lead Qualifier & Comment Drafter', 'Turn messages into leads, and draft replies to conversations.'],
        ],
        tip: 'Tools never post or send anything. Turn on “Run the marketing tools” in Settings → Automation to have them run on their own.',
      },
    ],
  },
  {
    slug: 'leads',
    group: 'Marketing',
    icon: UserRoundPlus,
    title: 'Leads',
    summary: 'Everyone who enquired, their stage, and when to follow up.',
    open: '/marketing/leads',
    paths: [/^\/marketing(\/[^/]+)?\/leads\/?$/],
    media: shot('leads', 'Leads by stage.'),
    sections: [
      {
        title: 'Getting leads in',
        items: [
          ['By hand', 'Press **Add a lead**.'],
          ['From a message', 'Run the Lead Qualifier tool on a DM or comment and save the result.'],
          ['Automatically', 'Leads sent from n8n (for example from a website form) arrive here.'],
        ],
      },
      {
        title: 'Stages and follow-ups',
        text: ['Move each lead through **New → Contacted → Qualified → Won / Lost**. Follow-ups are timed by rule: business hours only, at most one a day and four in 30 days. Anyone who replies STOP is opted out.'],
        tip: 'The app suggests messages; it never sends them by itself.',
      },
    ],
  },
  {
    slug: 'links',
    group: 'Marketing',
    icon: Link2,
    title: 'Links',
    summary: 'Places that should link to you, and whether the link is really there.',
    open: '/marketing/links',
    paths: [/^\/marketing(\/[^/]+)?\/links\/?$/],
    media: shot('links', 'The link tracker.'),
    sections: [
      {
        title: 'How it works',
        steps: [
          'Add places with **Add a link**, or let the Directory Kit and Backlink Planner tools add them.',
          'Work through **To do**, mark each **Submitted** when you have applied.',
          'The crawler checks each page; when your link is found it becomes **Live** (and Followed if it passes search value).',
        ],
        tip: 'Export the list any time with **CSV**.',
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Admin
  {
    slug: 'settings',
    group: 'Admin',
    icon: Settings2,
    title: 'Settings',
    summary: 'What runs on its own, the spending cap, keys and limits, and users.',
    open: '/settings',
    paths: [/^\/(settings|app-settings|users)(\/|$)/],
    media: shot('settings', 'Settings → Automation: each task, how often it runs, and what it costs.'),
    sections: [
      {
        title: 'Automation (per site)',
        items: [
          ['Spent this month / Monthly cap', 'What paid tasks have spent, and the most they may spend. A run that would cross the cap does not start.'],
          ['Tasks', 'Each task (Search Console sync, re-crawls, PageSpeed, AI visibility sweep, alerts…) with how often it runs: Off, Daily, Weekly or Monthly.'],
          ['Pause all', 'The emergency stop for everything that runs on its own.'],
          ['Run what is due', 'Runs the tasks whose time has come right now, instead of waiting for the next 15-minute check.'],
        ],
        tip: 'Every task that costs money starts **Off**, and shows its price next to its name.',
      },
      {
        title: 'The other sections',
        items: [
          ['SEO', 'Google (Search Console, PageSpeed), Off-page SEO keys, crawler limits and AI visibility.'],
          ['Marketing', 'n8n publishing, media services (stock and premium) and the website renderer.'],
          ['AI', 'Which AI writes, its keys, and the assistant’s name and daily budget.'],
          ['Users', 'Invite people, change roles, send reset links, sign someone out everywhere.'],
        ],
        text: ['Keys are stored encrypted and never shown in full. Only admins see these sections.'],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  // Reference
  {
    slug: 'glossary',
    group: 'Reference',
    icon: BookOpen,
    title: 'Glossary',
    summary: 'Every term used on the dashboard, in plain words.',
    glossary: true,
    sections: [],
  },
  {
    slug: 'faq',
    group: 'Reference',
    icon: MessageCircleQuestion,
    title: 'Questions and answers',
    summary: 'Quick answers to the questions people ask most.',
    sections: [
      {
        title: 'I fixed a page. Why has the score not changed?',
        text: ['Scores come from a crawl, and an old crawl is never re-scored. Crawl the site again (Sites → Crawl now) to see the new score.'],
      },
      {
        title: 'Search performance shows nothing.',
        text: ['The site’s Search Console property needs the service account added as a user (see the Search performance guide). Data starts from the day the property was verified.'],
      },
      {
        title: 'Will anything be published without me?',
        text: ['No. Articles and posts need an approval from a person with the Approver or Admin role, tied to the exact wording. Editing a piece clears its approval.'],
      },
      {
        title: 'What costs money?',
        text: ['AI writing, AI visibility sweeps, AI insights, the assistant, and premium media (AI photos, voices, music). Crawls, audits, Search Console, stock media and the free AI photos do not. Paid scheduled tasks are off until switched on, and the monthly cap stops anything that would cross it.'],
      },
      {
        title: 'A button is greyed out.',
        text: ['Your role does not allow that action. Hover over it to see which role it needs, and ask an admin.'],
      },
      {
        title: 'A post failed. Should I press retry?',
        text: ['First check the platform: if the error was a timeout, the post may already be there. If it is not, retry. Clear failures are retried automatically.'],
      },
    ],
  },
  {
    slug: 'messaging',
    group: 'Messaging',
    icon: MessageSquareText,
    title: 'WhatsApp & SMS',
    summary: 'Send WhatsApp templates and SMS through your MSG91 account, and see what happened to each message.',
    open: '/messaging',
    paths: [/^\/messaging(\/|$)/],
    sections: [
      {
        title: 'What it does',
        text: [
          'Every WhatsApp and SMS the app sends goes through your own MSG91 account, and is listed under **Messages** with the status MSG91 reports: Sent, Delivered, Read or Failed. Replies people send come in too.',
          'The AI calling agent uses it when its WhatsApp route is MSG91 (AI calling → Settings): the missed-call WhatsApp and SMS, the details sent after a call, and the advisor alerts and callback reminders.',
        ],
      },
      {
        title: 'The inbox',
        text: [
          'Everyone who writes to your WhatsApp number is a conversation under **Inbox**. Open one to read it; **Draft a reply** has the agent write an answer from the site\'s knowledge (the same checked passages the calling agent uses) and the brand profile. Read it, edit it if you like, and press **Send**.',
          'Code checks every reply before it goes: a claim the brand never makes or a banned term stops it; a figure or a name that is not in the knowledge, or a link to another website, asks you to look before you send. A reply that states money or a percentage carries the brand\'s required disclaimers, added by code.',
          'When the knowledge has no answer, the agent drafts the holding reply (an advisor will reply) instead of guessing. When someone writes "call me", the AI calling agent books a call under its own rules, and the conversation says what happened.',
        ],
      },
      {
        title: 'Templates',
        text: [
          'Every message the business starts needs an approved template. Under **Templates**, **Draft with the agent**: say what it is for, choose WhatsApp or SMS, and the agent writes it from the brand profile. Code checks it against the rules before anything is submitted: WhatsApp\'s (variables, samples, length, buttons, promotional words in a Utility template) and DLT\'s (the brand\'s name, {#var#} placeholders, links and numbers only from the whitelist).',
          'A WhatsApp template goes to Meta through MSG91 with **Submit to Meta**, and its approval appears here when Meta decides. An SMS template has no API: **Copy text**, paste it on your DLT portal exactly as it is, press **I\'ve submitted it on DLT**, and paste the DLT template ID once it is approved: the app then adds the template to MSG91 by itself (sender, ##var1##…, the DLT ID) and keeps MSG91\'s template ID, with nothing to do in MSG91\'s panel. One that is already approved gets an **Add to MSG91** button.',
          'Templates you already have can be added with **Add by hand**. Put the links and numbers whitelisted on DLT in Settings → SMS: DLT whitelist, so code can check every SMS template against them.',
        ],
      },
      {
        title: 'Campaigns',
        text: [
          'A campaign sends one approved template to many people: AI calling\'s enquiries (filtered by date, category and call outcome), the people who wrote on WhatsApp, or a list you paste or upload (a CSV with a "phone" column, and any others you want to use in the message). Say what fills each variable: the first name, the enquiry\'s category, a column of the list, or fixed text.',
          '**Preview** shows how many people get it, who was left out and why (opted out, repeated, not a mobile, a missing value), a few people\'s filled-in values, and the cost. **Approve and send** needs the Approve level and the consent statement; it freezes the audience. The scheduler then sends a batch every 15 minutes, only within the sending hours and the daily limit (Settings), and never to the same number twice. Pause, resume or cancel it any time; the report shows delivered, read, replies within 3 days, calls asked for and the cost per reply.',
        ],
      },
      {
        title: 'Journeys',
        text: [
          'A journey sends a few messages over time to each person an event brings in: a new enquiry (by where it came from), a missed call, or a call\'s outcome (e.g. "wants a callback"). Each step waits a number of hours after the one before it (at least 12) and uses an approved template.',
          'Each person stops by themselves when they reply, speak with us on a call, say no, or opt out. Only events after the journey is approved bring people in, so switching one on never messages everyone from before. A change needs approving again.',
        ],
      },
      {
        title: 'Learning',
        text: [
          '**Learning** shows, from the messages already sent, how many were delivered, read and answered within 48 hours, by template and by hour. Once a template or an hour has at least 30 messages, code compares them and suggests a change on a clear gap: send at better hours (one click changes the sending hours), or draft a clearer version of a template that few people answer. Nothing changes until you accept it.',
        ],
      },
      {
        title: 'Set it up once',
        steps: [
          'In MSG91, switch to the company this site sends from and create an AuthKey named “RankScope” (AuthKey, at the top of the dashboard).',
          'In Messaging → Settings, paste the AuthKey, the WhatsApp number as MSG91 shows it (91 and 10 digits) and, for SMS, the 6-letter DLT sender ID. Save.',
          'Click “Show the webhook address” and paste it into MSG91 → WhatsApp → Webhook (New), with the events Outbound Report and Inbound Request. Delivery reports and replies then reach the app.',
          'Press **Send a test** (top right), pick a template, and press Send: the values fill themselves with samples (**Fill sample** again for fresh ones) and the message shows as it will read. Its status should move from Sent to Delivered and Read.',
        ],
      },
      {
        title: 'Good to know',
        items: [
          ['Templates', 'Every message the business starts is an approved WhatsApp template. Create and approve them in MSG91 → WhatsApp → Templates; the app reads the approved ones from there.'],
          ['Numbers', 'Type an Indian mobile with or without 91. A number without the country code would be read as another country, so the app adds 91 itself.'],
          ['Opted out', 'Someone who replies STOP gets nothing more, from any part of the app, until they reply START. You can also opt a number out by hand.'],
          ['24 hours', 'A free reply can go only within 24 hours of the customer\'s last message (WhatsApp\'s rule). After that, only an approved template can go, until they write again.'],
          ['Automatic drafts', 'Settings → Inbox → "Draft a reply as each message arrives" drafts one for every new message (one AI call each). It is off until you turn it on, and a person still sends every reply.'],
          ['Unknown', 'MSG91 did not answer in time, so the message may or may not have gone. It is never sent again automatically: check MSG91 → Logs first.'],
          ['Sending switch', 'Approved campaigns and journeys are sent only while Settings → Automation → "Send messaging campaigns" is on. It starts off, like AI calling, because every message costs money and reaches a person.'],
          ['Cost', 'Each message costs what MSG91 charges, from the wallet of that MSG91 company. Sending a test or a reply, booking a call, and approving a campaign or journey need the Approve level; drafting needs Edit; the settings, submitting a template and accepting a learning suggestion need Manage.'],
        ],
      },
    ],
  },
];

/** The guide for a screen, matched on its URL (the top bar's "?" opens it). */
export const docForPath = (pathname) => DOCS.find((doc) => doc.paths?.some((pattern) => pattern.test(pathname))) ?? null;

export const docBySlug = (slug) => DOCS.find((doc) => doc.slug === slug) ?? null;
