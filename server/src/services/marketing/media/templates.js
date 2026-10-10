import { contrast } from '../tools/plan.js';
import { inkOn } from './kit.js';

/**
 * The images the agent draws, as HTML pages the renderer screenshots. Pure: everything a page needs
 * (fonts, logo, photo) arrives as data URIs in `assets`, so a page loads nothing from the network.
 *
 * Text is the approved copy, never written here; `[data-fit]` blocks shrink until it fits (the script
 * at the end), so a long heading gets smaller instead of being cut off.
 *
 *   slide  one carousel slide: the cover (photo or primary colour), the middle slides (light), the
 *          last slide (dark, the call to action as a pill)
 *   card   one image for a post: `photo` (a photo with the text over it), `bold` (primary colour),
 *          `light` (light background)
 *   story  one Story frame (9:16), words kept clear of the app's own bars
 */

export const CARD_TEMPLATES = {
  poster: 'Brand poster',
  photo: 'Photo with headline',
  bold: 'Bold colour',
  light: 'Light',
};

const escape = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** One unit scaled to the canvas: designs are drawn for 1080px wide. */
const unit = (width) => (n) => `${Math.round((n * width) / 1080)}px`;

function shell({ width, height, assets, body, background, ink }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Heading'; src: url(${assets.fonts.heading}) format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Body'; src: url(${assets.fonts.body}) format('woff2'); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; }
body { background: ${background}; color: ${ink}; font-family: 'Body', sans-serif; -webkit-font-smoothing: antialiased; }
.canvas { position: relative; width: ${width}px; height: ${height}px; display: flex; flex-direction: column; overflow: hidden; }
.heading { font-family: 'Heading', sans-serif; font-weight: 700; line-height: 1.08; letter-spacing: -0.02em; text-wrap: balance; }
.text { flex: 1 1 auto; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.inner { display: flex; flex-direction: column; min-width: 0; }
.copy { white-space: pre-line; text-wrap: pretty; }
.chip { display: inline-flex; align-items: center; background: #fff; border-radius: 999px; }
.chip img { display: block; }
</style></head><body>${body}
<script>
document.fonts.ready.then(() => {
  // The text's own height against the room its box has (not the box's scroll size, which a layout
  // rounding can tip over and never recover)
  for (const el of document.querySelectorAll('[data-fit]')) {
    const inner = el.querySelector(':scope > .inner');
    const style = getComputedStyle(el);
    const room = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const over = () => inner.offsetHeight > room + 1 || inner.scrollWidth > inner.clientWidth + 1;
    let size = parseFloat(style.fontSize);
    const min = size * (Number(el.dataset.fit) || 0.4);
    while (over() && size > min) {
      size *= 0.95;
      el.style.fontSize = size + 'px';
    }
    // Still too long at the smallest readable size: drop the optional line, then end the headline early
    // with "…" at a word, never cut mid-line (found live: a 150-character headline on a 1200×628 card)
    if (over()) for (const optional of el.querySelectorAll('[data-optional]')) optional.remove();
    const heading = el.querySelector('[data-trim]');
    while (heading && over()) {
      const parts = [...heading.querySelectorAll('span')].filter((part) => part.textContent.trim());
      const last = parts.at(-1);
      // Never below the first few words: a headline trimmed to nothing is worse than a long one
      if (!last || heading.textContent.trim().split(/\\s+/).length <= 3) break;
      const words = last.textContent.replace(/…$/, '').trim().split(/\\s+/);
      words.pop();
      if (words.length) last.textContent = words.join(' ').replace(/[\\s,;:—–-]+$/, '') + '…';
      else {
        last.remove();
        const before = parts.at(-2);
        if (!before) break;
        before.textContent = before.textContent.replace(/…$/, '').replace(/[\\s,;:—–-]+$/, '') + '…';
      }
    }
  }
  document.body.dataset.ready = '1';
});
</script></body></html>`;
}

function logoChip(assets, u, height = 64) {
  if (!assets.logo) return '';
  return `<span class="chip" style="padding:${u(10)} ${u(22)}"><img src="${assets.logo}" style="height:${u(height)}" alt=""></span>`;
}

function footerLine(kit, u, ink, extra = '') {
  const parts = [kit.footer, kit.handle].filter(Boolean).map(escape);
  if (!parts.length && !extra) return '';
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:${u(24)};font-size:${u(28)};opacity:.85;color:${ink}">
  <span>${parts.join(' · ')}</span>${extra}</div>`;
}

/** What a carousel slide is: the first is the cover, the last the call to action. Pure. */
export const slideRole = (index, total) => (index === 0 ? 'cover' : index === total - 1 && total > 2 ? 'end' : 'middle');

/**
 * One carousel slide. `slide` is `{ heading, body }` from the approved piece; `photo` (a data URI) is
 * used on the cover only.
 */
export function slideHtml({ kit, slide, index, total, size, assets }) {
  const { width, height } = size;
  const u = unit(width);
  const { primary, accent, dark, light } = kit.colors;
  const role = slideRole(index, total);
  const counter = `<span style="font-size:${u(28)};opacity:.7">${index + 1}/${total}</span>`;
  const heading = escape(slide.heading);
  const copy = escape(slide.body);

  if (role === 'cover') {
    const photo = assets.photo;
    const background = photo ? dark : primary;
    const ink = photo ? '#ffffff' : inkOn(primary, dark);
    const backdrop = photo
      ? `<div style="position:absolute;inset:0;background:url(${photo}) center/cover no-repeat"></div>
         <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25) 0%,rgba(0,0,0,.15) 35%,rgba(0,0,0,.78) 100%)"></div>`
      : '';
    return shell({
      width,
      height,
      assets,
      background,
      ink,
      body: `<div class="canvas">${backdrop}
  <div style="position:relative;display:flex;flex-direction:column;height:100%;padding:${u(80)}">
    <div style="display:flex;justify-content:space-between;align-items:center">${logoChip(assets, u)}${counter}</div>
    <div class="text" data-fit style="justify-content:flex-end;font-size:${u(50)};padding-top:${u(60)}"><div class="inner">
      <div style="width:${u(120)};height:${u(14)};border-radius:${u(7)};background:${accent};margin-bottom:${u(40)};flex:none"></div>
      <h1 class="heading" style="font-size:2em">${heading}</h1>
      ${copy ? `<p class="copy" style="font-size:.9em;margin-top:.7em;opacity:.92">${copy}</p>` : ''}</div>
    </div>
    <div style="margin-top:${u(56)}">${footerLine(kit, u, ink, `<span style="font-weight:600">Swipe →</span>`)}</div>
  </div></div>`,
    });
  }

  if (role === 'end') {
    const ink = inkOn(dark, '#111827');
    const pillInk = inkOn(accent, dark);
    return shell({
      width,
      height,
      assets,
      background: dark,
      ink,
      body: `<div class="canvas" style="padding:${u(80)}">
  <div style="display:flex;justify-content:space-between;align-items:center">${logoChip(assets, u)}${counter}</div>
  <div class="text" data-fit style="justify-content:center;font-size:${u(48)}"><div class="inner">
    <h2 class="heading" style="font-size:1.9em">${heading}</h2>
    ${copy ? `<p class="copy" style="font-size:.95em;margin-top:.7em;opacity:.9">${copy}</p>` : ''}
    ${kit.handle || kit.footer ? `<div style="margin-top:1.2em"><span style="display:inline-block;background:${accent};color:${pillInk};font-weight:700;border-radius:999px;padding:.45em 1.1em;font-size:.85em">${escape(kit.handle || kit.footer)}</span></div>` : ''}</div>
  </div>
  <div style="margin-top:${u(40)}">${footerLine(kit, u, ink)}</div>
</div>`,
    });
  }

  const ink = inkOn(light, dark);
  const badgeInk = inkOn(primary, dark);
  return shell({
    width,
    height,
    assets,
    background: light,
    ink,
    body: `<div class="canvas" style="padding:${u(80)}">
  <div style="display:flex;justify-content:space-between;align-items:center">
    <span style="display:inline-flex;align-items:center;justify-content:center;width:${u(84)};height:${u(84)};border-radius:50%;background:${primary};color:${badgeInk};font-family:'Heading';font-weight:700;font-size:${u(40)}">${index}</span>
    ${counter}
  </div>
  <div class="text" data-fit style="justify-content:center;font-size:${u(48)}"><div class="inner">
    <h2 class="heading" style="font-size:1.7em;color:${ink}">${heading}</h2>
    <div style="width:${u(90)};height:${u(10)};border-radius:${u(5)};background:${accent};margin:.75em 0;flex:none"></div>
    ${copy ? `<p class="copy" style="font-size:1em;opacity:.85">${copy}</p>` : ''}</div>
  </div>
  <div style="display:flex;align-items:center;justify-content:space-between;gap:${u(24)};margin-top:${u(40)}">
    ${logoChip(assets, u, 52)}
    <div style="flex:1">${footerLine(kit, u, ink)}</div>
  </div>
</div>`,
  });
}

/**
 * One Story frame (9:16). The top and bottom of a Story are covered by the app (the account bar, the reply
 * box), so the words stay in the middle. The first frame is the cover (the photo, or the primary colour),
 * the middle ones light, the last dark with the call to action and the small print, verbatim.
 */
export function storyHtml({ kit, frame, index, total, cta = '', footnote = '', size, assets }) {
  const { width, height } = size;
  const u = unit(width);
  const { primary, accent, dark, light } = kit.colors;
  const role = index === 0 ? 'cover' : index === total - 1 && total > 1 ? 'end' : 'middle';
  const photo = role === 'cover' ? assets.photo : null;
  const background = role === 'end' ? dark : role === 'middle' ? light : photo ? dark : primary;
  const ink = photo ? '#ffffff' : inkOn(background, dark);
  const backdrop = photo
    ? `<div style="position:absolute;inset:0;background:url(${photo}) center/cover no-repeat"></div>
       <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.35) 0%,rgba(0,0,0,.25) 40%,rgba(0,0,0,.75) 100%)"></div>`
    : '';
  const pillInk = inkOn(accent, dark);
  const action = role === 'end' && cta ? `<div style="margin-top:1em"><span style="display:inline-block;background:${accent};color:${pillInk};font-weight:700;border-radius:999px;padding:.45em 1.1em;font-size:.6em">${escape(cta)}</span></div>` : '';
  const small = role === 'end' && footnote
    ? `<div data-fit style="flex:none;max-height:${u(300)};font-size:${u(26)};line-height:1.35;opacity:.85;margin-top:${u(28)};overflow:hidden"><div class="inner"><p class="copy">${escape(footnote)}</p></div></div>`
    : '';
  return shell({
    width,
    height,
    assets,
    background,
    ink,
    body: `<div class="canvas">${backdrop}
  <div style="position:relative;display:flex;flex-direction:column;height:100%;padding:${u(250)} ${u(90)} ${u(330)}">
    <div style="display:flex;justify-content:center">${logoChip(assets, u, 56)}</div>
    <div class="text" data-fit style="justify-content:center;font-size:${u(92)};padding-top:${u(40)}"><div class="inner" style="text-align:center;align-items:center">
      <div style="width:${u(110)};height:${u(13)};border-radius:${u(7)};background:${role === 'middle' ? primary : accent};margin-bottom:.45em;flex:none"></div>
      <h1 class="heading" style="color:${role === 'middle' ? (inkOn(light, dark) === '#ffffff' ? '#ffffff' : dark) : ink}">${escape(frame.text)}</h1>
      ${action}</div>
    </div>
    ${small}
    ${role === 'end' || !(kit.footer || kit.handle) ? '' : `<div style="text-align:center;margin-top:${u(28)};font-size:${u(30)};opacity:.85">${[kit.footer, kit.handle].filter(Boolean).map(escape).join(' · ')}</div>`}
  </div></div>`,
  });
}

/**
 * One image for a post. `template` is a key of CARD_TEMPLATES; `photo` falls back to `bold` without a
 * photo. `heading` and `body` are the words on the card (the piece's hook, as the person edits it).
 */
export function cardHtml({ kit, template = 'bold', heading, body, badge = '', size, assets }) {
  if (template === 'poster') return posterHtml({ kit, heading, body, badge, size, assets });
  const { width, height } = size;
  const u = unit(width);
  const { primary, accent, dark, light } = kit.colors;
  const style = template === 'photo' && !assets.photo ? 'bold' : template;
  const landscape = width > height;
  const base = landscape ? 52 : 50;

  const background = style === 'photo' ? dark : style === 'bold' ? primary : light;
  const ink = style === 'photo' ? '#ffffff' : inkOn(background, dark);
  const backdrop =
    style === 'photo'
      ? `<div style="position:absolute;inset:0;background:url(${assets.photo}) center/cover no-repeat"></div>
         <div style="position:absolute;inset:0;background:linear-gradient(${landscape ? '90deg,rgba(0,0,0,.78) 0%,rgba(0,0,0,.45) 55%,rgba(0,0,0,.05) 100%' : '180deg,rgba(0,0,0,.2) 0%,rgba(0,0,0,.1) 40%,rgba(0,0,0,.8) 100%'})"></div>`
      : '';
  const headingColor = style === 'light' ? (inkOn(light, dark) === '#ffffff' ? '#ffffff' : dark) : ink;

  return shell({
    width,
    height,
    assets,
    background,
    ink,
    body: `<div class="canvas">${backdrop}
  <div style="position:relative;display:flex;flex-direction:column;height:100%;padding:${u(landscape ? 64 : 80)};${landscape && style === 'photo' ? `width:${Math.round(width * 0.62)}px;` : ''}">
    <div>${logoChip(assets, u, landscape ? 56 : 64)}</div>
    <div class="text" data-fit=".45" style="justify-content:${style === 'photo' && !landscape ? 'flex-end' : 'center'};font-size:${u(base)};padding-top:${u(40)}"><div class="inner">
      <div style="width:${u(110)};height:${u(13)};border-radius:${u(7)};background:${style === 'light' ? primary : accent};margin-bottom:.8em;flex:none"></div>
      <h1 class="heading" data-trim style="font-size:${landscape ? 2.3 : 2}em;color:${headingColor}"><span>${escape(plainHeading(heading))}</span></h1>
      ${body ? `<p class="copy" data-optional style="font-size:.9em;margin-top:.7em;opacity:.9">${escape(body)}</p>` : ''}</div>
    </div>
    <div style="margin-top:${u(40)}">${footerLine(kit, u, ink)}</div>
  </div></div>`,
  });
}

/** A headline without the stars that mark its coloured words. Pure. */
export const plainHeading = (heading) => String(heading ?? '').replace(/\*([^*]+)\*/g, '$1');

/**
 * A headline split into plain and coloured parts, the way a designer sets one ("Pet Insurance: *4 Questions
 * Answered*"). Words between stars are coloured; without stars, what follows a colon or dash is, and
 * otherwise the last two or three words. Pure.
 */
export function headlineParts(heading) {
  const text = String(heading ?? '').replace(/\s+/g, ' ').trim();
  if (/\*[^*]+\*/.test(text)) {
    return text
      .split(/(\*[^*]+\*)/)
      .filter(Boolean)
      .map((part) => (/^\*[^*]+\*$/.test(part) ? { text: part.slice(1, -1), mark: true } : { text: part.replace(/\*/g, ''), mark: false }));
  }
  const clause = text.match(/^(.{6,}?[:—–])(\s*)(\S.{2,})$/);
  if (clause) return [{ text: clause[1] + clause[2], mark: false }, { text: clause[3], mark: true }];
  const words = text.split(' ');
  if (words.length < 4) return [{ text, mark: false }];
  const marked = words.length >= 8 ? 3 : 2;
  return [{ text: `${words.slice(0, -marked).join(' ')} `, mark: false }, { text: words.slice(-marked).join(' '), mark: true }];
}

/** The kit colour the coloured words take on a light background: the accent, else the primary, if it reads. Pure. */
export function markColor({ primary, accent, dark, light }) {
  if (contrast(light, accent) >= 3) return accent;
  if (contrast(light, primary) >= 3) return primary;
  return dark;
}

const PHONE_ICON = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>';
const WEB_ICON = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c2.6 2.7 3.9 5.9 3.9 9.5s-1.3 6.8-3.9 9.5c-2.6-2.7-3.9-5.9-3.9-9.5s1.3-6.8 3.9-9.5z"/></svg>';

/** The poster's footer strip: phone and website on the primary colour, as on a designed post. */
function posterFooter(kit, u, height) {
  const ink = inkOn(kit.colors.primary, kit.colors.dark);
  const items = [
    kit.phone ? `<span style="display:inline-flex;align-items:center;gap:.45em">${PHONE_ICON}${escape(kit.phone)}</span>` : '',
    kit.footer ? `<span style="display:inline-flex;align-items:center;gap:.45em">${WEB_ICON}${escape(kit.footer)}</span>` : '',
    kit.handle ? `<span>${escape(kit.handle)}</span>` : '',
  ].filter(Boolean);
  if (!items.length) return '';
  return `<div style="position:absolute;left:0;right:0;bottom:0;height:${height}px;background:${kit.colors.primary};color:${ink};display:flex;align-items:center;justify-content:space-evenly;gap:${u(24)};padding:0 ${u(40)};font-size:${u(30)};font-weight:600;white-space:nowrap;overflow:hidden">${items.join('')}</div>`;
}

const hasFooter = (kit) => Boolean(kit.phone || kit.footer || kit.handle);

/**
 * Where the poster's text and photo go, in pixels (`frame` and the text's `bottom`/`right` are offsets
 * from the canvas edges). One function, so the AI photo is made at the frame's own shape. Pure.
 */
export function posterLayout({ width, height }, { logo = false, footer = false, photo = true } = {}) {
  const px = (n) => Math.round((n * width) / 1080);
  const landscape = width > height;
  const pad = px(landscape ? 56 : 64);
  const footH = footer ? px(landscape ? 70 : 92) : 0;
  const logoH = logo ? px(landscape ? 56 : 66) + px(20) : 0;
  if (landscape) {
    const split = photo ? Math.round(width * 0.54) : width - pad;
    return {
      pad,
      footH,
      text: { left: pad, top: pad + logoH + px(12), width: split - pad - px(36), bottom: footH + px(36) },
      frame: photo ? { left: split, top: pad, right: pad + px(22), bottom: footH + px(36) + px(22) } : null,
    };
  }
  const share = height / width > 1.5 ? 0.24 : height / width > 1.1 ? 0.33 : 0.36;
  const textTop = pad + logoH + px(14);
  const textBottom = photo ? textTop + Math.round(height * share) : height - footH - pad;
  return {
    pad,
    footH,
    text: { left: pad, top: textTop, width: width - pad * 2, bottom: height - textBottom },
    frame: photo ? { left: pad, top: textBottom + px(26), right: pad + px(22), bottom: footH + px(44) + px(22) } : null,
  };
}

/** The poster photo frame's width and height for a kit and size, to make the photo at that shape. Pure. */
export function posterPhotoSize(kit, size) {
  const { frame } = posterLayout(size, { logo: Boolean(kit.logo), footer: hasFooter(kit), photo: true });
  return { width: size.width - frame.left - frame.right, height: size.height - frame.top - frame.bottom };
}

/**
 * The brand poster: a light background, the headline in two colours, the photo in a rounded frame with a
 * block of the accent colour behind it, an optional sticker, the logo, and a footer strip with the phone
 * and website: the look of a designed post, drawn from the kit. Works without a photo (the text takes
 * the room).
 */
export function posterHtml({ kit, heading, body, badge = '', size, assets }) {
  const { width, height } = size;
  const px = (n) => Math.round((n * width) / 1080);
  const u = (n) => `${px(n)}px`;
  const { primary, accent, dark, light } = kit.colors;
  const landscape = width > height;
  const photo = assets.photo;
  const { pad, footH, text, frame } = posterLayout(size, { logo: Boolean(assets.logo), footer: hasFooter(kit), photo: Boolean(photo) });
  const mark = markColor(kit.colors);
  const parts = headlineParts(heading);
  const headingHtml = parts.map((part) => `<span style="color:${part.mark ? mark : dark}">${escape(part.text)}</span>`).join('');
  const textBox = landscape
    ? `left:${text.left}px;top:${text.top}px;width:${text.width}px;bottom:${text.bottom}px;justify-content:center`
    : `left:${text.left}px;top:${text.top}px;width:${text.width}px;bottom:${text.bottom}px;justify-content:flex-start`;
  const radius = px(44);
  const photoHtml = frame
    ? `<div style="position:absolute;left:${frame.left + px(22)}px;top:${frame.top + px(22)}px;right:${frame.right - px(22)}px;bottom:${frame.bottom - px(22)}px;border-radius:${radius}px;background:${accent}"></div>
  <div style="position:absolute;left:${frame.left}px;top:${frame.top}px;right:${frame.right}px;bottom:${frame.bottom}px;border-radius:${radius}px;background:url(${photo}) center/cover no-repeat;box-shadow:0 ${u(18)} ${u(48)} rgba(0,0,0,.18)"></div>`
    : '';
  const sticker = badge
    ? `<div style="position:absolute;${frame ? `left:${frame.left + px(26)}px;bottom:${frame.bottom + px(26)}px` : `left:${pad}px;bottom:${footH + pad}px`};max-width:${Math.round(width * (landscape ? 0.36 : 0.62))}px;background:${primary};color:${inkOn(primary, dark)};font-family:'Heading',sans-serif;font-weight:800;font-size:${u(landscape ? 30 : 36)};line-height:1.15;padding:${u(16)} ${u(30)};border-radius:${u(22)};box-shadow:0 ${u(10)} ${u(28)} rgba(0,0,0,.22);transform:rotate(-2.5deg)">${escape(badge)}</div>`
    : '';
  const logo = assets.logo
    ? `<div style="position:absolute;${landscape ? `left:${pad}px` : `right:${pad}px`};top:${pad}px"><span class="chip" style="padding:${u(10)} ${u(22)};box-shadow:0 ${u(6)} ${u(20)} rgba(0,0,0,.08)"><img src="${assets.logo}" style="height:${u(landscape ? 56 : 66)}" alt=""></span></div>`
    : '';

  return shell({
    width,
    height,
    assets,
    background: light,
    ink: dark,
    body: `<div class="canvas">
  <div style="position:absolute;width:${u(560)};height:${u(560)};border-radius:50%;right:${u(-180)};top:${u(-200)};background:${accent};opacity:.14"></div>
  <div style="position:absolute;width:${u(420)};height:${u(420)};border-radius:50%;left:${u(-170)};bottom:${u(footH ? 40 : -120)};background:${primary};opacity:.08"></div>
  ${photoHtml}
  ${logo}
  <div class="text" data-fit=".5" style="position:absolute;${textBox};font-size:${u(landscape ? 44 : 46)}"><div class="inner">
    <h1 class="heading" data-trim style="font-size:2.25em;font-weight:800;line-height:1.04">${headingHtml}</h1>
    ${body ? `<p class="copy" data-optional style="font-size:.95em;margin-top:.6em;color:${dark};opacity:.78">${escape(body)}</p>` : ''}
  </div></div>
  ${sticker}
  ${posterFooter(kit, u, footH)}
</div>`,
  });
}
