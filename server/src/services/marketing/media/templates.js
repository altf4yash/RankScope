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
    let size = parseFloat(style.fontSize);
    const min = size * 0.4;
    while ((inner.offsetHeight > room + 1 || inner.scrollWidth > inner.clientWidth + 1) && size > min) {
      size *= 0.95;
      el.style.fontSize = size + 'px';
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
export function cardHtml({ kit, template = 'bold', heading, body, size, assets }) {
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
    <div class="text" data-fit style="justify-content:${style === 'photo' && !landscape ? 'flex-end' : 'center'};font-size:${u(base)};padding-top:${u(40)}"><div class="inner">
      <div style="width:${u(110)};height:${u(13)};border-radius:${u(7)};background:${style === 'light' ? primary : accent};margin-bottom:.8em;flex:none"></div>
      <h1 class="heading" style="font-size:${landscape ? 2.3 : 2}em;color:${headingColor}">${escape(heading)}</h1>
      ${body ? `<p class="copy" style="font-size:.9em;margin-top:.7em;opacity:.9">${escape(body)}</p>` : ''}</div>
    </div>
    <div style="margin-top:${u(40)}">${footerLine(kit, u, ink)}</div>
  </div></div>`,
  });
}
