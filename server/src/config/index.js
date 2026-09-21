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
};
