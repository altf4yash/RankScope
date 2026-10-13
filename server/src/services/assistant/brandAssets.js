import * as cheerio from 'cheerio';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { httpGet } from '../crawler/httpClient.js';
import { registrableDomain } from '../gsc/metrics.js';

/**
 * The brand's logo and colours, read from its own website, for the brand kit.
 *
 * Asked whether the kit's logo and colours "will fetch or have to be input manually", they had to be typed:
 * the site already shows both. Found by code, from what the site itself declares (structured data, the
 * header logo, its icons, its theme colour, its CSS), never by a model. Nothing is set here: the person sees
 * the logo and the swatches on a card and applies them. Works for any site; nothing names a business.
 */

const LOGO_WORD = /logo|brand/i;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_STYLESHEETS = 4;

const absolute = (href, base) => {
  try {
    const url = new URL(href, base);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
};

/**
 * Where the site says its logo is, best first: Organization/LocalBusiness `logo` in JSON-LD, an image marked
 * as the logo in the header or nav, any image marked as the logo, then the icons it declares (largest first,
 * an SVG icon before a bitmap). Pure.
 */
export function logoCandidates($, baseUrl) {
  const out = [];
  const add = (href, source) => {
    const url = href && !/^data:/i.test(href) ? absolute(href, baseUrl) : null;
    if (url && !out.some((entry) => entry.url === url)) out.push({ url, source });
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    let data;
    try {
      data = JSON.parse($(el).contents().text());
    } catch {
      return;
    }
    const nodes = [data, ...(Array.isArray(data?.['@graph']) ? data['@graph'] : []), ...(Array.isArray(data) ? data : [])];
    for (const node of nodes) {
      const logo = node?.logo;
      if (logo) add(typeof logo === 'string' ? logo : logo.url ?? logo.contentUrl, 'the site’s structured data');
    }
  });

  const marked = (el) => LOGO_WORD.test([$(el).attr('class'), $(el).attr('id'), $(el).attr('alt'), $(el).attr('src'), $(el).parent().attr('class'), $(el).parent().attr('aria-label')].join(' '));
  const src = (el) => $(el).attr('src') || $(el).attr('data-src') || $(el).attr('srcset')?.split(/\s+/)[0];
  $('header img, nav img, [class*="header" i] img, [class*="navbar" i] img').each((_, el) => {
    if (marked(el)) add(src(el), 'the logo in the site’s header');
  });
  $('img').each((_, el) => {
    if (marked(el)) add(src(el), 'an image marked as the logo');
  });
  // An inline SVG logo in the header has no address; its markup is kept as a candidate of its own
  const inline = $('header svg, nav svg, a[class*="logo" i] svg, [class*="logo" i] svg').first();
  if (inline.length && inline.find('path, text').length) out.push({ url: null, svg: $.html(inline), source: 'the logo drawn in the site’s header' });

  const icons = $('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="apple-touch-icon-precomposed" i]')
    .map((_, el) => ({ href: $(el).attr('href'), size: Number(String($(el).attr('sizes') ?? '').split('x')[0]) || 0, svg: /svg/i.test($(el).attr('type') ?? '') || /\.svg(\?|$)/i.test($(el).attr('href') ?? '') }))
    .get()
    .sort((a, b) => Number(b.svg) - Number(a.svg) || b.size - a.size);
  for (const icon of icons) if (icon.svg || icon.size >= 96 || /apple-touch/i.test(icon.href ?? '')) add(icon.href, 'the site’s icon');
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Colours

const hex2 = (value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');

/** "#abc", "#aabbcc", "rgb(1, 2, 3)" → "#aabbcc", or null. Pure. */
export function toHex(value) {
  const text = String(value ?? '').trim().toLowerCase();
  let match = text.match(/^#([0-9a-f]{3})$/);
  if (match) return `#${[...match[1]].map((c) => c + c).join('')}`;
  match = text.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (match) return `#${match[1]}`;
  match = text.match(/^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/);
  if (match) return `#${hex2(match[1])}${hex2(match[2])}${hex2(match[3])}`;
  return null;
}

/** Hue (0–360), saturation and lightness (0–1) of "#rrggbb". Pure. */
export function hsl(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return { hue: 0, saturation: 0, lightness };
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue = max === r ? ((g - b) / delta + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / delta + 2) * 60 : ((r - g) / delta + 4) * 60;
  return { hue, saturation, lightness };
}

const COLOR = /#[0-9a-f]{3}(?:[0-9a-f]{3})?(?:[0-9a-f]{2})?\b|rgba?\(\s*\d{1,3}[\s,]+\d{1,3}[\s,]+\d{1,3}[^)]*\)/gi;
const NAMED_VAR = /--[\w-]*?(primary|brand|accent|secondary|main|theme)[\w-]*\s*:\s*(#[0-9a-f]{3,8}\b|rgba?\([^)]*\))/gi;

/**
 * The site's colours, ranked by how strongly the site says they are its own: the declared theme colour,
 * then CSS variables named primary/brand/accent, then the fills of its SVG logo, then every colour used in
 * its CSS by how often. Greys, white and black are never a brand colour. Pure.
 *
 * @returns {{ hex, weight, role: string | null }[]}
 */
export function rankColors({ themeColor = null, css = [], svg = [], logo = [] }) {
  const weights = new Map();
  const add = (value, weight, role = null) => {
    const hex = toHex(value);
    if (!hex) return;
    const entry = weights.get(hex) ?? { hex, weight: 0, role: null };
    entry.weight += weight;
    if (role && !entry.role) entry.role = role;
    weights.set(hex, entry);
  };
  if (themeColor) add(themeColor, 60, 'primary');
  for (const text of css) {
    for (const match of String(text).matchAll(NAMED_VAR)) add(match[2], 30, /accent|secondary/i.test(match[1]) ? 'accent' : 'primary');
    for (const match of String(text).matchAll(COLOR)) add(match[0], 1);
  }
  for (const text of svg) for (const match of String(text).matchAll(/(?:fill|stop-color|stroke)\s*[:=]\s*["']?(#[0-9a-f]{3,6}\b|rgba?\([^)]*\))/gi)) add(match[1], 20);
  // The logo's own pixels (a bitmap logo): its colours by how much of the logo they cover
  for (const { hex, share } of mergePalette(logo)) add(hex, Math.round(share * 100), 'logo');
  return [...weights.values()].sort((a, b) => b.weight - a.weight);
}

/** Shades of one colour (anti-aliasing, a gradient) counted as one: the largest shade names them. Pure. */
export function mergePalette(palette = []) {
  const groups = [];
  for (const entry of [...palette].sort((a, b) => b.share - a.share)) {
    const hex = toHex(entry.hex);
    if (!hex) continue;
    const near = groups.find((group) => hueGap(group.hex, hex) < 18 && Math.abs(hsl(group.hex).lightness - hsl(hex).lightness) < 0.2);
    if (near) near.share += entry.share;
    else groups.push({ hex, share: entry.share });
  }
  return groups.filter((group) => group.share >= 0.05);
}

const isBrandish = (hex) => {
  const { saturation, lightness } = hsl(hex);
  return saturation >= 0.25 && lightness >= 0.12 && lightness <= 0.85;
};
const hueGap = (a, b) => {
  const gap = Math.abs(hsl(a).hue - hsl(b).hue);
  return Math.min(gap, 360 - gap);
};

/** The kit's primary and accent from the ranking: the strongest brand colour, then a clearly different one. Pure. */
export function pickKitColors(ranked) {
  const brandish = ranked.filter((entry) => isBrandish(entry.hex));
  const primary = brandish.find((entry) => entry.role === 'primary') ?? brandish[0];
  if (!primary) return {};
  // The accent: a colour the site names as its accent, else the logo's second colour (a clearly different
  // hue), else the next distinct colour the site uses
  const accent =
    brandish.find((entry) => entry !== primary && entry.role === 'accent' && hueGap(entry.hex, primary.hex) >= 20) ??
    // A strong mid-tone reads on a badge or a highlight; a pastel (a logo's light background) does not
    brandish.find((entry) => entry !== primary && entry.role === 'logo' && hueGap(entry.hex, primary.hex) >= 45 && hsl(entry.hex).lightness <= 0.6) ??
    brandish.find((entry) => entry !== primary && entry.role === 'logo' && hueGap(entry.hex, primary.hex) >= 45) ??
    brandish.find((entry) => entry !== primary && (hueGap(entry.hex, primary.hex) >= 30 || Math.abs(hsl(entry.hex).lightness - hsl(primary.hex).lightness) >= 0.25));
  return { primary: primary.hex, ...(accent ? { accent: accent.hex } : {}) };
}

// ---------------------------------------------------------------------------------------------------
// Reading the site

async function page(url) {
  try {
    const response = await httpGet(url, { accept: 'text/html' });
    return response?.ok && response.body ? { url: response.finalUrl ?? url, html: response.body } : null;
  } catch {
    return null;
  }
}

async function textAt(url, accept) {
  try {
    const response = await httpGet(url, { accept });
    return response?.ok ? response.body ?? '' : '';
  } catch {
    return '';
  }
}

/**
 * The brand's logo candidates and colours, from the home page of its main domain (a site on
 * new.example.com is usually the brand at example.com), else the site's own home page.
 * @returns {{ logo: { url, svg, source } | null, candidates, colors: { primary?, accent? }, from }}
 */
export async function findBrandAssets(site) {
  const homes = [...new Set([`https://${registrableDomain(site.domain)}/`, `https://${site.domain}/`])];
  let home = null;
  for (const url of homes) {
    home = await page(url);
    if (home) break;
  }
  if (!home) return { logo: null, candidates: [], colors: {}, from: null };
  const $ = cheerio.load(home.html);
  const candidates = logoCandidates($, home.url);

  const css = [$('style').map((_, el) => $(el).text()).get().join('\n'), $('[style]').map((_, el) => $(el).attr('style')).get().join(';')];
  const sheets = $('link[rel~="stylesheet" i]').map((_, el) => absolute($(el).attr('href'), home.url)).get().filter(Boolean).slice(0, MAX_STYLESHEETS);
  for (const sheet of sheets) css.push(await textAt(sheet, 'text/css'));
  // The colours inside any SVG version of the logo (the header's inline logo, an SVG icon), whichever one is
  // chosen as the logo: a bitmap logo's colours cannot be read here, its SVG twin's can
  const svg = [];
  const top = candidates[0];
  for (const candidate of candidates.slice(0, 4)) {
    if (candidate.svg) svg.push(candidate.svg);
    else if (candidate.url && /\.svg(\?|$)/i.test(candidate.url)) svg.push(await textAt(candidate.url, 'image/svg+xml'));
  }

  // A bitmap logo's colours are counted from its pixels, in the renderer's sandboxed Chrome
  let logo = [];
  if (top?.url && !/\.svg(\?|$)/i.test(top.url)) {
    try {
      const bytes = await downloadLogo(top.url);
      const kind = logoKind(bytes);
      if (['png', 'jpg', 'gif', 'webp'].includes(kind)) {
        const { imagePalette } = await import('../marketing/media/render.js');
        logo = await imagePalette(`data:image/${kind === 'jpg' ? 'jpeg' : kind};base64,${bytes.toString('base64')}`);
      }
    } catch {
      logo = [];
    }
  }
  const ranked = rankColors({ themeColor: $('meta[name="theme-color" i]').attr('content') ?? null, css, svg, logo });
  return { logo: top ?? null, candidates, colors: pickKitColors(ranked), from: home.url };
}

// ---------------------------------------------------------------------------------------------------
// Downloading the logo

/** What the bytes are: a bitmap the media store keeps as it is, or something to draw first (SVG, ICO). Pure. */
export function logoKind(bytes) {
  const head = bytes.subarray(0, 16);
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpg';
  if (head.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0) return 'ico';
  if (/<svg[\s>]/i.test(bytes.subarray(0, 4096).toString('utf8'))) return 'svg';
  return null;
}

/** The logo's bytes, each redirect checked against the SSRF guard like the crawler's own requests. */
export async function downloadLogo(url, { fetchImpl = fetch } = {}) {
  let current = url;
  for (let hop = 0; hop < 5; hop += 1) {
    await assertPublicUrl(current);
    const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { accept: 'image/*,*/*;q=0.5' } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const next = res.headers.get('location');
      if (!next) throw new Error('A redirect without a destination.');
      current = new URL(next, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`The logo answered ${res.status}.`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_LOGO_BYTES) throw new Error('The logo file is too large.');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_LOGO_BYTES) throw new Error('The logo file is too large.');
    return bytes;
  }
  throw new Error('Too many redirects.');
}

/** The SVG's shape (width ÷ height) from its viewBox or size attributes, else square. Pure. */
export function svgRatio(markup) {
  const text = String(markup);
  const box = text.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (box && Number(box[2])) return Number(box[1]) / Number(box[2]);
  const width = Number(text.match(/<svg[^>]*\swidth\s*=\s*["']?([\d.]+)/i)?.[1]);
  const height = Number(text.match(/<svg[^>]*\sheight\s*=\s*["']?([\d.]+)/i)?.[1]);
  return width && height ? width / height : 1;
}

/**
 * HTML that draws one image on a transparent page, for the renderer (data URIs only, as everywhere). The
 * renderer waits for `body[data-ready="1"]`, set once the image has loaded (or failed). Pure.
 */
export const logoPage = (dataUri) =>
  `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}img{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><img src="${dataUri}" onload="document.body.dataset.ready='1'" onerror="document.body.dataset.ready='1'"></body></html>`;
