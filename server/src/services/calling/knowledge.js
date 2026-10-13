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
/** A chunk on this many pages is the header, footer or a cookie banner, not knowledge. */
const BOILERPLATE_PAGES = 3;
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
 * Passages from a crawl's pages: each heading with its answer (the most precise unit a page has), then
 * the page text in passages. Text that repeats across pages (menus, footers) is dropped. Pure.
 *
 * @returns {{ url, title, text }[]}
 */
export function passagesFromPages(pages = [], { excludedUrls = [] } = {}) {
  const excluded = new Set(excludedUrls);
  const perPage = [];
  for (const page of pages.filter(usable)) {
    const url = page.finalUrl || page.url;
    if (!url || excluded.has(url)) continue;
    const title = squash(page.meta?.title || page.headings?.items?.find((item) => item.level === 1)?.text || url).slice(0, 300);
    const answers = (page.headings?.items ?? [])
      .filter((item) => item.text && item.answer && item.answer.length >= MIN_ANSWER_CHARS)
      .map((item) => `${squash(item.text)}: ${squash(item.answer)}`);
    const chunks = chunkText(page.content?.text ?? '').slice(0, MAX_CHUNKS_PER_PAGE);
    perPage.push({ url, title, texts: [...new Set([...answers, ...chunks])] });
  }

  const seen = new Map();
  for (const page of perPage) for (const text of page.texts) seen.set(text, (seen.get(text) ?? 0) + 1);
  const boilerplate = perPage.length >= BOILERPLATE_PAGES * 2 ? BOILERPLATE_PAGES : Infinity;

  const out = [];
  const used = new Set();
  for (const page of perPage) {
    for (const text of page.texts) {
      if (seen.get(text) >= boilerplate || used.has(text)) continue;
      used.add(text);
      out.push({ url: page.url, title: page.title, text });
      if (out.length >= MAX_PASSAGES) return out;
    }
  }
  return out;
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
