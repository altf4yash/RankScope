import { getBrowser } from '../../crawler/renderer.js';

/**
 * Draws an HTML page (from templates.js) into a JPEG with the crawler's shared headless Chrome.
 *
 * The page may load nothing from the network: every request but a data: URI is refused, so a template
 * can never be made to fetch an internal address. It waits for the fonts and the text-fitting script
 * (`body[data-ready]`) before the screenshot.
 */

const TIMEOUT_MS = 20_000;

async function withPage(width, height, work) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      if (request.isInterceptResolutionHandled()) return;
      const url = request.url();
      if (url.startsWith('data:') || url === 'about:blank') request.continue().catch(() => {});
      else request.abort().catch(() => {});
    });
    return await work(page);
  } finally {
    await page.close().catch(() => {});
  }
}

/** The page drawn at `width`×`height`, as JPEG bytes. */
export async function renderJpeg(html, { width, height, quality = 90 }) {
  return withPage(width, height, async (page) => {
    await page.setContent(html, { waitUntil: 'load', timeout: TIMEOUT_MS });
    await page.waitForFunction(() => document.body.dataset.ready === '1', { timeout: TIMEOUT_MS });
    return Buffer.from(await page.screenshot({ type: 'jpeg', quality, clip: { x: 0, y: 0, width, height } }));
  });
}

/** The page drawn as PNG bytes; `transparent` keeps what the page leaves unpainted see-through (video overlays). */
export async function renderPng(html, { width, height, transparent = false }) {
  return withPage(width, height, async (page) => {
    await page.setContent(html, { waitUntil: 'load', timeout: TIMEOUT_MS });
    await page.waitForFunction(() => document.body.dataset.ready === '1', { timeout: TIMEOUT_MS });
    return Buffer.from(await page.screenshot({ type: 'png', omitBackground: transparent, clip: { x: 0, y: 0, width, height } }));
  });
}

/**
 * Images (JPEG/PNG bytes) as a PDF of one page each, every page the size of the first image: a LinkedIn
 * document carousel. Each image fills its page, so the PDF shows exactly the slides that were drawn.
 */
export async function renderPdf(images, { width, height }) {
  const pages = images
    .map(({ buffer, mime }) => `<div class="page"><img src="data:${mime};base64,${buffer.toString('base64')}"></div>`)
    .join('');
  const html = `<!doctype html><html><head><style>
@page { size: ${width}px ${height}px; margin: 0; }
* { margin: 0; padding: 0; }
html, body { background: #fff; }
.page { width: ${width}px; height: ${height}px; overflow: hidden; break-after: page; }
.page:last-child { break-after: auto; }
.page img { display: block; width: ${width}px; height: ${height}px; object-fit: cover; }
</style></head><body>${pages}</body></html>`;
  return withPage(width, height, async (page) => {
    await page.setContent(html, { waitUntil: 'load', timeout: TIMEOUT_MS });
    const ok = await page.evaluate(() => [...document.images].every((img) => img.complete && img.naturalWidth > 0));
    if (!ok) throw new Error('A slide image could not be read.');
    return Buffer.from(await page.pdf({ width: `${width}px`, height: `${height}px`, printBackground: true, preferCSSPageSize: true, timeout: TIMEOUT_MS }));
  });
}

/** A document (HTML with its own @page rules) as an A4 PDF of as many pages as it needs. */
export async function renderDocumentPdf(html) {
  return withPage(794, 1123, async (page) => {
    await page.setContent(html, { waitUntil: 'load', timeout: TIMEOUT_MS });
    await page.evaluate(() => document.fonts.ready);
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: TIMEOUT_MS }));
  });
}

/** The longest side an image is converted at; Instagram shows at most 1440px wide. */
const MAX_SIDE = 2160;

/**
 * An image (PNG, WebP, a still GIF) as a JPEG of the same picture, for Instagram, which takes only JPEG.
 * Transparency becomes white. Scaled down only when a side is over 2160px.
 */
export async function convertToJpeg(buffer, { mime, width, height }) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const html = `<!doctype html><html><head><style>*{margin:0}html,body{width:${w}px;height:${h}px;background:#fff;overflow:hidden}img{display:block;width:${w}px;height:${h}px}</style></head>
<body><img id="i" src="data:${mime};base64,${buffer.toString('base64')}"></body></html>`;
  const jpeg = await withPage(w, h, async (page) => {
    await page.setContent(html, { waitUntil: 'load', timeout: TIMEOUT_MS });
    const ok = await page.evaluate(() => document.getElementById('i').complete && document.getElementById('i').naturalWidth > 0);
    if (!ok) throw new Error('The image could not be read.');
    return Buffer.from(await page.screenshot({ type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: w, height: h } }));
  });
  return { buffer: jpeg, width: w, height: h };
}
