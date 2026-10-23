import { HttpError } from '../../../utils/errors.js';
import { OBJECTIVE_METRICS, PLATFORMS } from '../brand/profile.js';
import { MAX_WEEKS, PLATFORM_FORMATS, mondayOf } from './schedule.js';

/** Request validation for plans, calendar items, ideas and campaigns. Pure. */

export const PLAN_STATUSES = ['draft', 'accepted', 'archived'];
export const ITEM_STATUSES = ['planned', 'cancelled'];
export const IDEA_STATUSES = ['backlog', 'planned', 'rejected', 'done'];
export const CAMPAIGN_STATUSES = ['draft', 'active', 'completed', 'archived'];
export const PRIORITIES = ['high', 'medium', 'low'];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function text(value, field, max, { required = false } = {}) {
  if (value == null || value === '') {
    if (required) throw new HttpError(400, `"${field}" is required`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `"${field}" must be a string`);
  const trimmed = value.trim();
  if (!trimmed && required) throw new HttpError(400, `"${field}" is required`);
  if (trimmed.length > max) throw new HttpError(400, `"${field}" must be at most ${max} characters`);
  return trimmed || null;
}

export function date(value, field, { required = false } = {}) {
  if (value == null || value === '') {
    if (required) throw new HttpError(400, `"${field}" is required`);
    return null;
  }
  const iso = String(value).slice(0, 10);
  if (!DATE.test(iso) || Number.isNaN(new Date(`${iso}T00:00:00Z`).getTime())) {
    throw new HttpError(400, `"${field}" must be a date like 2026-10-05`);
  }
  return iso;
}

function time(value, field) {
  if (value == null || value === '') return null;
  if (!TIME.test(String(value))) throw new HttpError(400, `"${field}" must be a 24-hour time like 19:00`);
  return String(value);
}

function oneOf(value, field, allowed, fallback = null) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!allowed.includes(normalized)) throw new HttpError(400, `"${field}" must be one of ${allowed.join(', ')}`);
  return normalized;
}

const id = (value, field) => text(value, field, 36);

/** A platform and a format it can carry; the format defaults to the platform's first. */
function platformAndFormat(body, current = {}) {
  const platform = oneOf(body.platform, 'platform', PLATFORMS, current.platform ?? null);
  if (!platform) throw new HttpError(400, '"platform" is required');
  const allowed = PLATFORM_FORMATS[platform];
  const requested = body.format ?? (allowed.includes(current.format) ? current.format : null);
  const format = oneOf(requested, 'format', allowed, allowed[0]);
  return { platform, format };
}

/**
 * `POST /plans` — which weeks to plan. The start snaps to a Monday, so a plan is always whole weeks.
 * @param {object} body
 * @param {string} today 'YYYY-MM-DD' in the business's time zone
 */
export function parsePlanRequest(body = {}, today) {
  const weeks = body.weeks == null ? 1 : Number(body.weeks);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) {
    throw new HttpError(400, `"weeks" must be a whole number from 1 to ${MAX_WEEKS}`);
  }
  const requested = date(body.weekStart, 'weekStart');
  // Default: the next Monday, so a plan made mid-week does not schedule into days already gone
  const thisMonday = mondayOf(today);
  const start = requested ? mondayOf(requested) : thisMonday === today ? today : mondayOf(addWeek(today));
  if (start < thisMonday) throw new HttpError(400, 'A plan cannot start in a week that has already passed');
  return {
    start,
    weeks,
    researchRunId: id(body.researchRunId, 'researchRunId'),
    replace: body.replace === true,
    // A person's theme or direction for the whole plan ("Forest + Pet"), carried to every piece written from it
    theme: themeOf(body.theme),
  };
}

/** A theme or direction typed by a person: one line, at most 300 characters, or null. */
export function themeOf(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new HttpError(400, '"theme" must be text');
  const theme = value.replace(/\s+/g, ' ').trim();
  if (theme.length > 300) throw new HttpError(400, 'Keep the theme to 300 characters');
  return theme || null;
}

const addWeek = (iso) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + 7 * 86_400_000).toISOString().slice(0, 10);

export function parsePlanPatch(body = {}) {
  const patch = {};
  if (body.status !== undefined) patch.status = oneOf(body.status, 'status', PLAN_STATUSES);
  if (body.summary !== undefined) patch.summary = text(body.summary, 'summary', 2000);
  // A person editing the theme (the agent's, or their own) makes it theirs; empty clears it
  if (body.theme !== undefined) {
    patch.theme = themeOf(body.theme);
    patch.themeBy = patch.theme ? 'person' : null;
  }
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update. Send "status", "summary" or "theme".');
  return patch;
}

/** A calendar entry, created by hand or edited. `current` is the stored item for a PATCH. */
export function parseItemInput(body = {}, { partial = false, current = {} } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const out = {};
  if (has('title')) out.title = text(body.title, 'title', 300, { required: true });
  if (has('scheduledDate')) out.scheduledDate = date(body.scheduledDate, 'scheduledDate', { required: true });
  if (has('scheduledTime')) out.scheduledTime = time(body.scheduledTime, 'scheduledTime');
  if (has('platform') || has('format')) Object.assign(out, platformAndFormat(body, current));
  if (has('notes')) out.notes = text(body.notes, 'notes', 2000);
  if (has('status')) out.status = oneOf(body.status, 'status', ITEM_STATUSES, 'planned');
  return out;
}

export function parseIdeaInput(body = {}, { partial = false, current = {} } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const out = {};
  if (has('title')) out.title = text(body.title, 'title', 300, { required: true });
  if (has('angle')) out.angle = text(body.angle, 'angle', 1000);
  if (has('platform') || has('format')) Object.assign(out, platformAndFormat(body, current));
  if (has('campaignId')) out.campaignId = id(body.campaignId, 'campaignId');
  if (has('personaId')) out.personaId = id(body.personaId, 'personaId');
  if (has('offeringId')) out.offeringId = id(body.offeringId, 'offeringId');
  if (has('cta')) out.cta = text(body.cta, 'cta', 300);
  if (has('rationale')) out.rationale = text(body.rationale, 'rationale', 1000);
  if (has('priority')) out.priority = oneOf(body.priority, 'priority', PRIORITIES, 'medium');
  // `planned` and `done` are set by the planner and the content phase, never by hand
  if (body.status !== undefined) out.status = oneOf(body.status, 'status', ['backlog', 'rejected']);
  return out;
}

/**
 * Measurable campaign goals: a metric the analytics phase can track, and a target in words
 * ("40 enquiries", "+20% organic clicks"). At most five; a goal with no metric is dropped.
 */
export function parseGoals(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, '"goals" must be an array of { metric, target }');
  if (value.length > 5) throw new HttpError(400, 'A campaign can have at most 5 goals');
  return value
    .filter((goal) => goal && goal.metric)
    .map((goal, index) => ({
      metric: oneOf(goal.metric, `goals[${index}].metric`, OBJECTIVE_METRICS),
      target: text(goal.target ?? null, `goals[${index}].target`, 120),
    }));
}

export function parseCampaignInput(body = {}, { partial = false } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const out = {};
  if (has('name')) out.name = text(body.name, 'name', 200, { required: true });
  if (has('objective')) out.objective = text(body.objective, 'objective', 500);
  if (has('goals')) out.goals = parseGoals(body.goals);
  if (has('channels')) {
    const channels = Array.isArray(body.channels) ? body.channels : [];
    out.channels = [...new Set(channels.map((channel, index) => oneOf(channel, `channels[${index}]`, PLATFORMS)))];
  }
  if (has('description')) out.description = text(body.description, 'description', 2000);
  if (has('offeringId')) out.offeringId = id(body.offeringId, 'offeringId');
  if (has('personaId')) out.personaId = id(body.personaId, 'personaId');
  if (has('startDate')) out.startDate = date(body.startDate, 'startDate');
  if (has('endDate')) out.endDate = date(body.endDate, 'endDate');
  if (has('status')) out.status = oneOf(body.status, 'status', CAMPAIGN_STATUSES, 'draft');
  if (out.startDate && out.endDate && out.endDate < out.startDate) {
    throw new HttpError(400, '"endDate" must be on or after "startDate"');
  }
  return out;
}
