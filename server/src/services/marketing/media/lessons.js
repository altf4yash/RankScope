import { contentStore } from '../../../store/contentStore.js';
import { learningStore } from '../../../store/learningStore.js';
import { logger } from '../../../utils/logger.js';
import { agentActor, recordEvent } from '../../audit/index.js';
import { EARLY_DAYS, platformName } from '../learning/forecast.js';
import { loadHistory } from '../learning/model.js';

/**
 * The art director's memory and what it learns from it (the user, 2026-10-21: the engine should improve itself day by
 * day, from the brand's own results, not stay in a box of hand-written examples).
 *
 * Design memory is read from what the app already keeps: each piece's design (`media[].drawn`: its brief, format,
 * labels, one-second story, notes), every paid drawing (`designOptions`: its check result, whether a person chose
 * another), the approval (approved, or rejected with its note) and, once published, its results from the learning
 * loop (`loadHistory`: views and engagement against the platform's typical post). Code turns that into lessons
 * (`designLessons`): the briefs of the best designs as examples, short "avoid" lines, and the formats doing best.
 * Code writes every lesson; no model judges its own work. The weekly `designlearn` task stores them and records any
 * change in the agent report; the art director reads them (designLessonsFor) before every design.
 */

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const percent = (ratio) => `${Math.round(ratio * 100)}%`;
const clip = (text, max) => (squash(text).length > max ? `${squash(text).slice(0, max - 1).trimEnd()}…` : squash(text));

/** The design on a piece: the first picture drawn as an AI design, or null. */
const designOf = (row) => (Array.isArray(row?.media) ? row.media : []).find((item) => item?.drawn?.template === 'designed') ?? null;

/** True when a piece has an AI design or paid drawings. */
export const hasDesign = (row) => Boolean(designOf(row) || (row?.designOptions ?? []).length);

/** A post's results against its platform's typical post: the mean of the views and engagement ratios, or null. */
function ratioOf(outcome, typical) {
  if (!outcome || !typical || outcome.ageDays < EARLY_DAYS) return null;
  const parts = [];
  if (typical.views > 0 && outcome.views != null) parts.push(outcome.views / typical.views);
  if (typical.engagement > 0 && outcome.engagement != null) parts.push(outcome.engagement / typical.engagement);
  return parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : null;
}

/**
 * One record per designed piece, newest first: what was drawn, what the check said, what a person did and how it
 * performed. `outcomes` and `typical` come from the learning loop (postOutcomes, buildModel). Pure.
 */
export function designRecords(rows, { outcomes = [], typical = {} } = {}) {
  const byId = new Map(outcomes.map((outcome) => [outcome.id, outcome]));
  return [...(rows ?? [])]
    .filter(hasDesign)
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    .map((row) => {
      const design = designOf(row);
      const drawn = design?.drawn ?? {};
      const options = row.designOptions ?? [];
      // A person chose a kept drawing (useDesignOption): the newer drawings for that picture were passed over
      const chosen = drawn.option ? options.find((option) => option.id === drawn.option) : null;
      const passedOver = chosen ? options.filter((option) => option.at > chosen.at && option.slot?.kind === chosen.slot?.kind && option.slot?.index === chosen.slot?.index) : [];
      const ratio = ratioOf(byId.get(row.id), typical[row.platform]);
      return {
        contentId: row.id,
        title: row.title ?? '',
        platform: row.platform,
        format: drawn.format ?? null,
        brief: squash(drawn.brief) || null,
        story: squash(drawn.story) || null,
        notes: drawn.notes ?? [],
        drawings: options.length,
        refused: options.filter((option) => (option.usable ?? option.passed) === false).length,
        hardProblems: options.flatMap((option) => ((option.usable ?? option.passed) === false ? option.problems ?? [] : [])),
        chosenByPerson: Boolean(chosen),
        passedOver: passedOver.map((option) => option.story || option.heading).filter(Boolean),
        approval: row.approvalStatus ?? null,
        reviewNote: row.approvalStatus === 'rejected' ? squash(row.reviewNote) || null : null,
        published: row.status === 'published' || Boolean(row.publishedAt),
        ratio,
      };
    });
}

export const LESSON_LIMITS = { best: 3, avoid: 5, formatSample: 2 };

/**
 * What the brand's own designs teach, written by code: `best` (the briefs of its best designs, by real results, else
 * the ones a person approved), `avoid` (rejections and their notes, weak results, drawings passed over, defects that
 * keep coming back) and `formats` (each format's mean result, 2+ measured posts). Pure.
 */
export function designLessons(records, { now = new Date() } = {}) {
  const measured = records.filter((record) => record.ratio != null);
  const usable = (record) => record.brief && record.approval !== 'rejected';
  const best = measured
    .filter((record) => usable(record) && record.ratio >= 1)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, LESSON_LIMITS.best)
    .map((record) => ({ contentId: record.contentId, format: record.format ?? 'own', prompt: record.brief, story: record.story, why: `${percent(record.ratio)} of a typical ${platformName(record.platform)} post` }));
  // Not enough measured winners yet: the designs a person approved, newest first
  for (const record of records) {
    if (best.length >= LESSON_LIMITS.best) break;
    if (!usable(record) || record.ratio != null || best.some((entry) => entry.contentId === record.contentId)) continue;
    if (record.approval === 'approved' || record.published) best.push({ contentId: record.contentId, format: record.format ?? 'own', prompt: record.brief, story: record.story, why: 'approved by a person' });
  }

  const avoid = [];
  for (const record of records) {
    if (record.approval !== 'rejected') continue;
    const what = record.story ? `"${clip(record.story, 90)}"` : `the design for "${clip(record.title, 60)}"`;
    // A rejection is of the whole post (its words may be the reason), so the line says what the design showed and quotes the note
    avoid.push(`A post whose design showed ${what} (${record.format ?? 'own'} format) was rejected${record.reviewNote ? `, with the note: "${clip(record.reviewNote, 140)}"` : ''}`);
  }
  for (const record of measured.filter((entry) => entry.ratio < 0.8 && entry.published).sort((a, b) => a.ratio - b.ratio)) {
    avoid.push(`${record.story ? `"${clip(record.story, 90)}"` : `"${clip(record.title, 60)}"`} (${record.format ?? 'own'} format) reached only ${percent(record.ratio)} of a typical ${platformName(record.platform)} post`);
  }
  for (const record of records) for (const story of record.passedOver) avoid.push(`A person chose another drawing over "${clip(story, 90)}"`);
  // Defects that keep coming back across the brand's drawings
  const problems = records.flatMap((record) => record.hardProblems);
  const count = (pattern) => problems.filter((problem) => pattern.test(problem)).length;
  if (count(/missing or misspelt|words not asked for|garbled/) >= 3) avoid.push('Small or long words came out misspelt in several drawings: letter only the headline, the short line and labels of one or two short words, all big and bold');
  if (count(/malformed/) >= 2) avoid.push('Some drawings had malformed people or animals: keep to one animal, or one person with one animal, in a calm pose');

  const groups = new Map();
  for (const record of measured) {
    const key = record.format ?? 'own';
    groups.set(key, [...(groups.get(key) ?? []), record.ratio]);
  }
  const formats = [...groups]
    .filter(([, ratios]) => ratios.length >= LESSON_LIMITS.formatSample)
    .map(([format, ratios]) => ({ format, ratio: Number((ratios.reduce((sum, value) => sum + value, 0) / ratios.length).toFixed(2)), count: ratios.length }))
    .sort((a, b) => b.ratio - a.ratio);

  return { best, avoid: [...new Set(avoid)].slice(0, LESSON_LIMITS.avoid), formats, measured: measured.length, designed: records.length, at: now.toISOString() };
}

/** One line for the agent report and the task log. Pure. */
export function lessonSummary(lessons) {
  const measuredBest = lessons.best.filter((entry) => entry.why !== 'approved by a person').length;
  return [
    `${lessons.designed} designed post(s), ${lessons.measured} with results`,
    lessons.best.length ? `learning from ${lessons.best.length} design(s)${measuredBest ? ` (${measuredBest} by real results)` : ' a person approved'}` : 'no approved or measured design to learn from yet',
    lessons.avoid.length ? `${lessons.avoid.length} thing(s) to avoid` : '',
    lessons.formats[0] ? `best format so far: ${lessons.formats[0].format} (${percent(lessons.formats[0].ratio)} of a typical post, ${lessons.formats[0].count} posts)` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** What decides whether the lessons changed (the time and the counts alone do not). Pure. */
const lessonKey = (lessons) =>
  JSON.stringify(lessons ? { best: (lessons.best ?? []).map((entry) => entry.contentId), avoid: lessons.avoid ?? [], formats: (lessons.formats ?? []).map((entry) => [entry.format, Math.round(entry.ratio * 10)]) } : null);

const PIECE_FIELDS = ['id', 'title', 'platform', 'format', 'status', 'approvalStatus', 'reviewNote', 'media', 'designOptions', 'publishedAt', 'updatedAt'];

/**
 * The weekly `designlearn` task: reads the memory, writes the lessons, and records a change of style in the audit
 * trail as the design agent, which the agent report shows. Free: no AI call. `{ skip }` when nothing is designed yet.
 */
export async function runDesignLearning(site, { actor = agentActor('design-agent'), now = new Date() } = {}) {
  const rows = (await contentStore.items.find({ siteId: site.id }, { fields: PIECE_FIELDS })).filter(hasDesign);
  if (!rows.length) return { skip: 'no AI-designed posts yet' };
  const { outcomes, model } = await loadHistory(site, { now });
  const lessons = designLessons(designRecords(rows, { outcomes, typical: model.typical ?? {} }), { now });
  const summary = lessonSummary(lessons);
  const stored = (await learningStore.designLessons.find({ siteId: site.id }))[0] ?? null;
  const changed = lessonKey(stored?.lessons) !== lessonKey(lessons);
  // The market notes come from their own task (designTrends.js) and are kept as they are
  // The market notes (designTrends.js) and the reference designs (references.js) come from elsewhere: kept as they are
  const saved = { ...lessons, ...(stored?.lessons?.market ? { market: stored.lessons.market } : {}), ...(stored?.lessons?.references ? { references: stored.lessons.references } : {}) };
  if (stored) await learningStore.designLessons.update(site.id, stored.id, { lessons: saved, summary: summary.slice(0, 500) });
  else await learningStore.designLessons.insert({ siteId: site.id, lessons, summary: summary.slice(0, 500) });
  if (changed) {
    await recordEvent({
      actor,
      siteId: site.id,
      action: 'marketing.design.lessons',
      entityType: 'marketing_design_lessons',
      entityId: site.id,
      summary: `Changed how posts are designed: ${summary}`,
      details: {
        why: 'Learned from this brand’s own designs: what a person approved, rejected or chose instead, and how published designs performed against a typical post.',
        best: lessons.best.map(({ format, story, why }) => ({ format, story, why })),
        avoid: lessons.avoid,
        formats: lessons.formats,
      },
    });
  }
  return { text: `${changed ? 'lessons changed' : 'no change'}: ${summary}`, lessons, changed };
}

/** Market notes older than this are not shown to the art director: a "trend" from last quarter is not one. */
export const NOTES_MAX_AGE_DAYS = 45;

/** The market notes (designTrends.js) still fresh enough to show the art director, as lines. Pure. */
export function freshNotes(market, { now = new Date() } = {}) {
  if (!market?.at || !Array.isArray(market.notes)) return [];
  const age = (now.getTime() - new Date(market.at).getTime()) / 86_400_000;
  return age <= NOTES_MAX_AGE_DAYS ? market.notes.map((entry) => entry.note).filter(Boolean) : [];
}

/** The stored lessons the art director reads, or null. Never throws: a design without lessons is still a design. */
export async function designLessonsFor(site) {
  try {
    return (await learningStore.designLessons.find({ siteId: site.id }))[0]?.lessons ?? null;
  } catch (err) {
    logger.warn(`Design lessons for ${site.domain}: ${err.message}`);
    return null;
  }
}
