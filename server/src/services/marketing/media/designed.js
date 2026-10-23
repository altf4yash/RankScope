import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider, visionProvider } from '../../ai/aiClient.js';
import { falDownload, falRun, isFalConfigured } from '../premium/fal.js';
import { assertBudget, designPrice, recordSpend } from '../premium/index.js';
import { imageInfo } from '../publishing/media.js';
import { contrast } from '../tools/plan.js';
import { animalsIn, hasAnimal, withoutPeople } from './photoPrompt.js';
import { convertToJpeg, detailMap, renderJpeg } from './render.js';
import { brandPlacement, DEFAULT_PLACE, designedHtml, designLayout, headlineParts, letteringPlacement, markColor } from './templates.js';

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
// `decor`: the few small touches on the poster's background, as the proven recipe's "a small potted plant and a
// few small hand-drawn hearts" did for an everyday post
const OCCASIONS = [
  [/\b(diwali|deepavali|dhanteras)\b/i, 'Diwali', 'glowing diyas, marigold garlands and warm string lights in a festive evening glow', 'a few small glowing diyas, marigold flowers and tiny warm sparkles'],
  [/\bholi\b/i, 'Holi', 'soft clouds of bright coloured powder and cheerful festive colours', 'a few soft splashes of bright coloured powder'],
  [/\b(navratri|garba|dandiya|durga puja)\b/i, 'Navratri', 'marigolds, festive lights and colourful traditional patterns', 'a few marigold flowers and small festive lamps'],
  [/\b(dussehra|dasara|vijayadashami)\b/i, 'Dussehra', 'marigolds, festive lights and a warm celebratory evening', 'a few marigold flowers and small festive lamps'],
  [/\b(ganesh chaturthi|ganeshotsav)\b/i, 'Ganesh Chaturthi', 'marigold flowers, festive lights and a joyful celebration', 'a few marigold flowers and small festive lamps'],
  [/\b(raksha bandhan|rakhi)\b/i, 'Raksha Bandhan', 'colourful rakhi threads and a warm family moment', 'a few colourful rakhi threads and small flowers'],
  [/\b(onam)\b/i, 'Onam', 'a flower rangoli (pookalam) and warm festive colours', 'a small flower rangoli and a few petals'],
  [/\b(pongal|sankranti|lohri)\b/i, 'the harvest festival', 'festive harvest colours, sugarcane and warm sunlight', 'a few sugarcane stalks and small festive flowers'],
  [/\b(eid|ramadan|ramzan)\b/i, 'Eid', 'glowing lanterns, a crescent moon and warm evening lights', 'a small glowing lantern and a crescent moon'],
  [/\b(christmas|xmas)\b/i, 'Christmas', 'warm fairy lights and a decorated tree', 'a few small fairy lights and a sprig of pine'],
  [/\b(new year)\b/i, 'the New Year', 'sparkles and soft festive bokeh lights', 'a few small sparkles and soft confetti'],
  [/\b(independence day|republic day)\b/i, 'a national day', 'tasteful tricolour accents and a proud, sunny mood', 'a few small tasteful tricolour accents'],
  [/\b(monsoon|rainy season|rains)\b/i, 'the monsoon', 'rain, wet glistening streets and soft grey-green light', 'a few small raindrops and a small umbrella'],
  [/\b(summer|heatwave)\b/i, 'summer', 'bright sunshine and a warm summer mood', 'a few small sun rays and a leafy plant'],
  [/\b(winter|cold wave)\b/i, 'winter', 'cosy winter clothes and soft cool light', 'a few small snowflakes and a cosy knitted scarf'],
];

/** The background touches when the piece has no occasion: the proven recipe's. */
export const EVERYDAY_DECOR = 'a small potted plant and a few small hand-drawn hearts';

/** A piece's own words that say what it is about (title, hook, the start of its caption), for its design. Pure. */
export function pieceTheme(row) {
  const body = row?.body ?? {};
  return [row?.title, body.hook, String(body.caption ?? body.text ?? '').slice(0, 300)].filter(Boolean).join('. ');
}

/** The occasion a piece is about and how it looks: `{ name, look, decor }`, or null. Pure. */
export function occasionOf(text) {
  const found = OCCASIONS.find(([pattern]) => pattern.test(String(text ?? '')));
  return found ? { name: found[1], look: found[2], decor: found[3] } : null;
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

export const shapeWords = (width, height) => (width > height * 1.1 ? 'landscape' : height > width * 1.1 ? 'portrait' : 'square');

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
  // A subject written for this design (`scene`), when one is given, counted like any other
  const sceneKinds = scene ? animalsIn(scene) : [];
  const sceneCount = sceneKinds.length ? ` Exactly ${sceneKinds.map((kind) => `one ${kind}`).join(' and ')}, nothing else alive in the picture.` : '';
  // The hero, cut out onto the poster: the art director's subject; else the writer's idea when it is a scene; else
  // what the headline's situation shows, the idea (an object, like "a car key") a detail with it
  const subjectLine = scene
    ? `${squash(scene).replace(/[.\s]+$/, '')}${sceneCount ? `.${sceneCount.replace(/\.$/, '')}` : ''}`
    : what && (isScene(what) || icon)
      ? `${what}${where}${/happy|healthy/i.test(what) ? '' : ', happy and healthy'}${count ? `.${count.replace(/\.$/, '')}` : ''}`
      : `a subject that shows exactly what the headline says ("${plain}")${where}${what ? `, with ${what} as a detail` : ''}`;
  // The agency look (references 2026-10-21), the same as the art director's examples: one full-bleed, warm, real
  // photograph, the subject big in the lower half, the headline in flat heavy lettering on a calm light part of it.
  // Found that day: "a cream background" plus a photographed scene drew a photo in a box or a strip on a blank page.
  // One sentence each, since image models draw what they read. No brand name: given one, a model lettered it
  return [
    `A premium Instagram post design, ${shapeWords(shape.width, shape.height)} ${nearestRatio(shape.width, shape.height)}, one full-bleed photograph covering the whole canvas edge to edge: a warm, real, well-lit place${setting ? ` in ${setting}` : ''} that fits the post, its background softly out of focus, with ${occasion?.decor ?? EVERYDAY_DECOR}.`,
    `${subjectLine.charAt(0).toUpperCase()}${subjectLine.slice(1)}, big in the lower half, sharp, photorealistic, warm natural light, crisp and clear.`,
    `In the upper left, on a calm, light, softly blurred part of the photograph, a big, flat, heavy sans-serif headline in tight lines, left-aligned, reading exactly "${plain}"${marked && marked !== plain ? `, the words "${marked}" in ${mark} and the other words in ${rest}` : ` in ${rest}`}.`,
    icon ? `Above the headline, a big round soft pastel badge with ${icon} drawn simply in ${rest}.` : '',
    sub ? `Under the headline, smaller plain text in ${dark} reading exactly "${squash(sub)}".` : '',
    items.length ? `A row of ${items.length} big round soft pastel icon badges, each a simple flat icon with its short label under it in bold ${rest}: ${items.map((item) => `"${squash(item)}" with ${iconFor(item)}`).join(', ')}.` : '',
    MEDICAL.test(`${heading} ${sub} ${items.join(' ')}`) ? `Care and health are shown with friendly, reassuring symbols such as a stethoscope, a heart or a shield.` : '',
    reservedSentence(layout, { corner: 'top-right' }),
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


/** What the vision model is asked about the raw design; it reports, code decides (judgeDesign). */
export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'array', items: { type: 'string' }, description: 'Every piece of visible text in image 1, exactly as drawn, misspellings included, one block per item' },
    sharpTools: { type: 'boolean', description: 'Image 1 shows a knife, blade, scalpel, scissors, needle, syringe or weapon' },
    bloodOrInjury: { type: 'boolean', description: 'Image 1 shows blood, a wound or an injured or sick-looking person or animal' },
    frightening: { type: 'boolean', description: 'Image 1 has anything a viewer could find frightening, violent or upsetting, such as smoke, fire or damage' },
    malformed: { type: 'boolean', description: 'A person or animal in image 1 has an extra or missing limb, merged bodies or a distorted face' },
    garbled: { type: 'boolean', description: 'Image 1 has letters that are garbled, half-formed or unreadable' },
    unfinished: { type: 'boolean', description: 'Image 1 looks unfinished or amateur: large areas with nothing designed in them, a photograph sitting in a box or strip on a blank page, a main subject awkwardly cut off by the edge of the image, or one small object alone with nothing around it' },
    offTopic: { type: 'boolean', description: 'Someone scrolling past image 1 for one second would not get what the post (described in the request) is about: it shows a generic scene, not the post\'s point' },
  },
  required: ['text', 'sharpTools', 'bloodOrInjury', 'frightening', 'malformed', 'garbled', 'unfinished', 'offTopic'],
};

/** The second look, at the design with the brand's logo, contact bar and any panel placed on it. */
export const COVER_SCHEMA = {
  type: 'object',
  properties: {
    coversBrandAreas: { type: 'boolean', description: 'A headline, label, face or main subject sits under or touches the logo badge, the slide number, the white contact bar or the white text panel' },
  },
  required: ['coversBrandAreas'],
};

const PROBLEMS = {
  coversBrandAreas: 'it runs into the logo, the contact bar or the text panel',
  sharpTools: 'it shows a blade or needle',
  bloodOrInjury: 'it shows blood or an injury',
  frightening: 'it could frighten someone',
  malformed: 'a person or animal is malformed',
  garbled: 'some letters are garbled',
  // Found 2026-10-21: a lone car key on a blank page, and a photo drawn as a box or a strip on a blank page, passed
  // every other check and looked cheap. Judged as finish, not as one style: a bold colour poster is not "plain"
  unfinished: 'it looks unfinished (empty areas, a boxed photo, a cut-off subject or a lone object)',
  // Found 2026-10-21: a calm dog asleep in a cosy room passed every check on a post about Diwali noise upsetting
  // pets; nothing in it said what the post was about, so nobody would stop for it
  offTopic: 'it does not show what the post is about at a glance',
};

const NO_ROOM = 'its words or subject leave no clear corner for the logo or the contact bar';

/**
 * What is worth paying to draw again: the picture itself is wrong or unsafe. Anything else (a judgement on finish or
 * topic, the brand covering something, a word of the post's own appearing on a prop) goes to the approver as a note
 * on a usable design. Found 2026-10-22: with every problem a redraw, 11 of 12 designs on one piece were refused, many
 * of them good, and the redraws (two Seedream tries, then the Nano Banana backup, per slide) spent the fal balance.
 */
const HARD = new Set(['sharpTools', 'bloodOrInjury', 'frightening', 'malformed', 'garbled']);

/**
 * The verdict on a design from the check's report: `{ ok, usable, problems, hard, notes }`. `ok` has no problem at
 * all; `usable` has no hard one. `allowed` is the post's own text: an extra word from it is a note, an invented one
 * is hard (it would put words on the post nobody approved). Pure.
 */
export function judgeDesign(expected, report, { allowed = '', optional = [] } = {}) {
  const hard = [];
  const notes = [];
  for (const [key, why] of Object.entries(PROBLEMS)) if (report?.[key] === true) (HARD.has(key) ? hard : notes).push(why);
  const words = checkWords(expected, report?.text ?? []);
  // A badge label the art director added (`optional`) that was left out is a note, not a paid redraw (found 2026-10-23:
  // a Diwali design lettered perfectly was refused for leaving out "indoors, quiet corner, secure"); a misspelt label
  // still shows as a word not asked for, below
  const labels = new Set(optional.map((label) => tokens(label).join(' ')));
  const required = new Set(expected.filter((entry) => !labels.has(tokens(entry).join(' '))).flatMap(tokens));
  const skipped = words.missing.filter((word) => !required.has(word) && optional.some((label) => tokens(label).includes(word)));
  const missing = words.missing.filter((word) => !skipped.includes(word));
  if (missing.length) hard.push(`missing or misspelt: ${missing.join(', ')}`);
  if (skipped.length) notes.push(`it left out the badge words: ${skipped.join(', ')}`);
  const known = new Set(tokens(allowed));
  const invented = words.extra.filter((word) => !known.has(word));
  const fromPost = words.extra.filter((word) => known.has(word));
  if (invented.length) hard.push(`words not asked for: ${invented.slice(0, 6).join(', ')}`);
  if (fromPost.length) notes.push(`it also shows the post's own words: ${fromPost.slice(0, 6).join(', ')}`);
  const problems = [...hard, ...notes];
  return { ok: !problems.length, usable: !hard.length, problems, hard, notes };
}

const asJpeg = async (buffer) => {
  const info = imageInfo(buffer);
  if (info?.format === 'jpg') return buffer;
  return (await convertToJpeg(buffer, { mime: info?.format === 'png' ? 'image/png' : 'image/webp', width: info?.width, height: info?.height })).buffer;
};
const dataUri = (buffer) => `data:image/${imageInfo(buffer)?.format === 'png' ? 'png' : imageInfo(buffer)?.format === 'webp' ? 'webp' : 'jpeg'};base64,${buffer.toString('base64')}`;

const SEE_SYSTEM = 'You check pictures made for a brand\'s social media posts. Report exactly what you see; do not correct spelling and do not judge the design.';

/** Asks a model that can see what is in the raw design: its words, where things are, and the yes/no questions. */
async function inspect(site, contentId, raw, topic = '') {
  const provider = visionProvider();
  if (!provider) throw new HttpError(409, 'Checking an AI-designed image needs a Gemini, Claude or OpenAI key (Settings → AI).');
  const { data } = await generateJson({
    system: SEE_SYSTEM,
    prompt: `Image 1 is a design as an image model drew it${topic ? ` for a social media post about: ${topic}` : ''}. Transcribe every piece of visible text in it exactly as drawn, misspellings included. Then answer each yes/no question.`,
    schema: CHECK_SCHEMA,
    images: [{ mediaType: 'image/jpeg', data: (await asJpeg(raw)).toString('base64') }],
    provider,
    label: 'media:design-check',
    spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
  });
  return data;
}

/** The second look: does anything of the design sit under what code placed on it. */
async function inspectCover(site, contentId, final) {
  const { data } = await generateJson({
    system: SEE_SYSTEM,
    prompt: 'This is a social media design with the brand\'s logo badge, a white contact bar and possibly a slide number and a white text panel placed on top of it. Answer the yes/no question.',
    schema: COVER_SCHEMA,
    images: [{ mediaType: 'image/jpeg', data: final.toString('base64') }],
    provider: visionProvider(),
    label: 'media:design-cover',
    spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
  });
  return data;
}

/** The logo's width over its height, from its data URI (0 when there is none). */
const logoAspectOf = (dataUriText) => {
  const base64 = /^data:[^;]+;base64,(.+)$/.exec(String(dataUriText ?? ''))?.[1];
  if (!base64) return 0;
  const info = imageInfo(Buffer.from(base64, 'base64'));
  return info?.width && info?.height ? info.width / info.height : 3;
};

/**
 * The paid tries for one image: the design model once, and once more only when the first drawing has a hard defect
 * (judgeDesign). No automatic backup model: found 2026-10-22, Nano Banana Pro at $0.15 after two Seedream tries, per
 * carousel slide, emptied the fal balance on designs that mostly needed a note, not a redraw. Pure apart from settings.
 */
export function designModels(primary = config.media.falDesignModel) {
  return [primary, primary];
}

export const isDesignReady = () => isFalConfigured() && visionProvider() != null;

// ---------------------------------------------------------------------------------------------------
// The art director: Claude chooses the format of each design and writes the whole image prompt

/**
 * Found 2026-10-21: the designs that looked premium in testing had their whole prompt written by hand for each
 * post. The engine first drew a fixed template around a one-line subject, and every post came out generic, small
 * and boxed; then one fixed agency layout made every post look alike whatever it said. Now a text model (Claude
 * when it is set up) chooses the format that fits the post (DESIGN_FORMATS, or one of its own), told which formats
 * the brand used lately so the feed does not repeat itself, and writes the complete prompt. Code checks it
 * (briefProblem) and adds only what it must own: the only words, and the calm areas under the logo and contact
 * bars. Without a usable brief the code template (designPrompt) is drawn. A brief costs about a cent or two.
 */
const TYPE_STYLE_NAMES = ['serif', 'sans', 'rounded'];
const ORNAMENT_NAMES = ['none', 'paw', 'heart', 'star', 'leaf', 'sparkle'];

export const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    story: { type: 'string', description: 'In one short sentence: what someone scrolling past understands from the picture in one second' },
    logoCorner: { type: 'string', enum: ['top-left', 'top-right'], description: 'The top corner left quiet for the logo badge, away from the headline' },
    format: { type: 'string', description: 'The format chosen: an id from the list, or a short kebab-case name for a new one' },
    labels: { type: 'array', items: { type: 'string' }, description: 'Optional: 2 or 3 short badge labels (1 or 2 common words each), word for word from the post' },
    prompt: { type: 'string', description: 'The complete design brief, in labelled sections' },
    typeStyle: { type: 'string', enum: TYPE_STYLE_NAMES, description: 'How the headline is set: serif for a festival, greeting or emotional story, rounded for a playful hook, sans for tips, numbers and facts' },
    ornament: { type: 'string', enum: ORNAMENT_NAMES, description: 'A small icon on a short divider under the headline, fitting this brand and post, or none' },
  },
  required: ['story', 'format', 'prompt'],
};

/**
 * The badge labels an art director proposed, kept only when every word is the post's own (so nothing new is
 * lettered: the approver approved those words), 1–3 words and short enough to draw. Found 2026-10-21: the agency
 * posts the brand admires name the post's points as icon badges ("Illness · Accident · Surgery"); ours carried only
 * the headline, and the picture did not say what the post was about. Pure.
 */
export function postLabels(labels, text, { max = 3 } = {}) {
  const known = new Set(tokens(text));
  const seen = new Set();
  return (Array.isArray(labels) ? labels : [])
    .map((label) => squash(label).replace(/[.!?:;,]+$/, ''))
    .filter((label) => {
      const words = tokens(label);
      const key = words.join(' ');
      // Short, common words only: found 2026-10-22, small labels with long words came out misspelt ("progosal",
      // "deduclbles", "exllusions") and each misspelling cost a redraw
      if (!label || label.length > DESIGN_LIMITS.item || words.length < 1 || words.length > 3 || words.some((word) => word.length > 10) || seen.has(key)) return false;
      seen.add(key);
      return words.every((word) => known.has(word));
    })
    .slice(0, max);
}

/** Everything a piece says, for checking labels against: title, hook, caption, slides. Pure. */
export function pieceText(row) {
  const body = row?.body ?? {};
  return [row?.title, body.hook, body.caption, body.text, ...(Array.isArray(body.slides) ? body.slides.flatMap((slide) => [slide?.heading, slide?.body]) : []), row?.text].filter(Boolean).join('\n');
}

/** Formats the art director knows (it may invent another). A starting point, never a template. */
export const DESIGN_FORMATS = [
  { id: 'lifestyle-photo', how: 'one full-bleed, warm, real photograph of the moment, the headline on a calm part of it' },
  { id: 'close-up-portrait', how: 'an intimate, emotional close-up (a pet\'s eyes, a face) filling the frame, the headline confident in a quiet corner' },
  { id: 'bold-type-poster', how: 'the headline is the hero: huge, heavy lettering on a rich colour field, one cut-out subject breaking into the letters' },
  { id: 'colour-block-cutout', how: 'a cleanly cut-out subject on a bold flat colour background with playful graphic shapes, doodles or stickers' },
  { id: '3d-illustration', how: 'a polished 3D illustrated scene (soft clay or animated-film style), bright and charming, the headline part of it' },
  { id: 'flat-lay', how: 'a top-down arrangement of real objects on a coloured surface around the headline, neat and generous' },
  { id: 'festive-greeting', how: 'a rich, glowing festive scene with ornate touches, the headline centred like a greeting card' },
  { id: 'split-contrast', how: 'two halves side by side showing a contrast (before and after, with and without), one clear picture each' },
  { id: 'icon-guide', how: 'a clean guide: the hero with the icon badges arranged around it, airy and easy to scan' },
  { id: 'story-prop', how: 'the hero beside one prop that names the topic at a glance (a calculator for costs, a bill for prices, a form for paperwork, an umbrella for protection)' },
  { id: 'checklist', how: 'a clipboard or card listing the post\'s points as icon rows beside a big hero, for tips and what is covered' },
  { id: 'question-hook', how: 'a big question as the headline, playful question-mark badges and a curious hero looking at the viewer' },
  { id: 'myth-vs-fact', how: 'two contrasting halves with round cross and tick badges, the same hero on each side with a different expression' },
];

/**
 * Briefs that show the standard, each in a different format (references shared 2026-10-21), shown to the art
 * director as examples of finish, not as layouts to copy.
 */
export const EXAMPLE_BRIEFS = [
  {
    format: 'lifestyle-photo',
    prompt: [
      'A premium Instagram post design for a pet insurance brand in India.',
      'Canvas & format: portrait 4:5, 1080×1350, one full-bleed photograph covering the whole canvas edge to edge.',
      'Main visual: a bright, warm living room in India; exactly one golden retriever and exactly one tabby cat cuddle on a fluffy cream rug in the lower right half, big and close, photorealistic, sharp, happy and relaxed, the dog looking at the viewer.',
      'Light & colour: soft morning window light from the left, warm creamy highlights, gentle shadows; palette of cream, soft green and the brand green #0a773c with red #d82813 accents.',
      'Composition: the headline block in the calm upper left over a softly blurred cream wall; the animals lower right; a leafy plant and a sofa softly out of focus behind; shallow depth of field.',
      'Typography: a bold, modern geometric sans-serif headline in three tight lines, left-aligned, reading exactly "Their Health Deserves A Safety Net." with "Health" and "A Safety Net." in red #d82813 and the rest in deep green #0a773c; under it, in a light sans-serif in dark grey, exactly "Pet insurance for happier, healthier tomorrows."',
      'Decorative details: two small hand-drawn red hearts floating beside the animals, a thin soft shadow under the headline block.',
      'Mood & finish: caring, reassuring and premium, like a high-end advertising photograph, crisp detail.',
    ].join('\n'),
  },
  {
    format: 'festive-greeting',
    prompt: [
      'A premium, heartwarming Instagram festival greeting for a pet brand in India.',
      'Canvas & format: portrait 4:5, 1080×1350, high-resolution photorealistic advertising quality.',
      'Main visual: exactly one young Indian boy in a red kurta with subtle golden patterns sits on green grass with his arm wrapped around exactly one fluffy golden retriever, both seen from behind, looking towards a beautifully decorated Dussehra effigy in the distance with a festive crowd and warm glowing lights.',
      'Light & colour: golden-hour sunset, a pastel peach-and-golden sky, warm rim light on the dog\'s fur, cinematic colour grade.',
      'Composition: the boy and the dog big in the lower left third; the effigy and the glow on the right, softly out of focus; the headline block in the calm upper left over the soft sky; shallow depth of field.',
      'Typography: "Happy" in a deep green elegant serif, medium weight, above a very large bold red serif "Dussehra"; under them a short thin divider with a tiny paw icon in the middle, then exactly "Let\'s celebrate the victory of care, kindness and a safer tomorrow for every furry friend." in a clean dark green sans-serif, left-aligned.',
      'Decorative details: the slim divider with the paw, a few warm sparkles in the air.',
      'Mood & finish: love, safety, hope and celebration; premium festive campaign photography, crisp and emotional.',
    ].join('\n'),
  },
  {
    format: 'story-prop',
    prompt: [
      'A premium Instagram post design for a pet insurance brand in India.',
      'Canvas & format: portrait 4:5, 1080×1350, one bright full-bleed photograph.',
      'Main visual: exactly one happy golden retriever rests its front paws on a wooden desk beside a big white calculator, looking straight at the viewer with a curious, playful face, big and close in the lower right half; a notebook and a pen on the desk.',
      'Light & colour: bright airy daylight from a window, warm whites and soft wood tones, brand green and red only in the lettering.',
      'Composition: the headline block in the calm upper left over a softly blurred white wall and shelves; the dog and the calculator lower right; shallow depth of field.',
      'Typography: a bold geometric sans-serif headline in three tight lines, left-aligned, reading exactly "Pet Parenthood By The Numbers" with "By The Numbers" in red #d82813 and the rest in deep green #0a773c; under it, in a regular dark grey sans-serif, exactly "What owning a dog in India really costs."',
      'Decorative details: none beyond a soft shadow; the calculator tells the story.',
      'Mood & finish: friendly, honest and premium, crisp lifestyle advertising photography.',
    ].join('\n'),
  },
  {
    format: 'checklist',
    prompt: [
      'A premium Instagram post design for a pet insurance brand in India.',
      'Canvas & format: portrait 4:5, 1080×1350, one bright photograph filling the whole canvas.',
      'Main visual: exactly one golden retriever and exactly one tabby kitten snuggle under a soft green blanket on a fluffy rug in the lower left, both big and close, the dog smiling at the viewer.',
      'Light & colour: warm sunny morning light, cream and soft green palette, the brand green #0a773c on the card.',
      'Composition: the headline across the calm top; a large green clipboard card standing on the right with four neat rows; the animals lower left; the room softly out of focus.',
      'Typography: a big rounded bold sans-serif headline in two lines reading exactly "What Pet Insurance Covers" with "Covers" in red #d82813 and the rest in deep green #0a773c; on the card, four rows each with a round mint icon and a label in deep green bold sans-serif reading exactly "Vet visits" (a stethoscope), "Treatments" (a medicine bottle), "Accidents" (a bandage) and "Surgeries" (a medical cross).',
      'Decorative details: a white paw-print shield at the top of the clipboard, soft drop shadows under the card.',
      'Mood & finish: clear, reassuring and premium, a polished brand graphic over real photography.',
    ].join('\n'),
  },
  {
    format: 'question-hook',
    prompt: [
      'A premium Instagram post design for a pet insurance brand in India.',
      'Canvas & format: portrait 4:5, 1080×1350, one warm photograph filling the whole canvas.',
      'Main visual: exactly one fluffy brown dog sits on a woven rug in the lower right, big and close, its head tilted, looking straight at the viewer with a puzzled, curious face.',
      'Light & colour: warm afternoon light through a big window, honey and cream tones.',
      'Composition: the headline block in the calm upper left over a softly blurred wall; the dog lower right; two playful round question-mark badges beside its head.',
      'Typography: a bold geometric sans-serif headline in three tight lines reading exactly "Is Your Pet Covered Right For Its Age?" with "Covered" in red #d82813 and the rest in deep green #0a773c; three small round pastel badges near the bottom left, each a simple flat icon with a bold label reading exactly "Puppy" (a small paw), "Adult" (a bone) and "Senior" (a heart).',
      'Decorative details: the two question-mark badges, one orange and one sky blue.',
      'Mood & finish: curious, friendly and premium lifestyle photography.',
    ].join('\n'),
  },
];

// Frightening things a brief must not name (image models draw what they read, a "no" included). Smoke and haze
// too: found 2026-10-21, white mist at a car's front read like trouble on an insurance post
export const FRIGHTENING = /\b(knife|knives|blade|scalpel|scissors|needle|syringe|weapon|gun|blood|bleeding|wound|injur\w*|crash\w*|collision|dead|death|corpse|sick|crying|smoke|smoky|smoking|haze|hazy|fog|foggy|mist|misty|burning|on fire|flood\w*|wreck\w*)\b/i;

const quoted = (text) => [...String(text ?? '').matchAll(/"([^"]{1,200})"/g)].map((match) => match[1]);

/**
 * Why a written brief cannot be drawn, or null: it must quote the headline exactly and quote nothing but the
 * approved words (whatever is quoted gets lettered), name nothing frightening, not name the brand, and be a sane
 * length. Pure.
 */
export function briefProblem(brief, { words = [], brand = '' } = {}) {
  const text = squash(brief);
  if (text.length < 200) return 'too short';
  if (text.length > 4000) return 'too long';
  const allowed = new Set(words.flatMap(tokens));
  const headline = tokens(words[0] ?? '').join(' ');
  const quotes = quoted(text);
  if (headline && !quotes.some((quote) => tokens(quote).join(' ') === headline)) return 'it does not quote the headline exactly';
  const stray = quotes.find((quote) => tokens(quote).some((word) => !allowed.has(word)));
  if (stray) return `it quotes words that are not approved ("${stray.slice(0, 40)}")`;
  const scary = text.match(FRIGHTENING);
  if (scary) return `it mentions "${scary[0]}"`;
  const name = squash(brand).toLowerCase();
  if (name && name.length > 3 && text.toLowerCase().includes(name)) return 'it names the brand';
  return null;
}

/** A format name as recorded: a kebab-case id of at most 40 characters, or '' Pure. */
export const formatName = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/**
 * What the brand's own designs teach the art director, from its content rows (newest first): `recent`, the formats
 * used lately, so the feed stays varied; `liked`, the briefs of designs a person approved (or that went out), so it
 * learns what this brand likes and builds on it. Pure.
 */
export function designHistory(rows, { recentLimit = 6, likedLimit = 3 } = {}) {
  const designs = [...(rows ?? [])]
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    .flatMap((row) => {
      const first = (Array.isArray(row.media) ? row.media : []).find((item) => item?.drawn?.template === 'designed' || item?.drawn?.format);
      if (!first) return [];
      const liked = row.approvalStatus === 'approved' || ['scheduled', 'published'].includes(row.status);
      return [{ format: formatName(first.drawn.format), prompt: squash(first.drawn.brief), liked }];
    });
  return {
    recent: designs.map((design) => design.format).filter(Boolean).slice(0, recentLimit),
    liked: designs.filter((design) => design.liked && design.prompt).slice(0, likedLimit).map(({ format, prompt }) => ({ format: format || 'own', prompt })),
  };
}

/**
 * Why a headline is risky for an image model to letter, or [] when it may: found 2026-10-22, "Diyas, fairy lights,
 * candles, crackers…" came out as "Divas … spackers" and the paid redraw as "cxackers". Lists, a cut-off headline,
 * long headlines, long words and a long line under it are where image models misspell. Such a headline is lettered
 * by code on a picture drawn without words (letteringPlacement), so a paid drawing is never lost to spelling. Pure.
 */
export function letteringRisk({ heading = '', sub = '' } = {}) {
  const head = squash(heading).replace(/\*/g, '');
  const reasons = [];
  if ((head.match(/,/g) ?? []).length >= 2) reasons.push('a list');
  if (/…|\.\.\./.test(head)) reasons.push('a cut-off headline');
  if (head.split(' ').length > 9) reasons.push('over 9 words');
  if (tokens(`${head} ${sub}`).some((word) => word.length > 10)) reasons.push('a long word');
  if (squash(sub).length > 70) reasons.push('a long line under it');
  return reasons;
}

/** A spelling or lettering defect (judgeDesign's hard problems): the next drawing is lettered by code. Pure. */
export const spellingDefect = (problems = []) => problems.some((problem) => /missing or misspelt|words not asked for|garbled/.test(problem));

/** The two corners a logo may take, as the art director names them. */
export const LOGO_CORNERS = ['top-left', 'top-right'];

/**
 * The frame code draws over a design (the logo badge, the contact strip, a slide's text card), as a sentence for the
 * image model, so it composes around it in one request. Plain words, no percentages (found 2026-10-21: "the top 12%"
 * became bands and a split canvas). The user, 2026-10-22: "at least it has to know where to put what". Pure.
 */
export function reservedSentence(layout, { corner = 'top-left' } = {}) {
  const { top = 0, bottom = 0 } = layout?.reserved ?? {};
  if (!top && !bottom) return '';
  const parts = [
    layout.logoH ? `the ${LOGO_CORNERS.includes(corner) ? corner : 'top-left'} corner is quiet background with nothing in it, for a small logo badge` : '',
    layout.footH ? 'the bottom edge shows only floor, rug or table, with no face, paw or words, for a contact strip' : '',
    layout.panelH ? 'the lower third is quiet too, with every word and the main face above it, for a text card' : '',
  ].filter(Boolean);
  return `Leave room for what is added later: ${parts.join('; ')}. The design still runs to every edge, with no bands, boxes or empty strips.`;
}

/** The frame described to the art director, to compose around (reservedSentence tells the image model). Pure. */
export function frameSentence(layout, { counter = false } = {}) {
  const parts = [
    layout.logoH ? 'a small logo badge in one top corner: choose the corner away from your headline, give it in `logoCorner`, and keep that corner quiet background' : '',
    layout.footH ? 'a white contact strip along the bottom edge: keep the bottom edge to floor, rug or table, never a face, a paw or words' : '',
    layout.panelH ? 'a white text card over the lower third, just above the strip: keep every word and the hero\'s face above it (the hero\'s body may run behind it)' : '',
    counter ? 'a small slide number in the other top corner' : '',
  ].filter(Boolean);
  return parts.length ? `Code adds a frame on top of your design (compose around it, never draw it): ${parts.join('; ')}. Place the headline, the hero and any labels so nothing important sits under it.` : '';
}

/**
 * The art director's format and complete prompt for a design, `{ format, prompt }`, checked by code; null when no
 * model is set up, the call fails or the brief breaks a rule (the code template is drawn then). `recent` lists the
 * formats the brand used lately and `liked` the briefs of its approved designs (designHistory); `keep` holds a
 * carousel to its first slide's format; `previous` ({ prompt, problems }) is a drawn brief that failed its check,
 * to be rewritten so the next try fixes what went wrong. Never throws.
 */
export async function artDirectorBrief(site, contentId, { kit, heading, sub = '', items = [], subject = '', theme = '', post = '', size, layout, counter = false, recent = [], liked = [], avoid = [], leading = [], market = [], keep = '', previous = null, lettering = 'ai', direction = '', blend = '', references = [] }) {
  if (!isAiConfigured()) return null;
  const { primary, light } = kit.colors;
  const mark = markColor(kit.colors);
  const rest = contrast(light, primary) >= 3 ? primary : kit.colors.dark;
  const parts = headlineParts(heading);
  const plain = parts.map((part) => part.text).join('').replace(/\s+/g, ' ').trim();
  const marked = parts.filter((part) => part.mark).map((part) => squash(part.text)).join(' ');
  // Lettered by code: the picture carries no words at all
  const byCode = lettering === 'code';
  const words = byCode ? [] : designWords({ heading: plain, sub, items });
  const occasion = occasionOf(`${theme} ${heading} ${sub}`);
  const icon = !sub && !items.length && plain.split(' ').length <= 2 && iconFor(plain) !== 'a simple friendly icon' ? iconFor(plain) : null;
  try {
    const { data } = await generateJson({
      system: 'You are the creative director of the best social media design studio in the world. For each post you choose the design that will stop the scroll and make the brand look premium, and you write the full design brief an image model uses to draw it, section by section (canvas, main visual, light and colour grade, composition, typography, decorative details, mood), as specific as a senior designer\'s brief. No two posts in a feed look the same.',
      prompt: [
        'Design this post and write its design brief (the image prompt).',
        references.length ? `This brand's reference designs, the standard to match (agency posts it chose; each is its design system, not its subject or words). Pick the one that fits this post best and follow its typography, layout, light, colour and ornaments closely, adapted to this post: ${references.map((entry, index) => `${index + 1}. [${entry.name}${entry.format ? `, ${entry.format}` : ''}] ${squash(entry.recipe).slice(0, 1400)}`).join(' ')}` : '',
        byCode
          ? `The headline is lettered by the app over your picture, not by the image model: ${plain}${sub ? ` (and under it: ${squash(sub)})` : ''}. Draw no words, letters or numbers at all, and keep the upper part of the picture calm and uncluttered for it (a soft wall, sky or blurred background). Choose how it is set (typeStyle) and the small icon on its divider (ornament, or none) for this post and brand; the app draws the headline, its divider and that icon, so the brief has no Typography section and asks for no dividers, lines, icons, badges, frames or cards: that calm area holds only the picture's own soft background.`
          : `Headline (drawn exactly, these words only): "${plain}"${marked && marked !== plain ? `; the words "${marked}" stand out (brand accent ${mark}), the rest in a strong brand colour such as ${rest}` : `; in a strong brand colour such as ${rest}`}.`,
        sub && !byCode ? `Line under the headline (exactly): "${squash(sub)}".` : '',
        items.length && !byCode ? `Icon badges, each with its label (exactly) and this icon: ${items.map((item) => `"${squash(item)}" (${iconFor(item)})`).join(', ')}.` : '',
        icon ? `A big round badge near the headline with ${icon}.` : '',
        theme || post ? `The post: ${squash(post || theme).slice(0, 1500)}` : '',
        direction ? `The person's theme for this post (the picture must follow it): ${squash(direction).slice(0, 300)}` : '',
        blend ? `Also show ${squash(blend)} (the brand's reference category) naturally in the picture, without changing what the post is about.` : '',
        subject ? `The writer's idea for the picture (use it, improve it or replace it): ${squash(subject)}` : '',
        occasion ? `Occasion: ${occasion.name} (touches such as ${occasion.decor}).` : '',
        kit.setting ? `Country: ${kit.setting}.` : '',
        `Canvas: ${shapeWords(size.width, size.height)} ${nearestRatio(size.width, size.height)}. Brand colours ${primary} (main), ${kit.colors.accent} (accent), ${kit.colors.dark} (dark) and ${light} (light); use them, or colours that sit well with them.`,
        keep
          ? `This is a slide of a carousel whose first slide is in the "${keep}" format: keep that format, so the slides belong together.`
          : `Some formats, as starting points only, never limits: ${DESIGN_FORMATS.map((entry) => `${entry.id} (${entry.how})`).join('; ')}. Mix them, push them further or invent your own; what matters is the most striking, premium design for this post and its audience.`,
        !keep && recent.length ? `This brand's latest designs used, newest first: ${recent.join(', ')}. Choose a different format unless this post clearly needs the same one; the feed must not look repetitive.` : '',
        liked.length ? `Designs that worked for this brand${liked.some((design) => design.why && design.why !== 'approved by a person') ? ', ranked by their real results' : ''} (learn what works here and go further; never repeat one): ${liked.map((design, index) => `${index + 1}. [${design.format}${design.why ? `, ${design.why}` : ''}] ${design.prompt.slice(0, 900)}`).join(' ')}` : '',
        avoid.length ? `What to avoid, from this brand's own results: ${avoid.map((line) => `- ${line}`).join(' ')}` : '',
        market.length ? `How posts in this market are designed now (from this week's research, with sources; ideas, not rules: use one only where it suits this post and the brand): ${market.map((line) => `- ${line}`).join(' ')}` : '',
        !keep && leading.length ? `Formats doing best for this brand so far: ${leading.slice(0, 3).map((entry) => `${entry.format} (${Math.round(entry.ratio * 100)}% of a typical post over ${entry.count} posts)`).join(', ')}. Lean towards what works when the post suits it, and keep the feed varied.` : '',
        previous ? `Your last prompt for this post was drawn and failed its check (${previous.problems.join('; ')}). Rewrite it so the next drawing fixes exactly that, keeping what worked. The last prompt: ${squash(previous.prompt).slice(0, 2000)}` : '',
        frameSentence(layout, { counter }),
        'Rules:',
        byCode
          ? '- Write the brief in labelled sections, 150 to 380 words in all, like a senior designer\'s: "Canvas & format:" (the shape and size); "Main visual:" (who or what, doing what, where, the camera angle, how big in the frame); "Light & colour:" (the light and the colour grade, e.g. golden hour and cinematic, or bright airy daylight; the palette with the brand colours); "Composition:" (the calm, softly lit area left empty for the app\'s headline, where the hero sits, depth of field); "Decorative details:" (only touches in the scene itself, such as sparkles, petals or bokeh, away from the calm area); "Mood & finish:" (premium advertising photography, sharp, high detail).'
          : '- Write the brief in labelled sections, 150 to 380 words in all, like a senior designer\'s: "Canvas & format:" (the shape and size); "Main visual:" (who or what, doing what, where, the camera angle, how big in the frame); "Light & colour:" (the light and the colour grade, e.g. golden hour and cinematic, or bright airy daylight; the palette with the brand colours); "Composition:" (where the headline block sits, where the hero sits, the calm areas, depth of field); "Typography:" (the exact words in quotes, the type style, weights and colours, line breaks, alignment); "Decorative details:" (a short divider with a small icon, subtle ornaments, badges); "Mood & finish:" (premium advertising photography, sharp, high detail).',
        byCode
          ? ''
          : '- Typography like a top agency\'s, chosen for this post: an elegant high-contrast serif for a festival greeting, a bold geometric or rounded sans for tips and numbers, a playful 3D bubble style for a fun hook; mix a lighter word with a bold coloured word ("Happy" over a big "Dussehra"), and add a short divider with a small icon under the headline when it helps. The text sits on a calm, softly lit part of the picture with strong contrast.',
        '- Describe places in plain words (upper left, lower half); never give percentages and never divide the canvas into bands or strips: image models turn those into a split picture.',
        '- Tell the post at a glance: someone scrolling past must understand in one second what THIS post is about and want to open it, read it, like it. Show its specific point, never a generic pretty scene: the relatable moment itself, or a prop or symbol that names the topic (a calculator for costs, a bill for prices, a form for paperwork, a checklist clipboard for tips, question marks for a question, cross and tick badges for myths, the occasion\'s own symbols). Write that one-second message in `story` first, then design for it.',
        '- When the post is about a problem, show it gently and kindly, as relatable tension (a dog peeking out from under a soft blanket while colourful fireworks sparkle in the window, a cat eyeing a vet bill); never harm, injury, blood, an accident or anything gruesome, and never name those, not even to exclude them.',
        '- The hero is big and close, filling about half the canvas or more, sharp and expressive; an animal looks at the viewer unless the story needs otherwise. Light that fits the post: golden-hour and cinematic for a festival or an emotional story, bright airy daylight for tips and everyday care.',
        '- Labels: when short icon badges would help a scroller get the post\'s points (tips, what is covered, steps), give 2 or 3 in `labels`, each 1 or 2 short, common words (no word over 10 letters) taken word for word from the post, and quote each in the prompt as a badge with a simple, friendly icon, its label big and bold, never small text: image models misspell small and long words.',
        '- A finished design filling the whole canvas: no photograph sitting in a box on a blank page, no large empty areas, and the hero fully inside the canvas (only an intended close-up may crop it).',
        '- The headline is big, two or three tight lines, easy to read in one second on a phone, and stands on a calm area with strong contrast, never over a busy part.',
        '- At most two animals, or one person with one animal; write "exactly one" for each one shown.',
        '- Quote only the headline, the line under it, the badge labels given above and your own `labels`, each exactly. Never quote anything else and never ask for other words, numbers, logos or brand names.',
        '- Do not name the brand or any company.',
        ...(liked.length >= 3 || references.length
          ? []
          : [
              'Examples of the standard, modelled on the agency posts this brand admires (each a different format, all for a pet insurance brand; never copy one, design this post):',
              // Lettered by code: the examples without their lettering, so the picture is not asked for any
              ...EXAMPLE_BRIEFS.map((example, index) => `${index + 1}. [${example.format}] ${byCode ? example.prompt.split('\n').filter((line) => !/^(Typography|Decorative details):/.test(line)).join('\n') : example.prompt}`),
            ]),
      ]
        .filter(Boolean)
        .join('\n'),
      schema: BRIEF_SCHEMA,
      provider: nonSearchingProvider(),
      label: 'media:design-brief',
      spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
    });
    const prompt = String(data?.prompt ?? '').split('\n').map(squash).filter(Boolean).join('\n');
    // Its own labels only when none were given, and only in the post's own words
    const labels = items.length || byCode ? [] : postLabels(data?.labels, post || theme);
    const problem = briefProblem(prompt, { words: [...words, ...labels], brand: site.name });
    if (problem) {
      logger.warn(`AI design for ${contentId}: the art director's brief was not used (${problem})`);
      return null;
    }
    const logoCorner = LOGO_CORNERS.includes(data?.logoCorner) ? data.logoCorner : previous?.logoCorner ?? 'top-left';
    return { format: formatName(keep || data?.format || previous?.format) || 'own', prompt, labels, story: squash(data?.story).slice(0, 200), logoCorner, typeStyle: TYPE_STYLE_NAMES.includes(data?.typeStyle) ? data.typeStyle : 'sans', ornament: ORNAMENT_NAMES.includes(data?.ornament) ? data.ornament : 'none' };
  } catch (err) {
    logger.warn(`AI design for ${contentId}: no art director's brief (${err.message})`);
    return null;
  }
}

/** How strong a cell's detail must be to count as busy (detailMap: lettering and a sharp subject read 25–100, a blurred background under 10). */
export const DETAIL_BUSY = 12;

/**
 * The busy parts of a design from its detail map, as boxes in percent (brandPlacement). A cell counts only with a
 * busy neighbour, so a lone sparkle or speck does not push the logo away. Found 2026-10-21: a vision model's boxes
 * were 10% too generous (a dog "down to 92%" ended at 82%) and left no corner free on a design with plenty. Pure.
 */
export function busyFromDetail({ cols, rows, values } = {}, threshold = DETAIL_BUSY) {
  const at = (col, row) => (col >= 0 && row >= 0 && col < cols && row < rows ? values[row * cols + col] : 0);
  const boxes = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (at(col, row) < threshold) continue;
      const near = [-1, 0, 1].some((dr) => [-1, 0, 1].some((dc) => (dr || dc) && at(col + dc, row + dr) >= threshold));
      if (near) boxes.push({ top: (row / rows) * 100, bottom: ((row + 1) / rows) * 100, left: (col / cols) * 100, right: ((col + 1) / cols) * 100 });
    }
  }
  return boxes;
}

/**
 * A drawn design, checked and branded: first the design itself (its words, safety, finish), then where it is busy is
 * measured from its pixels (detailMap), code places the logo, number and contact bar around what is there (brandPlacement), and a
 * second look confirms nothing is covered. Returns `{ ok, problems, buffer, place }`: `buffer` is the branded JPEG,
 * made even when the design fails (it was paid for, and a person may still choose it: keepDesignOption).
 */
export async function finishDesign(site, contentId, { raw, kit, assets, size, body = '', counter = '', expected, optional = [], topic = '', allowed = '', corner = 'top-left', lettering = null }) {
  const report = await inspect(site, contentId, raw, topic);
  const verdict = judgeDesign(expected, report, { allowed, optional });
  const footer = Boolean(kit.phone || kit.footer || kit.handle);
  const map = await detailMap(dataUri(raw));
  const busy = busyFromDetail(map);
  // A headline lettered by code (letteringRisk): on the calmest band, and the logo kept clear of it
  let letters = null;
  if (lettering?.heading) {
    const spot = letteringPlacement(size, { logo: Boolean(assets.logo), footer, panel: Boolean(body) }, map);
    letters = { ...lettering, box: spot.box, tone: spot.tone };
    busy.push({ top: (spot.box.y / size.height) * 100, bottom: ((spot.box.y + spot.box.h) / size.height) * 100, left: (spot.box.x / size.width) * 100, right: ((spot.box.x + spot.box.w) / size.width) * 100 });
  }
  const place = brandPlacement(
    size,
    { logoAspect: logoAspectOf(assets.logo), clear: /^data:image\/(png|webp|svg)/.test(assets.logo ?? ''), tagline: kit.tagline, footer, panel: Boolean(body), counter: Boolean(counter), prefer: corner === 'top-right' ? 'right' : 'left' },
    busy,
  );
  const buffer = await renderJpeg(designedHtml({ kit, size, assets, art: dataUri(raw), body, counter, place: place ?? DEFAULT_PLACE, lettering: letters }), size);
  // A hard defect: worth a redraw, no need to look at the branding
  if (!verdict.usable) return { ...verdict, buffer, place };
  // The branding is code's: where it could not keep clear, a note for the approver, never a paid redraw
  if (!place) verdict.notes.push(NO_ROOM);
  else if ((await inspectCover(site, contentId, buffer))?.coversBrandAreas === true) verdict.notes.push(PROBLEMS.coversBrandAreas);
  const problems = [...verdict.hard, ...verdict.notes];
  return { ...verdict, ok: !problems.length, problems, buffer, place };
}

/**
 * Puts the brand on any picture (a person's own upload from the Manual tab): the logo, the contact strip, and a
 * slide's text card and number, placed around what is in it by its pixels (brandPlacement). Free: no AI call.
 * Returns the JPEG at `size`.
 */
export async function stampBrand({ kit, assets, size, raw, body = '', counter = '' }) {
  const place = brandPlacement(
    size,
    { logoAspect: logoAspectOf(assets.logo), clear: /^data:image\/(png|webp|svg)/.test(assets.logo ?? ''), tagline: kit.tagline, footer: Boolean(kit.phone || kit.footer || kit.handle), panel: Boolean(body), counter: Boolean(counter), prefer: 'right' },
    busyFromDetail(await detailMap(dataUri(raw))),
  );
  return renderJpeg(designedHtml({ kit, size, assets, art: dataUri(raw), body, counter, place: place ?? DEFAULT_PLACE }), size);
}

/**
 * One AI-designed image, checked, with the logo, tagline and contact bar (and a slide's `body`) stamped on by code.
 * The art director's brief (or the code template) is drawn by the design model once, and once more only after a hard
 * defect (designModels, judgeDesign), within the month's premium budget; a usable design comes back with its `notes`; returns `{ buffer, model, costUsd, tries, brief, format }` (a JPEG at `size`), or throws
 * HttpError(422) with what each try got wrong. `recent`, `liked` and `keep` go to the art director (artDirectorBrief).
 * `onDrawn(design)` gets every paid drawing as it is checked, passed or not ({ buffer, raw, model, costUsd, passed,
 * problems, format, brief }), so nothing paid for is lost (the user, 2026-10-21); it never stops the design. `post` is
 * everything the piece says (pieceText): the art director reads it, and its badge labels must use its words.
 */
export async function designImage(site, contentId, { kit, assets, heading, sub = '', items = [], body = '', counter = '', subject = '', theme = '', post = '', size, recent = [], liked = [], avoid = [], leading = [], market = [], keep = '', onDrawn = null, direction = '', blend = '', references = [] }, actor) {
  const problem = designProblem({ heading, sub, items });
  if (problem) throw new HttpError(400, `Not drawn as an AI design: ${problem}.`);
  if (!isFalConfigured()) throw new HttpError(409, 'Add the fal.ai API key in Settings → Marketing → Media for AI-designed posts.');
  const layout = designLayout(size, { logo: Boolean(assets.logo), footer: Boolean(kit.phone || kit.footer || kit.handle), panel: Boolean(body) });
  // A risky headline is lettered by code on a picture drawn without words; after a spelling defect, so is the redraw
  let lettering = letteringRisk({ heading, sub }).length ? 'code' : 'ai';
  const ask = { kit, heading, sub, items, subject, theme, post, size, layout, counter: Boolean(counter), recent, liked, avoid, leading, market, keep, direction, blend, references };
  // What the check asks the picture to show at a glance
  const topic = squash(theme || post).slice(0, 400);
  let brief = await artDirectorBrief(site, contentId, { ...ask, lettering });
  // The words a try may letter: the given ones plus the art director's labels (the post's own words); none when code letters
  const wordsFor = (written) => (lettering === 'code' ? [] : designWords({ heading, sub, items: [...items, ...(written?.labels ?? [])] }));
  // Code's rules close every prompt, whoever wrote the rest: the calm areas, and the only words allowed
  const promptFor = (written) => {
    if (!written && lettering === 'code') {
      return `A premium, bright, real photograph for a social media post about: ${squash(theme || subject).slice(0, 300)}. One clear subject, big and close, warm natural light, the upper part calm and uncluttered. ${reservedSentence(layout, { corner: 'top-right' })} No words, letters, numbers, logos or watermarks anywhere in the image.`;
    }
    if (!written) return designPrompt({ kit, heading, sub, items, subject, theme, size, setting: kit.setting, layout });
    const words = wordsFor(written);
    const only = words.length
      ? `These are the only words in the image, each spelled exactly: ${words.map((word) => `"${word}"`).join(', ')}. No other words, letters, numbers, logos, signatures or watermarks.`
      : 'No words, letters, numbers, logos, signatures or watermarks anywhere in the image.';
    return [written.prompt, reservedSentence(layout, { corner: written.logoCorner }), only].filter(Boolean).join(' ');
  };
  let prompt = promptFor(brief);
  const failures = [];
  let costUsd = 0;
  const models = designModels();
  for (const [index, model] of models.entries()) {
    const cost = designPrice(model);
    await assertBudget(site, cost, 'An AI-designed image');
    const result = await falRun(model, designInput(model, prompt, size));
    costUsd += cost;
    await recordSpend(site, { contentId, kind: 'photo', provider: 'fal', model, units: 1, costUsd: cost }, actor);
    const url = result.images?.[0]?.url;
    if (!url) {
      failures.push(`${model}: no image`);
      continue;
    }
    const raw = await falDownload(url);
    const verdict = await finishDesign(site, contentId, { raw, kit, assets, size, body, counter, expected: wordsFor(brief), optional: lettering === 'code' ? [] : brief?.labels ?? [], topic, allowed: post || theme, corner: brief?.logoCorner ?? 'top-right', lettering: lettering === 'code' ? { heading, sub, style: brief?.typeStyle ?? 'sans', ornament: brief?.ornament ?? 'none' } : null });
    if (onDrawn) {
      try {
        await onDrawn({ buffer: verdict.buffer, raw: await asJpeg(raw), model, costUsd: cost, passed: verdict.ok, usable: verdict.usable, problems: verdict.problems, format: brief?.format ?? 'lifestyle-photo', brief: brief?.prompt ?? null, story: brief?.story ?? '', labels: brief?.labels ?? [] });
      } catch (err) {
        logger.warn(`AI design for ${contentId}: the drawing was not kept as an option (${err.message})`);
      }
    }
    // Usable (no hard defect): this is the design, its notes go to the approver; no more money is spent on it
    if (verdict.usable) return { buffer: verdict.buffer, model, costUsd, tries: index + 1, brief: brief?.prompt ?? null, format: brief?.format ?? 'lifestyle-photo', place: verdict.place, labels: brief?.labels ?? [], story: brief?.story ?? '', notes: verdict.notes, lettering };
    logger.warn(`AI design for ${contentId} with ${model} has a hard defect: ${verdict.hard.join('; ')}`);
    failures.push(`${model.split('/').slice(-2).join('/')}: ${verdict.hard.join('; ')}`);
    if (index < models.length - 1) {
      // A misspelling will not be fixed by paying to letter it again: the redraw has no words and code letters it
      const switched = lettering === 'ai' && spellingDefect(verdict.hard);
      if (switched) lettering = 'code';
      // The art director learns from the defect before the one more try (a cent or two), instead of the same prompt again
      const revised = await artDirectorBrief(site, contentId, { ...ask, lettering, ...(brief && !switched ? { previous: { ...brief, problems: verdict.hard } } : {}) });
      brief = revised ?? (switched ? null : brief);
      prompt = promptFor(brief);
    }
  }
  throw new HttpError(422, `The AI design did not pass its checks (${failures.join(' | ')}).`);
}
