import { STOCK_PHRASES } from '../../pipeline/voice.js';
import { specFor } from '../content/platforms.js';

/**
 * How the toolkit writes, and the code-side check of what it wrote. Pure.
 *
 * The prompts carry the house style (Postroom's "sound like a person on the team"). The check does not
 * trust the model to have followed it: `humanTells()` finds, in any text, the phrases and habits that
 * make copy read as AI or template, so the Humaniser can show what changed and every ready-to-paste
 * block in a tool's output carries its own list. A score is counted from what is found, never asked for.
 */

export const PLATFORM_LABEL = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business Profile' };

export const platformName = (id) => PLATFORM_LABEL[id] ?? id;
export const platformNames = (ids = []) => (ids.length ? ids : Object.keys(PLATFORM_LABEL)).map(platformName).join(', ');

/** Reads a platform the model wrote ("Instagram", "twitter", "Google Business") back to its id. Pure. */
export function platformId(value) {
  const text = String(value ?? '').toLowerCase().trim();
  if (!text) return null;
  if (PLATFORM_LABEL[text]) return text;
  if (text.startsWith('google')) return 'google_business';
  if (text === 'twitter' || text.startsWith('x ') || text === 'x (twitter)') return 'x';
  return Object.keys(PLATFORM_LABEL).find((id) => text.includes(PLATFORM_LABEL[id].toLowerCase())) ?? null;
}

/** The longest post a platform takes, from the content registry. Pure. */
export function postLimit(platform) {
  try {
    return specFor(platform, 'post')?.limits?.text ?? null;
  } catch {
    return null;
  }
}

/** The house style every writing tool's prompt carries. Industry-agnostic: the brand digest supplies the rest. */
export const HUMAN_STYLE = [
  '## How to write',
  'Sound like someone on this business\'s team typed it, never like AI or a template:',
  '- Plain words, contractions, a mix of short and longer sentences. Open with the point or a concrete moment.',
  '- Never open with "In today\'s world", "Are you ready", "Let\'s dive in", "Picture this", "Imagine", "Did you know", or a question you answer yourself.',
  '- Be specific: a real situation, a place, a number the brand gave, a question a customer actually asked.',
  '- Never use: delve, dive into, unlock, unleash, elevate, empower, game-changer, revolutionise, seamless, effortless, cutting-edge, robust, leverage, navigate, landscape, realm, tapestry, embark, testament, crucial, pivotal, holistic, "look no further", "rest assured", "it\'s not just X, it\'s Y", "whether you\'re X or Y", "say goodbye to", "here\'s the thing", "let that sink in".',
  '- No em dashes: use a full stop or a comma. No runs of three adjectives or three parallel phrases.',
  '- At most 2 emoji in a post; none on LinkedIn unless the brand\'s own samples use them. Hashtags go at the end.',
  '- Do not end on a moral, a summary or "What do you think? Let us know in the comments!". End on one specific ask, or stop.',
  '- Replies and DMs read like a person typing on a phone: the person\'s name if known, one or two short paragraphs.',
  '- Follow the brand\'s compliance rules and required disclosures exactly. Never invent figures, prices, studies, quotes or results.',
].join('\n');

/** Words and phrases from the house style that the voice rules do not already cover. */
const HOUSE_PHRASES = [
  ['dive into', /\bdiv(e|ing)\s+(in|into)\b/i],
  ['unleash', /\bunleash(es|ed|ing)?\b/i],
  ['elevate', /\belevat(e|es|ed|ing)\b/i],
  ['empower', /\bempower(s|ed|ing|ment)?\b/i],
  ['revolutionise', /\brevolutioni[sz](e|es|ed|ing)\b/i],
  ['seamless', /\bseamless(ly)?\b/i],
  ['effortless', /\beffortless(ly)?\b/i],
  ['robust', /\brobust\b/i],
  ['leverage', /\bleverag(e|es|ed|ing)\b/i],
  ['landscape', /\blandscape\b/i],
  ['realm', /\brealm\b/i],
  ['embark', /\bembark(s|ed|ing)?\b/i],
  ['crucial', /\bcrucial\b/i],
  ['pivotal', /\bpivotal\b/i],
  ['holistic', /\bholistic\b/i],
  ['whether you\'re … or', /\bwhether you'?(re| are)\b[^.!?]{0,80}\bor\b/i],
  ['say goodbye to', /\bsay goodbye to\b/i],
  ['here\'s the thing', /\bhere'?s the thing\b/i],
  ['the best part?', /\bthe best part\?/i],
  ['let that sink in', /\blet that sink in\b/i],
  ['buckle up', /\bbuckle up\b/i],
  ['worry no more', /\bworry no more\b/i],
  ['what do you think? let us know', /\bwhat do you think\?\s*let us know\b/i],
];

const OPENER = /^(in today'?s|are you (ready|looking|tired)|did you know|imagine|picture this|let'?s (dive|talk)|have you ever|ever wondered|calling all|introducing)\b/i;
const EMOJI = /\p{Extended_Pictographic}/gu;

/**
 * What makes a text read as AI or template copy, found by code. Pure.
 *
 * @returns {{ text: string, why: string }[]} each with the exact words found, so a person can see them
 */
export function humanTells(text) {
  const source = String(text ?? '');
  const tells = [];
  const seen = new Set();
  const add = (found, why) => {
    const key = found.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    tells.push({ text: found, why });
  };

  for (const [label, pattern] of [...STOCK_PHRASES, ...HOUSE_PHRASES]) {
    const match = source.match(pattern);
    if (match) add(match[0], `Stock phrase ("${label}")`);
  }
  const opening = source.trim().split('\n')[0] ?? '';
  const opener = opening.match(OPENER);
  // A stock phrase already found at the start is the same fault: one tell, not two
  if (opener && !tells.some((tell) => opening.toLowerCase().startsWith(tell.text.toLowerCase()))) add(opening.slice(0, 60), 'A template opener');
  const dashes = source.match(/\s?—\s?/g)?.length ?? 0;
  if (dashes) add('—', `${dashes} em dash${dashes === 1 ? '' : 'es'}: use a full stop or a comma`);
  const emoji = source.match(EMOJI)?.length ?? 0;
  if (emoji > 3) add(`${emoji} emoji`, 'More than 2 or 3 emoji reads as a template');
  return tells;
}

/** How natural a text reads, counted from the tells found: 100 with none, 10 off for each. Pure. */
export const naturalScore = (text) => Math.max(0, 100 - 10 * humanTells(text).length);
