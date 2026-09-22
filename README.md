# RankScope — SEO · AEO · GEO AI Agent

A multi-agent AI system that crawls websites, analyzes them for SEO, AEO (answer engines) and GEO
(generative engines), and generates optimized content.

**Current status: Phase 2 (SEO Analysis) complete.**

| Doc | Purpose |
|-----|---------|
| [CLAUDE.md](CLAUDE.md) | Handoff and conventions for AI coding sessions (auto-loaded by Claude Code) |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Current status, next task, decisions, session log |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Detailed specs for Phases 2 to 8 |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Shapes of jobs, pages, site checks, socket events |
| [docs/architecture.md](docs/architecture.md) | System design and API reference |

## Features (Phase 1)

- Crawl a **single page** or a **whole website** (breadth-first, same-site, max pages/depth)
- Extracts **meta tags, headings, content, images, links and structured data** (JSON-LD, Microdata, RDFa)
- **Site checks:** HTTPS / SSL / HSTS / HTTP→HTTPS redirect, `robots.txt`, XML sitemap
- Optional **JavaScript rendering** with headless Chrome (Puppeteer) for SPAs
- Respects `robots.txt` and crawl-delay, de-duplicates URLs and redirects, SSRF protection
- **Live progress** over Socket.io
- SaaS-style dashboard (React + Vite + Tailwind + shadcn/ui) with JSON export

## Features (Phase 2)

- **Automatic SEO audit** of every crawl: 29 page-level + 10 site-level rule-based checks, no AI costs
- Issues prioritized **high / medium / low**, each with a specific fix and the affected pages
- **Scores** per page and per site (0–100, grades A–F)
- **Keyword analysis:** top words and phrases, density, and placement of a target (or auto-detected) keyword
- Site checks across pages: duplicate titles/descriptions/content, broken internal links, orphan pages
- `POST /api/analysis/seo { url, targetKeyword }` for a one-shot single-page audit

## Project structure

```
├── client/                 React + Vite dashboard
│   └── src/
│       ├── components/     layout, crawl widgets, shadcn/ui primitives (ui/)
│       ├── hooks/          useCrawlJob (live via socket), useJobs
│       ├── lib/            api client, socket, formatters
│       └── pages/          Dashboard, NewCrawl, CrawlDetail, PageDetail, History
├── server/                 Express + Socket.io API
│   ├── src/
│   │   ├── config/         env configuration
│   │   ├── controllers/    request handlers
│   │   ├── routes/         /api/crawl routes
│   │   ├── services/
│   │   │   ├── crawler/    httpClient, renderer, extractor, siteChecks, crawler, summary
│   │   │   └── crawlJobService.js
│   │   ├── store/          job store (in-memory; MongoDB in Week 7)
│   │   └── utils/          url helpers, SSRF guard, errors, logger
│   └── test/               node:test unit tests
└── docs/architecture.md
```

## Getting started

Requirements: Node.js 20+ (developed on Node 24).

```bash
npm install                        # installs root, server and client workspaces
cp server/.env.example server/.env # adjust settings if needed
npm run dev                        # API on :5000, dashboard on http://localhost:5173
```

JavaScript rendering needs Puppeteer's Chrome. If npm blocked Puppeteer's install script, run:

```bash
npx puppeteer browsers install chrome
```

Other scripts:

| Command | Description |
|---------|-------------|
| `npm test` | Run the server unit tests |
| `npm run build` | Build the dashboard to `client/dist` |
| `npm start` | Start the API; it also serves `client/dist` if it has been built |

## API quick test

```bash
curl -X POST http://localhost:5000/api/crawl/page \
  -H "Content-Type: application/json" \
  -d '{"url":"example.com"}'
```

See [docs/architecture.md](docs/architecture.md#api) for all endpoints.
