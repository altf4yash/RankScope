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

/**
 * The main colours of an image (a logo), counted in the same sandboxed Chrome: the image is drawn on a canvas
 * from its data URI and its pixels are bucketed. White, near-black, greys and transparent pixels are left out:
 * they are a logo's background and outline, never its brand colour. Returns `[{ hex, share }]`, largest first.
 */
export async function imagePalette(dataUri, { max = 6 } = {}) {
  return withPage(64, 64, async (page) => {
    await page.setContent('<!doctype html><html><body></body></html>', { waitUntil: 'load', timeout: TIMEOUT_MS });
    return page.evaluate(
      async (src, limit) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const scale = Math.min(1, 200 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        const buckets = new Map();
        let counted = 0;
        for (let at = 0; at < data.length; at += 4) {
          const [r, g, b, a] = [data[at], data[at + 1], data[at + 2], data[at + 3]];
          if (a < 200) continue;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lightness = (max + min) / 510;
          const saturation = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
          if (saturation < 0.3 || lightness > 0.9 || lightness < 0.1) continue;
          // Bucketed by hue (15° bands) and lightness (4 bands), not by exact shade: anti-aliased text is
          // hundreds of shades of one colour, and must count as one colour against a flat background block
          let hue = 0;
          if (max !== min) {
            const d = max - min;
            hue = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
          }
          const key = Math.floor(hue / 15) * 4 + Math.min(3, Math.floor(lightness * 4));
          const entry = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
          entry.r += r;
          entry.g += g;
          entry.b += b;
          entry.n += 1;
          buckets.set(key, entry);
          counted += 1;
        }
        const hex = (value) => Math.round(value).toString(16).padStart(2, '0');
        return [...buckets.values()]
          .sort((x, y) => y.n - x.n)
          .slice(0, limit)
          .map((entry) => ({ hex: `#${hex(entry.r / entry.n)}${hex(entry.g / entry.n)}${hex(entry.b / entry.n)}`, share: counted ? entry.n / counted : 0 }));
      },
      dataUri,
      max,
    );
  });
}

/**
 * How much detail each part of an image has, measured from its pixels in the same sandboxed Chrome: the image is
 * drawn at `cols * cell` × `rows * cell`, turned to grey, and each cell gets its mean edge strength (0–255, the
 * difference to the right and lower neighbours). Lettering and a sharp subject are strong; a blurred background is
 * weak. Returns `{ cols, rows, values, light }` (row by row; `light` is each cell's mean brightness, 0–255, so code can
 * letter a headline in an ink that reads on it). Free and exact where a vision model's boxes are rough.
 */
export async function detailMap(dataUri, { cols = 36, rows = 45, cell = 6 } = {}) {
  return withPage(64, 64, async (page) => {
    await page.setContent('<!doctype html><html><body></body></html>', { waitUntil: 'load', timeout: TIMEOUT_MS });
    const values = await page.evaluate(
      async (src, c, r, size) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const width = c * size;
        const height = r * size;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.drawImage(img, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        const grey = new Float32Array(width * height);
        for (let at = 0; at < grey.length; at += 1) grey[at] = 0.299 * data[at * 4] + 0.587 * data[at * 4 + 1] + 0.114 * data[at * 4 + 2];
        const out = new Array(c * r).fill(0);
        const lum = new Array(c * r).fill(0);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const at = y * width + x;
            const cellAt = Math.floor(y / size) * c + Math.floor(x / size);
            lum[cellAt] += grey[at];
            if (y < height - 1 && x < width - 1) out[cellAt] += Math.abs(grey[at] - grey[at + 1]) + Math.abs(grey[at] - grey[at + width]);
          }
        }
        return { values: out.map((sum) => sum / (size * size)), light: lum.map((sum) => sum / (size * size)) };
      },
      dataUri,
      cols,
      rows,
      cell,
    );
    return { cols, rows, ...values };
  });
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
