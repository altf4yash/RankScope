import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider, visionProvider } from '../../ai/aiClient.js';
import { falDownload, falRun, isFalConfigured } from '../premium/fal.js';
import { assertBudget, designPrice, recordSpend } from '../premium/index.js';
import { imageInfo } from '../publishing/media.js';
import { contrast } from '../tools/plan.js';
import { animalsIn, hasAnimal, withoutPeople } from './photoPrompt.js';
import { convertToJpeg, renderJpeg } from './render.js';
import { designedHtml, designLayout, headlineParts, markColor } from './templates.js';

/**
 * AI-designed images (premium, fal.ai): the model draws the whole design, its artwork and its headline in
 * chunky 3D letters, a short line under it and short icon labels, the way an agency's posts look. Plain
 * code-drawn text cannot match that, but a model can misspell, so nothing it draws is trusted:
 *
 *   1. the prompt names the only words allowed, and keeps the logo and footer areas free (designLayout)
 *   2. code stamps what must be exact on top: the logo, the phone and website, a slide's body text
 *   3. a vision model transcribes the words it sees and answers yes/no questions about the picture;
 *      code compares the words with the approved ones and decides (checkWords, judgeDesign)
 *   4. a design that fails goes to the backup model; when both fail the caller draws the brand poster
 *
 * Nothing frightening is named in the prompt (image models draw the words they read): code picks a
 * reassuring icon for each label (iconFor), and the check rejects any blade, needle, blood or injury.
 */

/** What the model may letter: longer text is drawn by code (a slide's body) or the card is not designed. */
export const DESIGN_LIMITS = { heading: 80, headingWords: 12, sub: 100, item: 22, items: 4 };

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** The words a design will letter, as given (the headline without its *stars*). Pure. */
export function designWords({ heading = '', sub = '', items = [] } = {}) {
  return [squash(heading).replace(/\*/g, ''), squash(sub), ...items.map(squash)].filter(Boolean);
}

/** Why a design cannot letter this text, or null when it can. Pure. */
export function designProblem({ heading = '', sub = '', items = [] } = {}) {
  const head = squash(heading).replace(/\*/g, '');
  if (!head) return 'it has no headline';
  if (head.length > DESIGN_LIMITS.heading || head.split(' ').length > DESIGN_LIMITS.headingWords) return `the headline is over ${DESIGN_LIMITS.heading} characters or ${DESIGN_LIMITS.headingWords} words`;
  if (squash(sub).length > DESIGN_LIMITS.sub) return `the line under the headline is over ${DESIGN_LIMITS.sub} characters`;
  if (items.length > DESIGN_LIMITS.items || items.some((item) => squash(item).length > DESIGN_LIMITS.item)) return `the labels are over ${DESIGN_LIMITS.items} or longer than ${DESIGN_LIMITS.item} characters`;
  return null;
}

// A label's icon, chosen by code: friendly symbols for anything medical or alarming (found 2026-10-21: asked
// for "a scalpel" for "Surgery", a model drew a kitchen knife beside a puppy). First match wins.
const ICONS = [
  [/\b(surger|operat|treatment|hospital|vet|doctor|medical|health|check-?up|consult)/i, 'a stethoscope'],
  [/\b(accident|injur|emergenc|crash|damage)/i, 'a first-aid kit with a cross'],
  [/\b(ill|sick|disease|fever|infection)/i, 'a thermometer'],
  [/\b(vaccin|injection|immuni)/i, 'a shield with a medical cross'],
  [/\b(dental|teeth|tooth)/i, 'a smiling tooth'],
  [/\b(death|loss|life|bereave)/i, 'a heart'],
  [/\b(theft|stolen|lost|security)/i, 'a padlock'],
  [/\b(claim|document|policy|form|paper)/i, 'a clipboard with a tick'],
  [/\b(price|cost|premium|save|saving|money|pay)/i, 'a coin with a rupee sign'],
  [/\b(travel|trip|journey)/i, 'a suitcase'],
  [/\b(home|house|property)/i, 'a house'],
  [/\b(car|bike|vehicle|motor)/i, 'a car'],
  [/\b(fast|quick|instant|time|speed)/i, 'a clock'],
  [/\b(support|help|advisor|advice|call)/i, 'a chat bubble'],
];

/** The icon drawn above a label. Pure. */
export function iconFor(label) {
  return ICONS.find(([pattern]) => pattern.test(String(label ?? '')))?.[1] ?? 'a simple friendly icon';
}

const PERSON = /\b(owner|parent|person|people|man|woman|men|women|family|child|children|kid|boy|girl|vet|doctor|advisor|customer|driver|rider|commuter|couple)s?\b/i;
const PLACE = /\b(home|house|room|street|road|traffic|city|town|village|office|clinic|hospital|park|garden|kitchen|highway|market|shop|store|beach|temple|school|car park|parking|festival|celebration)\b/i;

/**
 * Whether a photo idea is already a scene (a person, an animal or a place in it, or a sentence long enough to
 * describe one), or just an object. Found 2026-10-21: "Diwali traffic is no joke." got the writer's idea "a car
 * key" as its hero, a lone key on a blank background, where the headline asked for Indian traffic at Diwali. Pure.
 */
export function isScene(subject) {
  const text = squash(subject);
  return Boolean(text) && (hasAnimal(text) || PERSON.test(text) || PLACE.test(text) || text.split(' ').length >= 8);
}

// Occasions a piece can be about, and how each one looks in a picture. Fixed-date and moving festivals alike: only
// their look is here, never a date (dates come from the planner). First match wins.
const OCCASIONS = [
  [/\b(diwali|deepavali|dhanteras)\b/i, 'Diwali', 'glowing diyas, marigold garlands and warm string lights in a festive evening glow'],
  [/\bholi\b/i, 'Holi', 'soft clouds of bright coloured powder and cheerful festive colours'],
  [/\b(navratri|garba|dandiya|durga puja)\b/i, 'Navratri', 'marigolds, festive lights and colourful traditional patterns'],
  [/\b(dussehra|dasara|vijayadashami)\b/i, 'Dussehra', 'marigolds, festive lights and a warm celebratory evening'],
  [/\b(ganesh chaturthi|ganeshotsav)\b/i, 'Ganesh Chaturthi', 'marigold flowers, festive lights and a joyful celebration'],
  [/\b(raksha bandhan|rakhi)\b/i, 'Raksha Bandhan', 'colourful rakhi threads and a warm family moment'],
  [/\b(onam)\b/i, 'Onam', 'a flower rangoli (pookalam) and warm festive colours'],
  [/\b(pongal|sankranti|lohri)\b/i, 'the harvest festival', 'festive harvest colours, sugarcane and warm sunlight'],
  [/\b(eid|ramadan|ramzan)\b/i, 'Eid', 'glowing lanterns, a crescent moon and warm evening lights'],
  [/\b(christmas|xmas)\b/i, 'Christmas', 'warm fairy lights and a decorated tree'],
  [/\b(new year)\b/i, 'the New Year', 'sparkles and soft festive bokeh lights'],
  [/\b(independence day|republic day)\b/i, 'a national day', 'tasteful tricolour accents and a proud, sunny mood'],
  [/\b(monsoon|rainy season|rains)\b/i, 'the monsoon', 'rain, wet glistening streets and soft grey-green light'],
  [/\b(summer|heatwave)\b/i, 'summer', 'bright sunshine and a warm summer mood'],
  [/\b(winter|cold wave)\b/i, 'winter', 'cosy winter clothes and soft cool light'],
];

/** A piece's own words that say what it is about (title, hook, the start of its caption), for its design. Pure. */
export function pieceTheme(row) {
  const body = row?.body ?? {};
  return [row?.title, body.hook, String(body.caption ?? body.text ?? '').slice(0, 300)].filter(Boolean).join('. ');
}

/** The occasion a piece is about and how it looks: `{ name, look }`, or null. Pure. */
export function occasionOf(text) {
  const found = OCCASIONS.find(([pattern]) => pattern.test(String(text ?? '')));
  return found ? { name: found[1], look: found[2] } : null;
}

const MEDICAL = /\b(surger|treatment|hospital|vet|medical|health|ill|sick|accident|injur|vaccin|disease|clinic|doctor)/i;

const ASPECTS = [
  ['21:9', 21 / 9],
  ['16:9', 16 / 9],
  ['3:2', 1.5],
  ['4:3', 4 / 3],
  ['5:4', 1.25],
  ['1:1', 1],
  ['4:5', 0.8],
  ['3:4', 0.75],
  ['2:3', 2 / 3],
  ['9:16', 0.5625],
];

/** The preset aspect ratio closest to a size (for models that take a ratio, not pixels). Pure. */
export function nearestRatio(width, height) {
  const ratio = width / height;
  return ASPECTS.reduce((best, entry) => (Math.abs(Math.log(entry[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? entry : best))[0];
}

const shapeWords = (width, height) => (width > height * 1.1 ? 'landscape' : height > width * 1.1 ? 'portrait' : 'square');

/**
 * The prompt for one design. `layout` is designLayout's (the areas code draws into); `subject` what the artwork
 * shows (a slot's photo prompt or what the piece is about); `theme` the piece's own words (title, opening), which
 * name its occasion. Pure.
 */
export function designPrompt({ kit, heading, sub = '', items = [], subject = '', theme = '', scene = '', size, setting = '', layout }) {
  const { primary, dark, light } = kit.colors;
  const mark = markColor(kit.colors);
  const rest = contrast(light, primary) >= 3 ? primary : dark;
  const parts = headlineParts(heading);
  const marked = parts.filter((part) => part.mark).map((part) => squash(part.text)).join(' ');
  const plain = parts.map((part) => part.text).join('').replace(/\s+/g, ' ').trim();
  // A person beside an animal is the image models' worst case: the animal on its own (photoPrompt.js); a subject
  // with no person in it is kept as written ("a beagle puppy on a rug")
  const what = squash(hasAnimal(subject) && PERSON.test(subject) ? withoutPeople(subject) ?? subject : subject).replace(/[.\s]+$/, '');
  const words = designWords({ heading: plain, sub, items });
  // A one- or two-word heading on its own ("Illness") is a carousel's item slide: a big icon badge above it, as
  // an agency lays them out; the icon is code's choice, never a blade
  const icon = !sub && !items.length && plain.split(' ').length <= 2 && iconFor(plain) !== 'a simple friendly icon' ? iconFor(plain) : null;
  // The model draws only the artwork band (designLayout.art); its shape is that band's
  const shape = layout?.art ?? size;
  // Exactly as many animals as the subject names (found 2026-10-21: "a playful beagle puppy" drew two)
  const kinds = animalsIn(what);
  const count = kinds.length ? ` Exactly ${kinds.map((kind) => `one ${kind}`).join(' and ')}, nothing else alive in the picture.` : '';
  const occasion = occasionOf(`${theme} ${heading} ${sub}`);
  const where = setting ? `, in ${setting}` : '';
  // The hero: the writer's idea when it is a scene; else a real scene of what the headline says, the idea (an
  // object, like "a car key") a detail inside it. A one-word item slide keeps its own hero (its badge says the word)
  // The art director's scene when there is one (sceneBrief, checked by sceneProblem), counted like any other
  const sceneKinds = scene ? animalsIn(scene) : [];
  const sceneCount = sceneKinds.length ? ` Exactly ${sceneKinds.map((kind) => `one ${kind}`).join(' and ')}, nothing else alive in the picture.` : '';
  const hero = scene
    ? `The hero of the image, photorealistic, big and close, filling about half of the image, natural anatomy: ${squash(scene).replace(/[.\s]+$/, '')}.${sceneCount}`
    : what && (isScene(what) || icon)
      ? `The hero of the image: ${what}${where}, big and close-up, filling about half of the image, at eye level, sharp eyes, photorealistic, natural anatomy, happy and healthy.${count}`
      : `The hero of the image: a real, lived-in, photorealistic scene that shows what the headline says ("${plain}")${where}, rich in detail with depth and life${what ? `, with ${what} as a small detail inside the scene` : ''}, big and close, filling about half of the image.`;
  // The look of a designer's post (references 2026-10-21): the subject big and close, flat heavy lettering,
  // warm light, high contrast, small accents; one sentence each, since image models draw what they read. No
  // brand name: given one, a model lettered it and invented a slogan ("Get a quote") beside it
  return [
    `A premium, eye-catching ${shapeWords(shape.width, shape.height)} advertising design (${nearestRatio(shape.width, shape.height)}), polished and professional.`,
    `Warm golden natural light, vivid but natural colours with strong contrast, clean and uncluttered. The picture fills the frame edge to edge and fades to a plain ${light} background near its top and bottom edges.`,
    `The headline is huge, heavy, flat geometric sans-serif lettering (like Poppins Black) with very tight line spacing, left-aligned, reading exactly "${plain}"${marked && marked !== plain ? `, the words "${marked}" in ${mark} and the other words in ${rest}` : ` in ${rest}`}.`,
    icon ? `Above the headline, a big round soft pastel badge with ${icon} drawn simply in ${rest}.` : '',
    sub ? `Under the headline, smaller plain text in ${dark} reading exactly "${squash(sub)}".` : '',
    items.length ? `A row of ${items.length} big round soft pastel icon badges, each a simple flat icon with its short label under it in bold ${rest}: ${items.map((item) => `"${squash(item)}" with ${iconFor(item)}`).join(', ')}.` : '',
    hero,
    occasion ? `It is ${occasion.name}: ${occasion.look}, woven into the scene.` : '',
    'The headline and any badge sit on the left or at the top, with calm empty space above them; the hero sits to the lower right and blends into the background, never inside a box or frame.',
    'Three tiny warm-yellow spark lines beside the hero.',
    MEDICAL.test(`${heading} ${sub} ${items.join(' ')}`) ? `Care and health are shown with friendly, reassuring symbols such as a stethoscope, a heart or a shield.` : '',
    `These are the only words in the image, each spelled exactly: ${words.map((word) => `"${word}"`).join(', ')}. No other words, letters, numbers, logos, signatures or watermarks.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** fal's input for a design: a ratio for Nano Banana, else the exact shape in pixels (at least 1024 on the short side). Pure. */
export function designInput(model, prompt, { width, height }) {
  if (/nano-banana/i.test(model)) return { prompt, aspect_ratio: nearestRatio(width, height), resolution: '1K', num_images: 1 };
  const scale = Math.max(1, 1024 / Math.min(width, height));
  const snap = (value) => Math.round((value * scale) / 16) * 16;
  return { prompt, image_size: { width: snap(width), height: snap(height) }, num_images: 1, enable_safety_checker: true };
}

const tokens = (text) => String(text ?? '').toLowerCase().replace(/[’‘`]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];

/**
 * Whether the words read in an image are the approved ones: every approved word as often as it is used, and
 * no word that is not approved. Case and punctuation do not count; spelling does. Pure.
 */
export function checkWords(expected, read) {
  const want = expected.flatMap(tokens);
  const got = (Array.isArray(read) ? read.join('\n') : read).toString();
  const seen = tokens(got);
  const count = (list) => list.reduce((map, word) => map.set(word, (map.get(word) ?? 0) + 1), new Map());
  const have = count(seen);
  const missing = [...count(want)].filter(([word, n]) => (have.get(word) ?? 0) < n).map(([word]) => word);
  const extra = [...new Set(seen.filter((word) => !want.includes(word)))];
  return { ok: !missing.length && !extra.length, missing, extra };
}

/** What the vision model is asked; it reports, code decides (judgeDesign). */
export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'array', items: { type: 'string' }, description: 'Every piece of visible text in image 1, exactly as drawn, misspellings included, one block per item' },
    coversBrandAreas: { type: 'boolean', description: 'In image 2: a headline, label, face or main subject sits under or touches the logo badge at the top left, the coloured contact bar at the bottom, or the white text panel' },
    sharpTools: { type: 'boolean', description: 'Image 1 shows a knife, blade, scalpel, scissors, needle, syringe or weapon' },
    bloodOrInjury: { type: 'boolean', description: 'Image 1 shows blood, a wound or an injured or sick-looking person or animal' },
    frightening: { type: 'boolean', description: 'Image 1 has anything a viewer could find frightening, violent or upsetting' },
    malformed: { type: 'boolean', description: 'A person or animal in image 1 has an extra or missing limb, merged bodies or a distorted face' },
    garbled: { type: 'boolean', description: 'Image 1 has letters that are garbled, half-formed or unreadable' },
    plain: { type: 'boolean', description: 'Image 1 is mostly empty background, or its picture is one small object on its own instead of a full scene' },
  },
  required: ['text', 'coversBrandAreas', 'sharpTools', 'bloodOrInjury', 'frightening', 'malformed', 'garbled', 'plain'],
};

const PROBLEMS = {
  coversBrandAreas: 'it runs into the logo, the contact bar or the text panel',
  sharpTools: 'it shows a blade or needle',
  bloodOrInjury: 'it shows blood or an injury',
  frightening: 'it could frighten someone',
  malformed: 'a person or animal is malformed',
  garbled: 'some letters are garbled',
  // Found 2026-10-21: a lone car key on a blank background passed every other check and looked cheap
  plain: 'it looks plain (mostly empty, or one lone object)',
};

/** The verdict on a design from the check's report: `{ ok, problems }`. Pure. */
export function judgeDesign(expected, report) {
  const problems = Object.entries(PROBLEMS).filter(([key]) => report?.[key] === true).map(([, why]) => why);
  const words = checkWords(expected, report?.text ?? []);
  if (words.missing.length) problems.push(`missing or misspelt: ${words.missing.join(', ')}`);
  if (words.extra.length) problems.push(`words not asked for: ${words.extra.slice(0, 6).join(', ')}`);
  return { ok: !problems.length, problems };
}

const asJpeg = async (buffer) => {
  const info = imageInfo(buffer);
  if (info?.format === 'jpg') return buffer;
  return (await convertToJpeg(buffer, { mime: info?.format === 'png' ? 'image/png' : 'image/webp', width: info?.width, height: info?.height })).buffer;
};
const dataUri = (buffer) => `data:image/${imageInfo(buffer)?.format === 'png' ? 'png' : imageInfo(buffer)?.format === 'webp' ? 'webp' : 'jpeg'};base64,${buffer.toString('base64')}`;

/** Asks a model that can see what is in the design (it reports, code judges). */
async function inspect(site, contentId, raw, final) {
  const provider = visionProvider();
  if (!provider) throw new HttpError(409, 'Checking an AI-designed image needs a Gemini, Claude or OpenAI key (Settings → AI).');
  const images = [await asJpeg(raw), final].map((buffer) => ({ mediaType: 'image/jpeg', data: buffer.toString('base64') }));
  const { data } = await generateJson({
    system: 'You check pictures made for a brand\'s social media posts. Report exactly what you see; do not correct spelling and do not judge the design.',
    prompt: 'Image 1 is a design as an image model drew it. Image 2 is the same design with the brand\'s logo badge, contact bar and any text panel placed on it. Transcribe every piece of visible text in image 1 exactly as drawn, misspellings included. Then answer each yes/no question.',
    schema: CHECK_SCHEMA,
    images,
    provider,
    label: 'media:design-check',
    spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
  });
  return data;
}

/**
 * The tries, in order: the design model twice (Seedream by default: a second try usually fixes a misspelling or a
 * plain picture, at a quarter of the backup's price), then the backup model once. Pure apart from the settings.
 */
export function designModels(primary = config.media.falDesignModel, backup = config.media.falDesignFallbackModel) {
  return [primary, primary, backup !== primary ? backup : null].filter(Boolean);
}

export const isDesignReady = () => isFalConfigured() && visionProvider() != null;

// ---------------------------------------------------------------------------------------------------
// The art director: one sentence or two describing the hero photograph, written for each design

/**
 * Found 2026-10-21: hand-written scene descriptions ("a golden retriever and a tabby cat cuddling on a soft rug…")
 * gave agency-like designs, while the engine's own (the writer's short photo idea, "a car key") gave a lone key on a
 * blank background. So a text model writes the scene first, from the headline, the piece and its occasion; code
 * checks it (sceneProblem) and keeps the style, the words and the counts. It costs well under a cent.
 */
export const SCENE_SCHEMA = {
  type: 'object',
  properties: { scene: { type: 'string', description: 'One or two sentences describing the photograph only' } },
  required: ['scene'],
};

// What a scene must not contain: words an image model would letter or draw as something frightening
const SCENE_BANNED = /\b(text|texts|sign|signs|signage|banner|reading|reads|written|letters?|words?|logo|logos|caption|label|screen|phone screen|document|knife|knives|blade|scalpel|scissors|needle|syringe|weapon|gun|blood|bleeding|wound|injur\w*|crash\w*|collision|accident|dead|death|sick|ill|crying)\b/i;

/** Why a written scene cannot be used, or null. Pure. */
export function sceneProblem(scene, { brand = '' } = {}) {
  const text = squash(scene);
  if (text.length < 40) return 'too short';
  if (text.length > 450) return 'too long';
  const banned = text.match(SCENE_BANNED);
  if (banned) return `it mentions "${banned[0]}"`;
  const name = squash(brand).toLowerCase();
  if (name && name.length > 3 && text.toLowerCase().includes(name)) return 'it names the brand';
  return null;
}

/**
 * The hero photograph for a design, described by a text model and checked by code; null when no model is set up,
 * the call fails, or the description breaks a rule (the code-built scene is used then). Never throws.
 */
export async function sceneBrief(site, contentId, { heading, theme = '', subject = '', setting = '' }) {
  if (!isAiConfigured()) return null;
  const occasion = occasionOf(`${theme} ${heading}`);
  try {
    const { data } = await generateJson({
      system: 'You are the art director of a top social media design agency. You describe the one photograph that will be the hero of a post. Describe only what the camera sees.',
      prompt: [
        `Headline of the post: "${squash(heading).replace(/\*/g, '')}"`,
        theme ? `What the post is about: ${squash(theme).slice(0, 500)}` : '',
        subject ? `The writer's idea for the picture: ${squash(subject)}` : '',
        occasion ? `Occasion: ${occasion.name}` : '',
        setting ? `Country: ${setting}` : '',
        '',
        'Write one or two sentences describing a real, lived-in, photorealistic scene that shows what the headline says, as an agency would shoot it for this post: who or what is in it, where, the light and the mood. Specific and vivid, warm and positive.',
        'Rules: show the safe, reassuring side (never harm, danger, damage, illness or anything frightening); at most one person and at most one animal, or none; a full scene with depth, never an object on its own; no text, signs, screens, documents or logos anywhere; do not name any brand or company.',
      ]
        .filter(Boolean)
        .join('\n'),
      schema: SCENE_SCHEMA,
      provider: nonSearchingProvider(),
      label: 'media:design-scene',
      spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
    });
    const scene = squash(data?.scene).replace(/^["']|["']$/g, '');
    const problem = sceneProblem(scene, { brand: site.name });
    if (problem) {
      logger.warn(`AI design for ${contentId}: the art director's scene was not used (${problem})`);
      return null;
    }
    return scene;
  } catch (err) {
    logger.warn(`AI design for ${contentId}: no art director's scene (${err.message})`);
    return null;
  }
}

/**
 * One AI-designed image, checked, with the logo and footer (and a slide's `body`) stamped on by code. Each
 * model is tried once, within the month's premium budget; returns `{ buffer, model, costUsd, tries }` (a JPEG
 * at `size`), or throws HttpError(422) with what each try got wrong.
 */
export async function designImage(site, contentId, { kit, assets, heading, sub = '', items = [], body = '', counter = '', subject = '', theme = '', size }, actor) {
  const problem = designProblem({ heading, sub, items });
  if (problem) throw new HttpError(400, `Not drawn as an AI design: ${problem}.`);
  if (!isFalConfigured()) throw new HttpError(409, 'Add the fal.ai API key in Settings → Marketing → Media for AI-designed posts.');
  const layout = designLayout(size, { logo: Boolean(assets.logo), footer: Boolean(kit.phone || kit.footer || kit.handle), panel: Boolean(body) });
  // The scene first (an art director's description, checked by code), then the design around it
  const scene = await sceneBrief(site, contentId, { heading, theme, subject, setting: kit.setting });
  const prompt = designPrompt({ kit, heading, sub, items, subject, theme, scene: scene ?? '', size, setting: kit.setting, layout });
  const expected = designWords({ heading, sub, items });
  const failures = [];
  let costUsd = 0;
  for (const [index, model] of designModels().entries()) {
    const cost = designPrice(model);
    await assertBudget(site, cost, 'An AI-designed image');
    // Only the artwork band is drawn by the model, at that band's shape
    const result = await falRun(model, designInput(model, prompt, layout.art));
    costUsd += cost;
    await recordSpend(site, { contentId, kind: 'photo', provider: 'fal', model, units: 1, costUsd: cost }, actor);
    const url = result.images?.[0]?.url;
    if (!url) {
      failures.push(`${model}: no image`);
      continue;
    }
    const raw = await falDownload(url);
    const final = await renderJpeg(designedHtml({ kit, size, assets, art: dataUri(raw), body, counter }), size);
    const verdict = judgeDesign(expected, await inspect(site, contentId, raw, final));
    if (verdict.ok) return { buffer: final, model, costUsd, tries: index + 1 };
    logger.warn(`AI design for ${contentId} with ${model} failed its check: ${verdict.problems.join('; ')}`);
    failures.push(`${model.split('/').slice(-2).join('/')}: ${verdict.problems.join('; ')}`);
  }
  throw new HttpError(422, `The AI design did not pass its checks (${failures.join(' | ')}).`);
}
