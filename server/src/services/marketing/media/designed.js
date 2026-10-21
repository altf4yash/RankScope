import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, visionProvider } from '../../ai/aiClient.js';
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

const PERSON = /\b(owner|parent|person|people|man|woman|men|women|family|child|children|kid|boy|girl|vet|doctor|advisor|customer)s?\b/i;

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
 * shows (a slot's photo prompt or what the piece is about). Pure.
 */
export function designPrompt({ kit, heading, sub = '', items = [], subject = '', size, setting = '', layout }) {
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
    what
      ? `The hero of the image: ${what}${setting ? `, in ${setting}` : ''}, big and close-up, filling about half of the image, at eye level, sharp eyes, photorealistic, natural anatomy, happy and healthy.${count}`
      : 'A friendly, photorealistic scene that fits the headline as the hero, big and close-up, filling about half of the image.',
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
  },
  required: ['text', 'coversBrandAreas', 'sharpTools', 'bloodOrInjury', 'frightening', 'malformed', 'garbled'],
};

const PROBLEMS = {
  coversBrandAreas: 'it runs into the logo, the contact bar or the text panel',
  sharpTools: 'it shows a blade or needle',
  bloodOrInjury: 'it shows blood or an injury',
  frightening: 'it could frighten someone',
  malformed: 'a person or animal is malformed',
  garbled: 'some letters are garbled',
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

/** The models to try, in order, each once. */
export const designModels = () => [...new Set([config.media.falDesignModel, config.media.falDesignFallbackModel].filter(Boolean))];

export const isDesignReady = () => isFalConfigured() && visionProvider() != null;

/**
 * One AI-designed image, checked, with the logo and footer (and a slide's `body`) stamped on by code. Each
 * model is tried once, within the month's premium budget; returns `{ buffer, model, costUsd, tries }` (a JPEG
 * at `size`), or throws HttpError(422) with what each try got wrong.
 */
export async function designImage(site, contentId, { kit, assets, heading, sub = '', items = [], body = '', counter = '', subject = '', size }, actor) {
  const problem = designProblem({ heading, sub, items });
  if (problem) throw new HttpError(400, `Not drawn as an AI design: ${problem}.`);
  if (!isFalConfigured()) throw new HttpError(409, 'Add the fal.ai API key in Settings → Marketing → Media for AI-designed posts.');
  const layout = designLayout(size, { logo: Boolean(assets.logo), footer: Boolean(kit.phone || kit.footer || kit.handle), panel: Boolean(body) });
  const prompt = designPrompt({ kit, heading, sub, items, subject, size, setting: kit.setting, layout });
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
