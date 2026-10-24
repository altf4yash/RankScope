import { termsForCategory } from '../competitors/focus.js';

/**
 * What the voice agent may say, built from the site itself. Pure.
 *
 * The agent answers only from these passages. They come from the site's own crawl (so the website is the
 * source of truth, as asked), from Brand → Facts a person verified, and from facts typed on the Calling
 * page. Nothing here asks a model: passages are cut by code and found by a plain keyword ranking (BM25),
 * so "the agent said X" can always be traced to a passage and its page.
 */

const PASSAGE_CHARS = 700;
const MAX_CHUNKS_PER_PAGE = 14;
const MAX_PASSAGES = 2000;
const MIN_ANSWER_CHARS = 40;

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Sentences, kept whole: a passage that ends mid-sentence is how a figure loses its condition. */
function sentences(text) {
  return squash(text)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(₹])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/** Groups sentences into passages of about PASSAGE_CHARS. Pure. */
export function chunkText(text, size = PASSAGE_CHARS) {
  const out = [];
  let current = '';
  for (const sentence of sentences(text)) {
    if (sentence.length > size * 1.5) {
      if (current) out.push(current);
      current = '';
      for (let at = 0; at < sentence.length; at += size) out.push(sentence.slice(at, at + size).trim());
      continue;
    }
    if (current && current.length + sentence.length + 1 > size) {
      out.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) out.push(current);
  return out.filter((chunk) => chunk.length >= 60);
}

const usable = (page) => page && !page.error && (page.status == null || (page.status >= 200 && page.status < 300)) && page.indexability?.indexable !== false;

/**
 * Pages a caller never needs, by their path: jobs, legal small print about cookies and privacy, sign-in and
 * checkout screens. Any business; a site adds its own pages to skip in Settings (excludedUrls). Pure.
 */
const SKIP_PATH = /\/(careers?|jobs?|vacanc(?:y|ies)|privacy(?:-policy)?|cookies?(?:-policy)?|log-?in|sign-?in|sign-?up|register|account|my-account|cart|checkout|sitemap)(?:[/?#.]|$)/i;
export const skippedPage = (url) => {
  try {
    return SKIP_PATH.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

/**
 * The words written with a capital inside that are names (WhatsApp, LinkedIn, TommyAndFurry), judged by the site's
 * own words: a name has a part that never stands alone on the site ("Whats", "Furry"), while two menu labels run
 * together ("TermLife", "liabilityLiability", "insurerMotor") are both ordinary words found on their own. Pure.
 */
export function namesWithCapitals(texts = []) {
  const alone = new Map();
  const tokens = new Set();
  for (const text of texts) {
    for (const word of String(text ?? '').match(/[\p{L}]+/gu) ?? []) {
      if (/[\p{Ll}][\p{Lu}]/u.test(word)) tokens.add(word);
      else alone.set(word.toLowerCase(), (alone.get(word.toLowerCase()) ?? 0) + 1);
    }
  }
  const parts = (token) => token.split(/(?<=[\p{Ll}])(?=[\p{Lu}])/u);
  return new Set([...tokens].filter((token) => parts(token).some((part) => (alone.get(part.toLowerCase()) ?? 0) < 2)));
}

/**
 * Words that start a sentence, a heading or a button. A glued pair whose second half is one of these is two words
 * however often the site repeats it ("quotesAn advisor", "policyYour advisor" sit in a block on every page, which
 * made them look like names); a name with a capital inside (WhatsApp, LinkedIn) never ends in one. Joining words
 * (And, Of, For, To, With…) are left out on purpose: they sit inside names ("TommyAndFurry").
 */
const STARTERS = new Set(
  ('An The This That These Those It Its We Our Us You Your They Their He She My Me No Not Yes When ' +
    'Where Why How What Who Which Before After From All Any Every Each ' +
    'Get Add Pay Buy Sell Share See View Call Talk Ask Tell Learn Know Find Check Read Start Apply Compare Choose Pick Send ' +
    'Save Manage Renew File Update Raise Help Explore Earn Become Sign Log Book Download Contact Already Ready Free Secure ' +
    'Independent New More Our Logos Plans Products Here There Just Only Also Then Now Today Every').split(' '),
);

/**
 * Splits words a page's markup glued together: "real personWe raise" → "real person We raise", "KYCAdd the details"
 * → "KYC Add the details", "2Get quotes" → "2 Get quotes", "67555whatsapp" → "67555 whatsapp". `keep` holds names
 * written with capitals inside (WhatsApp), left whole unless their second half is a STARTERS word. Pure.
 */
export function unglue(text, keep = new Set()) {
  return String(text ?? '')
    .replace(/[\p{L}]*[\p{Ll}][\p{Lu}][\p{L}]*/gu, (token) =>
      token.replace(/([\p{Ll}])(?=([\p{Lu}][\p{Ll}]+))/gu, (match, letter, next) => (keep.has(token) && !STARTERS.has(next) ? letter : `${letter} `)),
    )
    .replace(/([\p{Lu}]{2,})(?=([\p{Lu}][\p{Ll}]+))/gu, (match, caps, next) => (STARTERS.has(next) ? `${caps} ` : match))
    .replace(/(\d)(?=([\p{Lu}][\p{Ll}]+))/gu, (match, digit, next) => (STARTERS.has(next) ? `${digit} ` : match))
    .replace(/(\d{4,})(?=[\p{L}])/gu, '$1 ');
}

/**
 * A page's units (each heading with its answer, then its own text) packed in order into passages of about
 * PASSAGE_CHARS, never splitting a unit: a page of 14 short headings is 4 full passages, not 14 scraps, and a
 * question about one heading still finds its passage. Pure.
 */
export function packUnits(units, size = PASSAGE_CHARS) {
  const out = [];
  let current = '';
  for (const unit of units) {
    const text = squash(unit);
    if (!text) continue;
    if (current && current.length + text.length + 1 > size) {
      out.push(current);
      current = text;
    } else {
      current = current ? `${current} ${text}` : text;
    }
  }
  if (current) out.push(current);
  return out;
}

/** A sentence on this many pages (or more) is the site's frame (menus, footers, a repeated how-it-works), kept once. */
const SITEWIDE_PAGES = 4;
const sentenceKey = (sentence) => sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Passages from a crawl's pages: each heading with its answer (the most precise unit a page has), then
 * the page text in passages. Pure.
 *
 * Cleaned on the way in, so nobody has to clean 1,000 passages by hand: words a page's markup glued together
 * are split; a sentence repeated on many pages (menus, footers, the same how-it-works block) is kept once as a
 * site-wide passage instead of inside every page's passages; pages a caller never needs (careers, privacy,
 * cookies, sign-in) are skipped.
 *
 * @returns {{ url, title, text }[]}
 */
export function passagesFromPages(pages = [], { excludedUrls = [] } = {}) {
  const excluded = new Set(excludedUrls);
  const kept = pages.filter(usable).filter((page) => {
    const url = page.finalUrl || page.url;
    return url && !excluded.has(url) && !skippedPage(url);
  });
  const keep = namesWithCapitals(kept.map((page) => page.content?.text ?? ''));

  const perPage = kept.map((page) => {
    const url = page.finalUrl || page.url;
    const title = squash(page.meta?.title || page.headings?.items?.find((item) => item.level === 1)?.text || url).slice(0, 300);
    const items = (page.headings?.items ?? []).filter((item) => item.text && item.answer && item.answer.length >= MIN_ANSWER_CHARS);
    const answers = items.map((item) => `${squash(unglue(item.text, keep))}: ${squash(unglue(item.answer, keep))}`);
    // The answers' own sentences, to leave out of the page text (an answer is stored as "Heading: answer")
    const answered = new Set(items.flatMap((item) => sentences(unglue(item.answer, keep))).map(sentenceKey));
    return { url, title, answers, answered, sentences: sentences(unglue(page.content?.text ?? '', keep)) };
  });

  // Sentences on several pages are the site's frame: out of every page, in once as site-wide passages
  const pagesWith = new Map();
  for (const page of perPage) for (const key of new Set(page.sentences.map(sentenceKey))) pagesWith.set(key, (pagesWith.get(key) ?? 0) + 1);
  const sitewideAt = perPage.length >= SITEWIDE_PAGES * 2 ? SITEWIDE_PAGES : Infinity;
  const isSitewide = (sentence) => (pagesWith.get(sentenceKey(sentence)) ?? 0) >= sitewideAt;
  const sitewide = [];
  const sitewideSeen = new Set();
  for (const page of perPage) {
    for (const sentence of page.sentences) {
      if (!isSitewide(sentence) || sitewideSeen.has(sentenceKey(sentence))) continue;
      sitewideSeen.add(sentenceKey(sentence));
      sitewide.push(sentence);
    }
  }

  const out = [];
  const used = new Set();
  const push = (url, title, text) => {
    if (used.has(text) || out.length >= MAX_PASSAGES) return;
    used.add(text);
    out.push({ url, title, text });
  };
  for (const page of perPage) {
    // A heading's answer already carries its sentences: the page text adds only what no answer covers (it stored
    // the same words twice, once under the heading and once in the page's own passages)
    const own = page.sentences.filter((sentence) => !isSitewide(sentence) && !page.answered.has(sentenceKey(sentence))).join(' ');
    const chunks = chunkText(own).slice(0, MAX_CHUNKS_PER_PAGE);
    for (const text of packUnits([...new Set([...page.answers.filter((answer) => !isSitewide(answer)), ...chunks])])) push(page.url, page.title, text);
  }
  // Packed, not chunked: chunking drops pieces under 60 characters, and a short line like the phone number is the one
  // the agent most needs; a menu fragment under 20 characters is not knowledge
  for (const text of packUnits(sitewide.filter((sentence) => sentence.length >= 20))) push(null, 'Across the website', text);
  return out;
}

/**
 * Why a passage is worth a person's look before the agent repeats it: a figure (an amount, a percentage, a
 * limit), or a promise ("guaranteed", "always", "100%"). Everything else is the website's own description and
 * needs no reading. Pure.
 */
// Money, percentages and lakh/crore amounts: what a customer acts on. A year, a step number or the phone number is not
const FIGURE = /(?:₹|\brs\.?\s?|\binr\s?)\d|\d[\d,]*(?:\.\d+)?\s?(?:%|percent\b|lakhs?\b|crores?\b)/i;
// Promises a customer could hold the business to. Not "Fidelity guarantee" or "sum assured" (product terms), nor
// "always check the policy wording" (advice)
const PROMISE = /\b(guaranteed|(?<!sum )assured (?:returns?|claims?|approval|settlement)|100%|instant(?:ly)? (?:approval|claims?|settlement|payout|cover)|free of cost|no questions asked|zero (?:paperwork|hassle)|best (?:price|rate)s?|lowest (?:price|premium)s?|cheapest)\b/i;
export function reviewReasons(text) {
  const reasons = [];
  if (FIGURE.test(String(text ?? ''))) reasons.push('figures');
  if (PROMISE.test(String(text ?? ''))) reasons.push('promise');
  return reasons;
}

/**
 * The knowledge base as one text file, for an agent that answers from an uploaded file (Muktam's Files): the
 * switched-on facts first, then each page's passages under its title and address, then the site-wide ones.
 * Pure.
 */
export function knowledgeFile(passages = [], { brandName = '', builtAt = null } = {}) {
  const enabled = passages.filter((passage) => passage.enabled !== false);
  const facts = enabled.filter((passage) => passage.source === 'fact' || passage.source === 'manual');
  const crawl = enabled.filter((passage) => passage.source === 'crawl');
  const byPage = new Map();
  for (const passage of crawl) {
    const key = passage.url ?? '';
    if (!byPage.has(key)) byPage.set(key, { title: passage.title, url: passage.url, texts: [] });
    byPage.get(key).texts.push(passage.text);
  }
  const pages = [...byPage.values()].sort((a, b) => (a.url ? 0 : 1) - (b.url ? 0 : 1) || String(a.url).localeCompare(String(b.url)));
  const lines = [
    `${brandName || 'Business'}: knowledge for the calling agent`,
    `Answer only from this file. Exported from RankScope${builtAt ? ` (built ${String(builtAt).slice(0, 10)})` : ''}.`,
    '',
  ];
  if (facts.length) lines.push('## Facts', ...facts.map((fact) => `- ${fact.text}`), '');
  for (const page of pages) lines.push(`## ${page.title || 'Page'}${page.url ? ` (${page.url})` : ''}`, ...page.texts, '');
  return `${lines.join('\n').trim()}\n`;
}

/** Verified brand facts as passages; an unverified fact is not something the agent may say. Pure. */
export function passagesFromFacts(facts = []) {
  return facts
    .filter((fact) => fact.verifiedAt && squash(fact.value))
    .map((fact) => ({ title: fact.label || fact.key, text: `${squash(fact.label || fact.key)}: ${squash(fact.value)}` }));
}

// ---------------------------------------------------------------------------------------------------
// Search

const STOP = new Set(
  'a an and are as at be by can could do does for from had has have how i if in is it its me my of on or our so that the their them then there these they this to us was we what when where which who why will with would you your about any also just like get got want need tell please much many more some'.split(' '),
);

/** Lower-case words and numbers, minus stop words, plurals folded. Pure. */
export function tokenize(text) {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !STOP.has(word) && (word.length > 1 || /\d/.test(word)))
    .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
}

/**
 * Ranks passages for a question with BM25, nudged towards the call's category. Returns the best `limit`
 * with their scores and whether anything relevant was found at all. Pure.
 *
 * `found` is false when no passage shares a meaningful word with the question: that is when the agent
 * must say the fallback line instead of answering.
 */
export function searchPassages(passages, query, { category = '', limit = 4, minCoverage = 0.5 } = {}) {
  const terms = [...new Set(tokenize(query))];
  const docs = passages.filter((passage) => passage.enabled !== false).map((passage) => ({ passage, tokens: tokenize(`${passage.title ?? ''} ${passage.text}`) }));
  if (!terms.length || !docs.length) return { found: false, results: [], terms };

  const avg = docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / docs.length || 1;
  const df = new Map(terms.map((term) => [term, docs.filter((doc) => doc.tokens.includes(term)).length]));
  const categoryWords = new Set(category ? termsForCategory(category).flatMap((term) => tokenize(term)) : []);
  const k1 = 1.2;
  const b = 0.75;

  const scored = docs
    .map(({ passage, tokens }) => {
      let score = 0;
      for (const term of terms) {
        const tf = tokens.filter((token) => token === term).length;
        if (!tf) continue;
        const idf = Math.log(1 + (docs.length - df.get(term) + 0.5) / (df.get(term) + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * tokens.length) / avg)));
      }
      // The category only breaks ties between relevant passages; it never makes an irrelevant one relevant
      if (score > 0 && categoryWords.size && tokens.some((token) => categoryWords.has(token))) score *= 1.25;
      const coverage = terms.filter((term) => tokens.includes(term)).length / terms.length;
      return { ...passage, score: Number(score.toFixed(3)), coverage: Number(coverage.toFixed(2)) };
    })
    .filter((result) => result.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit);

  // Found when a passage shares at least half the question's words. A score threshold would depend on how
  // big the knowledge base is (BM25's idf is tiny when there are only a few passages); coverage does not
  return { found: scored.some((result) => result.coverage >= minCoverage), results: scored, terms };
}

const GENERAL_PAGE = /about|contact|claim|faq|help|support|how-it-works|why/i;

/**
 * The passages one call carries for the realtime engine, within a character budget: every fact, then
 * passages about the enquiry's category, then the general pages (about, contact, claims, FAQ). Pure.
 */
export function knowledgeForCall(passages, { category = '', budgetChars = 12_000 } = {}) {
  const enabled = passages.filter((passage) => passage.enabled !== false);
  const words = category ? termsForCategory(category).flatMap((term) => tokenize(term)) : [];
  const hits = (passage) => {
    const tokens = tokenize(`${passage.title ?? ''} ${passage.text}`);
    return words.reduce((sum, word) => sum + tokens.filter((token) => token === word).length, 0);
  };

  const facts = enabled.filter((passage) => passage.source === 'fact' || passage.source === 'manual');
  const crawl = enabled.filter((passage) => !facts.includes(passage));
  const onCategory = words.length ? crawl.map((passage) => ({ passage, hits: hits(passage) })).filter((entry) => entry.hits > 0).sort((a, b) => b.hits - a.hits).map((entry) => entry.passage) : [];
  const general = crawl.filter((passage) => !onCategory.includes(passage) && GENERAL_PAGE.test(passage.url ?? ''));
  const rest = crawl.filter((passage) => !onCategory.includes(passage) && !general.includes(passage));

  const out = [];
  let used = 0;
  for (const passage of [...facts, ...onCategory, ...general, ...rest]) {
    if (used + passage.text.length > budgetChars) continue;
    out.push(passage);
    used += passage.text.length;
  }
  return out;
}
