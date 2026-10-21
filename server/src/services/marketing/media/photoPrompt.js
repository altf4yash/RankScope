/**
 * What an AI photo is asked for. Pure.
 *
 * Found live (2026-10-09): a picture slot's description was written for a designer ("Create a professional
 * LinkedIn banner showing … documents labelled claim form …"), so the image model drew a crowded clinic
 * with merged bodies and a dog's tail in a man's hand. Small fast models draw one clear subject well and
 * crowds badly, and they cannot write words. So the photo is asked for as a photographer's brief: one
 * moment, one person and (only when the subject has one) exactly one animal in a calm pose, the emotion
 * named, a simple background, no text anywhere. New pieces carry a `photo` prompt written for this (the content writer's media schema);
 * older ones have their description cleaned into a subject first.
 */

// Opening words that brief a designer, not a camera
const DESIGN_OPENING = /^(please\s+)?(create|design|make|generate|produce|use|show|add)\s+(an?\s+|the\s+)?((professional|clean|simple|warm|bright|eye-catching|modern|realistic|high-quality)[\s,]+)*((linkedin|instagram|facebook|youtube|social|x|twitter|blog|google)\s+)?(post\s+)?(banner|graphic|image|photo|photograph|visual|picture|illustration|thumbnail|cover|card|creative|post)\s+(that\s+)?(shows?|showing|of|with|featuring|depicting|where)\s+/i;
// A sentence about words, labels, branding or layout: the model cannot write, and the headline is drawn on top
const ABOUT_TEXT = /\b(text|texts|words?|letter(s|ing)?|label(s|led|ed)?|caption|headline|title|logo|brand(ing)?|watermark|sign(s|age)?|font|typography|infographic|overlay|copy\s?space|layout|arrange|do not show|don't show|avoid|insurer|policy (number|details)|personal data|placeholder|checklist|list|notebook|tablet|screen|laptop|phone screen|documents?|forms?|invoices?|receipts?|papers?|chart|calendar)\b/i;

// A video director's opening ("Film a vertical home scene with …"): the place is kept, the directions go
const FILM_OPENING = /^(please\s+)?(film|shoot|record|capture|show)\s+(an?\s+|the\s+)?((vertical|horizontal|short|quick|simple|warm|candid|calm|real)[\s,]+)*(?:(home|indoor|outdoor|office|clinic|street|park|kitchen)\s+)?(scene|shot|video|clip|reel|sequence|moment)\s+(with|of|showing|featuring|where|in which)\s+(.*)$/i;
// A video editor's direction, not a picture: "Cut to close-ups of …", "End with the logo"
const EDIT_DIRECTION = /^(then\s+)?(cut|cuts|switch|transition|fade|zoom|pan|end|open|close|finish|start)\s+(to|with|on|in|out)\b/i;
const PLACE_WORDS ={ home: 'at home', indoor: 'indoors', outdoor: 'outdoors', office: 'in an office', clinic: 'at a clinic', street: 'on a street', park: 'in a park', kitchen: 'in a kitchen' };

const openingRemoved = (sentence) => {
  const film = sentence.match(FILM_OPENING);
  if (film) {
    // The place goes after the first clause, which is the subject (later clauses may be cut as directions)
    const [head, ...rest] = film[9].replace(/[.\s]+$/, '').split(',');
    return [`${head}${film[6] ? ` ${PLACE_WORDS[film[6].toLowerCase()]}` : ''}`, ...rest].join(',');
  }
  return sentence.replace(DESIGN_OPENING, '');
};

// Where a sentence turns from the subject to what it is doing ("… beside their dog and holds a phone …")
const ACTION_TURN = /,|\s(and|while|as|then|holding|holds|showing|shows|displaying|pointing|points|reading|reads|looking at|looks at)\s/i;

/**
 * A sentence about something with words, cut to the subject before it: "Dog owner sits beside their dog and
 * holds a phone displaying a checklist" → "Dog owner sits beside their dog". Found live: the whole line was
 * dropped, so every scene of a Reel fell back to the same photo. Else the clauses with words go. Pure.
 */
function beforeTheWords(sentence) {
  const words = sentence.search(ABOUT_TEXT);
  if (words < 0) return sentence;
  const head = sentence.slice(0, words);
  const turn = head.search(ACTION_TURN);
  const cut = turn > 0 ? head.slice(0, turn).trim() : '';
  // At least a few words that name someone ("Owner" alone is not a picture)
  if (cut.split(/\s+/).length >= 3 && isConcrete(cut)) return cut;
  // Still about a screen or a page once the clauses go ("Laptop displays a page titled …"): nothing to photograph
  const rest = sentence.replace(CLAUSE_WITH_WORDS, '');
  return ABOUT_TEXT.test(rest) ? '' : rest;
}

/** A designer's description cleaned into what the camera should see. Pure. */
export function photoSubject(description) {
  const text = String(description ?? '').replace(/\s+/g, ' ').trim();
  const sentences = text.split(/(?<=[.!?;])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
  const kept = sentences
    .map((sentence, index) => (index === 0 ? openingRemoved(sentence) : sentence))
    .filter((sentence) => !ABOUT_TEXT.test(sentence) && !EDIT_DIRECTION.test(sentence))
    .slice(0, 2);
  // Everything was about the layout: keep the first sentence's subject, minus the clauses about things with words
  const subject = kept.length ? kept.join(' ') : beforeTheWords(openingRemoved(sentences[0] ?? ''));
  const clean = fewerPeople(subject).replace(/\s{2,}/g, ' ').replace(/[,.\s]+$/, '').trim();
  return clean ? clean[0].toUpperCase() + clean.slice(1) : '';
}

// ", documents and charts on the wall" / "with labelled papers": a clause about things that carry words
const CLAUSE_WITH_WORDS = /,?\s*(\band\b|\bwith\b|,)?[^,.]*\b(text|labels?|labelled|logos?|words|documents?|charts?|posters?|papers?|screens?|signs?|forms?|checklists?)\b[^,.]*/gi;

/**
 * A crowd made into one person and the pet: small models merge bodies when there are many (found live:
 * "a family at a busy clinic with several people around a sick dog" drew a crowd and a headless dog). Pure.
 */
export function fewerPeople(text) {
  // "A pet parent" only when there is a pet: "a couple reviewing their policy" is one person, no animal
  const one = hasAnimal(text) ? 'pet parent' : 'person';
  return String(text ?? '')
    .replace(/\b(a\s+|the\s+)?(busy|crowded)\s+/gi, '$1')
    .replace(/\s+with\s+(several|many|a few|some|other)\s+(people|staff|family members|relatives|friends)(\s+(around|beside|near|watching))?/gi, ' beside')
    .replace(/\b(an?|the)\s+(indian\s+)?(family|group of people|group|crowd|couple|team)\b/gi, (_match, _article, indian) => `a ${indian ? 'young Indian ' : ''}${one}`)
    .replace(/\b(several|many)\s+people\b/gi, `a ${one}`)
    // Two animals drew two half-animals merged into one another: one, always
    .replace(/\b(?:(their|her|his|my|our)\s+)?(?:(two|three|several|many|some)\s+)?(dogs|puppies|cats|kittens|pets)\b/gi, (match, owner, count, animals) =>
      owner || count ? `${owner ?? 'one'} ${SINGULAR[animals.toLowerCase()]}` : match);
}

const SINGULAR = { dogs: 'dog', puppies: 'puppy', cats: 'cat', kittens: 'kitten', pets: 'pet' };

const ANIMAL = /\b(dogs?|pupp(y|ies)|beagles?|labradors?|retrievers?|pugs?|spaniels?|terriers?|poodles?|huskies|husky|shih tzus?|dachshunds?|pomeranians?|bulldogs?|rottweilers?|shepherds?|cavaliers?|cats?|kittens?|pets?|pet parents?|birds?|horses?|cows?|animals?)\b/i;

/** Whether a subject has an animal in it; the brief asks for one only then. Pure. */
export const hasAnimal = (subject) => ANIMAL.test(String(subject ?? ''));

// Something a camera can point at: a person, an animal or a place
const CONCRETE = /\b(person|people|man|men|woman|women|girl|boy|child|children|kids?|family|parents?|owner|customer|client|advisor|adviser|agent|doctor|vet|veterinarian|nurse|couple|grandparents?|baby|dogs?|pupp(y|ies)|beagles?|labradors?|retrievers?|pugs?|spaniels?|terriers?|poodles?|huskies|husky|cats?|kittens?|pets?|birds?|horses?|cows?|home|house|room|sofa|couch|bed|garden|park|street|office|desk|clinic|hospital|shop|store|kitchen|cars?|road|farm|field|beach|city|market|hands?)\b(?!-)/i; // "customer-facing" names no one

/** Whether a subject names something to photograph ("three customer-facing themes" does not). Pure. */
export const isConcrete = (subject) => CONCRETE.test(String(subject ?? ''));

/**
 * The things in a subject a camera can point at, in order and once each, as a stock search ("A worried
 * woman stroking her beagle at home" → "woman beagle home"). Pure.
 */
export function concreteWords(subject, max = 3) {
  const found = [];
  for (const match of String(subject ?? '').matchAll(new RegExp(CONCRETE.source, 'gi'))) {
    const word = match[0].toLowerCase();
    if (!found.includes(word)) found.push(word);
  }
  return found.slice(0, max);
}

/**
 * A scene for a piece whose picture was briefed as a graphic of ideas (found live: "Show three customer-facing
 * themes: commission disclosure, …"): a calm, trusting conversation, which suits any service business.
 */
export const FALLBACK_SUBJECT = 'A customer and an advisor in a calm, trusting conversation across a desk, warm smiles, an everyday office';

/** How the subject should sit in the frame, by its shape. Pure. */
const framing = (width, height) =>
  width > height * 1.15 ? 'Wide framing with the subject off-centre and calm space beside it.' : height > width * 1.15 ? 'Vertical framing, the subject in the middle, nothing important at the edges.' : 'The subject centred with a little space around it.';

// The default look: a bright, clean advert, not a muted documentary shot (found live: "soft window light,
// 50mm, candid" drew dim, worried scenes next to a brand whose own posts are bright and cheerful)
const DEFAULT_LOOK = 'Bright, high-end commercial lifestyle photograph, soft natural light, warm vibrant colours, clean and uncluttered, softly blurred background, shallow depth of field, sharp focus on the eyes';

// Where a picture is, for an animal on its own: the first place the subject names
const PLACES = { home: 'at home', house: 'at home', room: 'in a living room', sofa: 'on a sofa at home', couch: 'on a sofa at home', bed: 'on a bed at home', garden: 'in a garden', park: 'in a park', street: 'on a street', office: 'in an office', clinic: 'at a vet clinic', hospital: 'at a vet clinic', kitchen: 'in a kitchen', farm: 'on a farm', field: 'in a field', beach: 'on a beach' };

/**
 * A subject with an animal in it, as the animal on its own where it was ("A dog owner beside their dog at
 * home" → "A happy, healthy dog at home"); null when it has no animal. Pure.
 *
 * Found live (FLUX.2 klein 4B, 2026-10-10): every photo of a person holding or touching an animal came out
 * with a third hand or two half-animals, while the brand's own designer posts show the pets on their own.
 * So the agent leaves the person out whenever there is an animal, for every brand; nobody has to set it.
 */
export function withoutPeople(subject) {
  const named = namedAnimals(subject);
  if (!named.length) return null;
  const place = concreteWords(subject, 10).map((word) => PLACES[word]).find(Boolean) ?? 'at home';
  return `A happy, healthy ${named.join(' and a ')} ${place}`;
}

/** The animals a subject names, by breed or coat when it gives one ("golden retriever", "tabby cat"), else by kind. Pure. */
export function namedAnimals(subject) {
  return animalsIn(subject).map((kind) => {
    const breed = kind === 'dog' && String(subject).match(/\b(golden\s+)?(beagle|labrador|retriever|pug|spaniel|terrier|poodle|husky)s?\b/i);
    if (breed) return `${breed[1] ? 'golden ' : ''}${breed[2].toLowerCase()}`;
    const coat = kind === 'cat' && String(subject).match(/\b(tabby|ginger|persian|siamese|white|black|grey)\s+(cat|kitten)\b/i);
    return coat ? `${coat[1].toLowerCase()} cat` : kind;
  });
}

/**
 * What to photograph when a piece's picture names nothing (a slot briefed as a graphic of ideas): what the
 * piece itself is about. A piece that talks about an animal gets that animal ("dog insurance" → a happy dog
 * at home); anything else the calm conversation, which suits any service business. Pure.
 */
export function subjectOfText(text) {
  const kinds = animalsIn(text);
  return kinds.length ? `A happy, healthy ${kinds[0]} at home` : FALLBACK_SUBJECT;
}

/**
 * The full prompt: the subject, where it is, and the photographer's brief. `subject` is a slot's own
 * photo prompt or a cleaned description. `people: 'auto'` (the agent) leaves the person out when there is
 * an animal; 'allow' keeps the subject as given (what a person typed). Pure.
 */
export function photoBrief(subject, { setting = '', width = 1080, height = 1080, video = false, people = 'auto' } = {}) {
  let what = String(subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 500).replace(/[.\s]+$/, '');
  if (video) {
    return [
      `${what}.`,
      setting ? `Set in ${setting}.` : '',
      'One clear subject, natural anatomy, smooth natural motion, realistic and cinematic, true-to-life colours.',
      'No text, captions, subtitles, signs, logos or watermarks.',
    ].filter(Boolean).join(' ');
  }
  // Found live: "the animal clearly visible" in every brief put a cat on the desk of a post about insurance
  // regulation. A pet is asked for only when the subject has one; otherwise animals are kept out.
  // Found live too (FLUX.2 klein 4B, 2026-10-10): "at most one person and one pet" drew two animals, and a
  // sentence naming legs, tails, hands and fingers drew a third hand. Image models read words as things to
  // draw, so the brief states the count plainly ("exactly one dog") and never lists body parts or what to
  // leave out (beyond "no text").
  const alone = people === 'auto' ? withoutPeople(what) : null;
  if (alone) what = alone;
  const kinds = animalsIn(what);
  let who;
  if (alone) {
    const many = kinds.length > 1;
    who = `Only one ${kinds.join(' and one ')} in the picture, nobody else. ${many ? 'They sit or lie calmly side by side' : `The ${kinds[0]} sits or lies calmly`}, looking at the camera, relaxed and content.`;
  } else if (kinds.length) {
    who = `Exactly one person and exactly one ${kinds[0]}, nobody and nothing else alive in the picture. A simple, calm pose: the ${kinds[0]} sitting close beside the person, one of the person's hands resting gently on it.`;
  } else {
    who = 'One or two people, nobody else in the picture, no animals.';
  }
  return [
    `${what}.`,
    setting ? `Set in ${setting}, in a real place.` : '',
    who,
    alone ? 'Close-up to medium shot, realistic proportions.' : 'One genuine, warm moment, close-up to medium shot, faces clearly visible, realistic proportions.',
    framing(width, height),
    `${DEFAULT_LOOK}.`,
    'No text or logos.',
  ].filter(Boolean).join(' ');
}

/** The kinds of animal a subject names, at most two, each once ("a golden retriever and a tabby cat" → dog, cat). Pure. */
export function animalsIn(subject) {
  // A breed right before "puppy", "kitten", "dog" or "cat" names one animal: "a beagle puppy" is one puppy (found
  // 2026-10-21: it was counted as a dog and a puppy, and "exactly one dog and one puppy" drew two)
  const matches = [...String(subject ?? '').matchAll(new RegExp(ANIMAL.source, 'gi'))];
  const words = matches.filter((match, i) => !(matches[i + 1] && /^\s+$/.test(String(subject).slice(match.index + match[0].length, matches[i + 1].index)) && /^(pupp|kitten|dogs?$|cats?$)/i.test(matches[i + 1][0]))).map((match) => match[0].toLowerCase());
  // "pet" or "animal" only when no kind is named ("a pet parent with their beagle" → dog)
  const named = words.filter((each) => !/^(pets?|pet parents?|animals?)$/.test(each));
  const kinds = (named.length ? named : words).map((word) => {
    if (/^kittens?$/.test(word)) return 'kitten';
    if (/^cats?$/.test(word)) return 'cat';
    if (/^(birds?|horses?|cows?)$/.test(word)) return word.replace(/s$/, '');
    if (/^(pets?|pet parents?|animals?)$/.test(word)) return 'pet';
    return /^pupp/.test(word) ? 'puppy' : 'dog';
  });
  return [...new Set(kinds)].slice(0, 2);
}

/** The animal a subject names, as one word for the brief ("golden retriever" → "dog"), or null. Pure. */
export const animalIn = (subject) => animalsIn(subject)[0] ?? null;

/** For models that take one: what to keep out. */
export const NEGATIVE_PROMPT = 'text, letters, words, watermark, logo, signage, documents, crowd, many people, extra limbs, extra legs, extra tails, merged bodies, deformed hands, extra fingers, distorted face, blurry, cartoon';

/** The kit sizes' aspect closest to a width and height (for providers that take presets). Pure. */
export function nearestAspect(width, height) {
  const ratios = { '1:1': 1, '4:5': 0.8, '9:16': 0.5625, '16:9': 16 / 9, '1.91:1': 1.91, '4:3': 4 / 3 };
  const ratio = width / height;
  return Object.entries(ratios).sort((a, b) => Math.abs(Math.log(a[1] / ratio)) - Math.abs(Math.log(b[1] / ratio)))[0][0];
}
