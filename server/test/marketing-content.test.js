import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { cleanCampaign, parseBuildRequest, piecesFor } from '../src/services/marketing/campaigns/index.js';
import { ensureDisclaimers, finishPiece, normalizeHashtags, oneVideoSlot, promptFor } from '../src/services/marketing/content/engine.js';
import { briefFrom, coerceBody, writeOne, writePlan } from '../src/services/marketing/content/index.js';
import { listSpecs, specFor } from '../src/services/marketing/content/platforms.js';
import { createIdea, generatePlan } from '../src/services/marketing/planning/index.js';
import { PLATFORM_FORMATS } from '../src/services/marketing/planning/schedule.js';
import { revisionNotesFor, reviewContent } from '../src/services/marketing/quality/index.js';
import { planningStore } from '../src/store/planningStore.js';

/** Marketing agent, phase 3: the campaign and content engine. */

describe('platform registry', () => {
  test('every platform/format the planner can schedule has a spec the engine can write', () => {
    for (const [platform, formats] of Object.entries(PLATFORM_FORMATS)) {
      for (const format of formats) assert.ok(specFor(platform, format), `${platform}/${format} has no spec`);
    }
  });

  test('every social spec asks for every key it declares (strict JSON schema), and its fields exist in it', () => {
    for (const spec of listSpecs().map((entry) => specFor(entry.platform, entry.format)).filter((s) => s.route === 'social')) {
      const keys = Object.keys(spec.schema.properties);
      assert.deepEqual([...spec.schema.required].sort(), [...keys].sort(), `${spec.label}: required = properties`);
      for (const field of spec.fields) assert.ok(keys.includes(field.key), `${spec.label}: field ${field.key} is in the schema`);
      assert.ok(spec.disclaimerField && keys.includes(spec.disclaimerField), `${spec.label}: disclaimers have somewhere to go`);
      // Renders an empty piece without throwing
      assert.equal(typeof spec.textOf(coerceBody(spec.schema, {})), 'string');
    }
  });
});

describe('content engine finishing', () => {
  test('a script is one video: a slot per scene folds into the first; a thumbnail and filled slots stay', () => {
    const media = [{ type: 'video', description: 'the Reel' }, { type: 'graphic', description: 'split-screen for scene 2' }, { type: 'video', description: 'scene 2' }, { type: 'image', description: 'YouTube thumbnail' }];
    assert.deepEqual(oneVideoSlot(media, { scenes: [{}, {}] }).map((item) => item.description), ['the Reel', 'YouTube thumbnail']);
    assert.equal(oneVideoSlot(media, { caption: 'a post' }).length, 4, 'no script: as written');
    assert.equal(oneVideoSlot([{ type: 'video', url: 'https://x/v.mp4' }, { type: 'video', description: 'b' }], { scenes: [{}] }).length, 2, 'a filled slot is never dropped');
  });

  test('hashtags lose "#", duplicates and spaces, stay within the limit, and keep a brand tag', () => {
    assert.deepEqual(normalizeHashtags(['#Pet Care', 'petcare', '#dogs', 'cats', 'vets'], { max: 3, brand: ['TommyAndFurry'] }), ['PetCare', 'dogs', 'TommyAndFurry']);
    assert.deepEqual(normalizeHashtags(['a', 'b'], { max: 0, brand: ['x'] }), []);
  });

  test('required disclaimers are added verbatim, once, and only where missing', () => {
    const spec = specFor('instagram', 'post');
    const disclaimer = 'Insurance is the subject matter of solicitation.';
    const once = ensureDisclaimers({ caption: 'Hello', cta: '', hashtags: [] }, spec, [disclaimer]);
    assert.match(once.caption, /subject matter of solicitation\.$/);
    assert.deepEqual(ensureDisclaimers(once, spec, [disclaimer]), once, 'idempotent');
    // A list field (an X thread) gets it as its own entry
    const x = ensureDisclaimers({ text: 'Hi', thread: [], hashtags: [] }, specFor('x', 'post'), [disclaimer]);
    assert.deepEqual(x.thread, [disclaimer]);
  });

  test('verified facts fill tokens, and media gets the platform aspect ratio when the model gave none', () => {
    const spec = specFor('linkedin', 'post');
    const body = finishPiece(
      { hook: 'We are licensed: [[licence-number]].', body: 'Body [[phone]]', cta: 'Ask us', hashtags: ['#a'], media: [{ type: 'image', description: 'Desk', aspectRatio: '', altText: '' }], placeholders: [] },
      spec,
      { facts: { 'licence-number': 'CB-123' }, disclaimers: [], hashtags: [] },
    );
    assert.equal(body.hook, 'We are licensed: CB-123.');
    assert.match(body.body, /\[\[phone\]\]/, 'an unverified fact stays a token');
    assert.equal(body.media[0].aspectRatio, spec.aspect);
  });

  test('a call to action and hashtags the model also wrote into the body are shown once', () => {
    const spec = specFor('linkedin', 'post');
    const cta = 'If you are making a claim, speak with an advisor about the documents your policy requires.';
    const body = finishPiece(
      {
        hook: 'Making a claim? Start with the documents.',
        body: `6. Keep a complete file\r\n\r\nRequirements vary by policy. ${cta}\r\n\r\n#PetInsurance #PetInsuranceIndia #DogInsurance`,
        cta,
        hashtags: ['PetInsurance', 'InsuranceClaims'],
        media: [],
        placeholders: [],
      },
      spec,
    );
    assert.equal(body.body, '6. Keep a complete file\n\nRequirements vary by policy.');
    assert.deepEqual(body.hashtags, ['PetInsurance', 'InsuranceClaims', 'PetInsuranceIndia', 'DogInsurance']);
    const text = spec.textOf(body);
    assert.equal(text.split(cta).length - 1, 1, 'the call to action once');
    assert.equal(text.split('#PetInsurance ').length - 1, 1, 'the hashtags once');

    // Hashtags before the repeated call to action; a sentence merely ending like the call to action is kept
    const swapped = finishPiece({ caption: `Tip one.\n\n#Dogs\n\n${cta}`, cta, hashtags: [], media: [], placeholders: [] }, specFor('instagram', 'post'));
    assert.equal(swapped.caption, 'Tip one.');
    assert.deepEqual(swapped.hashtags, ['Dogs']);
    const kept = finishPiece({ caption: 'Unsure? Then book a call', cta: 'Book a call', hashtags: [], media: [], placeholders: [] }, specFor('instagram', 'post'));
    assert.equal(kept.caption, 'Unsure? Then book a call');
    const only = finishPiece({ text: 'Book a call', cta: 'Book a call', hashtags: [], media: [], placeholders: [] }, specFor('x', 'post'));
    assert.equal(only.text, 'Book a call', 'a field that is only the call to action is kept');
  });

  test('a LinkedIn body that opens by restating the hook loses that paragraph; a different opening is kept', () => {
    const spec = specFor('linkedin', 'post');
    const hook = "IRDAI's September 2026 distribution consultation is a proposal—not a final rule. But its direction is clear: insurance recommendations may become more transparent and accountable.";
    const restated = "IRDAI's September 2026 distribution consultation is a proposal—not a final rule. But its direction is clear: insurance recommendations should become more transparent, better documented and more accountable.";
    const piece = (body) => finishPiece({ hook, body, cta: 'Ask us', hashtags: [], media: [], placeholders: [] }, spec);
    assert.equal(piece(`${restated}\n\nWhat could change for customers?`).body, 'What could change for customers?');
    const different = 'Commission disclosures may get simpler.\n\nWhat could change for customers?';
    assert.equal(piece(different).body, different);
    assert.equal(piece(restated).body, restated, 'a body that is only the restatement is kept as written');
  });

  test('a caption whose last paragraph repeats the call to action with more after it keeps only the rest', () => {
    const cta = 'Save this checklist and compare policy wording before choosing a dog insurance plan.';
    const body = finishPiece(
      {
        slides: [{ heading: 'Save this checklist before you choose', body: cta }],
        caption: `World Animal Day is a good reminder: what would the policy actually cover?\n\n${cta} Link in bio.`,
        cta,
        hashtags: ['DogInsurance'],
        media: [],
        placeholders: [],
      },
      specFor('instagram', 'carousel'),
    );
    assert.equal(body.caption, 'World Animal Day is a good reminder: what would the policy actually cover?\n\nLink in bio.');
    assert.equal(body.slides[0].body, cta, 'a slide is a picture: it keeps its words');
  });

  test('the prompt carries the brief, the campaign message, and a repurposing source when there is one', () => {
    const brief = briefFrom({
      title: 'Dog cover explained',
      idea: { angle: 'Three questions', rationale: 'Search demand', opportunity: { source: 'search', title: 'dog insurance', reasons: ['200 impressions'] } },
      campaign: { id: 'c', name: 'Dog month', objective: 'Leads', brief: { keyMessage: 'Cover that pays the vet', hooks: ['Vet bill shock'], cta: 'Get a quote' } },
      profile: { contentPreferences: { hashtags: ['petcare'] } },
      extra: { source: 'ORIGINAL ARTICLE TEXT' },
    });
    const prompt = promptFor(brief, specFor('instagram', 'reel'), { digest: '# Brand: Acme' });
    for (const expected of ['Dog cover explained', 'Three questions', 'Cover that pays the vet', '#petcare', 'ORIGINAL ARTICLE TEXT', 'add none of your own']) {
      assert.ok(prompt.includes(expected), expected);
    }
    assert.equal(brief.cta, 'Get a quote');
  });

  test('an edit is coerced to the spec: unknown keys dropped, types fixed', () => {
    const spec = specFor('instagram', 'carousel');
    const body = coerceBody(spec.schema, { slides: [{ heading: 'One', body: 2, extra: 'x' }], caption: 'c', hacked: true });
    assert.deepEqual(body.slides, [{ heading: 'One', body: '2' }]);
    assert.equal(body.hacked, undefined);
    assert.deepEqual(body.hashtags, []);
  });
});

describe('quality and compliance review', () => {
  const profile = {
    voice: { bannedTerms: ['guaranteed'], emoji: 'none' },
    compliance: { disclaimers: ['Insurance is the subject matter of solicitation.'], bannedClaims: ['100% claim approval'] },
    contentPreferences: { ctas: [] },
  };
  const ok = {
    caption: 'Three questions to ask before you buy dog cover. Insurance is the subject matter of solicitation.',
    cta: 'Ask us yours',
    hashtags: ['petcare', 'doginsurance', 'pets'],
    media: [],
    placeholders: [],
  };

  test('a clean piece passes', () => {
    const result = reviewContent({ spec: specFor('instagram', 'post'), body: ok, profile });
    assert.equal(result.passed, true, JSON.stringify(result.issues));
  });

  test('banned terms and claims, a missing disclaimer and banned emoji each fail, with a fix', () => {
    const result = reviewContent({
      spec: specFor('instagram', 'post'),
      body: { ...ok, caption: 'Guaranteed cover with 100% claim approval 🐶' },
      profile,
    });
    const failed = result.issues.filter((issue) => issue.severity === 'fail').map((issue) => issue.id);
    assert.deepEqual(failed.sort(), ['banned-claim', 'banned-term', 'emoji', 'missing-disclaimer'].sort());
    assert.ok(result.issues.every((issue) => issue.fix));
    assert.equal(result.passed, false);
    // Only what a writer can fix goes back to the model
    assert.ok(!revisionNotesFor(result).some((note) => note.ruleId === 'missing-disclaimer'));
  });

  test('platform limits: an X post over 280 characters and a Reel over its length fail', () => {
    const x = reviewContent({ spec: specFor('x', 'post'), body: { text: 'a'.repeat(300), thread: [], cta: '', hashtags: [], media: [], placeholders: [] }, profile: {} });
    assert.ok(x.issues.some((issue) => issue.id === 'too-long' && issue.severity === 'fail'));
    const reel = reviewContent({
      spec: specFor('instagram', 'reel'),
      body: { hook: 'h', scenes: Array.from({ length: 10 }, () => ({ seconds: 10, visual: 'v', voiceover: '', onScreenText: '' })), caption: 'c', cta: 'go', hashtags: ['a', 'b', 'c'], media: [], placeholders: [] },
      profile: {},
    });
    assert.ok(reel.issues.some((issue) => issue.id === 'too-long-video'));
  });

  test('an unfilled fact and an unsourced figure warn without blocking', () => {
    const result = reviewContent({ spec: specFor('linkedin', 'post'), body: { hook: 'Cover starts at ₹1,299 a year', body: 'Licence [[licence-number]]', cta: 'Ask', hashtags: ['a', 'b', 'c'], media: [], placeholders: [] }, profile: {} });
    assert.equal(result.passed, true);
    assert.ok(result.issues.some((issue) => issue.id === 'unfilled-facts'));
    assert.ok(result.issues.some((issue) => issue.id === 'unsourced-figure'));
    const grounded = reviewContent({ spec: specFor('linkedin', 'post'), body: { hook: 'Up 40%', body: '', cta: 'Ask', hashtags: ['a', 'b', 'c'], media: [], placeholders: [] }, profile: {}, grounded: true });
    assert.ok(!grounded.issues.some((issue) => issue.id === 'unsourced-figure'));
  });

  test('a landing page is scored by the same page rules as a crawled page', () => {
    const spec = specFor('website', 'page');
    const body = coerceBody(spec.schema, {
      title: 'Dog insurance in India',
      metaDescription: 'Compare dog insurance in India: what it covers, what it excludes, and how claims work, explained plainly by an independent broker.',
      slug: 'dog-insurance',
      h1: 'Dog insurance that pays the vet',
      intro: 'Dog insurance pays for vet treatment after an illness or accident.',
      sections: [{ heading: 'What does dog insurance cover?', directAnswer: 'Illness, accidents and surgery, up to the sum insured.', body: 'Details vary by insurer.' }],
      faq: [{ question: 'Is it worth it?', answer: 'If a large vet bill would hurt, yes.' }],
      cta: 'Compare plans',
    });
    const result = reviewContent({ spec, body, profile: {} });
    for (const pillar of ['seo', 'aeo', 'geo', 'voice']) assert.equal(typeof result.scores[pillar], 'number', pillar);
  });
});

describe('campaign builder', () => {
  const ctx = { today: '2026-10-02', platforms: ['instagram', 'linkedin'] };

  test('validates the request', () => {
    const request = parseBuildRequest({ objective: 'More pet leads', startDate: '2026-10-05', endDate: '2026-10-25', goals: [{ metric: 'leads', target: '40' }] }, ctx);
    assert.deepEqual(request.channels, ['instagram', 'linkedin'], 'defaults to the brand channels');
    assert.deepEqual(request.goals, [{ metric: 'leads', target: '40' }]);
    assert.throws(() => parseBuildRequest({ startDate: '2026-10-05', endDate: '2026-10-25' }, ctx), /objective/);
    assert.throws(() => parseBuildRequest({ objective: 'x', startDate: '2026-10-25', endDate: '2026-10-05' }, ctx), /on or after/);
    assert.throws(() => parseBuildRequest({ objective: 'x', startDate: '2026-10-05', endDate: '2027-03-01' }, ctx), /at most 92/);
    assert.throws(() => parseBuildRequest({ objective: 'x', startDate: '2026-10-05', endDate: '2026-10-25', channels: ['myspace'] }, ctx), /Unknown channel/);
    assert.throws(() => parseBuildRequest({ objective: 'x', startDate: '2026-10-05', endDate: '2026-10-25', goals: [{ metric: 'vibes' }] }, ctx), /metric/);
  });

  test('sizes the plan to the cadence, within bounds', () => {
    assert.equal(piecesFor({ startDate: '2026-10-05', endDate: '2026-10-25' }, 3), 9);
    assert.equal(piecesFor({ startDate: '2026-10-05', endDate: '2026-10-06' }, 3), 3);
    assert.equal(piecesFor({ startDate: '2026-10-05', endDate: '2026-12-31' }, 10), 20);
  });

  test("keeps pieces on the campaign's channels and dates, and adds the landing page the brief needs", () => {
    const request = parseBuildRequest({ objective: 'Leads', startDate: '2026-10-05', endDate: '2026-10-25', channels: ['instagram'] }, ctx);
    const out = cleanCampaign(
      {
        name: 'Dog month',
        keyMessage: 'Cover that pays the vet',
        landingPage: { needed: true, purpose: 'One place to compare' },
        pieces: [
          { title: 'Reel', angle: 'a', platform: 'tiktok', format: 'dance', date: '2026-10-07', stage: 'awareness', opportunityId: 'o1' },
          { title: 'Late', angle: 'b', platform: 'instagram', format: 'reel', date: '2027-01-01', stage: 'nonsense', opportunityId: '' },
        ],
      },
      request,
      { count: 5, opportunities: [{ id: 'o1', title: 'dog insurance', reasons: ['r'] }] },
    );
    assert.equal(out.pieces[0].platform, 'website', 'landing page first, on the start date');
    assert.equal(out.pieces[0].date, '2026-10-05');
    const reel = out.pieces.find((piece) => piece.title === 'Reel');
    assert.equal(reel.platform, 'instagram');
    assert.ok(['post', 'carousel', 'reel', 'story'].includes(reel.format));
    assert.equal(reel.opportunity.id, 'o1');
    const late = out.pieces.find((piece) => piece.title === 'Late');
    assert.ok(late.date >= '2026-10-05' && late.date <= '2026-10-25', 'an out-of-range date is pulled inside the campaign');
    assert.ok(['awareness', 'consideration', 'conversion'].includes(late.stage));
  });
});

describe('content service guards (no model)', () => {
  const provider = config.ai.provider;
  before(() => {
    config.ai.provider = 'none-in-tests';
  });
  after(() => {
    config.ai.provider = provider;
  });
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme', categories: [] };
  const actor = { type: 'user', id: 'u', username: 'tester' };

  test('writing needs an AI provider, and says so', async () => {
    await assert.rejects(writeOne(site, { platform: 'linkedin', title: 'x' }, actor), /needs an AI provider/);
  });

  test('a dated campaign idea is scheduled only in its own week, on or before its date', async () => {
    const run = await planningStore.researchRuns.insert({
      siteId: site.id,
      status: 'done',
      opportunities: [{ id: 'o', source: 'search', sources: ['search'], title: 'dog cover', score: 70, reasons: ['r'], timing: null }],
      opportunityCount: 1,
    });
    const later = await createIdea(site, { title: 'Week-two piece', platform: 'linkedin' }, actor);
    await planningStore.ideas.update(site.id, later.id, { plannedDate: '2027-01-14' });
    const now = await createIdea(site, { title: 'Week-one piece', platform: 'instagram' }, actor);
    await planningStore.ideas.update(site.id, now.id, { plannedDate: '2027-01-06' });

    const { items } = await generatePlan(site, { weekStart: '2027-01-04', researchRunId: run.id }, actor);
    const placed = items.find((item) => item.ideaId === now.id);
    assert.ok(placed && placed.scheduledDate <= '2027-01-06', 'the dated idea runs on or before its date');
    assert.ok(!items.some((item) => item.ideaId === later.id), 'next week’s idea waits for next week');
    // Writing needs an accepted plan
    const plan = (await planningStore.plans.find({ siteId: site.id }))[0];
    // A provider with a (fake) key, so the plan check is what refuses; it refuses before any call is made.
    // Not the .env key: the keys now live in App settings, and a test must not depend on either.
    const anthropicKey = config.ai.anthropic.apiKey;
    Object.assign(config.ai, { provider: 'anthropic' });
    config.ai.anthropic.apiKey = 'test-key-never-sent';
    await assert.rejects(writePlan(site, plan.id, actor), /Accept the plan first/);
    config.ai.anthropic.apiKey = anthropicKey;
    config.ai.provider = 'none-in-tests';
  });
});
