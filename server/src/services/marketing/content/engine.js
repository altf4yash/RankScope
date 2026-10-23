import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { PLACEHOLDER_RULES, sourcingRules } from '../../content/prompts.js';
import { applyFills } from '../../pipeline/placeholders.js';
import { stripCitationMarkers } from '../quality/names.js';

/**
 * The Content Agent: one engine for every platform.
 *
 * It writes from a brief (the idea, its angle and evidence, the campaign, the persona and offering)
 * and the brand digest, in the shape the platform spec asks for. Then code does what code should:
 *
 *   - **Disclaimers are added in code**, verbatim, never trusted to the model — the same reason
 *     FAQPage JSON-LD is built in code elsewhere. A required disclaimer that depends on a model
 *     remembering it will eventually be missing from a live post.
 *   - **Verified brand facts fill the `[[tokens]]`** the model leaves, so a licence number entered
 *     once on the Brand screen is never asked for again.
 *   - **Hashtags are normalised** (no "#", no duplicates, capped at the platform's limit) and the
 *     brand's own hashtag is kept when there is room.
 */

const ROLE = [
  'You are the content writer on a marketing team. You write one piece for one platform, in the brand\'s voice,',
  'from the brief below. The brand briefing is binding: its voice, banned terms, compliance rules and facts.',
  '',
  'Never:',
  '- Invent quotes, customer names, testimonials, ratings, awards or study results.',
  '- Make a claim the brand briefing forbids, or promise an outcome (approval, savings, returns).',
  '- Use a banned term, or stock phrases ("in today\'s world", "game-changer", "unlock the power").',
  '- Repeat the brand name more than the platform needs.',
  '',
  'Media: describe each image or video a person must create, concretely enough to brief a designer.',
].join('\n');

const clean = (value, max = 2000) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The brief as the model reads it. Pure.
 *
 * @param {object} brief from `briefFrom` in `index.js`
 * @param {object} spec  the platform spec
 */
export function promptFor(brief, spec, { digest = '', revision = null } = {}) {
  const lines = [digest, '', `# The piece: ${spec.label}`, `Working title: ${brief.title}`];
  if (brief.angle) lines.push(`Angle: ${brief.angle}`);
  // A person's direction: the examples, the scene and the image ideas follow it
  if (brief.theme) lines.push(`Theme set by the person (carry it through the copy's examples and every image or scene idea): ${brief.theme}`);
  if (brief.blend) lines.push(`Also carry ${brief.blend} (the brand's reference category) naturally in this piece, in an example or the visual, without changing its subject.`);
  if (brief.rationale) lines.push(`Why we are posting it: ${brief.rationale}`);
  if (brief.evidence?.length) lines.push(`Evidence behind it: ${brief.evidence.join('; ')}`);
  if (brief.campaign) {
    lines.push(`Campaign: ${brief.campaign.name}${brief.campaign.objective ? ` — ${brief.campaign.objective}` : ''}`);
    if (brief.campaign.keyMessage) lines.push(`Campaign key message (carry it): ${brief.campaign.keyMessage}`);
    if (brief.campaign.hooks?.length) lines.push(`Campaign hooks to draw on: ${brief.campaign.hooks.join(' | ')}`);
  }
  if (brief.persona) {
    lines.push(`Written for: ${brief.persona.name}${brief.persona.description ? ` — ${brief.persona.description}` : ''}`);
    if (brief.persona.pains?.length) lines.push(`Their frustrations: ${brief.persona.pains.join('; ')}`);
  }
  if (brief.offering) {
    lines.push(`Offering: ${brief.offering.name}${brief.offering.benefits?.length ? ` (benefits it can claim: ${brief.offering.benefits.join('; ')})` : ''}`);
  }
  if (brief.cta) lines.push(`Call to action: ${brief.cta}`);
  if (brief.hashtags?.length) lines.push(`Brand hashtags (use one where it fits): ${brief.hashtags.map((tag) => `#${tag}`).join(' ')}`);
  if (brief.source) {
    lines.push(
      '',
      '# Repurpose this source',
      'Rewrite it for the platform above. Keep its facts, figures and claims exactly; add none of your own.',
      '--- SOURCE ---',
      brief.source.slice(0, 6000),
      '--- END SOURCE ---',
    );
  }
  if (brief.instruction) lines.push('', `Instruction from the reviewer: ${brief.instruction}`);
  if (revision) {
    lines.push(
      '',
      'REVISION PASS. Your first attempt failed the review. Rewrite it, keeping what worked, fixing exactly these:',
      ...revision.notes.map((note, index) => `${index + 1}. ${note.problem} Fix: ${note.fix}`),
      '--- YOUR FIRST ATTEMPT ---',
      JSON.stringify(revision.previous).slice(0, 8000),
    );
  }
  return lines.filter((line) => line != null).join('\n');
}

export const systemFor = (spec, { grounded }) =>
  [ROLE, `${spec.label} rules:\n${spec.rules.map((rule) => `- ${rule}`).join('\n')}`, sourcingRules({ grounded }), PLACEHOLDER_RULES].join('\n\n');

/** Hashtags without "#" or spaces, deduplicated, within the platform's limit, keeping a brand tag. Pure. */
export function normalizeHashtags(list, { max = 30, brand = [] } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const tag = String(raw ?? '').replace(/^#+/, '').replace(/\s+/g, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  const capped = out.slice(0, max);
  const brandTag = brand.find(Boolean);
  if (max > 0 && brandTag && !capped.some((tag) => tag.toLowerCase() === brandTag.toLowerCase())) {
    if (capped.length >= max) capped.pop();
    capped.push(brandTag.replace(/^#+/, ''));
  }
  return capped;
}

const TAG_LINE = /^(?:#[\p{L}\p{N}_]+[^\S\n]*)+$/u;
// Fields that are never followed by the call to action, so are left alone
const NOT_BEFORE_CTA = new Set(['cta', 'title', 'button', 'hook', 'metaDescription']);

/**
 * Takes out what the model repeated inside the copy although it has a field of its own (found live: a
 * LinkedIn body ending with its call to action and its hashtags, both then shown again after it). Pure.
 * Hashtag-only lines at the end of a text field move into `hashtags`; a text that ends with the `cta`
 * loses that ending. A field that would be left empty is kept as written.
 */
export function tidyRepeats(body) {
  const out = { ...body };
  const found = [];
  const cta = String(out.cta ?? '').trim().replace(/[.!?]+$/, '');
  for (const [key, value] of Object.entries(out)) {
    if (NOT_BEFORE_CTA.has(key) || typeof value !== 'string') continue;
    const withoutTags = (text) => {
      if (!('hashtags' in out)) return text;
      const lines = text.replace(/\r\n/g, '\n').split('\n');
      const tagged = [];
      while (lines.length && (!lines.at(-1).trim() || TAG_LINE.test(lines.at(-1).trim()))) {
        const line = lines.pop().trim();
        if (line) tagged.unshift(...line.split(/\s+/));
      }
      if (!tagged.length || !lines.join('').trim()) return text;
      found.push(...tagged);
      return lines.join('\n').trimEnd();
    };
    const withoutCta = (text) => {
      if (!cta) return text;
      const at = text.toLowerCase().lastIndexOf(cta.toLowerCase());
      const before = text.slice(0, at).trimEnd();
      const endsWithIt = at >= 0 && /^[\s.!?]*$/.test(text.slice(at + cta.length));
      // Only a whole sentence: "…so speak with an advisor" is not the call to action repeated
      const ownSentence = /[.!?:]$/.test(before) || /\n\s*$/.test(text.slice(0, at));
      return endsWithIt && before && ownSentence ? before : text;
    };
    // The last paragraph's sentences that restate the call to action in other words, or with more after it
    // (found live: "Save this checklist … plan. Link in bio." over a cta of "Save this checklist … plan.")
    const withoutCtaSentences = (text) => {
      if (wordsOf(cta).length < 5) return text;
      const paragraphs = text.replace(/\r\n/g, '\n').split(/\n[^\S\n]*\n/);
      const sentences = paragraphs.at(-1).match(/[^.!?]+[.!?]*\s*/g) ?? [];
      const kept = sentences.filter((sentence) => !restates(sentence, cta));
      if (kept.length === sentences.length) return text;
      const remaining = [...paragraphs.slice(0, -1), kept.join('').trim()].filter((paragraph) => paragraph.trim());
      return remaining.length ? remaining.join('\n\n') : text;
    };
    // Either order: "…cta #tags" or "…#tags cta"
    out[key] = withoutTags(withoutCtaSentences(withoutCta(withoutTags(value))));
  }
  if (found.length) out.hashtags = [...(Array.isArray(out.hashtags) ? out.hashtags : []), ...found];
  // A LinkedIn body that opens by restating its hook in other words (found live: "…may become more
  // transparent and accountable" then "…should become more transparent, better documented and more accountable")
  if (typeof out.hook === 'string' && typeof out.body === 'string') {
    const [first, ...rest] = out.body.replace(/\r\n/g, '\n').split(/\n[^\S\n]*\n/);
    if (rest.join('').trim() && restates(first, out.hook)) out.body = rest.join('\n\n').replace(/^\s+/, '');
  }
  return out;
}

const wordsOf = (text) => String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether a paragraph says the hook again: at least 80% of the hook's words are in it, and it is not much longer. */
export function restates(paragraph, hook) {
  const hookWords = wordsOf(hook);
  const own = wordsOf(paragraph);
  if (hookWords.length < 5 || own.length > hookWords.length * 1.6) return false;
  const present = new Set(own);
  return hookWords.filter((word) => present.has(word)).length / hookWords.length >= 0.8;
}

/**
 * Appends any required disclaimer the copy does not already carry, verbatim. Pure.
 * The field is the spec's `disclaimerField`; a list field (an X thread) gets them as its last entry.
 */
export function ensureDisclaimers(body, spec, disclaimers = []) {
  const field = spec.disclaimerField;
  if (!field || !disclaimers.length) return body;
  const everything = norm(spec.textOf(body));
  const missing = disclaimers.filter((disclaimer) => !everything.includes(norm(disclaimer)));
  if (!missing.length) return body;

  const current = body[field];
  if (Array.isArray(current)) return { ...body, [field]: [...current, missing.join(' ')] };
  return { ...body, [field]: [current, ...missing].filter((part) => String(part ?? '').trim()).join('\n\n') };
}

const VIDEO_SLOT = /video|reel|short|clip|footage/i;

/**
 * A script (scenes or chapters) is one video. Found live (2026-10-14): a repurposed Reel came back with a
 * slot per scene, nine in all ("video", "graphic"…); the media agent makes the one video, and the others
 * stayed empty, so the piece never looked ready. They are scene directions the script already carries (the
 * engine draws each scene's on-screen line). Kept: the first video slot, a thumbnail (the agent makes one for
 * a long YouTube video), and anything already filled. Pure.
 */
export function oneVideoSlot(media, body = {}) {
  const scripted = (body.scenes?.length ?? 0) > 0 || (body.chapters?.length ?? 0) > 0;
  if (!scripted) return media;
  let kept = false;
  return media.filter((item) => {
    if (item.url || /thumbnail/i.test(`${item.type ?? ''} ${item.description ?? ''}`)) return true;
    if (kept || !VIDEO_SLOT.test(item.type ?? '')) return false;
    kept = true;
    return true;
  });
}

/**
 * Makes a model answer safe to store: hashtags, verified facts, disclaimers, media defaults. Pure.
 *
 * @param {object} data   the model's JSON
 * @param {object} spec
 * @param {object} brand  `{ disclaimers, facts: { key: value }, hashtags }`
 */
export function finishPiece(data, spec, { disclaimers = [], facts = {}, hashtags = [] } = {}) {
  // A grounded writer leaves footnote markers ("…covered.[1]") that point at a sources list a post does
  // not have; on a social network they are noise
  let body = tidyRepeats(stripCitationMarkers({ ...data }));
  if ('hashtags' in body || spec.limits?.hashtags) {
    body.hashtags = normalizeHashtags(body.hashtags, { max: spec.limits?.hashtags?.[1] ?? 30, brand: hashtags });
  }
  body.media = (Array.isArray(body.media) ? body.media : [])
    .map((item) => ({
      type: clean(item?.type, 30) || 'image',
      description: clean(item?.description, 600),
      aspectRatio: clean(item?.aspectRatio, 20) || spec.aspect,
      altText: clean(item?.altText, 300),
      // What an AI photo of it shows (one moment, one person and a pet), when the writer gave one
      ...(clean(item?.photo, 400) ? { photo: clean(item.photo, 400) } : {}),
    }))
    .filter((item) => item.description);
  body.media = oneVideoSlot(body.media, body);

  const filled = Object.keys(facts).length ? applyFills(body, facts).content : body;
  body = ensureDisclaimers(filled, spec, disclaimers);
  return body;
}

/** A title for lists: the piece's own headline where it has one, else the brief's working title. */
export const titleOf = (body, brief) => clean(body.title || body.titles?.[0] || body.h1 || body.hook || brief.title, 300) || 'Untitled';

/**
 * One paid call: write the piece and finish it.
 * @returns {Promise<{ body, provider, model, costUsd }>}
 */
export async function writePiece({ spec, brief, digest, brand, revision = null, spend = null }) {
  const grounded = isGrounded();
  const { data, usage, provider, model } = await generateJson({
    label: `marketing:${spec.platform}/${spec.format}`,
    system: systemFor(spec, { grounded }),
    schema: spec.schema,
    prompt: promptFor(brief, spec, { digest, revision }),
    spend,
  });
  return {
    body: finishPiece(data, spec, brand),
    grounded,
    provider,
    model,
    costUsd: usage?.cost?.total_cost ?? null,
  };
}
