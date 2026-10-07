/**
 * The ffmpeg commands that build a video, as argument lists. Pure, so they are tested without running
 * ffmpeg; `index.js` runs them.
 *
 *   background  one scene's moving picture: stock clips (each looped or cut to its share of the scene)
 *               or a still backdrop, framed for the video, at 30 fps, no sound
 *   scene       the background with its overlays (always on) and captions (each while it is said), and
 *               its narration (or silence), encoded identically for every scene
 *   join        the scenes back to back without re-encoding (they share every encoding setting)
 */

export const FPS = 30;
const VIDEO_OUT = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(FPS)];
const AUDIO_OUT = ['-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2'];

const seconds = (value) => Math.max(0.5, Number(value) || 0).toFixed(3);

/**
 * How a source fills the frame. A source close to the frame's shape is cropped to fill it; a landscape
 * clip in a vertical video is shown whole in the middle over a blurred, darkened copy of itself (a
 * cropped 16:9 clip blown up to 9:16 is too soft to use). Pure.
 */
export function frameFilter(input, source, frame, label) {
  const { width: W, height: H } = frame;
  const sourceRatio = source.width && source.height ? source.width / source.height : W / H;
  const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
  if (Math.abs(sourceRatio - W / H) < 0.25) return `[${input}:v]${cover},fps=${FPS}[${label}]`;
  return [
    `[${input}:v]split=2[${label}a][${label}b]`,
    `[${label}a]${cover},gblur=sigma=40,eq=brightness=-0.12[${label}bg]`,
    `[${label}b]scale=${W}:-2:force_original_aspect_ratio=decrease,setsar=1[${label}fg]`,
    `[${label}bg][${label}fg]overlay=(W-w)/2:(H-h)/2,fps=${FPS}[${label}]`,
  ].join(';');
}

/**
 * A scene's background: `clips` are `{ file, width, height, seconds }` (each plays for `seconds`, looped
 * if shorter) or one `{ file, still: true }` image. Writes `out` (video only).
 */
export function backgroundArgs({ clips, frame, out }) {
  const inputs = clips.flatMap((clip) => (clip.still ? ['-loop', '1', '-t', seconds(clip.seconds), '-i', clip.file] : ['-stream_loop', '-1', '-t', seconds(clip.seconds), '-i', clip.file]));
  const framed = clips.map((clip, index) => frameFilter(index, clip.still ? frame : clip, frame, `f${index}`));
  const joined = clips.length > 1 ? `${clips.map((_, index) => `[f${index}]`).join('')}concat=n=${clips.length}:v=1:a=0,format=yuv420p[v]` : '[f0]format=yuv420p[v]';
  return [...inputs, '-filter_complex', [...framed, joined].join(';'), '-map', '[v]', '-an', ...VIDEO_OUT, out];
}

/**
 * One finished scene: `background` (from backgroundArgs), `audio` (a WAV, or null for silence), the
 * `overlays` shown throughout and the `captions` `{ file, start, end }` shown while said.
 */
export function sceneArgs({ background, audio, overlays = [], captions = [], duration, out }) {
  const length = seconds(duration);
  const images = [...overlays.map((file) => ({ file, always: true })), ...captions.map((caption) => ({ ...caption, always: false }))];
  const inputs = [
    '-i',
    background,
    ...(audio ? ['-i', audio] : ['-f', 'lavfi', '-t', length, '-i', 'anullsrc=r=48000:cl=stereo']),
    ...images.flatMap((image) => ['-loop', '1', '-t', length, '-i', image.file]),
  ];
  const steps = [];
  let last = '0:v';
  images.forEach((image, index) => {
    const label = `v${index + 1}`;
    const when = image.always ? '' : `:enable='between(t,${Number(image.start).toFixed(2)},${Number(image.end).toFixed(2)})'`;
    steps.push(`[${last}][${index + 2}:v]overlay=0:0${when}[${label}]`);
    last = label;
  });
  // The voice runs to its end, then silence fills the scene's last fraction of a second
  steps.push(`[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`);
  const video = images.length ? `[${last}]` : '0:v';
  return [...inputs, '-filter_complex', steps.join(';'), '-map', video, '-map', '[a]', '-t', length, ...VIDEO_OUT, ...AUDIO_OUT, out];
}

/**
 * The finished video with background music under it: quiet under a voice, fuller without one, fading
 * out over the last second and a half. The picture is copied, not re-encoded.
 */
export function musicArgs({ video, music, duration, voiced, out }) {
  const length = seconds(duration);
  const fadeAt = Math.max(0, Number(duration) - 1.5).toFixed(2);
  const level = voiced ? 0.12 : 0.45;
  const graph = `[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=${level},afade=t=in:d=0.6,afade=t=out:st=${fadeAt}:d=1.5[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`;
  return ['-i', video, '-stream_loop', '-1', '-i', music, '-filter_complex', graph, '-map', '0:v', '-map', '[a]', '-t', length, '-c:v', 'copy', ...AUDIO_OUT, '-movflags', '+faststart', out];
}

/** The concat list for `joinArgs`: one `file '…'` line per scene (forward slashes; quotes escaped). Pure. */
export const concatList = (files) => files.map((file) => `file '${String(file).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');

/** The scenes joined into the finished video, ready to stream (`faststart`). */
export function joinArgs({ list, out }) {
  return ['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out];
}
