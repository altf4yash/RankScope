import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../../../utils/errors.js';

/**
 * The Stop button: a video job runs inside `stopSignal.run(signal, …)`, and every program it starts (ffmpeg here,
 * HyperFrames in hyperframes.js) reads the signal from there and is killed when it fires, so no call needs it passed.
 */
export const stopSignal = new AsyncLocalStorage();

/** Thrown when a person stopped the video: the job ends as `stopped`, not `failed`. */
export class VideoStopped extends Error {
  constructor() {
    super('Stopped');
    this.name = 'VideoStopped';
  }
}

/**
 * Runs ffmpeg (the video engine's only external program). Linux: `apt install ffmpeg`. Windows: winget's
 * Gyan.FFmpeg, found in its package folder when a running server's PATH predates the install. `FFMPEG_PATH`
 * overrides both.
 */

let located = null;

function runs(command) {
  return new Promise((resolve) => {
    const child = spawn(command, ['-version'], { windowsHide: true });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

async function wingetFfmpeg() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
  const packages = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const entry of await readdir(packages)) {
      if (!entry.startsWith('Gyan.FFmpeg')) continue;
      for (const build of await readdir(path.join(packages, entry))) {
        const candidate = path.join(packages, entry, build, 'bin', 'ffmpeg.exe');
        if (await runs(candidate)) return candidate;
      }
    }
  } catch {
    // no winget packages folder
  }
  return null;
}

/** The ffmpeg to run, or null when there is none. Found once, then remembered. */
export async function findFfmpeg() {
  if (located) return located;
  for (const candidate of [process.env.FFMPEG_PATH, 'ffmpeg'].filter(Boolean)) {
    if (await runs(candidate)) return (located = candidate);
  }
  return (located = await wingetFfmpeg());
}

/** For tests. */
export const _forgetFfmpeg = () => {
  located = null;
};

/**
 * What ffmpeg reads in a media file: its length in seconds and whether it has sound, or null when there
 * is no ffmpeg or it cannot read the file. ffmpeg prints both when given an input and no output.
 */
export async function mediaSeconds(file) {
  const command = await findFfmpeg();
  if (!command) return null;
  const stderr = await new Promise((resolve) => {
    const child = spawn(command, ['-hide_banner', '-i', file], { windowsHide: true });
    let text = '';
    child.stderr.on('data', (chunk) => {
      text = (text + chunk).slice(-8000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.on('error', () => resolve(''));
    child.on('close', () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  // The picture's size from its video stream ("Video: h264 …, 1080x1920"), when it has one
  const size = stderr.match(/Stream #\S+.*Video:.*?\b(\d{2,5})x(\d{2,5})\b/);
  return {
    seconds: Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]),
    audio: /Stream #\S+.*Audio:/.test(stderr),
    ...(size ? { width: Number(size[1]), height: Number(size[2]) } : {}),
  };
}

/**
 * Runs ffmpeg with `args`. Rejects with the last lines it printed when it fails, or after `timeoutMs`.
 */
export async function ffmpeg(args, { timeoutMs = 10 * 60 * 1000 } = {}) {
  const command = await findFfmpeg();
  if (!command) throw new HttpError(503, 'Making videos needs ffmpeg on the server (Linux: apt install ffmpeg).');
  const signal = stopSignal.getStore();
  if (signal?.aborted) throw new VideoStopped();
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true });
    // A person pressed Stop: the encode in progress ends now, not when it finishes
    const stop = () => {
      child.kill('SIGKILL');
      reject(new VideoStopped());
    };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('close', () => signal?.removeEventListener('abort', stop));
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg took too long and was stopped.'));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed: ${stderr.trim().split('\n').slice(-3).join(' ') || `exit ${code}`}`));
    });
  });
}
