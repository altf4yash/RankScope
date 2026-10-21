import { inkOn } from '../media/kit.js';
import { headlineParts, markColor } from '../media/templates.js';
import { kineticFrames } from './plan.js';

/**
 * The "Motion" video style: one HyperFrames composition (HTML and a paused GSAP timeline) for a whole vertical
 * video, rendered frame by frame in Chrome (hyperframes.js). Scenes slide, wipe or fade in over the last one; the
 * headline rises in word by word with its marked words on an accent marker; captions pop in as they are said;
 * a progress bar runs along the top; the end card builds piece by piece. Pure: every time, file and word comes
 * in, nothing is measured or fetched here.
 *
 *   scenes  [{ start, duration, media: { kind: 'video', parts: [{ src, seconds, landscape }] } | { kind: 'image',
 *            src, motion } | { kind: 'backdrop' }, onScreen, chunks (captionChunks), voice: src | null }]
 *   end     { start, duration, cta }
 *
 * Found in the trial (2026-10-17): HyperFrames needs every <video> and <audio> as a direct child of the stage
 * with its own id and times (inside a timed scene a video shows the wrong frames; without an id it renders
 * frozen); a coloured word on dark footage does not read, so marked words sit on a marker; and a marker shown
 * before its words is an empty bar sliding in.
 */

export const TRANSITION = 0.45;
export const MOTION_END_SECONDS = 3;
const ENTRANCES = ['up', 'left', 'zoom', 'right'];

/**
 * The style a video is made in: Motion only for a vertical video when the kit chose it (a long landscape
 * YouTube video would take an hour or more to render frame by frame); Standard otherwise. Pure.
 */
export function videoStyleFor(kit, frame) {
  return kit?.videoStyle === 'motion' && frame.height > frame.width ? 'motion' : 'standard';
}

/**
 * A scene's footage, long enough to fill it: the clips in turn, each for as long as it runs, again from the start
 * when they run out (a video shorter than its slot would otherwise hold its last frame). `parts` are `{ src,
 * length, landscape }`; returns `{ src, seconds, landscape }` covering `duration`. Pure.
 */
export function fillParts(parts, duration) {
  const out = [];
  let left = duration;
  for (let i = 0; left > 0.05 && parts.length && i < 24; i += 1) {
    const part = parts[i % parts.length];
    const seconds = Math.min(Number(part.length) > 0.5 ? Number(part.length) : duration, left);
    out.push({ src: part.src, seconds, landscape: Boolean(part.landscape) });
    left -= seconds;
  }
  return out;
}

const escape = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const n = (value) => Number(Number(value).toFixed(3));

/** The headline, word by word; marked words in `color`, or over footage (`marker`) on an accent marker. */
function headlineHtml(text, color, { marker = false } = {}) {
  const words = (part) => part.text.split(/(\s+)/).map((word) => (word.trim() ? `<span class="hw">${escape(word)}</span>` : word)).join('');
  return headlineParts(text)
    .map((part) => {
      if (!part.mark) return words(part);
      const lead = part.text.match(/^\s*/)[0];
      return marker ? `${lead}<span class="marker">${words({ text: part.text.trim() })}</span>` : `<span style="color:${color}">${words(part)}</span>`;
    })
    .join('');
}

/** A scene's footage: top-level videos under its scene, sharing its class so a transition moves both. */
function footageHtml(scene, id, u, z, tail) {
  if (scene.media.kind !== 'video') return '';
  const parts = scene.media.parts;
  let at = scene.start;
  return parts
    .map((part, index) => {
      const length = index === parts.length - 1 ? scene.start + scene.duration + tail - at : part.seconds;
      const timing = `data-start="${n(at)}" data-duration="${n(length)}" data-media-start="0"`;
      at += length;
      if (!part.landscape) return `<video id="${id}-v${index}" class="clip cover ${id}-m" src="${escape(part.src)}" muted playsinline ${timing} style="z-index:${z}"></video>`;
      // A landscape clip framed over a blurred copy of itself: blown up to fill a 9:16 frame it is too soft
      return `<video id="${id}-b${index}" class="clip cover blur ${id}-m" src="${escape(part.src)}" muted playsinline ${timing} style="z-index:${z}"></video>
<video id="${id}-v${index}" class="clip framed ${id}-m" src="${escape(part.src)}" muted playsinline ${timing} style="z-index:${z};inset:auto;top:${u(560)};height:${u(608)};left:${u(40)};width:calc(100% - ${u(80)})"></video>`;
    })
    .join('\n');
}

/** A scene's still picture: a photo the camera moves over, or the brand backdrop. Nothing for footage. */
function stillHtml(scene, id) {
  if (scene.media.kind === 'image') return `<div class="photo" id="${id}-img" style="background-image:url('${escape(scene.media.src)}')"></div>`;
  if (scene.media.kind === 'backdrop') return `<div class="backdrop"></div><div class="orb" id="${id}-orb"></div>`;
  return '';
}

/** The whole composition, as the index.html of a HyperFrames project. */
export function motionHtml({ frame, kit, assets, scenes, end, gsapSrc = 'assets/gsap.min.js' }) {
  const vertical = frame.height > frame.width;
  const u = (value) => `${Math.round((value * frame.width) / (vertical ? 1080 : 1920))}px`;
  const px = (value) => Math.round((value * frame.width) / (vertical ? 1080 : 1920));
  const { primary, accent, dark, light } = kit.colors;
  const pillInk = inkOn(accent, dark);
  const footInk = inkOn(primary, dark);
  const total = n(end.start + end.duration);
  const timeline = [];
  const add = (line) => timeline.push(line);

  const sceneHtml = scenes
    .map((scene, index) => {
      const id = `s${index}`;
      // Every scene stays a moment past its end, under the next one moving in (the end card covers the last)
      const tail = TRANSITION;
      const length = scene.duration + tail;
      const z = 10 + index * 2;
      const moving = `'#${id}, .${id}-m'`;
      if (index > 0) {
        const how = ENTRANCES[(index - 1) % ENTRANCES.length];
        if (how === 'up') add(`tl.fromTo(${moving}, { y: ${frame.height} }, { y: 0, duration: ${TRANSITION}, ease: 'power3.inOut' }, ${n(scene.start)});`);
        if (how === 'left') add(`tl.fromTo(${moving}, { x: ${frame.width} }, { x: 0, duration: ${TRANSITION}, ease: 'power3.inOut' }, ${n(scene.start)});`);
        if (how === 'right') add(`tl.fromTo(${moving}, { x: ${-frame.width} }, { x: 0, duration: ${TRANSITION}, ease: 'power3.inOut' }, ${n(scene.start)});`);
        if (how === 'zoom') add(`tl.fromTo(${moving}, { opacity: 0 }, { opacity: 1, duration: ${TRANSITION}, ease: 'power2.out' }, ${n(scene.start)});`);
      }
      // The camera on a photo: a slow push in or pull out, or a pan
      if (scene.media.kind === 'image') {
        const shift = Math.round(frame.width * 0.04);
        const moves = {
          'zoom-in': ['{ scale: 1.02 }', '{ scale: 1.16'],
          'zoom-out': ['{ scale: 1.16 }', '{ scale: 1.02'],
          'pan-right': [`{ scale: 1.14, x: ${-shift} }`, `{ scale: 1.14, x: ${shift}`],
          'pan-left': [`{ scale: 1.14, x: ${shift} }`, `{ scale: 1.14, x: ${-shift}`],
        };
        const [from, to] = moves[scene.media.motion] ?? moves['zoom-in'];
        add(`tl.fromTo('#${id}-img', ${from}, ${to}, duration: ${n(length)}, ease: 'none' }, ${n(scene.start)});`);
      }
      if (scene.media.kind === 'backdrop') add(`tl.fromTo('#${id}-orb', { x: 0, y: 0 }, { x: ${-Math.round(frame.width * 0.08)}, y: ${Math.round(frame.height * 0.05)}, duration: ${n(length)}, ease: 'none' }, ${n(scene.start)});`);
      if (scene.onScreen) {
        const at = scene.start + (index ? TRANSITION * 0.6 : 0.15);
        add(`tl.from('#${id} .hw', { opacity: 0, y: ${px(50)}, duration: 0.5, ease: 'power3.out', stagger: 0.06 }, ${n(at)});`);
        // The marker arrives with its words, not before them as an empty bar
        if (headlineParts(scene.onScreen).some((part) => part.mark)) add(`tl.from('#${id} .marker', { opacity: 0, duration: 0.3 }, ${n(at + 0.2)});`);
      }
      const voice = scene.voice ? `<audio id="${id}-voice" src="${escape(scene.voice)}" data-start="${n(scene.start)}" data-duration="${n(scene.duration)}" data-volume="1"></audio>` : '';
      return `${footageHtml(scene, id, u, z, tail)}
<section id="${id}" class="clip scene${scene.media.kind === 'video' ? ' over' : ''}" data-start="${n(scene.start)}" data-duration="${n(length)}" style="z-index:${z + 1}">
${stillHtml(scene, id)}
<div class="shade"></div>
${scene.onScreen ? `<h1 class="headline" data-layout-allow-overlap>${headlineHtml(scene.onScreen, accent, { marker: true })}</h1>` : ''}
</section>${voice}`;
    })
    .join('\n');

  // Kinetic captions: each chunk once, its words popping in as they are said, the word being said on an accent pill
  const captionHtml = scenes
    .flatMap((scene, index) => {
      const frames = kineticFrames(scene.chunks ?? []);
      return (scene.chunks ?? []).map((chunk, c) => {
        const id = `c${index}-${c}`;
        const words = chunk.text.split(' ').filter(Boolean);
        const timed = frames.filter((item) => item.start >= chunk.start - 0.001 && item.end <= chunk.end + 0.001 && item.words.join(' ') === words.join(' '));
        words.forEach((_, w) => {
          const at = timed[w] ?? { start: chunk.start, end: chunk.end };
          add(`tl.from('#${id}-${w}', { opacity: 0, scale: 0.6, duration: 0.14, ease: 'back.out(2.5)' }, ${n(scene.start + at.start)});`);
          add(`tl.set('#${id}-${w} .pill', { opacity: 1 }, ${n(scene.start + at.start)});`);
          add(`tl.set('#${id}-${w} .pill', { opacity: 0 }, ${n(scene.start + at.end)});`);
        });
        return `<div id="${id}" class="clip caption" data-start="${n(scene.start + chunk.start)}" data-duration="${n(chunk.end - chunk.start)}" data-layout-allow-overlap>${words
          .map((word, w) => `<span class="cw" id="${id}-${w}"><span class="pill"></span><span class="t">${escape(word)}</span></span>`)
          .join(' ')}</div>`;
      });
    })
    .join('\n');

  // The end card: the call to action on the brand's light background, built piece by piece
  const mark = markColor(kit.colors);
  add(`tl.from('#end', { opacity: 0, duration: 0.35 }, ${n(end.start)});`);
  add(`tl.from('#end .block', { x: ${Math.round(frame.width * 0.6)}, duration: 0.6, ease: 'power3.out' }, ${n(end.start + 0.1)});`);
  add(`tl.from('#end .endlogo', { scale: 0.7, opacity: 0, duration: 0.5, ease: 'back.out(1.6)' }, ${n(end.start + 0.25)});`);
  add(`tl.from('#end .hw', { opacity: 0, y: ${px(40)}, duration: 0.45, ease: 'power3.out', stagger: 0.05 }, ${n(end.start + 0.45)});`);
  const footItems = [kit.phone, kit.footer].filter(Boolean).map(escape).join('<span class="dot">·</span>');
  if (footItems) add(`tl.from('#end .foot', { y: ${px(200)}, duration: 0.5, ease: 'power3.out' }, ${n(end.start + 0.6)});`);

  // Progress along the top, and the logo throughout
  add(`tl.fromTo('#progress', { scaleX: 0 }, { scaleX: 1, duration: ${n(end.start)}, ease: 'none' }, 0);`);
  if (assets.logo) add(`tl.from('#logo', { opacity: 0, y: ${-px(30)}, duration: 0.4, ease: 'power2.out' }, 0.1);`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${frame.width}, height=${frame.height}" />
<script src="${gsapSrc}"></script>
<style>
@font-face { font-family: 'Heading'; src: url(${assets.fonts.heading}) format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Body'; src: url(${assets.fonts.body}) format('woff2'); font-weight: 100 900; }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${frame.width}px; height: ${frame.height}px; overflow: hidden; background: ${dark}; }
#root { position: relative; width: 100%; height: 100%; font-family: 'Body', sans-serif; -webkit-font-smoothing: antialiased; }
.clip { position: absolute; inset: 0; }
.scene { overflow: hidden; background: ${dark}; }
.scene.over { background: transparent; }
.cover { width: 100%; height: 100%; object-fit: cover; }
.blur { filter: blur(${u(28)}) brightness(.7); transform: scale(1.15); }
.framed { position: absolute; object-fit: cover; border-radius: ${u(36)}; box-shadow: 0 ${u(24)} ${u(60)} rgba(0,0,0,.45); }
.photo { position: absolute; inset: 0; background-size: cover; background-position: center; }
.backdrop { position: absolute; inset: 0; background: linear-gradient(160deg, ${primary} 0%, ${dark} 78%); }
.orb { position: absolute; width: 75%; aspect-ratio: 1; border-radius: 50%; right: -22%; top: -12%; background: ${accent}; opacity: .14; }
.shade { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,.78) 0%, rgba(0,0,0,.5) 26%, rgba(0,0,0,0) 42%, rgba(0,0,0,0) 54%, rgba(0,0,0,.55) 74%, rgba(0,0,0,.7) 100%); }
.headline { position: absolute; left: ${u(64)}; right: ${u(64)}; top: ${u(230)}; font-family: 'Heading', sans-serif; font-weight: 800; font-size: ${u(84)}; line-height: 1.04; letter-spacing: -0.02em; color: #fff; text-wrap: balance; text-shadow: 0 ${u(4)} ${u(24)} rgba(0,0,0,.45); }
.hw { display: inline-block; }
.marker { background: ${accent}; color: ${pillInk}; padding: 0 ${u(16)}; border-radius: ${u(14)}; text-shadow: none; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.caption { inset: auto ${u(60)} auto ${u(60)}; top: 63%; text-align: center; font-family: 'Heading', sans-serif; font-weight: 800; font-size: ${u(76)}; line-height: 1.3; color: #fff; z-index: 80; }
.cw { position: relative; display: inline-block; padding: 0 ${u(12)}; }
.cw .t { position: relative; -webkit-text-stroke: ${u(12)} rgba(0,0,0,.9); paint-order: stroke fill; }
.cw .pill { position: absolute; inset: ${u(4)} 0; border-radius: ${u(14)}; background: ${accent}; opacity: 0; box-shadow: 0 ${u(6)} ${u(18)} rgba(0,0,0,.35); }
#logo { position: absolute; left: ${u(56)}; top: ${u(72)}; right: auto; bottom: auto; padding: ${u(10)} ${u(22)}; background: #fff; border-radius: 999px; box-shadow: 0 6px 24px rgba(0,0,0,.18); z-index: 90; }
#logo img { display: block; height: ${u(56)}; }
#progress { position: absolute; left: 0; top: 0; width: 100%; height: ${u(10)}; background: ${accent}; transform-origin: left center; z-index: 95; }
#end { background: ${light}; z-index: 100; overflow: hidden; }
#end .block { position: absolute; left: ${u(120)}; right: ${u(-40)}; top: ${u(380)}; height: ${u(760)}; border-radius: ${u(56)}; background: ${primary}; }
#end .endlogo { position: absolute; left: ${u(64)}; right: ${u(64)}; top: ${u(470)}; height: ${u(560)}; border-radius: ${u(44)}; background: #fff; display: flex; align-items: center; justify-content: center; box-shadow: 0 ${u(24)} ${u(60)} rgba(0,0,0,.18); }
#end .endlogo img { max-width: 70%; max-height: 50%; }
#end h2 { position: absolute; left: ${u(64)}; right: ${u(64)}; top: ${u(1200)}; font-family: 'Heading', sans-serif; font-weight: 800; font-size: ${u(88)}; line-height: 1.04; letter-spacing: -0.02em; color: ${dark}; text-wrap: balance; }
#end .foot { position: absolute; left: 0; right: 0; bottom: 0; height: ${u(190)}; display: flex; align-items: center; justify-content: center; gap: ${u(20)}; background: ${primary}; color: ${footInk}; font-weight: 700; font-size: ${u(40)}; }
#end .dot { opacity: .6; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${frame.width}" data-height="${frame.height}">
${sceneHtml}
${captionHtml}
<section id="end" class="clip" data-start="${n(end.start)}" data-duration="${n(end.duration)}" data-layout-allow-overlap>
<div class="block"></div>
<div class="endlogo">${assets.logo ? `<img src="${assets.logo}" alt="">` : ''}</div>
<h2>${headlineHtml(end.cta, mark)}</h2>
${footItems ? `<div class="foot">${footItems}</div>` : ''}
</section>
<div id="progress" class="clip" data-start="0" data-duration="${n(end.start)}"></div>
${assets.logo ? `<div id="logo" class="clip" data-start="0" data-duration="${n(end.start)}"><img src="${assets.logo}" alt=""></div>` : ''}
</div>
<script>
const tl = gsap.timeline({ paused: true });
${timeline.join('\n')}
window.__timelines = window.__timelines || {};
window.__timelines['main'] = tl;
tl.seek(0);
</script>
</body>
</html>`;
}
