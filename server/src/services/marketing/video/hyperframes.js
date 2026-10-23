import { spawn } from 'node:child_process';
import { copyFile, link, mkdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { HttpError } from '../../../utils/errors.js';
import { findFfmpeg, stopSignal, VideoStopped } from './ffmpeg.js';

/**
 * Renders a Motion composition (motion.js) to MP4 with HyperFrames (Apache 2.0, pinned in package.json: it is
 * pre-1.0 and changes often). It runs as a child process like ffmpeg, in a project folder under the job's work
 * folder, with our own ffmpeg and the crawler's Chrome, and with HeyGen's usage reporting and update checks off.
 * Progress comes from its `@hf-progress {json}` lines. A render takes several times the video's length (13
 * minutes for 75 seconds on the dev laptop, 2026-10-17), so the video job reports it as it goes.
 */

const require = createRequire(import.meta.url);
const RENDER_TIMEOUT_MS = 45 * 60 * 1000;

/** The HyperFrames command line, or null when the package is not installed. */
export function hyperframesBin() {
  try {
    return path.join(path.dirname(require.resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
  } catch {
    return null;
  }
}

/**
 * The environment a render runs in: no telemetry, no update check, our ffmpeg/ffprobe and Chrome. HyperFrames
 * also looks for ffmpeg on PATH whatever HYPERFRAMES_FFMPEG_PATH says (found 2026-10-21: winget's ffmpeg is not on
 * PATH and the render refused to start), so a found ffmpeg's folder goes first on PATH (`Path` on Windows). Pure.
 */
export function hyperframesEnv(base, { ffmpeg, chrome }) {
  // Only real paths are handed over: HyperFrames checks a configured path is a file, so a bare "ffmpeg" (found on
  // PATH) given as HYPERFRAMES_FFMPEG_PATH made it refuse to start (found 2026-10-21); left unset, it searches PATH
  const absolute = path.isAbsolute(String(ffmpeg ?? ''));
  const ffprobe = absolute ? path.join(path.dirname(ffmpeg), path.basename(ffmpeg).replace(/ffmpeg/i, 'ffprobe')) : null;
  const pathKey = Object.keys(base).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const searchPath = absolute ? [path.dirname(ffmpeg), base[pathKey]].filter(Boolean).join(path.delimiter) : base[pathKey];
  return {
    ...base,
    ...(searchPath ? { [pathKey]: searchPath } : {}),
    HYPERFRAMES_NO_TELEMETRY: '1',
    DO_NOT_TRACK: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_SKIP_SKILLS: '1',
    ...(absolute ? { HYPERFRAMES_FFMPEG_PATH: ffmpeg, HYPERFRAMES_FFPROBE_PATH: ffprobe } : {}),
    ...(chrome ? { HYPERFRAMES_BROWSER_PATH: chrome } : {}),
  };
}

/** The percentage in a `@hf-progress {...}` line, or null for any other line. Pure. */
export function progressOf(line) {
  const match = /^@hf-progress (\{.*\})\s*$/.exec(String(line ?? '').trim());
  if (!match) return null;
  try {
    const pct = Number(JSON.parse(match[1]).pct);
    return Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null;
  } catch {
    return null;
  }
}

/** Puts a file into the project (a hard link when it can be: the work folder is on the same disk). */
export async function placeFile(from, dir, name) {
  const to = path.join(dir, 'assets', name);
  await link(from, to).catch(() => copyFile(from, to));
  return `assets/${name}`;
}

/** Makes the project folder: index.html, its two small JSON files, and GSAP served from the folder itself. */
export async function writeProject(dir, html) {
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await copyFile(require.resolve('gsap/dist/gsap.min.js'), path.join(dir, 'assets', 'gsap.min.js'));
  await writeFile(path.join(dir, 'index.html'), html);
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify({ id: 'motion', name: 'motion' }));
  await writeFile(path.join(dir, 'hyperframes.json'), JSON.stringify({ paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' }, media: { autoProxy: true } }));
}

/**
 * Renders the project in `dir` to `out` (MP4 at CRF 21, the ffmpeg engine's quality, so files stay a
 * similar size). `onProgress(pct)` as frames are drawn. Rejects with the last lines HyperFrames printed.
 */
export async function renderMotion(dir, out, { onProgress = () => {}, timeoutMs = RENDER_TIMEOUT_MS } = {}) {
  const bin = hyperframesBin();
  if (!bin) throw new HttpError(500, 'HyperFrames is not installed on the server (npm install in server/).');
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) throw new HttpError(500, 'ffmpeg is not installed on the server.');
  let chrome = null;
  try {
    chrome = puppeteer.executablePath();
  } catch {
    // HyperFrames finds a browser itself
  }
  const env = hyperframesEnv(process.env, { ffmpeg, chrome });
  const signal = stopSignal.getStore();
  if (signal?.aborted) throw new VideoStopped();
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, 'render', '--crf', '21', '--output', out], { cwd: dir, env, windowsHide: true });
    const stop = () => {
      child.kill('SIGKILL');
      reject(new VideoStopped());
    };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('close', () => signal?.removeEventListener('abort', stop));
    let tail = '';
    let partial = '';
    const read = (chunk) => {
      const text = partial + chunk.toString();
      const lines = text.split(/\r?\n/);
      partial = lines.pop() ?? '';
      for (const line of lines) {
        const pct = progressOf(line);
        if (pct != null) onProgress(pct);
        else if (line.trim()) tail = `${tail}\n${line}`.slice(-1500);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`HyperFrames stopped (${code ?? 'killed'}): ${tail.trim().split('\n').slice(-4).join(' | ')}`));
    });
  });
  const made = await stat(out).catch(() => null);
  if (!made?.size) throw new Error('HyperFrames made no video file.');
  return out;
}
