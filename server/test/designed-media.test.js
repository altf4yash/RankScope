import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { autoMedia, cardSubline } from '../src/services/marketing/media/auto.js';
import { checkWords, designInput, designModels, designPrompt, designProblem, designWords, iconFor, isScene, judgeDesign, nearestRatio, occasionOf, pieceTheme, briefProblem, EXAMPLE_BRIEFS, reservedSentence, frameSentence, designHistory, DESIGN_FORMATS, postLabels, pieceText, letteringRisk } from '../src/services/marketing/media/designed.js';
import { designAspect, drawCard, drawSlides, saveKit, useDesignOption } from '../src/services/marketing/media/index.js';
import { cleanKit, defaultKit, sizeFor } from '../src/services/marketing/media/kit.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { brandPlacement, DEFAULT_PLACE, designBackground, designedHtml, designLayout } from '../src/services/marketing/media/templates.js';
import { _falPollMs } from '../src/services/marketing/premium/fal.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { learningStore } from '../src/store/learningStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** AI-designed posts and carousels. fal.ai and the vision check are stubbed: nothing is called for real. */

const quotes = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const quotedHeadline = (text) => quotes(text)[0];
const quotedRest = (text) => quotes(text).slice(1);

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { media: { ...config.media }, ai: { provider: config.ai.provider, gemini: { ...config.ai.gemini }, maxRetries: config.ai.maxRetries }, fetch: globalThis.fetch };
let dir;
let jpeg;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-designed-'));
  Object.assign(config.media, {
    dir,
    falApiKey: 'fal-test',
    falDesignModel: 'fal-ai/bytedance/seedream/v5/lite/text-to-image',
    falDesignFallbackModel: 'fal-ai/nano-banana-pro',
    cloudflareAccountId: '',
    cloudflareApiToken: '',
    cloudflareAccountId2: '',
    cloudflareApiToken2: '',
    pixabayApiKey: '',
  });
  // The check reads the picture with Gemini here; its key is a stub's, and fetch never leaves the process
  Object.assign(config.ai, { provider: 'gemini', maxRetries: 0 });
  config.ai.gemini.apiKey = 'gemini-test';
  _falPollMs(1);
  _resetBrandKits();
  _resetMediaSpend();
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#f5efe2"><script>document.body.dataset.ready="1"</script></body>', { width: 640, height: 800 });
});
after(async () => {
  Object.assign(config.media, saved.media);
  config.ai.provider = saved.ai.provider;
  config.ai.maxRetries = saved.ai.maxRetries;
  Object.assign(config.ai.gemini, saved.ai.gemini);
  globalThis.fetch = saved.fetch;
  _falPollMs();
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

const kit = { ...defaultKit({ domain: 'acme.in' }), colors: { primary: '#0a773c', accent: '#d82813', dark: '#111827', light: '#f5f7fb' } };

describe('the design prompt and its checks (pure)', () => {
  test('a design letters only short text: a long headline, line or label is drawn another way', () => {
    assert.equal(designProblem({ heading: 'Their *health* deserves a safety net.' }), null);
    assert.match(designProblem({ heading: '' }), /no headline/);
    assert.match(designProblem({ heading: 'x'.repeat(81) }), /over 80 characters/);
    assert.match(designProblem({ heading: 'Short', sub: 'y'.repeat(101) }), /line under the headline/);
    assert.match(designProblem({ heading: 'Short', items: ['a', 'b', 'c', 'd', 'e'] }), /labels/);
    assert.deepEqual(designWords({ heading: 'Their *health* matters', sub: ' Cover  for pets ', items: ['Illness'] }), ['Their health matters', 'Cover for pets', 'Illness']);
  });

  test('labels get friendly icons chosen by code: never a blade for surgery (found 2026-10-21: a kitchen knife beside a puppy)', () => {
    assert.equal(iconFor('Surgery'), 'a stethoscope');
    assert.equal(iconFor('Accident'), 'a first-aid kit with a cross');
    assert.equal(iconFor('Illness'), 'a thermometer');
    assert.equal(iconFor('Vaccination'), 'a shield with a medical cross');
    assert.equal(iconFor('Something else'), 'a simple friendly icon');
    const size = sizeFor('4:5');
    const prompt = designPrompt({ kit, heading: 'What *pet insurance* covers', items: ['Illness', 'Accident', 'Surgery'], subject: 'A fluffy white puppy at home', size, layout: designLayout(size, { logo: true, footer: true }) });
    assert.doesNotMatch(prompt, /knife|blade|scalpel|needle|syringe|blood/i, 'nothing frightening is even named: image models draw the words they read');
    assert.match(prompt, /"Surgery" with a stethoscope/);
    assert.match(prompt, /friendly, reassuring symbols/, 'a medical subject is shown with reassuring symbols');
  });

  test('the prompt names every allowed word and the brand colours, never the brand name, for the artwork band only', () => {
    const size = sizeFor('4:5');
    const layout = designLayout(size, { logo: true, footer: true });
    const prompt = designPrompt({ kit, brand: 'Acme', heading: 'Their *health* deserves a safety net.', sub: 'Cover for happier tomorrows.', subject: 'A dog owner with their golden retriever at home', size, setting: 'India', layout });
    assert.match(prompt, /^A premium Instagram post design, portrait 4:5, one full-bleed photograph covering the whole canvas edge to edge: a warm, real, well-lit place in India/, 'the whole canvas, one photograph, as on the agency posts');
    assert.match(prompt, /Leave room for what is added later: the top-right corner is quiet background with nothing in it, for a small logo badge; the bottom edge shows only floor, rug or table/, 'the template puts its headline upper left, so the logo takes the top right');
    assert.doesNotMatch(prompt, /\d+%/, 'found 2026-10-21: percentages turned into bands and a split picture');
    assert.match(prompt, /softly out of focus, with a small potted plant and a few small hand-drawn hearts\./);
    assert.doesNotMatch(prompt, /cream background|cut out/, 'found 2026-10-21: a cream background plus a photographed scene drew a photo in a box');
    assert.doesNotMatch(prompt, /Acme/, 'given a brand name, a model lettered it and invented a slogan beside it');
    assert.match(prompt, /reading exactly "Their health deserves a safety net\.", the words "health" in #d82813 and the other words in #0a773c/);
    assert.match(prompt, /These are the only words in the image, each spelled exactly: "Their health deserves a safety net\.", "Cover for happier tomorrows\."/);
    assert.match(prompt, /A happy, healthy golden retriever at home, in India\. Exactly one dog, nothing else alive in the picture, big in the lower half, sharp, photorealistic/, 'with a person beside an animal, the person is left out (photoPrompt.js)');
    assert.match(prompt, /In the upper left, on a calm, light, softly blurred part of the photograph, a big, flat, heavy sans-serif headline in tight lines, left-aligned/);
  });

  test('the hero is counted exactly, and a subject with no person in it is kept as written', () => {
    const size = sizeFor('4:5');
    const layout = designLayout(size, { logo: true, footer: true });
    const beagle = designPrompt({ kit, heading: 'Accident', subject: 'A playful beagle puppy on a rug at home', size, layout });
    assert.match(beagle, /A playful beagle puppy on a rug at home, happy and healthy\. Exactly one puppy, nothing else alive/, 'found 2026-10-21: "a beagle puppy" was counted as two animals and drawn as two');
    assert.match(designPrompt({ kit, heading: 'Surgery', subject: 'A happy shih tzu at a vet clinic', size, layout }), /Exactly one dog/);
    assert.match(designPrompt({ kit, heading: 'Illness', subject: '', size, layout }), /Above the headline, a big round soft pastel badge with a thermometer/, 'a one-word item slide gets its icon badge');
  });

  test('Nano Banana takes a ratio; Seedream the exact shape, at least 1024px on the short side, in multiples of 16', () => {
    assert.equal(nearestRatio(1080, 1350), '4:5');
    assert.equal(nearestRatio(1200, 628), '16:9');
    assert.equal(nearestRatio(1080, 1080), '1:1');
    assert.deepEqual(designInput('fal-ai/nano-banana-pro', 'p', { width: 1080, height: 1350 }), { prompt: 'p', aspect_ratio: '4:5', resolution: '1K', num_images: 1 });
    assert.deepEqual(designInput('fal-ai/bytedance/seedream/v5/lite/text-to-image', 'p', { width: 1080, height: 1350 }).image_size, { width: 1088, height: 1344 });
    assert.deepEqual(designInput('fal-ai/bytedance/seedream/v5/lite/text-to-image', 'p', { width: 1200, height: 628 }).image_size, { width: 1952, height: 1024 });
  });

  test('words: every approved word, spelled right, nothing else; case, punctuation and curly quotes do not count', () => {
    const expected = ['Their Health Deserves A Safety Net.', 'Cover for others’ losses'];
    assert.equal(checkWords(expected, ['THEIR HEALTH', 'Deserves a Safety Net', "Cover for others' losses"]).ok, true);
    assert.deepEqual(checkWords(expected, ['Their Helth Deserves A Safety Net.', 'Cover for others’ losses']).missing, ['health']);
    assert.deepEqual(checkWords(expected, ['Their Health Deserves A Safety Net.', 'Cover for others’ losses', 'Call now']).extra, ['call', 'now']);
    assert.deepEqual(checkWords(['A safety net, a promise'], ['A safety net, promise']).missing, ['a'], 'a word used twice must be drawn twice');
  });

  test('the verdict is code’s: any yes from the check, or a word wrong, fails the design', () => {
    const clean = { text: ['Plans compared'], coversBrandAreas: false, sharpTools: false, bloodOrInjury: false, frightening: false, malformed: false, garbled: false };
    assert.deepEqual(judgeDesign(['Plans compared'], clean), { ok: true, usable: true, problems: [], hard: [], notes: [] });
    assert.deepEqual(judgeDesign(['Plans compared'], { ...clean, sharpTools: true }).problems, ['it shows a blade or needle']);
    assert.deepEqual(judgeDesign(['Plans compared'], { ...clean, coversBrandAreas: true, text: ['Plans compred'] }).problems, ['missing or misspelt: compared', 'words not asked for: compred', 'it runs into the logo, the contact bar or the text panel']);
    // Found 2026-10-22: 11 of 12 designs on one piece were refused, most for things that needed a note, not a redraw
    const soft = judgeDesign(['Plans compared'], { ...clean, unfinished: true, offTopic: true, text: ['Plans compared', 'policy'] }, { allowed: 'Compare the policy wording before you buy.' });
    assert.deepEqual([soft.ok, soft.usable, soft.hard], [false, true, []], 'a judgement call is a note on a usable design');
    assert.match(soft.notes.join(' | '), /unfinished.*\| it does not show what the post is about.*\| it also shows the post's own words: policy/);
    const invented = judgeDesign(['Plans compared'], { ...clean, text: ['Plans compared', 'Get a quote'] }, { allowed: 'Compare the policy.' });
    assert.deepEqual([invented.usable, invented.hard], [false, ['words not asked for: get, a, quote']], 'a word nobody approved is a real defect');
    // Found 2026-10-23: a Diwali design lettered perfectly was refused (and paid for again) for leaving out its badges
    const expected = ['Diwali can be noisy.', 'Indoors', 'Quiet corner', 'Secure'];
    const left = judgeDesign(expected, { ...clean, text: ['Diwali can be noisy.'] }, { optional: ['Indoors', 'Quiet corner', 'Secure'] });
    assert.deepEqual([left.usable, left.hard, left.notes], [true, [], ['it left out the badge words: indoors, quiet, corner, secure']], 'a left-out badge is a note');
    const misspelt = judgeDesign(expected, { ...clean, text: ['Diwali can be noisy.', 'Indoors', 'Quiet corner', 'Secrue'] }, { optional: ['Indoors', 'Quiet corner', 'Secure'] });
    assert.equal(misspelt.usable, false, 'a misspelt badge is still a real defect');
    assert.deepEqual(judgeDesign(expected, { ...clean, text: ['Diwali can', 'Indoors', 'Quiet corner', 'Secure'] }, { optional: ['Indoors', 'Quiet corner', 'Secure'] }).hard, ['missing or misspelt: be, noisy'], 'the headline is never optional');
    assert.equal(judgeDesign(['Plans compared'], { ...clean, malformed: true }).usable, false);
    assert.equal(judgeDesign(['Plans compared'], null).ok, false, 'no report is a failed check');
    assert.deepEqual(judgeDesign(['Plans compared'], { ...clean, unfinished: true }).problems, ['it looks unfinished (empty areas, a boxed photo, a cut-off subject or a lone object)'], 'found 2026-10-21: a boxed photo read as cut off; judged as finish, not as one style');
  });

  test('found 2026-10-21: "Diwali traffic is no joke." got a lone car key; an object idea now sits inside a scene of the headline, with its occasion', () => {
    assert.equal(isScene('a car key'), false);
    assert.equal(isScene('A happy golden retriever at home'), true);
    assert.equal(isScene('A driver in Mumbai traffic'), true);
    assert.equal(isScene(''), false);
    assert.deepEqual(occasionOf('Before the Diwali Drive: A Motor Insurance Checklist')?.name, 'Diwali');
    assert.equal(occasionOf('Monsoon car care tips')?.name, 'the monsoon');
    assert.equal(occasionOf('What a broker does'), null);
    const size = sizeFor('4:5');
    const prompt = designPrompt({ kit, heading: 'Diwali traffic is *no joke.*', subject: 'a car key', theme: 'Before the Diwali Drive: A Motor Insurance Checklist', size, setting: 'India', layout: designLayout(size, { logo: true, footer: true }) });
    assert.match(prompt, /A subject that shows exactly what the headline says \("Diwali traffic is no joke\."\), in India, with a car key as a detail, big in the lower half, sharp, photorealistic/);
    assert.match(prompt, /softly out of focus, with a few small glowing diyas, marigold flowers and tiny warm sparkles\./, 'the occasion dresses the scene');
    assert.equal(pieceTheme({ title: 'Diwali drive', body: { hook: 'Traffic!', caption: 'x'.repeat(400) } }).length, 'Diwali drive. Traffic!. '.length + 300);
  });

  test("the art director's brief is checked by code: the headline quoted exactly, no other quoted words, nothing frightening, no brand", () => {
    const words = ['Their Health Deserves A Safety Net.', 'Pet insurance for happier, healthier tomorrows.'];
    assert.equal(briefProblem(EXAMPLE_BRIEFS[0].prompt, { words }), null, 'the hand-written prompt that gave a premium design passes');
    assert.equal(briefProblem('A design.', { words }), 'too short');
    const without = EXAMPLE_BRIEFS[0].prompt.replace('"Their Health Deserves A Safety Net."', 'the headline');
    assert.equal(briefProblem(without, { words }), 'it does not quote the headline exactly');
    assert.match(briefProblem(`${EXAMPLE_BRIEFS[0].prompt} A sticker reading "Get a quote".`, { words }), /quotes words that are not approved \("Get a quote"\)/, 'whatever is quoted gets lettered');
    assert.match(briefProblem(EXAMPLE_BRIEFS[0].prompt.replace('happy and relaxed', 'happy and relaxed in a little smoke'), { words }), /"smoke"/, 'found 2026-10-21: mist at a car read like trouble');
    assert.match(briefProblem(EXAMPLE_BRIEFS[0].prompt.replace('a fluffy cream rug', 'a fluffy cream rug beside a needle'), { words }), /"needle"/);
    assert.equal(briefProblem(EXAMPLE_BRIEFS[0].prompt.replace('Instagram post design', 'Instagram post design for Acme Insurance'), { words, brand: 'Acme Insurance' }), 'it names the brand');
    assert.equal(reservedSentence({ reserved: { top: 0.124, bottom: 0.11 }, logoH: 112, footH: 100, panelH: 0 }, { corner: 'top-right' }), 'Leave room for what is added later: the top-right corner is quiet background with nothing in it, for a small logo badge; the bottom edge shows only floor, rug or table, with no face, paw or words, for a contact strip. The design still runs to every edge, with no bands, boxes or empty strips.');
    assert.match(reservedSentence({ reserved: { top: 0.12, bottom: 0.4 }, logoH: 112, footH: 100, panelH: 360 }), /the top-left corner .*; the lower third is quiet too, with every word and the main face above it, for a text card\./, 'a slide tells the model where its text card goes');
    assert.match(frameSentence({ logoH: 112, footH: 100, panelH: 360 }, { counter: true }), /choose the corner away from your headline, give it in `logoCorner`.*a white text card over the lower third.*a small slide number in the other top corner/, 'the user, 2026-10-22: it has to know where to put what');
    assert.equal(reservedSentence({ reserved: { top: 0, bottom: 0 } }), '');
    assert.ok(EXAMPLE_BRIEFS.every((example) => !briefProblem(example.prompt, { words: [quotedHeadline(example.prompt), ...quotedRest(example.prompt)] })), 'every example passes the brief check');
    assert.equal(new Set(EXAMPLE_BRIEFS.map((example) => example.format)).size, EXAMPLE_BRIEFS.length, 'the user, 2026-10-21: no fixed layout; each example shows a different format');
    assert.ok(DESIGN_FORMATS.length >= 8);
    assert.deepEqual(designModels('seed'), ['seed', 'seed'], 'one drawing, one more only after a hard defect; no automatic $0.15 backup (found 2026-10-22: it emptied the fal balance)');
  });

  test('code places the logo and the contact bar around what the model drew (found 2026-10-21: a good design was thrown away because its headline sat where the logo goes)', () => {
    const size = sizeFor('4:5');
    const options = { logoAspect: 784 / 242, clear: false, tagline: 'Because their tomorrow matters', footer: true };
    assert.deepEqual(brandPlacement(size, options, []), DEFAULT_PLACE, 'nothing in the way: the usual corner, the tagline and the full bar');
    // The Diwali design: a headline from 6% down, 10% to 72% across; the dog low and wide, the floor clear
    const diwali = [{ what: 'headline', top: 6, left: 10, bottom: 23, right: 72 }, { what: 'subline', top: 27, left: 10, bottom: 30, right: 71 }, { what: 'dog', top: 58, left: 8, bottom: 82, right: 92 }];
    const place = brandPlacement(size, options, diwali);
    assert.equal(place.logo.align, 'right', 'the logo moves to the clear top-right corner');
    assert.equal(place.bar, 'full');
    assert.equal(place.logo.tagline, false, 'the tagline goes when it does not fit beside the logo there');
    const lowHero = brandPlacement(size, options, [{ what: 'dog', top: 50, left: 0, bottom: 97, right: 45 }]);
    assert.equal(lowHero.bar, 'right', 'a subject filling the bottom left gets a compact contact pill on the right');
    // Found 2026-10-21: a headline across the top left and a checklist card across the top right left no corner,
    // and the logo was stamped over the headline; it now goes into the contact bar, as on an agency's footer strip
    assert.deepEqual(brandPlacement(size, options, [{ what: 'headline', top: 1, left: 1, bottom: 30, right: 99 }]).logo, { align: 'bar', scale: 1, tagline: false });
    assert.equal(brandPlacement(size, options, [{ what: 'headline', top: 1, left: 1, bottom: 30, right: 99 }, { what: 'bed', top: 80, left: 0, bottom: 100, right: 100 }]).bar, 'full', 'a busy bottom edge still gets the bar; the second look judges what it covers');
    assert.equal(brandPlacement(size, { ...options, footer: false }, [{ what: 'headline', top: 1, left: 1, bottom: 30, right: 99 }]), null, 'no corner and no bar: the try fails');
    const inBar = designedHtml({ kit: { ...kit, phone: '8470067555', footer: 'acme.in' }, size, assets: { fonts: { heading: 'data:font/woff2;base64,', body: 'data:font/woff2;base64,' }, logo: 'data:image/png;base64,AA==', photo: null }, art: 'data:image/jpeg;base64,AA==', place: { logo: { align: 'bar', scale: 1, tagline: false }, counter: 'right', bar: 'full' } });
    assert.equal(inBar.split('data:image/png;base64,AA==').length - 1, 1, 'the logo is drawn once, inside the bar');
    assert.notEqual(brandPlacement(size, { ...options, panel: true }, [{ what: 'dog', top: 60, left: 10, bottom: 85, right: 90 }]), null, 'found 2026-10-22: a slide whose subject runs behind its text card is not refused (the card is meant to lie over it)');
    assert.equal(brandPlacement(size, { ...options, prefer: 'right' }, []).logo.align, 'right', 'the corner the art director kept quiet comes first');
    assert.match(designedHtml({ kit: { ...kit, phone: '8470067555', footer: 'acme.in' }, size, assets: { fonts: { heading: 'data:font/woff2;base64,', body: 'data:font/woff2;base64,' }, logo: null, photo: null }, art: 'data:image/jpeg;base64,AA==', place: { ...DEFAULT_PLACE, bar: 'right' } }), /border-radius:999px/, 'the compact pill is drawn');
  });

  test('found 2026-10-21: the picture must say what the post is about; badge labels come word for word from the post', () => {
    const row = { title: 'A calm Diwali for your pets', body: { hook: 'Diwali can feel loud for pets.', caption: 'Make a safe room with their bed.\nPlay calm music.\nKeep an ID tag on.', slides: [{ heading: 'Quiet corner', body: 'Away from windows' }] } };
    const text = pieceText(row);
    assert.match(text, /Quiet corner/);
    assert.deepEqual(postLabels(['Safe room', 'Calm music.', 'ID tag', 'Free treats'], text), ['Safe room', 'Calm music', 'ID tag'], 'a label with a word the post never says ("Free") is dropped');
    assert.deepEqual(postLabels(['Make a safe room now', 'safe room', 'Safe room'], text), ['safe room'], 'over three words, or the same label twice, is dropped');
    assert.deepEqual(postLabels('Safe room', text), []);
    assert.ok(EXAMPLE_BRIEFS.some((example) => example.format === 'story-prop' && /calculator/.test(example.prompt)), 'the examples show a prop that names the topic, as the agency posts do');
  });

  test('the art director learns from the brand: the formats it used lately, and the briefs of designs a person approved', () => {
    const design = (format, brief) => [{ type: 'image', drawn: { template: 'designed', format, brief } }];
    const rows = [
      { id: 'a', updatedAt: '2026-10-01', approvalStatus: 'approved', media: design('festive-greeting', 'A festive design.') },
      { id: 'b', updatedAt: '2026-10-03', approvalStatus: 'pending', media: design('Bold Type Poster', 'A poster.') },
      { id: 'c', updatedAt: '2026-10-02', status: 'published', media: design('3d-illustration', 'A clay scene.') },
      { id: 'd', updatedAt: '2026-10-04', media: [{ type: 'image', drawn: { template: 'poster' } }] },
    ];
    assert.deepEqual(designHistory(rows), {
      recent: ['bold-type-poster', '3d-illustration', 'festive-greeting'],
      liked: [{ format: '3d-illustration', prompt: 'A clay scene.' }, { format: 'festive-greeting', prompt: 'A festive design.' }],
    });
    assert.deepEqual(designHistory([]), { recent: [], liked: [] });
  });

  test("the line under a designed card's headline is the piece's own sentence, never a disclaimer, a hashtag or a list item", () => {
    const row = { title: 'Pets and Diwali', body: { hook: 'Diwali is bright, but loud for pets.', caption: 'Diwali is bright, but loud for pets.\nFirecrackers can upset dogs and cats for hours.\n\n✅ Keep them indoors with a cosy corner\n\nInsurance is the subject matter of solicitation.\n\n#Diwali #PetCare' } };
    assert.equal(cardSubline(row, { disclaimers: ['Insurance is the subject matter of solicitation.'] }), 'Firecrackers can upset dogs and cats for hours.');
    assert.equal(cardSubline({ body: { caption: 'Insurance is the subject matter of solicitation. #pets' } }, { disclaimers: ['Insurance is the subject matter of solicitation.'] }), '', 'a disclaimer is never the line');
    assert.equal(cardSubline({ body: { caption: 'Short. https://example.com/a-long-link-to-read-more-about-this-thing' } }), '');
  });

  test('a designed image is tall 4:5 whenever the format takes it; a slide keeps a text panel only when it has body text', () => {
    assert.equal(designAspect('1.91:1 or 4:5'), '4:5');
    assert.equal(designAspect('1:1'), '1:1');
    const plain = designLayout(sizeFor('4:5'), { logo: true, footer: true });
    const slide = designLayout(sizeFor('4:5'), { logo: true, footer: true, panel: true });
    assert.equal(plain.panelH, 0);
    assert.ok(slide.panelH > 300);
    assert.deepEqual(plain.art, { top: 0, height: 1350, width: 1080 }, 'the model draws the whole canvas (found 2026-10-21: drawn as a band it came out small and boxed)');
    assert.ok(plain.reserved.top > 0.1 && plain.reserved.top < 0.15 && plain.reserved.bottom > 0.08 && plain.reserved.bottom < 0.14, 'the logo bar and the contact bar are kept plain');
    assert.ok(slide.reserved.bottom > plain.reserved.bottom + 0.2, 'a slide keeps room for its text panel too');
    assert.equal(cleanKit({ autoPhotoSource: 'designed' }).autoPhotoSource, 'designed');
    // Found 2026-10-21: the kit's cool #f5f7fb made production designs pale; a warm light colour is kept
    assert.equal(designBackground({ colors: { light: '#f5f7fb' } }), '#fbf5ea');
    assert.equal(designBackground({ colors: { light: '#FDF8F0' } }), '#fdf8f0');
    assert.equal(designBackground({ colors: {} }), '#fbf5ea');
  });
});

/**
 * fal and Gemini, stubbed. fal remembers the words each design was asked for; the "vision model" reads back
 * those words, unless `read` says otherwise for that try (a misspelling, a blade).
 */
function stubServices({ reads = [], brief = null, labels = null } = {}) {
  const calls = { designs: [], checks: 0, covers: 0, briefs: 0, prompts: [], asked: [] };
  let words = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://queue.fal.run/') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      calls.designs.push(u.replace('https://queue.fal.run/', ''));
      calls.prompts.push(body.prompt);
      // The prompt's last sentence lists the allowed words
      // (a picture lettered by code is asked for no words at all)
      const listed = body.prompt.split('These are the only words in the image, each spelled exactly: ')[1];
      words = listed ? [...new Set(listed.split('. No other words')[0].match(/"([^"]+)"/g).map((quoted) => quoted.slice(1, -1)))] : [];
      return Response.json({ request_id: 'r1', status_url: 'https://queue.fal.run/x/requests/r1/status', response_url: 'https://queue.fal.run/x/requests/r1' });
    }
    if (u.endsWith('/requests/r1/status')) return Response.json({ status: 'COMPLETED' });
    if (u.endsWith('/requests/r1')) return Response.json({ images: [{ url: 'https://v3.fal.media/files/design.jpg' }] });
    if (u === 'https://v3.fal.media/files/design.jpg') return new Response(jpeg);
    if (u.includes('generativelanguage.googleapis.com')) {
      const body = JSON.parse(init.body);
      const pictures = body.contents[0].parts.filter((part) => part.inline_data).length;
      // The art director (text only): the whole image prompt, quoting the headline it was given
      if (pictures === 0) {
        calls.briefs += 1;
        const asked = body.contents[0].parts[0].text;
        calls.asked.push(asked);
        const headline = /Headline \(drawn exactly, these words only\): "([^"]+)"/.exec(asked)?.[1] ?? '';
        const prompt = brief ?? `A premium Instagram post design, portrait 4:5. Warm cream background with soft rounded pastel shapes and a few small festive touches. A smiling family in their hatchback on a festive evening road, photorealistic, cut out cleanly and placed in the lower right, big. In the upper left, a bold chunky headline reading exactly "${headline}".`;
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ story: 'A dog hiding from fireworks', format: 'lifestyle-photo', prompt, ...(labels ? { labels } : {}) }) }] }, finishReason: 'STOP' }], usageMetadata: {} });
      }
      assert.equal(pictures, 1, 'each look sees one image');
      // The second look, at the stamped design: answers for the same try
      if (body.contents[0].parts.some((part) => /placed on top of it/.test(part.text ?? ''))) {
        calls.covers += 1;
        const cover = { coversBrandAreas: reads[calls.checks - 1]?.coversBrandAreas ?? false };
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(cover) }] }, finishReason: 'STOP' }], usageMetadata: {} });
      }
      const override = reads[calls.checks] ?? {};
      calls.checks += 1;
      const report = { text: words, busy: [], sharpTools: false, bloodOrInjury: false, frightening: false, malformed: false, garbled: false, unfinished: false, ...override };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(report) }] }, finishReason: 'STOP' }], usageMetadata: {} });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return calls;
}

describe('AI-designed posts in a piece (headless Chrome, stubbed fal and check)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const post = async () => {
    const media = [{ type: 'image', description: 'A happy dog at home', aspectRatio: '', altText: '' }];
    return contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Cover', body: { caption: 'Their health deserves a safety net.', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
  };

  test('a design that passes its check becomes the card: AI-marked, checked, and its spend recorded', async () => {
    await saveKit(site, { premiumMonthlyUsd: 5, footer: 'acme.in' }, person);
    const calls = stubServices();
    const row = await post();
    const updated = await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    const card = updated.media[0];
    assert.deepEqual([card.width, card.height, card.aiGenerated, card.drawn.template, card.drawn.checked, card.drawn.model], [1080, 1350, true, 'designed', true, 'fal-ai/bytedance/seedream/v5/lite/text-to-image']);
    assert.deepEqual(calls.designs, ['fal-ai/bytedance/seedream/v5/lite/text-to-image']);
    const spent = await mediaSpendStore.find({ siteId: site.id, contentId: row.id });
    assert.deepEqual(spent.map((entry) => [entry.provider, entry.costUsd]), [['fal', 0.035]]);
  });

  test('a design is drawn once; only a hard defect pays for one more drawing, judgement calls go to the approver as notes', async () => {
    const seed = 'fal-ai/bytedance/seedream/v5/lite/text-to-image';
    const again = stubServices({ reads: [{ text: ['Their helth deserves a safety net.'] }] });
    const row = await post();
    const updated = await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    assert.equal(updated.media[0].drawn.model, seed, 'a misspelt headline is a real defect: one more drawing');
    assert.deepEqual(again.designs, [seed, seed]);
    assert.deepEqual((await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).map((entry) => entry.costUsd), [0.035, 0.035], 'both tries were paid for and recorded');
    // Found 2026-10-22: paying to letter a misspelt headline again misspelt it again; the redraw has no words and code letters it
    assert.match(again.asked[1], /The headline is lettered by the app over your picture, not by the image model: Their health deserves a safety net\./);
    assert.match(again.prompts[1], /No words, letters, numbers, logos, signatures or watermarks anywhere in the image\.$/);
    assert.equal(updated.media[0].drawn.lettering, 'code');

    // A risky headline (a list, cut off) is lettered by code from the first drawing: nothing is paid to misspell it
    const risky = stubServices();
    const riskyRow = await post();
    const riskyCard = (await drawCard(site, riskyRow.id, { template: 'designed', heading: 'Diyas, fairy lights, candles, crackers…' }, person)).media[0];
    assert.deepEqual([riskyCard.drawn.lettering, risky.designs.length], ['code', 1]);
    assert.doesNotMatch(risky.prompts[0], /These are the only words/);
    assert.deepEqual(letteringRisk({ heading: 'Diyas, fairy lights, candles, crackers…' }), ['a list', 'a cut-off headline']);
    assert.deepEqual(letteringRisk({ heading: 'Their *health* deserves a safety net.', sub: 'Cover for happier tomorrows.' }), [], 'a short, plain headline is lettered by the AI, as on the agency posts');
    assert.deepEqual(letteringRisk({ heading: 'Know your deductibles', sub: 'x'.repeat(80) }), ['a long word', 'a long line under it']);

    // Found 2026-10-22: judgement calls redrew good designs and emptied the fal balance; now they are notes
    const noted = stubServices({ reads: [{ unfinished: true, offTopic: true }] });
    const notedRow = await post();
    const card = (await drawCard(site, notedRow.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*' }, person)).media[0];
    assert.deepEqual(noted.designs, [seed], 'one drawing, nothing more spent');
    assert.equal(noted.briefs, 1);
    assert.match(card.drawn.notes.join(' | '), /unfinished.*\| it does not show what the post is about/, 'the approver sees what the check thought');

    stubServices({ reads: [{ sharpTools: true }, { frightening: true }] });
    const other = await post();
    await assert.rejects(drawCard(site, other.id, { template: 'designed', heading: 'What pet insurance covers' }, person), (err) => err.status === 422 && /blade or needle/.test(err.message) && /frighten/.test(err.message));
    const refused = await contentStore.items.get(site.id, other.id);
    assert.equal(refused.media[0].url, undefined, 'nothing unchecked goes on the piece by itself');
    // ...but every design paid for is kept to choose from, newest first, with what the check found
    assert.equal(refused.designOptions.length, 2, 'the user, 2026-10-21: "we paid for this", never thrown away');
    assert.deepEqual(refused.designOptions.map((option) => [option.passed, option.usable]), [[false, false], [false, false]]);
    assert.match(refused.designOptions[1].problems.join(' '), /blade or needle/, 'the first try is last');
    assert.ok(refused.designOptions.every((option) => /\/api\/public\/media\/[0-9a-f]{32}\.jpg$/.test(option.url) && option.rawUrl && option.slot.kind === 'card'));
    const chosen = await useDesignOption(site, other.id, { optionId: refused.designOptions[1].id }, person);
    assert.equal(chosen.media[0].url, refused.designOptions[1].url, 'a person can still choose one');
    assert.deepEqual([chosen.media[0].drawn.checked, chosen.media[0].drawn.option, chosen.media[0].aiGenerated], [false, refused.designOptions[1].id, true]);
    assert.equal(chosen.designOptions.length, 2, 'choosing one keeps the others');
    await assert.rejects(useDesignOption(site, other.id, { optionId: 'nope' }, person), (err) => err.status === 404);
  });

  test("the art director's brief is drawn as written, closed by code's rules; one that breaks a rule falls back to the template", async () => {
    const calls = stubServices();
    const row = await post();
    await drawCard(site, row.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*', subject: 'a car key' }, person);
    assert.match(calls.prompts[0], /^A premium Instagram post design, portrait 4:5\. .*A smiling family in their hatchback on a festive evening road/, 'Claude’s whole prompt, as written by hand in the tests');
    assert.match(calls.prompts[0], /Leave room for what is added later.* These are the only words in the image, each spelled exactly: "Diwali traffic is no joke\."/, 'code closes it with the plain areas and the only words');
    assert.doesNotMatch(calls.prompts[0], /a car key/);
    const card = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.match(card.drawn.brief, /^A premium Instagram post design/, 'the brief that was drawn is kept with the image');
    assert.equal(card.drawn.format, 'lifestyle-photo', 'and its format, so the next design can choose another');
    assert.match(calls.asked[0], /starting points only, never limits/);

    const next = await post();
    await drawCard(site, next.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*' }, person);
    assert.match(calls.asked[1], /This brand's latest designs used, newest first: lifestyle-photo/, 'the art director knows what the feed already has');

    const unsafe = stubServices({ brief: 'A premium Instagram post design, portrait 4:5. A car crash on a busy road at night with a shattered windscreen, photorealistic, big. In the upper left, a bold chunky headline reading exactly "Diwali traffic is no joke." in deep green, with lots of detail.' });
    const second = await post();
    await drawCard(site, second.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*', subject: 'a car key' }, person);
    assert.doesNotMatch(unsafe.prompts[0], /crash/, 'a frightening brief never reaches the image model');
    assert.match(unsafe.prompts[0], /A subject that shows exactly what the headline says \("Diwali traffic is no joke\."\)/, 'the code template is drawn instead');
  });

  test("the art director's labels are allowed words of the design, and the check is told what the post is about", async () => {
    const calls = stubServices({
      labels: ['Calm music', 'Brand new'],
      brief: 'A premium Instagram post design, portrait 4:5, one bright photograph filling the whole canvas: exactly one beagle peeks out from under a soft blanket on a sofa, big and close, while colourful sparkles glow in the window behind. In the upper left, a big, flat, heavy headline reading exactly "Their health deserves a safety net." in deep green. Two badges read exactly "Calm music" (a music note) and more.',
    });
    const media = [{ type: 'image', description: 'A dog at home', aspectRatio: '', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Diwali and pets', body: { caption: 'Their health deserves a safety net. Play calm music on Diwali night.', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const updated = await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    assert.match(calls.prompts[0], /These are the only words in the image, each spelled exactly: "Their health deserves a safety net\.", "Calm music"\./, 'a label from the post joins the words; one that is not ("Brand new") never does');
    assert.deepEqual(updated.media[0].drawn.labels, ['Calm music']);
    assert.equal(updated.media[0].drawn.story, 'A dog hiding from fireworks');
  });

  test("the art director learns from the brand's own designs: its best ones replace the hand-written examples, with what to avoid", async () => {
    const lessons = await learningStore.designLessons.insert({
      siteId: site.id,
      lessons: {
        best: ['a', 'b', 'c'].map((id, index) => ({ contentId: id, format: 'checklist', prompt: 'Learned brief ' + index, story: 'Tips', why: '160% of a typical Instagram post' })),
        avoid: ['A person rejected "Before and after" (split-contrast format), saying: "Too dark"'],
        formats: [{ format: 'checklist', ratio: 1.4, count: 2 }],
        market: { notes: [{ note: 'Warm, bright home photos with the pet close to the camera' }], at: new Date().toISOString() },
      },
      summary: 'x',
    });
    const calls = stubServices();
    const row = await post();
    await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    assert.match(calls.asked[0], /Designs that worked for this brand, ranked by their real results .*1\. \[checklist, 160% of a typical Instagram post\] Learned brief 0/);
    assert.match(calls.asked[0], /What to avoid, from this brand's own results: - A person rejected "Before and after"/);
    assert.match(calls.asked[0], /Formats doing best for this brand so far: checklist \(140% of a typical post over 2 posts\)/);
    assert.match(calls.asked[0], /How posts in this market are designed now \(from this week's research, with sources; ideas, not rules.*- Warm, bright home photos with the pet close to the camera/);
    assert.doesNotMatch(calls.asked[0], /Examples of the standard/, 'with three of its own, the hand-written examples are no longer shown');
    await learningStore.designLessons.remove(site.id, lessons.id);
  });

  test('the media agent designs when the kit asks, and falls back to the brand poster when a design cannot be made', async () => {
    await saveKit(site, { autoPhotoSource: 'designed', premiumMonthlyUsd: 5 }, person);
    stubServices();
    const first = await post();
    await autoMedia(site, first.id);
    assert.equal((await contentStore.items.get(site.id, first.id)).media[0].drawn.template, 'designed');

    // No budget: the design is refused before anything is spent, and the piece still gets its picture
    await saveKit(site, { premiumMonthlyUsd: 0 }, person);
    const calls = stubServices();
    const second = await post();
    await autoMedia(site, second.id);
    const row = await contentStore.items.get(site.id, second.id);
    assert.equal(row.media[0].drawn.template, 'poster');
    assert.match(row.mediaAgent.note, /No AI design .*premium budget/);
    assert.deepEqual(calls.designs, [], 'nothing was asked of fal');
  });

  test('a carousel: each slide designed with its body on a code-drawn panel; a slide that fails is drawn by code', async () => {
    await saveKit(site, { premiumMonthlyUsd: 5 }, person);
    // Slide 2's two Seedream tries both have a hard defect; slides 1 and 3 pass first time
    stubServices({ reads: [{}, { garbled: true }, { garbled: true }, {}] });
    const slides = [
      { heading: 'Which cover fits your car?', body: '' },
      { heading: 'Third-party', body: 'Covers your legal liability to others. It does not cover your own vehicle.' },
      { heading: 'Compare plans', body: 'Talk to a real advisor.' },
    ];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'carousel', title: 'Motor cover', body: { caption: 'Which cover?', slides }, text: 'x', media: [], hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const result = await drawSlides(site, row.id, { designed: true }, person);
    assert.deepEqual(result.media.map((item) => item.drawn.template), ['designed', 'slide', 'designed']);
    assert.equal(result.designed, 2);
    assert.match(result.notes[0], /^slide 2: .*garbled/);
  });
});
