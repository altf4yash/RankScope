import { stripCitationMarkers } from '../quality/names.js';
import { sectionsTool } from './sections.js';
import { humanTells, platformName, platformNames } from './style.js';

/**
 * Toolkit, "Engage & leads": Reply Handler, Engagement Loop, Lead Magnet and Lead Qualifier (Postroom's
 * RH, EL, LM and LQ). Pure specs; saving a qualified lead is an action in `tools/index.js`.
 */

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const persona = { key: 'segment', label: 'Audience', kind: 'persona', placeholder: 'Who it is for' };

// ---------------------------------------------------------------------------------------------------
// Reply Handler

export const ARRIVED_VIA = ['Public comment', 'Direct message', 'Review', 'Mention / tag'];

export const replyHandlerTool = sectionsTool({
  id: 'reply',
  group: 'Engage & leads',
  name: 'Reply Handler',
  job: 'Reads an incoming comment, DM or review, flags risk, and drafts a public reply, a private follow-up and an escalation note.',
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'instagram' },
    { key: 'channel', label: 'Where did it arrive?', kind: 'select', options: ARRIVED_VIA, default: ARRIVED_VIA[0] },
    { key: 'message', label: 'The message you received', kind: 'textarea', required: true },
    { key: 'facts', label: 'Facts you know (optional)', kind: 'textarea', placeholder: 'e.g. their claim was filed on 2 October; the policy number they gave' },
  ],
  task: (values) =>
    [`An incoming ${values.channel.toLowerCase()} on ${platformName(values.platform)}:`, '"""', values.message, '"""', `Facts from the team: ${values.facts || 'none given'}. Promise only what these facts allow.`].join('\n'),
  sections: () => [
    'Read: bullets with the sentiment, the type (question, praise, complaint, lead, spam, abuse, legal risk) and the urgency.',
    'Public reply: one `copy` block. Short, human, takes ownership where due, never argues, never shares private details, moves specifics to DM.',
    'Private follow-up: one `copy` block, the DM with the concrete next step.',
    'Alternative tones: two `copy` blocks, labelled "Warmer" and "More formal".',
    'Escalate?: `text` saying yes or no, to whom, and why.',
    'Lead?: `text` saying whether this person could become a customer or partner, and if so, to run them through the Lead Qualifier.',
  ],
  title: (values) => `Reply to a ${values.channel.toLowerCase()} on ${platformName(values.platform)}`,
});

// ---------------------------------------------------------------------------------------------------
// Engagement Loop

export const LOOP_GOALS = ['DMs / leads', 'More comments', 'More saves and shares', 'Profile visits and follows', 'Website clicks'];

export const engagementLoopTool = sectionsTool({
  id: 'loop',
  group: 'Engage & leads',
  name: 'Engagement Loop',
  job: 'Plans the first 48 hours after a post goes live: pinned comment, reply rhythm, conversation starters, a DM trigger and a repurpose chain.',
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'instagram' },
    { key: 'post', label: 'The post that just went live', kind: 'textarea', required: true },
    { key: 'goal', label: 'What do you want from it?', kind: 'select', options: LOOP_GOALS, default: LOOP_GOALS[0] },
    { key: 'piece', label: 'Post', kind: 'piece' },
  ],
  task: (values, context) =>
    [`A post just went live on ${platformName(values.platform)}. Goal: ${values.goal}. The brand also posts on: ${platformNames(context.brand?.platforms ?? [])}.`, 'POST:', '"""', values.post, '"""'].join('\n'),
  sections: () => [
    'First 60 minutes: a table Time | What to do, at 0, 10, 30 and 60 minutes.',
    'Pinned comment: one `copy` block, the exact comment to pin.',
    'Conversation starters: 4 `copy` blocks, replies or questions to seed the thread, written as the brand.',
    'Keyword DM trigger: a `copy` block with the "comment <WORD> and we will DM you…" line, and a `copy` block with the DM. `text` noting that an automatic DM needs a platform-approved tool; otherwise send by hand.',
    'Cross-posting: bullets on pushing it through Stories and the brand\'s other platforms, adapted to each.',
    '48-hour follow-up: `text` with one follow-up post idea that builds on the replies.',
    'What to measure: a table Number to check at 24 hours | What it tells you, 3 rows.',
  ],
  // M10: the pinned comment is posted on the live post, not copied; only for a post the app published
  actions: [{ id: 'postComment', label: 'Post the pinned comment', needsInput: 'piece' }],
  title: (values) => `Engagement loop: ${platformName(values.platform)} · ${values.goal}`,
});

// ---------------------------------------------------------------------------------------------------
// Lead Magnet

export const MAGNET_TYPES = ['Free check or quote', 'Free checklist or guide', 'Free audit or demo', 'Calculator or quiz', 'Webinar or live session', 'Comment-keyword offer (DM delivery)'];

export const leadMagnetTool = sectionsTool({
  id: 'magnet',
  group: 'Engage & leads',
  name: 'Lead Magnet',
  job: 'Designs an offer people will swap their contact details for, and makes it: the giveaway itself as a branded PDF, the landing copy, promo posts that go into the plan, the comment-keyword DM flow and the follow-ups around it.',
  fields: [
    persona,
    { key: 'type', label: 'Offer type', kind: 'select', options: MAGNET_TYPES, default: MAGNET_TYPES[0] },
    { key: 'offer', label: 'What you can offer (optional)', kind: 'textarea', placeholder: 'What the team can actually give away or do for free' },
    { key: 'platforms', label: 'Promote it on', kind: 'platforms', default: ['instagram', 'facebook', 'linkedin'] },
  ],
  task: (values) =>
    [
      `A lead magnet for "${values.segment || 'the brand\'s main audience'}". Offer type: ${values.type}. What the team can offer: ${values.offer || 'suggest the best fit, within what the brand already does'}. Promote it on: ${platformNames(values.platforms)}.`,
      'Ask for as few details as possible. The consent line follows the data-protection law that applies (India\'s DPDP Act for Indian customers): what they will receive and how to stop. Nothing that breaks the brand\'s compliance rules (no inducement a regulator would treat as a rebate or gift tied to buying).',
    ].join('\n'),
  sections: (values) => [
    '3 concepts: a table Name | The promise in one line | What they get | Why this audience wants it. Then `text` naming the best one and why.',
    'Landing copy for the best concept: `copy` blocks labelled Headline, Sub-headline, Button, Consent line and Compliance footer; `bullets` with the 3 benefits and then the form fields to ask for.',
    `Promo posts: one \`copy\` block per platform (${platformNames(values.platforms)}), ready to paste.`,
    'Comment-keyword DM flow: `bullets` with the keyword and the one question that qualifies the lead; `copy` blocks for the public reply and the DM that delivers the offer.',
    'Follow-up sequence: 3 `copy` blocks over 7 days, each labelled "Day N · channel · goal". Stop if the person asks.',
    'The giveaway itself (headed "The giveaway"): `text` with its title on the first line and one plain sentence on who it is for, then `bullets` with 8 to 12 short, useful items (the checklist, the steps, or exactly what the free check covers). Only facts from the brand digest: no figures, prices or promises it does not give.',
  ],
  postsIn: /promo/i,
  // M10: the giveaway is made, not described; the promo posts go into the plan
  actions: [
    { id: 'makePdf', label: 'Make the branded PDF' },
    { id: 'addIdeas', label: 'Add the promo posts to the plan' },
  ],
  title: (values) => `Lead magnet: ${values.type} · ${values.segment || 'main audience'}`,
});

// ---------------------------------------------------------------------------------------------------
// Lead Qualifier (structured: saved to the leads pipeline)

export const INTENTS = ['hot', 'warm', 'cold'];

export const qualifySchema = object({
  name: STR,
  segment: STR,
  intent: STR,
  need: STR,
  summary: STR,
  redFlags: STRINGS,
  questions: STRINGS,
  nextMessage: STR,
  capture: STRINGS,
  handoff: STR,
});

/** Things a regulated or careful business handles by the book, whatever the model noticed. */
const CAREFUL = [
  [/\b(commission|referral fee|earn(ing|ings)?|income|payout)\b/i, 'Asks about commission or earnings: answer only what your licence allows.'],
  [/\b(guarantee[ds]?|assured|100%|surely)\b/i, 'Wants a guarantee: never promise an outcome.'],
  [/\b(discount|cashback|rebate|free gift|refund)\b/i, 'Asks for a discount, refund or gift: check your compliance rules before offering anything.'],
  [/\b(aadhaar|aadhar|pan card|passport|bank details?|otp|password)\b/i, 'Mentions identity or bank details: never collect them over social media.'],
];

/** Code's pass over a qualification. Pure. */
export function finishQualify(data, values, context = {}) {
  const tidy = stripCitationMarkers(data ?? {});
  const segments = (context.brand?.personas ?? []).map((persona) => persona.name);
  const segment = String(tidy.segment ?? '').trim();
  const known = segments.find((name) => name.toLowerCase() === segment.toLowerCase());
  const intent = INTENTS.includes(String(tidy.intent).toLowerCase()) ? String(tidy.intent).toLowerCase() : 'warm';
  const flags = (tidy.redFlags ?? []).map((flag) => String(flag).trim()).filter(Boolean);
  for (const [pattern, flag] of CAREFUL) {
    if (pattern.test(values.message) && !flags.some((entry) => entry.toLowerCase() === flag.toLowerCase())) flags.push(flag);
  }
  const next = String(tidy.nextMessage ?? '').trim();
  return {
    platform: values.platform,
    handle: values.handle || null,
    message: values.message,
    name: String(tidy.name ?? '').trim(),
    segment: known ?? (segment || 'Other'),
    segmentKnown: Boolean(known),
    intent,
    need: String(tidy.need ?? '').trim(),
    summary: String(tidy.summary ?? '').trim(),
    redFlags: flags,
    questions: (tidy.questions ?? []).map(String).filter(Boolean).slice(0, 5),
    nextMessage: { text: next, tells: humanTells(next) },
    capture: (tidy.capture ?? []).map(String).filter(Boolean).slice(0, 6),
    handoff: String(tidy.handoff ?? '').trim(),
  };
}

export const leadQualifierTool = {
  id: 'qualify',
  group: 'Engage & leads',
  name: 'Lead Qualifier',
  job: 'Reads a DM, comment or form reply from a prospect, scores it, flags risks and writes the next message. Save it straight into the leads pipeline.',
  writes: true,
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'instagram' },
    { key: 'message', label: 'What the prospect wrote', kind: 'textarea', required: true },
    { key: 'handle', label: 'Their name or handle (optional)', kind: 'text', placeholder: 'e.g. @pawsgrooming.pune' },
  ],
  schema: qualifySchema,
  prompt: (values, context) => {
    const segments = (context.brand?.personas ?? []).map((persona) => persona.name);
    return [
      context.digest,
      '',
      `# Task: qualify a lead who wrote on ${platformName(values.platform)}`,
      `Their handle: ${values.handle || 'unknown'}.`,
      'MESSAGE:',
      '"""',
      values.message,
      '"""',
      `\`segment\`: one of ${segments.length ? segments.map((name) => `"${name}"`).join(', ') : 'the brand\'s audiences'}, or "Other".`,
      '`intent`: hot, warm or cold. `need`: one line. `summary`: two lines.',
      '`redFlags`: anything the compliance rules say to handle carefully (commission or earnings questions, guarantees, data requests), empty if none.',
      '`questions`: 2 to 4 questions to qualify them. `nextMessage`: the reply to send now, in the brand voice, ready to paste.',
      '`capture`: details to collect before handing over. `handoff`: who on the team should take it, and when.',
      '`name`: their name if they gave one, else empty.',
    ].join('\n');
  },
  finish: finishQualify,
  actions: [{ id: 'saveLead', label: 'Save to leads' }],
  title: (values) => `Lead: ${values.handle || platformName(values.platform)} · ${values.message.slice(0, 50)}`,
};
