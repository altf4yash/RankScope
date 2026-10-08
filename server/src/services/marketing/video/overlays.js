import { inkOn } from '../media/kit.js';

/**
 * What a video draws over its footage, as transparent HTML pages the renderer turns into PNGs. Pure.
 * Fonts and the logo arrive as data URIs (`assets`), as for the image templates.
 *
 *   scene overlay  the logo chip, and the scene's on-screen line (a Reel's headline, a chapter's title)
 *   caption        the words being said, one short chunk at a time
 *   backdrop       a scene's background when no stock footage was found (opaque)
 */

const escape = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function page({ frame, assets, body, opaque = null }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Heading'; src: url(${assets.fonts.heading}) format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Body'; src: url(${assets.fonts.body}) format('woff2'); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${frame.width}px; height: ${frame.height}px; overflow: hidden; background: ${opaque ?? 'transparent'}; }
body { position: relative; font-family: 'Body', sans-serif; -webkit-font-smoothing: antialiased; }
.chip { position: absolute; display: inline-flex; align-items: center; background: #fff; border-radius: 999px; box-shadow: 0 6px 24px rgba(0,0,0,.18); }
.chip img { display: block; }
.heading { font-family: 'Heading', sans-serif; font-weight: 700; letter-spacing: -0.01em; line-height: 1.12; text-wrap: balance; }
</style></head><body>${body}
<script>document.fonts.ready.then(() => { document.body.dataset.ready = '1'; });</script></body></html>`;
}

/** The logo and the scene's on-screen line, shown for the whole scene. */
export function sceneOverlayHtml({ kit, frame, assets, onScreen, kind }) {
  const vertical = frame.height > frame.width;
  const u = (n) => `${Math.round((n * frame.width) / (vertical ? 1080 : 1920))}px`;
  const logo = assets.logo ? `<span class="chip" style="left:${u(vertical ? 56 : 64)};top:${u(vertical ? 72 : 56)};padding:${u(10)} ${u(22)}"><img src="${assets.logo}" style="height:${u(vertical ? 64 : 58)}"></span>` : '';
  if (!onScreen) return page({ frame, assets, body: logo });
  const { primary, accent, dark } = kit.colors;
  const ink = inkOn(primary, dark);
  if (vertical) {
    return page({
      frame,
      assets,
      body: `${logo}
<div style="position:absolute;left:${u(64)};right:${u(64)};top:${u(300)};display:flex;justify-content:center">
  <div class="heading" style="background:${primary};color:${ink};font-size:${u(66)};padding:${u(22)} ${u(34)};border-radius:${u(26)};text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.25);border-bottom:${u(10)} solid ${accent}">${escape(onScreen)}</div>
</div>`,
    });
  }
  // Landscape: a title scene centres the title; a chapter shows its heading under the logo
  if (kind === 'title') {
    return page({
      frame,
      assets,
      body: `${logo}
<div style="position:absolute;left:${u(160)};right:${u(160)};top:38%;display:flex;justify-content:center">
  <div class="heading" style="background:rgba(13,20,33,.72);color:#fff;font-size:${u(78)};padding:${u(26)} ${u(44)};border-radius:${u(24)};text-align:center;border-bottom:${u(10)} solid ${accent}">${escape(onScreen)}</div>
</div>`,
    });
  }
  return page({
    frame,
    assets,
    body: `${logo}
<div class="heading" style="position:absolute;left:${u(64)};top:${u(160)};max-width:${u(1100)};background:${primary};color:${ink};font-size:${u(46)};padding:${u(14)} ${u(28)};border-radius:${u(14)};border-left:${u(12)} solid ${accent}">${escape(onScreen)}</div>`,
  });
}

/** One caption chunk: white words on a dark box, low in the frame (clear of the platforms' buttons). */
export function captionHtml({ frame, assets, text }) {
  const vertical = frame.height > frame.width;
  const u = (n) => `${Math.round((n * frame.width) / (vertical ? 1080 : 1920))}px`;
  return page({
    frame,
    assets,
    body: `<div style="position:absolute;left:${u(70)};right:${u(70)};${vertical ? 'top:66%' : `bottom:${u(90)}`};display:flex;justify-content:center">
  <div class="heading" style="background:rgba(0,0,0,.66);color:#fff;font-size:${u(vertical ? 64 : 50)};padding:${u(14)} ${u(28)};border-radius:${u(18)};text-align:center">${escape(text)}</div>
</div>`,
  });
}

/**
 * One kinetic caption frame: the chunk's words in bold white with a dark outline (readable on any footage,
 * no box), the word being said on the brand's accent colour and a touch larger.
 */
export function kineticCaptionHtml({ kit, frame, assets, words, active }) {
  const vertical = frame.height > frame.width;
  const u = (n) => `${Math.round((n * frame.width) / (vertical ? 1080 : 1920))}px`;
  const { accent, dark } = kit.colors;
  const pillInk = inkOn(accent, dark);
  const spans = words
    .map((word, index) =>
      index === active
        ? `<span style="display:inline-block;background:${accent};color:${pillInk};-webkit-text-stroke:0;padding:0 ${u(14)};border-radius:${u(14)};transform:scale(1.08);box-shadow:0 ${u(6)} ${u(18)} rgba(0,0,0,.35)">${escape(word)}</span>`
        : `<span>${escape(word)}</span>`,
    )
    .join(' ');
  return page({
    frame,
    assets,
    body: `<div style="position:absolute;left:${u(60)};right:${u(60)};${vertical ? 'top:63%' : `bottom:${u(90)}`};display:flex;justify-content:center">
  <div class="heading" style="color:#fff;font-weight:800;font-size:${u(vertical ? 78 : 56)};line-height:1.25;text-align:center;-webkit-text-stroke:${u(12)} rgba(0,0,0,.9);paint-order:stroke fill;text-shadow:0 ${u(6)} ${u(18)} rgba(0,0,0,.6);word-spacing:${u(22)}">${spans}</div>
</div>`,
  });
}

/** A scene's background when no footage was found: the brand's colours, opaque. */
export function backdropHtml({ kit, frame, assets }) {
  const { primary, dark, accent } = kit.colors;
  return page({
    frame,
    assets,
    opaque: dark,
    body: `<div style="position:absolute;inset:0;background:linear-gradient(160deg, ${primary} 0%, ${dark} 78%)"></div>
<div style="position:absolute;width:70%;aspect-ratio:1;border-radius:50%;right:-25%;top:-15%;background:${accent};opacity:.12"></div>
<div style="position:absolute;width:55%;aspect-ratio:1;border-radius:50%;left:-20%;bottom:-12%;background:#fff;opacity:.06"></div>`,
  });
}
