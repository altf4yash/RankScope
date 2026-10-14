/**
 * Captures the help center's screenshots and walkthrough videos (client/public/guide) from a running app.
 *
 *   npm run guide:capture -w client -- [base] [what]
 *     base  the app's address (default http://localhost:5055)
 *     what  all | shots | videos | one screenshot or video name (default all)
 *
 * The app must be reachable without a sign-in screen: run a second server in basic identity mode, e.g.
 *   PORT=5055 GSC_SYNC=off IDENTITY_MODE=basic IDENTITY_DEV_USER=Docs node src/index.js   (from server/, after npm run build)
 * It reads only: the videos type into forms and open dialogs, but never press Start crawl, Approve, Run or send.
 * Needs ffmpeg on the PATH (or FFMPEG_PATH). Rebuild the client afterwards so client/dist has the new files.
 */
const puppeteer = require('puppeteer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = (process.argv[2] || 'http://localhost:5055').replace(/\/$/, '');
const ONLY = process.argv[3] || 'all';
const OUT = path.resolve(__dirname, '../public/guide');
const RAW = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-'));
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The voiceover, if `npm run guide:voice -w server` has said the captions (client/scripts/voice). Without it
// the videos are silent and keep their captions.
const VOICE_DIR = path.join(__dirname, 'voice');
const VOICE = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(VOICE_DIR, 'index.json'), 'utf8'));
  } catch {
    return null;
  }
})();
/** A caption's spoken line: `{ file, seconds }`, keyed like server/scripts/guide-voice.js. */
function spoken(text) {
  if (!VOICE?._voice || process.env.GUIDE_VOICE === 'off') return null;
  const key = require('crypto').createHash('sha1').update(`${VOICE._voice}\n${text}`).digest('hex').slice(0, 16);
  const file = path.join(VOICE_DIR, `${key}.wav`);
  return VOICE[key] && fs.existsSync(file) ? { file, seconds: VOICE[key].seconds } : null;
}

/** The video being recorded: when it started, and when each spoken caption began. */
let take = null;

// Artefacts of a capture server hidden from the pictures: the basic-mode user chip
const CLEAN_CSS = '[title^="Approvals and changes are recorded"], [title^="No username from the proxy"] { display: none !important; }';

// For videos: a visible cursor, click ripples, a caption bar, and a 1px animation, because the recorder only
// writes a frame when the screen changes and would otherwise drop the last still scene
const OVERLAY = `(() => {
  const install = () => {
    if (document.getElementById('__cur')) return;
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(CLEAN_CSS)} + \`
      #__cur { position: fixed; z-index: 2147483647; width: 22px; height: 22px; pointer-events: none; left: -50px; top: -50px; transition: transform .08s; }
      #__cur svg { filter: drop-shadow(0 1px 2px rgba(0,0,0,.35)); }
      .__rip { position: fixed; z-index: 2147483646; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%; background: rgba(79,70,229,.35); pointer-events: none; animation: __rip .5s ease-out forwards; }
      @keyframes __rip { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.6); opacity: 0 } }
      #__cap { position: fixed; z-index: 2147483645; left: 50%; bottom: 28px; transform: translateX(-50%); max-width: 900px; padding: 10px 18px; border-radius: 10px; background: rgba(17,17,30,.86); color: #fff; font: 600 17px/1.35 Inter, system-ui, sans-serif; text-align: center; pointer-events: none; opacity: 0; transition: opacity .25s; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
      #__cap.on { opacity: 1 }
      #__tick { position: fixed; left: 0; top: 0; width: 1px; height: 1px; background: #fff; pointer-events: none; z-index: 2147483647; animation: __tick 1s steps(10) infinite; }
      @keyframes __tick { from { opacity: .01 } to { opacity: .02 } }\`;
    document.head.appendChild(style);
    const cursor = document.createElement('div');
    cursor.id = '__cur';
    cursor.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 9.5-7 1.6-3.6 6.9z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const caption = document.createElement('div');
    caption.id = '__cap';
    const tick = document.createElement('div');
    tick.id = '__tick';
    document.body.append(cursor, caption, tick);
    document.addEventListener('mousemove', (e) => { cursor.style.left = e.clientX - 3 + 'px'; cursor.style.top = e.clientY - 2 + 'px'; }, true);
    document.addEventListener('mousedown', (e) => { const r = document.createElement('div'); r.className = '__rip'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 600); cursor.style.transform = 'scale(.85)'; }, true);
    document.addEventListener('mouseup', () => { cursor.style.transform = ''; }, true);
  };
  if (document.body) install(); else document.addEventListener('DOMContentLoaded', install);
})();`;

const CLEAN_ONLY = `(() => { const go = () => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(CLEAN_CSS)}; document.head.appendChild(s); }; if (document.head) go(); else document.addEventListener('DOMContentLoaded', go); })();`;

/** A capture server runs with GSC_SYNC=off, and Settings warns about it on every task: the real app does not. */
async function tidy(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('p, div, span')) {
      if (el.children.length <= 2 && /GSC_SYNC=off/.test(el.textContent) && el.textContent.length < 120) el.remove();
    }
  });
}

async function go(page, route, wait = 1500) {
  await page.goto(BASE + route, { waitUntil: 'networkidle0', timeout: 90000 });
  await sleep(wait);
  await tidy(page);
}

/** The innermost visible element containing `text` (a string or RegExp), optionally inside `scope` and of `tag`. */
async function byText(page, text, { scope = 'body', tag = '*' } = {}) {
  const pattern = text instanceof RegExp ? { source: text.source, flags: text.flags } : null;
  const handle = await page.evaluateHandle(
    (text, pattern, scope, tag) => {
      const matches = (value) => (pattern ? new RegExp(pattern.source, pattern.flags).test(value) : value.includes(text));
      const root = document.querySelector(scope) || document.body;
      const all = [...root.querySelectorAll(tag)].filter((el) => el.offsetParent !== null && matches(el.textContent.trim()));
      return all.find((el) => ![...el.children].some((child) => matches(child.textContent.trim()))) || all[all.length - 1] || null;
    },
    typeof text === 'string' ? text : null,
    pattern,
    scope,
    tag,
  );
  const el = handle.asElement();
  if (!el) throw new Error(`not found: ${text}`);
  return el;
}

async function moveTo(page, el) {
  await el.evaluate((node) => node.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
  const box = await el.boundingBox();
  await page.mouse.move(box.x + Math.min(box.width / 2, 60), box.y + box.height / 2, { steps: 22 });
  await sleep(250);
}

async function click(page, target, options = {}) {
  const el = typeof target === 'string' || target instanceof RegExp ? await byText(page, target, options) : target;
  await moveTo(page, el);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
  await sleep(options.after ?? 1300);
  await tidy(page);
}

/**
 * Shows a caption for `ms`. With a voiceover, a caption first waits for the previous line to finish, and
 * stays at least as long as its own line takes to say (a caption with `ms` 0 lets the next step run while
 * it is spoken).
 */
async function caption(page, text, ms = 2600) {
  const line = take && text ? spoken(text) : null;
  if (line && take.speechEndsAt > Date.now()) await sleep(take.speechEndsAt - Date.now() + 150);
  if (line) {
    take.cues.push({ file: line.file, at: Date.now() - take.start });
    take.speechEndsAt = Date.now() + line.seconds * 1000;
    if (ms) ms = Math.max(ms, line.seconds * 1000 + 450);
  }
  await page.evaluate((text) => {
    const bar = document.getElementById('__cap');
    if (!bar) return;
    bar.textContent = text;
    bar.classList.toggle('on', Boolean(text));
  }, text);
  if (ms) await sleep(ms);
}

async function scrollBy(page, dy, steps = 12) {
  for (let i = 0; i < steps; i++) {
    await page.evaluate((d) => window.scrollBy({ top: d }), dy / steps);
    await sleep(40);
  }
  await sleep(500);
}

// --------------------------------------------------------------------------------------------------
// What to show: the first site, and its latest finished crawl

async function discover() {
  const sites = await (await fetch(`${BASE}/api/sites`)).json();
  const site = (sites.sites ?? sites)[0];
  if (!site) throw new Error('No site in this app: add one before capturing the guide.');
  const jobs = await (await fetch(`${BASE}/api/crawl/jobs`)).json();
  const list = Array.isArray(jobs) ? jobs : jobs.jobs ?? [];
  const job = list.find((row) => row.siteId === site.id && row.status === 'completed') ?? list.find((row) => row.status === 'completed');
  return { siteId: site.id, jobId: job?.jobId ?? job?.id ?? null };
}

// --------------------------------------------------------------------------------------------------
// Screenshots

async function shots(browser, { siteId, jobId }) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluateOnNewDocument(CLEAN_ONLY);
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message));

  const screens = [
    ['dashboard', '/'], ['report', '/report'], ['site-detail', `/sites/${siteId}`], ['search', '/search'],
    ['visibility', '/visibility'], ['competitors', '/competitors'], ['offpage', '/offpage'],
    ['crawl-detail', jobId && `/crawls/${jobId}`], ['seo', '/seo'], ['aeo-geo', '/aeo-geo'], ['ai-insights', '/ai'],
    ['pipeline', '/pipeline'], ['brand', '/marketing/brand'], ['plan', '/marketing/plan'], ['content', '/marketing/content'],
    ['publishing', '/marketing/publishing'], ['performance', '/marketing/performance'], ['tools', '/marketing/tools'],
    ['leads', '/marketing/leads'], ['links', '/marketing/links'], ['settings', '/settings'],
  ];
  const save = (name) => page.screenshot({ path: path.join(OUT, `${name}.webp`), type: 'webp', quality: 82 }).then(() => console.log('shot', name));
  for (const [name, route] of screens) {
    if (!route || !['all', 'shots', name].includes(ONLY)) continue;
    await go(page, route);
    await save(name);
  }
  if (jobId && ['all', 'shots', 'page-detail'].includes(ONLY)) {
    await go(page, `/crawls/${jobId}`);
    const href = await page.evaluate(() => [...document.querySelectorAll('a[href*="/pages/"]')].map((a) => a.getAttribute('href'))[1]);
    if (href) {
      await go(page, href);
      await save('page-detail');
    }
  }
  await page.close();
}

// --------------------------------------------------------------------------------------------------
// Videos. Each is a short scripted walk with captions; nothing is pressed that changes data.

const VIDEOS = {
  async tour(page) {
    await go(page, '/');
    await page.mouse.move(720, 450);
    await caption(page, 'The Dashboard: every site at a glance', 3000);
    await click(page, 'Agent report', { scope: 'aside' });
    await caption(page, 'Agent report: what the agents did this week, and what needs you', 3000);
    await click(page, 'Search performance', { scope: 'aside' });
    await caption(page, 'Search performance: your real Google clicks and rankings', 3000);
    await click(page, 'AI visibility', { scope: 'aside' });
    await caption(page, 'AI visibility: are AI assistants citing you, or someone else?', 3000);
    await click(page, 'Competitors', { scope: 'aside' });
    await caption(page, 'Competitors: the gaps worth closing, ranked by evidence', 3000);
    await click(page, 'SEO', { scope: 'aside', tag: 'a' });
    await caption(page, 'Analysis: the SEO, AEO and GEO audit of each crawl', 3000);
    await click(page, 'Brand', { scope: 'aside' });
    await caption(page, 'Marketing: the brand every agent writes from…', 2600);
    await click(page, 'Plan', { scope: 'aside' });
    await caption(page, '…the content calendar…', 2200);
    await click(page, 'Content', { scope: 'aside', tag: 'a' });
    await caption(page, '…and every piece, waiting for a person to approve it', 3000);
    await click(page, await page.$('a[aria-label^="Guide"]'));
    await caption(page, 'Stuck? The ? button opens the guide for the screen you are on', 3400);
  },

  async 'new-crawl'(page) {
    await go(page, '/crawl/new');
    await page.mouse.move(720, 300);
    await caption(page, 'Start a crawl from “New crawl” in the top bar', 2600);
    await click(page, await page.$('input[placeholder="https://example.com"]'), { after: 300 });
    await caption(page, 'Type the website address', 0);
    await page.keyboard.type('https://www.example.com', { delay: 55 });
    await click(page, await page.$('input[placeholder^="e.g."]'), { after: 300 });
    await caption(page, 'Optionally, the keyword you want to rank for', 0);
    await page.keyboard.type('running shoes for beginners', { delay: 55 });
    await sleep(800);
    await caption(page, 'Single page, or the full website (follows links and the sitemap)', 0);
    await click(page, 'Full website', { after: 1600 });
    // Hover only: pressing it would really crawl the example site
    await moveTo(page, await byText(page, 'Start crawl', { tag: 'button' }));
    await caption(page, 'Press Start crawl and watch the pages come in live', 3200);
  },

  async 'seo-audit'(page) {
    await go(page, '/seo');
    await page.mouse.move(720, 400);
    await caption(page, 'The SEO score for the latest crawl, with issues by priority', 3000);
    await moveTo(page, await byText(page, 'Pages needing the most work'));
    await caption(page, 'The pages that need the most work come first', 2800);
    await scrollBy(page, 380);
    await click(page, /^Affects \d+ of \d+ pages$/, { after: 1500 });
    await caption(page, 'Open an issue to see the pages it affects and how to fix it', 3400);
    await scrollBy(page, 300);
    await sleep(1200);
    await click(page, 'AEO & GEO', { scope: 'aside' });
    await caption(page, 'AEO & GEO: are your pages ready to be quoted by AI?', 2800);
    await click(page, 'GEO', { tag: 'button', after: 1500 });
    await caption(page, 'Switch tabs to see each score and its issues', 3000);
  },

  async 'content-review'(page) {
    await go(page, '/marketing/content');
    await page.mouse.move(720, 300);
    await caption(page, 'Every piece the content agent wrote, with its review score', 2800);
    await click(page, 'Pending approval', { tag: 'button', after: 1200 });
    await caption(page, 'Filter to what is waiting for approval', 2000);
    const row = await page.evaluateHandle(() => [...document.querySelectorAll('tbody tr')].find((tr) => /Pending approval/.test(tr.textContent))?.querySelectorAll('td')[1] ?? null);
    if (row.asElement()) {
      await click(page, row.asElement(), { after: 1800 });
      await caption(page, 'Open a piece to read it, with the quality and compliance review', 3000);
      for (let i = 0; i < 5; i++) {
        await page.mouse.wheel({ deltaY: 380 });
        await sleep(700);
      }
      await caption(page, 'Check the review, edit if needed, add pictures or video', 3000);
      const approve = await byText(page, 'Approve', { scope: '[role="dialog"]', tag: 'button' }).catch(() => null);
      if (approve) {
        await moveTo(page, approve);
        await caption(page, 'Then approve the exact wording. Nothing goes out without it', 3400);
      }
      await page.keyboard.press('Escape');
      await sleep(600);
    }
  },

  async plan(page) {
    await go(page, '/marketing/plan');
    await page.mouse.move(720, 300);
    await caption(page, 'The planning agent drafts the week; a person accepts it', 3000);
    const card = await byText(page, /^\d\d:\d\d/).catch(() => null);
    if (card) {
      await moveTo(page, card);
      await caption(page, 'Each post has its day, time, platform and format', 2800);
    }
    // The button is there only while an accepted week still has unwritten posts
    const write = await byText(page, 'Write this week’s content', { tag: 'button' }).catch(() => null);
    const view = write ? null : await byText(page, 'View content', { tag: 'a' }).catch(() => null);
    if (write) {
      await moveTo(page, write);
      await caption(page, 'Accept the plan, then have the whole week written in one click', 3000);
    } else if (view) {
      await moveTo(page, view);
      await caption(page, 'An accepted week is written in one click; View content opens the pieces', 3000);
    }
    await click(page, 'Ideas', { tag: 'button' });
    await caption(page, 'Ideas saved for later', 2000);
    await click(page, 'Campaigns', { tag: 'button' });
    await caption(page, 'Campaigns group posts around one goal', 2200);
    await click(page, 'Research', { tag: 'button' });
    await caption(page, 'Research: the ranked opportunities and live trends behind the plan', 3200);
  },

  async assistant(page) {
    await go(page, '/search');
    await page.mouse.move(900, 500);
    await caption(page, 'Help is one click away on every screen', 2200);
    await click(page, await page.$('button[aria-label$=", the assistant"]'), { after: 1500 });
    await caption(page, 'It knows the site and the screen you are on', 2600);
    const box = await page.$('textarea[placeholder="Ask anything…"], input[placeholder="Ask anything…"]');
    if (box) {
      // Typed, never sent: a question is a paid AI call
      await click(page, box, { after: 300 });
      await page.keyboard.type('Which searches are closest to page one?', { delay: 55 });
    }
    await caption(page, 'Ask in plain words: it answers from your real data', 3400);
    await caption(page, 'It can also fill forms and run actions, always after you confirm', 3400);
  },

  async tools(page) {
    await go(page, '/marketing/tools');
    await page.mouse.move(720, 300);
    await caption(page, 'The agent lists the tools that have something new to work on', 3000);
    await click(page, 'Review', { tag: 'button', after: 1800 });
    await caption(page, 'Review shows the inputs it already filled in from your data', 3200);
    await scrollBy(page, 250);
    await caption(page, 'Add only what it cannot know, then press Run', 3200);
  },
};

async function record(browser, name, script) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluateOnNewDocument(OVERLAY);
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message));
  // Load once off camera so the recording starts on a painted screen
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });

  // Frames straight from Chrome with their real timestamps (Puppeteer's own recorder rounds each frame's
  // length, so the picture drifted up to a second behind the voice). Saved as they arrive.
  const frameDir = path.join(RAW, name);
  fs.mkdirSync(frameDir, { recursive: true });
  const frames = [];
  const cdp = await page.createCDPSession();
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = path.join(frameDir, `${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, at: metadata.timestamp ? metadata.timestamp * 1000 : Date.now() });
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
  take = { start: Date.now(), cues: [], speechEndsAt: 0 };
  try {
    await script(page);
  } catch (error) {
    console.log('VIDEO STEP FAILED', name, error.message);
  }
  if (take.speechEndsAt > Date.now()) await sleep(take.speechEndsAt - Date.now());
  await sleep(600);
  await cdp.send('Page.stopScreencast');
  const end = Date.now();
  await page.close();
  const { cues, start } = take;
  take = null;

  // The off-camera first moments are trimmed: the video starts TRIM_MS after recording began, on the frame
  // showing at that moment; each frame lasts until the next one arrived
  const TRIM_MS = 1200;
  const from = start + TRIM_MS;
  const firstShown = Math.max(0, frames.findLastIndex((frame) => frame.at <= from));
  const shown = frames.slice(firstShown);
  const list = shown.map((frame, i) => {
    const begins = Math.max(frame.at, from);
    const ends = i + 1 < shown.length ? shown[i + 1].at : end;
    return `file '${frame.file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (ends - begins) / 1000).toFixed(4)}`;
  });
  // The concat format needs the last file repeated for its duration to count
  list.push(`file '${shown[shown.length - 1].file.replace(/\\/g, '/')}'`);
  const listFile = path.join(frameDir, 'frames.txt');
  fs.writeFileSync(listFile, list.join('\n'));

  // Encode for the web, each spoken line placed where its caption appeared; poster from a settled frame
  const mp4 = path.join(OUT, `${name}.mp4`);
  const video = ['-vf', 'fps=30,scale=1440:900:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
  const audio = cues.length
    ? [
        ...cues.flatMap((cue) => ['-i', cue.file]),
        '-filter_complex',
        `${cues.map((cue, i) => `[${i + 1}:a]adelay=${Math.max(0, cue.at - TRIM_MS)}:all=1[a${i}]`).join(';')};${cues.map((_, i) => `[a${i}]`).join('')}amix=inputs=${cues.length}:normalize=0:dropout_transition=0[voice]`,
        '-map', '0:v', '-map', '[voice]', '-c:a', 'aac', '-b:a', '96k', '-ar', '48000',
      ]
    : ['-an'];
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, ...audio, ...video, mp4]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', '2.5', '-i', mp4, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '82', path.join(OUT, `${name}-poster.webp`)]);
  console.log('video', name, `${Math.round(fs.statSync(mp4).size / 1024)}KB`, cues.length ? `${cues.length} spoken lines` : 'silent');
}

(async () => {
  const targets = await discover();
  const browser = await puppeteer.launch({ headless: true, args: ['--hide-scrollbars'] });
  try {
    if (ONLY === 'all' || ONLY === 'shots' || (ONLY !== 'videos' && !(ONLY in VIDEOS))) await shots(browser, targets);
    for (const [name, script] of Object.entries(VIDEOS)) {
      if (ONLY === 'all' || ONLY === 'videos' || ONLY === name) await record(browser, name, script);
    }
  } finally {
    await browser.close();
    fs.rmSync(RAW, { recursive: true, force: true });
  }
})();
