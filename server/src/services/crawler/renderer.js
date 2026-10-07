import { config } from '../../config/index.js';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { logger } from '../../utils/logger.js';

const BLOCKED_RESOURCES = new Set(['image', 'media', 'font']);

let browserPromise = null;

/** Lazily launches one shared headless Chrome instance (the crawler's, and the media renderer's). */
export async function getBrowser() {
  if (!browserPromise) {
    browserPromise = import('puppeteer')
      .then(({ default: puppeteer }) =>
        puppeteer.launch({
          headless: true,
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        }),
      )
      .then((browser) => {
        browser.on('disconnected', () => {
          browserPromise = null;
        });
        return browser;
      })
      .catch((err) => {
        browserPromise = null;
        throw new Error(`Headless browser unavailable: ${err.message}`);
      });
  }
  return browserPromise;
}

/** Renders a page with JavaScript executed and returns the final DOM as HTML. */
export async function renderPage(url, { timeoutMs = config.crawler.timeoutMs * 2 } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  const started = performance.now();

  try {
    await page.setUserAgent({ userAgent: config.crawler.userAgent });
    await page.setRequestInterception(true);
    page.on('request', async (request) => {
      if (request.isInterceptResolutionHandled()) return;
      if (BLOCKED_RESOURCES.has(request.resourceType())) return request.abort();
      try {
        await assertPublicUrl(request.url());
        await request.continue();
      } catch {
        await request.abort().catch(() => {});
      }
    });

    const response = await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs });
    const html = await page.content();

    return {
      html,
      status: response?.status() ?? null,
      finalUrl: page.url(),
      renderTimeMs: Math.round(performance.now() - started),
    };
  } finally {
    await page.close().catch(() => {});
  }
}

export async function closeBrowser() {
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
    logger.info('Headless browser closed');
  } catch {
    // browser never launched successfully
  } finally {
    browserPromise = null;
  }
}
