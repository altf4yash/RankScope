import { HttpError } from '../../../utils/errors.js';
import { termsForCategory } from '../../competitors/focus.js';

/**
 * What a video is made of, from a piece the content engine wrote. Pure.
 *
 *   Reel / Short / LinkedIn video (`body.scenes`): one scene per scene the script lists, spoken as its
 *   voiceover, its on-screen line on top, stock footage searched from what it says is filmed.
 *   YouTube video (`body.chapters`): a title scene for the hook, then one scene per chapter, spoken as the
 *   chapter's script, its heading as a lower third, footage searched from its b-roll.
 *
 * Every scene ends with the brand's end card (the call to action), added by the renderer. Nothing here
 * writes words: the narration and the on-screen text are the approved piece's own.
 */

export const VERTICAL = { width: 1080, height: 1920, aspect: '9:16' };
export const LANDSCAPE = { width: 1920, height: 1080, aspect: '16:9' };

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Words that direct the shot or name the platform rather than say what is in the picture: the writer's
// briefs start "Shoot a warm, natural vertical video of…" or "LinkedIn landscape image: show…"
const DIRECTION = 'shoot shoots shooting film filmed filming record recorded hero photograph photography picture graphic graphics illustration illustrated render rendering landscape portrait vertical horizontal square linkedin instagram facebook youtube twitter reel reels short shorts story stories post posts cover thumbnail slide slides carousel include includes including show shows showing shown feature features featuring display displaying clearly labelled labeled simple clean keep avoid warm natural bright soft calm friendly modern minimal realistic candid authentic professional quality overlay space copy brand branded colours colors colour color palette tone mood style layout beside near around small large big little real non personal details detail visible readable legible title headline caption logo text lighting light daylight setting scene natural-looking sharp focus blurred bokeh hd photo-style flat lay top-down overhead eye-level angle angled frame framed centered centred';

const STOP = new Set(
  'a an the and or but of to in on at for with from by as is are was were be been being it its this that these those their his her our your my we you they he she i me us them who whom which what when where why how than then so very just also into over under about after before while during shot shows showing close up closeup wide medium angle camera screen scene text frame background foreground slow motion b-roll broll footage clip video image photo person people someone something some any each other more most less own same such only can could would should will may might must do does did done having has have had not no yes'.split(' ').concat(DIRECTION.split(' ')),
);

/**
 * Stock-footage searches for what a scene says is filmed, most specific first: its first three content
 * words, then two, then one, then the site's own categories. Pixabay matches every word, so shorter
 * searches are the fallbacks. Pure.
 */
export function stockQueries(visual, categories = [], search = '') {
  // A brief like "LinkedIn landscape image: show a dog…" names the format before the colon
  let text = String(visual ?? '');
  const colon = text.indexOf(':');
  if (colon > 0 && text.slice(0, colon).split(/\s+/).length <= 5) text = text.slice(colon + 1);
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP.has(word));
  const unique = [...new Set(words)].slice(0, 4);
  const fallbacks = categories.map((category) => String(category).toLowerCase().replace(/[^a-z\s]/g, ' ').trim()).filter(Boolean);
  // The writer's own search words first (newer pieces have them); pairs before single words, which match
  // too much on their own
  const given = String(search ?? '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...new Set([given, unique.slice(0, 3).join(' '), unique.slice(1, 3).join(' '), unique.slice(0, 2).join(' '), ...fallbacks, unique[0]].filter((query) => query && query.trim()))];
}

/**
 * Fallback searches from the site's categories, but only those the piece is about: a category counts when
 * the piece's text uses one of its words (its label, or its vocabulary: "dog" for Pet), and the words it
 * used come first ("dog", then "pet insurance"). A dog article never falls back to the Motor category's
 * motorbikes. Pure; industry-agnostic (the vocabulary is derived from whatever the categories are).
 */
export function subjectFallbacks(text, categories = []) {
  const haystack = ` ${String(text ?? '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  const count = (term) => haystack.split(` ${term} `).length - 1;
  // The category the piece talks about most comes first ("dog" ×6 beats a passing "medical")
  const found = categories
    .map((label) => {
      const used = termsForCategory(label).filter((term) => count(term) > 0);
      return { label, used: used.sort((a, b) => count(b) - count(a)), mentions: used.reduce((sum, term) => sum + count(term), 0) };
    })
    .filter((entry) => entry.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions);
  return [...new Set(found.flatMap((entry) => [...entry.used.filter((term) => !term.includes(' ')).slice(0, 2), String(entry.label).toLowerCase()]))];
}

/**
 * Captions for a spoken line: chunks of a few words, each shown while it is said (timed by its share of
 * the characters, which tracks speech closely enough at one voice and one pace). Pure.
 */
export function captionChunks(text, seconds, { maxWords = 5, maxChars = 30 } = {}) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length || !(seconds > 0)) return [];
  const chunks = [];
  let current = [];
  for (const word of words) {
    const next = [...current, word];
    // Break before the limit, or after a sentence or clause ends
    if (current.length && (next.length > maxWords || next.join(' ').length > maxChars)) {
      chunks.push(current);
      current = [word];
    } else current = next;
    if (/[.!?;:।]$/.test(word) && current.length >= 2) {
      chunks.push(current);
      current = [];
    }
  }
  if (current.length) chunks.push(current);
  const texts = chunks.map((chunk) => chunk.join(' '));
  const weights = texts.map((chunk) => chunk.length + 4);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let at = 0;
  return texts.map((chunk, index) => {
    const start = at;
    at += (weights[index] / total) * seconds;
    return { text: chunk, start: Number(start.toFixed(2)), end: Number(at.toFixed(2)) };
  });
}

/**
 * Kinetic captions: each caption chunk shown once per word, with the word being said highlighted. A word's
 * time is its share of the chunk by length (plus a beat per word, as short words still take a moment), so
 * the highlight moves with the voice. Pure. `[{ words: string[], active, start, end }]`.
 */
export function kineticFrames(chunks) {
  const frames = [];
  for (const chunk of chunks) {
    const words = chunk.text.split(' ').filter(Boolean);
    if (!words.length) continue;
    const weights = words.map((word) => word.length + 2);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let at = chunk.start;
    words.forEach((_, active) => {
      const start = at;
      at = active === words.length - 1 ? chunk.end : at + (weights[active] / total) * (chunk.end - chunk.start);
      frames.push({ words, active, start: Number(start.toFixed(2)), end: Number(at.toFixed(2)) });
    });
  }
  return frames;
}

/** Kinetic captions draw one picture per word; past this many in one scene the scene uses the box style. */
export const KINETIC_MAX_FRAMES = 90;

/**
 * The plan for a piece. Throws HttpError(409) for a piece with nothing to make a video from.
 * `categories` are the site's categories, the last fallback for footage searches.
 */
export function videoPlan(row, { categories: siteCategories = [] } = {}) {
  const body = row.body ?? {};
  const categories = subjectFallbacks([row.title, body.hook, body.caption, body.description, ...(body.scenes ?? []).map((scene) => `${scene.visual} ${scene.voiceover}`), ...(body.chapters ?? []).map((chapter) => `${chapter.heading} ${chapter.script}`)].join(' '), siteCategories);
  if (Array.isArray(body.scenes) && body.scenes.some((scene) => scene?.voiceover || scene?.onScreenText)) {
    const scenes = body.scenes.map((scene, index) => ({
      index,
      kind: 'scene',
      narration: clean(scene.voiceover, 1500),
      // The hook is on screen in the first scene when the script left that scene's line empty
      onScreen: clean(scene.onScreenText || (index === 0 ? body.hook : ''), 80),
      seconds: Math.min(Math.max(Number(scene.seconds) || 4, 2), 15),
      queries: stockQueries(scene.visual, categories, scene.search),
      // What is filmed, and the writer's camera prompt for a free AI photo of it (scenes.js)
      visual: clean(scene.visual, 400),
      photo: clean(scene.photo, 400),
    }));
    return { frame: VERTICAL, scenes, cta: clean(body.cta, 120), title: clean(body.title || row.title, 100) };
  }
  if (Array.isArray(body.chapters) && body.chapters.some((chapter) => chapter?.script)) {
    const title = clean(body.titles?.[0] || row.title, 100);
    const scenes = [
      { index: 0, kind: 'title', narration: clean(body.hook, 1500), onScreen: title, seconds: 6, queries: stockQueries(`${title} ${body.chapters[0]?.broll ?? ''}`, categories), visual: clean(body.chapters[0]?.broll || title, 400), photo: '' },
      ...body.chapters
        .filter((chapter) => chapter?.script)
        .map((chapter, index) => ({
          index: index + 1,
          kind: 'chapter',
          narration: clean(chapter.script, 6000),
          onScreen: clean(chapter.heading, 80),
          seconds: 20,
          queries: stockQueries(chapter.broll || chapter.heading, categories, chapter.search),
          visual: clean(chapter.broll || chapter.heading, 400),
          photo: '',
        })),
    ];
    return { frame: LANDSCAPE, scenes, cta: clean(body.cta, 120), title };
  }
  throw new HttpError(409, 'This piece has no scenes or chapters to make a video from. Videos are made for Reels, Shorts and YouTube videos.');
}

/**
 * How long a scene lasts without a voice: its planned length, or long enough to read its words (about
 * 14 characters a second, plus a beat), whichever is longer; 2 to 15 seconds. Pure.
 */
export const readingSeconds = (scene) => Math.min(15, Math.max(2, Number(scene.seconds) || 0, scene.narration ? scene.narration.length / 14 + 0.6 : 0));

/** Whether a piece can be made into a video (the screen shows the button only then). Pure. */
export function hasVideoScript(row) {
  const body = row?.body ?? {};
  return (Array.isArray(body.scenes) && body.scenes.length > 0) || (Array.isArray(body.chapters) && body.chapters.length > 0);
}
