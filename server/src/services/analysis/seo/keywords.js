const STOPWORDS = new Set(
  `a about above after again against all almost also am an and any are aren't as at be because been before being
  below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each
  either else etc even ever every few for from further get gets got had hadn't has hasn't have haven't having he he'd
  he'll he's her here here's hers herself him himself his how how's however i i'd i'll i'm i've if in into is isn't it
  it's its itself just let's like made make many may me might more most much must mustn't my myself need no nor not now
  of off on once one only or other ought our ours ourselves out over own per please same shall shan't she she'd she'll
  she's should shouldn't since so some still such than that that's the their theirs them themselves then there there's
  these they they'd they'll they're they've this those though through thus to too under until up upon us use used using
  very via was wasn't we we'd we'll we're we've well were weren't what what's when when's where where's whether which
  while who who's whom whose why why's will with within without won't would wouldn't yes yet you you'd you'll you're
  you've your yours yourself yourselves`.split(/\s+/),
);

const WORD = /[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu;
// Phrases shouldn't span sentences, headings or separators
const SEGMENT_BREAK = /[.!?;:|•·–—()[\]{}"\n\r\t]+/;
const FIRST_WORDS = 100;
const TOP_LIMIT = 10;

export function tokenize(text = '') {
  return (text.toLowerCase().replace(/[’‘]/g, "'").match(WORD) || []).map((token) => token.replace(/'s$/, ''));
}

const isTerm = (token) => token.length > 1 && !STOPWORDS.has(token) && !/^\d+$/.test(token);

const round2 = (value) => Math.round(value * 100) / 100;

/** Non-overlapping occurrences of a token sequence. */
export function countOccurrences(tokens, phrase) {
  if (!phrase.length) return 0;
  let count = 0;
  for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
    if (phrase.every((token, j) => tokens[i + j] === token)) {
      count += 1;
      i += phrase.length - 1;
    }
  }
  return count;
}

/** Counts 1-, 2- and 3-grams. Phrases must start and end with a real term (3-grams may have a stopword inside). */
function countTerms(text) {
  const words = new Map();
  const phrases = new Map();
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  for (const segment of text.split(SEGMENT_BREAK)) {
    const tokens = tokenize(segment);
    tokens.forEach((token, i) => {
      if (!isTerm(token)) return;
      bump(words, token);
      if (i + 1 < tokens.length && isTerm(tokens[i + 1])) bump(phrases, `${token} ${tokens[i + 1]}`);
      if (i + 2 < tokens.length && isTerm(tokens[i + 2]) && !/^\d+$/.test(tokens[i + 1])) {
        bump(phrases, `${token} ${tokens[i + 1]} ${tokens[i + 2]}`);
      }
    });
  }
  return { words, phrases };
}

const byCount = (a, b) => b[1] - a[1] || b[0].split(' ').length - a[0].split(' ').length || a[0].localeCompare(b[0]);

/** Top single words and top phrases for a body of text. */
export function extractKeywords(text = '', limit = TOP_LIMIT) {
  const wordCount = tokenize(text).length;
  const { words, phrases } = countTerms(text);
  const toEntry = ([term, count]) => ({
    term,
    count,
    density: wordCount ? round2((count / wordCount) * 100) : 0,
  });

  const repeated = [...phrases].filter(([, count]) => count >= 2).sort(byCount);
  // Drop a 2-gram when a 3-gram containing it is at least as frequent ("running shoes" inside "best running shoes")
  const trigrams = repeated.filter(([term]) => term.split(' ').length === 3);
  const topPhrases = repeated
    .filter(([term, count]) => {
      if (term.split(' ').length === 3) return true;
      return !trigrams.some(([tri, triCount]) => triCount >= count && ` ${tri} `.includes(` ${term} `));
    })
    .slice(0, limit)
    .map(toEntry);

  return {
    wordCount,
    topKeywords: [...words].sort(byCount).slice(0, limit).map(toEntry),
    topPhrases,
  };
}

function slugText(url) {
  try {
    return decodeURIComponent(new URL(url).pathname).replace(/[-_/.+]/g, ' ');
  } catch {
    return '';
  }
}

/**
 * Among the terms of a headline, the one repeated most in the body (min. twice).
 * Phrases beat single words, so "running shoes" wins over "shoes".
 */
function bestTermIn(bodyTokens, headlines) {
  const candidates = new Set();
  for (const text of headlines) {
    const { words, phrases } = countTerms(text || '');
    for (const term of [...words.keys(), ...phrases.keys()]) candidates.add(term);
  }

  const isBetter = (a, b) => {
    const aPhrase = a.length > 1;
    const bPhrase = b.length > 1;
    if (aPhrase !== bPhrase) return aPhrase;
    return a.count > b.count || (a.count === b.count && a.length > b.length);
  };

  let best = null;
  for (const term of candidates) {
    const phrase = term.split(' ');
    const candidate = { term, count: countOccurrences(bodyTokens, phrase), length: phrase.length };
    if (candidate.count >= 2 && (!best || isBetter(candidate, best))) best = candidate;
  }
  return best?.term ?? null;
}

/**
 * Keyword analysis for one page. The primary keyword is the user's target keyword, or else the
 * title phrase (then word) repeated most in the body, falling back to the H1s.
 */
export function analyzePageKeywords(page, targetKeyword = null) {
  const text = page.content?.text || '';
  const tokens = tokenize(text);
  const { wordCount, topKeywords, topPhrases } = extractKeywords(text);
  const headingTexts = (level) => (page.headings?.items || []).filter((h) => h.level === level).map((h) => h.text);
  const title = page.meta?.title || '';
  const h1s = headingTexts(1);

  let primary = null;
  let source = null;
  const target = tokenize(targetKeyword || '').join(' ');
  if (target) {
    primary = target;
    source = 'target';
  } else {
    // The title is the page's declared topic; fall back to the H1s
    primary = bestTermIn(tokens, [title]) ?? bestTermIn(tokens, h1s);
    source = primary ? 'auto' : null;
  }

  const result = { primary: null, topKeywords, topPhrases, wordCount };
  if (!primary) return result;

  const phrase = primary.split(' ');
  const count = countOccurrences(tokens, phrase);
  const within = (value) => countOccurrences(tokenize(value || ''), phrase) > 0;

  result.primary = {
    term: primary,
    source,
    count,
    density: wordCount ? round2((count / wordCount) * 100) : 0,
    placement: {
      title: within(title),
      description: within(page.meta?.description),
      h1: h1s.some(within),
      h2: headingTexts(2).some(within),
      firstWords: countOccurrences(tokens.slice(0, FIRST_WORDS), phrase) > 0,
      url: within(slugText(page.finalUrl || page.url)),
      imageAlt: (page.images?.items || []).some((img) => within(img.alt)),
    },
  };
  return result;
}
