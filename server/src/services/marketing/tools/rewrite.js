import { specFor } from '../content/platforms.js';
import { stripCitationMarkers } from '../quality/names.js';
import { figuresIn, newFigures, newNames, reachScore } from '../quality/reach.js';
import { humanTells, naturalScore, platformName } from './style.js';

/**
 * Toolkit tools that rewrite a person's own text: Humaniser and Virality Engine (Postroom's HU and VE).
 *
 * The model proposes; code measures. Neither tool asks the model for a score: the Humaniser counts the
 * AI-sounding phrases (`humanTells`) before and after, the Virality Engine runs the same `reachScore`
 * the final check uses. A rewrite is checked for what it added (figures, names) and what it lost
 * (figures, links), because a person pasting it would not notice either. Pure.
 */

const STR = { type: 'string' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });
const URLS = /\bhttps?:\/\/[^\s)]+/gi;
/** Capitalised words that are calendar words, not the companies, people or sources the guard is for. */
const CALENDAR = /^(mon|tues|wednes|thurs|fri|satur|sun)day$|^(january|february|march|april|may|june|july|august|september|october|november|december|diwali|holi|monsoon)$/i;

/** What a rewrite changed that a person must know about. Pure. */
export function rewriteGuards(before, after, allowed = '') {
  const kept = figuresIn(after);
  const afterLinks = new Set(String(after).match(URLS) ?? []);
  return {
    addedFigures: newFigures(before, after),
    addedNames: newNames(before, after, allowed).filter((name) => !CALENDAR.test(name)),
    lostFigures: [...figuresIn(before)].filter((figure) => !kept.has(figure)),
    lostLinks: [...new Set(String(before).match(URLS) ?? [])].filter((link) => !afterLinks.has(link)),
  };
}

const clean = (value, max = 8000) => stripCitationMarkers(String(value ?? '')).trim().slice(0, max);

// ---------------------------------------------------------------------------------------------------
// Humaniser

export const HUMANISE_VOICES = ['The brand account', 'The founder (personal profile)', 'A team member', 'Customer support'];

export const humaniseSchema = object({
  tells: list(object({ text: STR, why: STR, fix: STR })),
  rewrite: STR,
  variants: list(object({ label: STR, text: STR })),
});

/** Code's pass: tells must quote the text, scores are counted, the rewrite is checked. Pure. */
export function finishHumanise(data, values, context = {}) {
  const input = values.text;
  const lower = input.toLowerCase();
  // A tell is kept only if its words are really in the text: the model may not invent faults
  const quoted = (data.tells ?? [])
    .map((tell) => ({ text: String(tell?.text ?? '').trim(), why: String(tell?.why ?? '').trim(), fix: String(tell?.fix ?? '').trim() }))
    .filter((tell) => tell.text && lower.includes(tell.text.toLowerCase()));
  const found = humanTells(input).filter((tell) => !quoted.some((entry) => entry.text.toLowerCase().includes(tell.text.toLowerCase())));
  const tells = [...quoted, ...found.map((tell) => ({ ...tell, fix: '' }))];

  const rewrite = clean(data.rewrite);
  const check = (text) => ({ text, score: naturalScore(text), tells: humanTells(text), ...rewriteGuards(input, text, context.digest ?? '') });
  return {
    platform: values.platform,
    before: { score: naturalScore(input), count: humanTells(input).length },
    tells,
    rewrite: check(rewrite),
    variants: (data.variants ?? [])
      .map((variant) => ({ label: String(variant?.label ?? '').trim() || 'Variant', ...check(clean(variant?.text)) }))
      .filter((variant) => variant.text),
  };
}

export const humaniserTool = {
  id: 'humanise',
  group: 'Create',
  name: 'Humaniser',
  job: 'Paste any text, yours or another tool\'s. It shows every phrase that reads like AI or a template, and rewrites it so it sounds like a real person from this brand.',
  note: 'The score is counted by the app from the phrases it finds, not given by the AI. A rewrite that adds or drops a figure or a link is flagged.',
  writes: true,
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'instagram' },
    { key: 'who', label: 'Who is it from?', kind: 'select', options: HUMANISE_VOICES, default: HUMANISE_VOICES[0] },
    { key: 'text', label: 'Text to humanise', kind: 'textarea', required: true, max: 6000 },
    { key: 'piece', label: 'Draft', kind: 'piece' },
  ],
  schema: humaniseSchema,
  prompt: (values, context) =>
    [
      context.digest,
      '',
      `# Task: make this ${platformName(values.platform)} text read like a person wrote it`,
      'Find everything that makes it sound written by AI or a template: stock phrases, banned words, em dashes, triple lists, generic openers and closers, emoji or hashtag overload, vague claims, stiff grammar.',
      '`tells`: each with `text` copied exactly from the text (word for word), why it reads as AI in a few words, and what to write instead.',
      `\`rewrite\`: the text as ${values.who.toLowerCase()} of this business would type it. Keep every fact, number, link and compliance disclosure word for word. Add no claims, names or figures.`,
      '`variants`: two more versions, labelled "Shorter" and "More personal".',
      '',
      'TEXT:',
      '"""',
      values.text,
      '"""',
    ].join('\n'),
  finish: finishHumanise,
  // Only offered when the text came from a draft (the app filled `piece`)
  actions: [{ id: 'applyToPiece', label: 'Apply the rewrite to the draft', needsInput: 'piece' }],
  title: (values) => `Humanised ${platformName(values.platform)} text · ${values.text.slice(0, 50)}`,
};

// ---------------------------------------------------------------------------------------------------
// Virality Engine

export const VIRALITY_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'google_business'];
const CAPTION_KEY = { facebook: 'text', instagram: 'caption', x: 'text', google_business: 'text' };
const CTA_LINE = /\b(dm|message us|comment|reply|call|book|visit|sign up|register|download|link in (the )?bio|learn more|click|tap|share|save|tag|follow|ask us|get (a|your)|try|join|order|shop|whatsapp|enquire|contact)\b/i;

/**
 * A pasted post, in the shape the content registry scores: hashtags lifted out, a closing call to action
 * recognised, LinkedIn's hook split from its body. Pure.
 */
export function bodyFromText(platform, text) {
  const hashtags = [...new Set((String(text).match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1)))];
  const lines = String(text)
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''));
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const last = lines.at(-1)?.trim() ?? '';
  const cta = lines.length > 1 && CTA_LINE.test(last) ? last : '';
  if (cta) lines.pop();
  const caption = lines.join('\n').trim();

  if (platform === 'linkedin') {
    const [hook, ...rest] = caption.split('\n');
    return { hook: hook ?? '', body: rest.join('\n').trim(), cta, hashtags };
  }
  return { [CAPTION_KEY[platform] ?? 'text']: caption, cta, hashtags };
}

/** Reach signals for pasted text, as the final check scores a written piece. Pure. */
export function scoreText(platform, text, keyword = null) {
  const spec = specFor(platform, 'post');
  return reachScore({ spec, body: bodyFromText(platform, text), keyword: keyword || null });
}

export const viralitySchema = object({
  verdict: STR,
  fixes: list(STR),
  rewrite: STR,
});

/** Code's pass: both versions scored on the same signals, the rewrite checked for what it added. Pure. */
export function finishVirality(data, values, context = {}) {
  const rewrite = clean(data.rewrite);
  const before = scoreText(values.platform, values.draft, values.keyword);
  const after = rewrite ? scoreText(values.platform, rewrite, values.keyword) : null;
  return {
    platform: values.platform,
    keyword: values.keyword || null,
    verdict: String(data.verdict ?? '').trim(),
    before: { ...before, tells: humanTells(values.draft) },
    fixes: (data.fixes ?? []).map((fix) => String(fix).trim()).filter(Boolean).slice(0, 6),
    rewrite: after ? { text: rewrite, ...after, tells: humanTells(rewrite), ...rewriteGuards(values.draft, rewrite, context.digest ?? '') } : null,
    // Said plainly: a rewrite that scores lower is not an improvement, whatever it reads like
    worse: after ? after.score < before.score : false,
  };
}

export const viralityTool = {
  id: 'virality',
  group: 'Plan & grow',
  name: 'Virality Engine',
  job: 'Scores a draft on what drives reach (hook, keyword, call to action, hashtags, length, a reason to save or share), tells you what to fix, and gives you a stronger version, scored the same way.',
  note: 'Scored by the app on the same signals as the final check, not by the AI grading itself.',
  writes: true,
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', options: VIRALITY_PLATFORMS, default: 'instagram' },
    { key: 'draft', label: 'Your draft post', kind: 'textarea', required: true, max: 6000 },
    { key: 'keyword', label: 'Search keyword (optional)', kind: 'text', placeholder: 'What people type to find this' },
    { key: 'piece', label: 'Draft', kind: 'piece' },
  ],
  schema: viralitySchema,
  prompt: (values, context) => {
    const before = scoreText(values.platform, values.draft, values.keyword);
    return [
      context.digest,
      '',
      `# Task: make this ${platformName(values.platform)} draft travel further`,
      'The app scored it on these signals:',
      ...before.signals.map((signal) => `- ${signal.passed ? 'PASS' : 'FAIL'} ${signal.label}: ${signal.detail}`),
      values.keyword ? `Main search keyword: "${values.keyword}".` : null,
      '',
      '`verdict`: one honest sentence (a plain announcement is not going to travel).',
      '`fixes`: 3 to 5 specific edits, most important first, aimed at the failing signals.',
      '`rewrite`: the improved post, ready to paste: the hook in the first line, the call to action as the last line, hashtags at the end. Keep every fact, link and required disclosure; add no figures, names or claims.',
      '',
      'DRAFT:',
      '"""',
      values.draft,
      '"""',
    ]
      .filter((line) => line != null)
      .join('\n');
  },
  finish: finishVirality,
  actions: [{ id: 'applyToPiece', label: 'Apply the stronger version to the draft', needsInput: 'piece' }],
  title: (values) => `Virality check: ${platformName(values.platform)} · ${values.draft.slice(0, 50)}`,
};
