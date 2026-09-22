import {
  ARTICLE_TYPES,
  fail,
  hasSchemaType,
  hasSpeakable,
  isEditorial,
  isHomePage,
  isInstructional,
  na,
  pass,
  plural,
  questionHeadings,
  warn,
} from '../signals.js';

/**
 * Page-level AEO (Answer Engine Optimization) rules: can a featured snippet, voice assistant or
 * AI answer lift a clean answer from this page? Each check gets a crawled page (docs/DATA_MODEL.md).
 */

const rule = (definition) => ({ pillar: 'aeo', ...definition });

const SNIPPET_MIN = 40;
const SNIPPET_MAX = 60;
const NEAR_MIN = 25;
const NEAR_MAX = 90;

const FAQ_HEADING = /\b(faqs?|frequently asked|common questions|questions and answers|q\s?&\s?a)\b/i;

export const aeoPageRules = [
  // ── Structured data ───────────────────────────────────────────────────
  rule({
    id: 'schema-present',
    category: 'schema',
    priority: 'high',
    title: 'Structured data present',
    fix: 'Add JSON-LD structured data (schema.org) describing the page: Article, Product, FAQPage, Organization, etc.',
    check: (page) =>
      page.schema.hasSchema
        ? pass(`Schema types: ${page.schema.types.slice(0, 6).join(', ')}`, page.schema.types.length)
        : fail('No structured data (JSON-LD, Microdata or RDFa) found'),
  }),
  rule({
    id: 'faq-schema',
    category: 'schema',
    priority: 'high',
    title: 'FAQ content with FAQPage schema',
    fix: 'Add an FAQ section answering the questions your audience asks, and mark it up with FAQPage JSON-LD (one Question + acceptedAnswer per item).',
    check: (page) => {
      if (hasSchemaType(page, ['FAQPage', 'QAPage'])) return pass('FAQPage / QAPage schema present');
      const questions = questionHeadings(page).length;
      const faqHeading = (page.headings.items || []).some((h) => FAQ_HEADING.test(h.text));
      if (questions >= 3 || faqHeading) {
        return warn(`Q&A content found (${plural(questions, 'question heading')}) but no FAQPage schema`, questions);
      }
      return fail('No FAQ section or FAQPage schema');
    },
  }),
  rule({
    id: 'howto-schema',
    category: 'schema',
    priority: 'medium',
    title: 'HowTo schema on instructional content',
    fix: 'Mark up step-by-step instructions with HowTo JSON-LD (name, step[] with HowToStep text), and keep the steps in an ordered list.',
    check: (page) => {
      if (hasSchemaType(page, ['HowTo', 'Recipe'])) return pass('HowTo schema present');
      if (!isInstructional(page)) return na('Not an instructional page');
      return fail('Instructional content without HowTo schema');
    },
  }),
  rule({
    id: 'article-schema',
    category: 'schema',
    priority: 'medium',
    title: 'Article schema on editorial pages',
    fix: 'Add Article, BlogPosting or NewsArticle JSON-LD with headline, author, datePublished, dateModified and image.',
    check: (page) => {
      const types = page.schema.types.filter((type) => ARTICLE_TYPES.includes(type));
      if (types.length) return pass(`${types.join(', ')} schema present`);
      if (!isEditorial(page)) return na('Not an editorial page');
      return fail('Editorial page without Article / BlogPosting schema');
    },
  }),
  rule({
    id: 'breadcrumb-schema',
    category: 'schema',
    priority: 'low',
    title: 'BreadcrumbList schema',
    fix: 'Add BreadcrumbList JSON-LD so engines understand where the page sits in the site hierarchy.',
    check: (page) => {
      if (hasSchemaType(page, ['BreadcrumbList'])) return pass('BreadcrumbList schema present');
      if (isHomePage(page)) return na('Home page');
      return fail('No BreadcrumbList schema');
    },
  }),
  rule({
    id: 'speakable',
    category: 'schema',
    priority: 'low',
    title: 'Speakable markup for voice answers',
    fix: 'Add a `speakable` property (SpeakableSpecification with cssSelector) to the Article / WebPage JSON-LD pointing at the summary and key answers.',
    check: (page) => {
      if (hasSpeakable(page)) return pass('Speakable property present');
      if (!isEditorial(page)) return na('Not an editorial page');
      return fail('No speakable markup for voice assistants');
    },
  }),
  rule({
    id: 'valid-jsonld',
    category: 'schema',
    priority: 'medium',
    title: 'Valid JSON-LD',
    fix: 'Fix the JSON syntax of the broken <script type="application/ld+json"> blocks (validate them with the Rich Results Test).',
    check: (page) => {
      const { jsonLdCount, invalidJsonLdCount } = page.schema;
      if (!jsonLdCount) return na('No JSON-LD blocks');
      return invalidJsonLdCount === 0
        ? pass(`${plural(jsonLdCount, 'JSON-LD block')}, all valid`, jsonLdCount)
        : fail(`${invalidJsonLdCount} of ${jsonLdCount} JSON-LD blocks can't be parsed`, invalidJsonLdCount);
    },
  }),

  // ── Answers ───────────────────────────────────────────────────────────
  rule({
    id: 'question-headings',
    category: 'answers',
    priority: 'high',
    title: 'Headings phrased as questions',
    fix: 'Rephrase key H2/H3 subheadings as the questions people search or ask assistants ("How long do running shoes last?").',
    check: (page) => {
      const questions = questionHeadings(page);
      const sample = questions.slice(0, 3).map((h) => `"${h.text}"`).join(', ');
      if (questions.length >= 2) return pass(`${plural(questions.length, 'question heading')}: ${sample}`, questions.length);
      if (questions.length === 1) return warn(`Only one question heading: ${sample}`, 1);
      return fail('No headings are phrased as questions', 0);
    },
  }),
  rule({
    id: 'direct-answer',
    category: 'answers',
    priority: 'high',
    title: 'Snippet-sized direct answers',
    fix: `Answer each question heading in the very first paragraph below it, in ${SNIPPET_MIN}–${SNIPPET_MAX} words, then expand. Engines lift that paragraph as the answer.`,
    check: (page) => {
      const questions = questionHeadings(page);
      if (!questions.length) return na('No question headings');
      const answered = questions.filter((h) => h.answer);
      if (!answered.length) return fail('No paragraph directly follows the question headings', 0);
      const snippet = answered.filter((h) => h.answerWords >= SNIPPET_MIN && h.answerWords <= SNIPPET_MAX);
      const near = answered.filter((h) => h.answerWords >= NEAR_MIN && h.answerWords <= NEAR_MAX);
      const lengths = answered.slice(0, 5).map((h) => h.answerWords).join(', ');
      if (snippet.length) return pass(`${snippet.length} of ${questions.length} questions answered in ${SNIPPET_MIN}–${SNIPPET_MAX} words`, snippet.length);
      if (near.length) return warn(`Answers are close but not snippet-sized (word counts: ${lengths})`, 0);
      return fail(`Answers are too short or too long for a snippet (word counts: ${lengths})`, 0);
    },
  }),
  rule({
    id: 'concise-paragraphs',
    category: 'answers',
    priority: 'medium',
    title: 'Concise paragraphs',
    fix: 'Break long paragraphs into 40–80 word chunks that each make one point; answer engines quote short, self-contained passages.',
    check: (page) => {
      const { paragraphCount, avgParagraphWords } = page.content;
      if (!paragraphCount) return na('No paragraphs');
      if (avgParagraphWords <= 80) return pass(`Paragraphs average ${avgParagraphWords} words`, avgParagraphWords);
      if (avgParagraphWords <= 120) return warn(`Paragraphs average ${avgParagraphWords} words (aim for ≤ 80)`, avgParagraphWords);
      return fail(`Paragraphs average ${avgParagraphWords} words, too long to quote (aim for ≤ 80)`, avgParagraphWords);
    },
  }),

  // ── Formatting ────────────────────────────────────────────────────────
  rule({
    id: 'lists-present',
    category: 'formatting',
    priority: 'medium',
    title: 'Lists for list snippets',
    fix: 'Present steps, options and key points as <ul>/<ol> lists; engines lift them as list snippets.',
    check: (page) =>
      page.content.listCount >= 1
        ? pass(plural(page.content.listCount, 'list'), page.content.listCount)
        : fail('No bulleted or numbered lists', 0),
  }),
  rule({
    id: 'tables-present',
    category: 'formatting',
    priority: 'low',
    title: 'Tables for comparison snippets',
    fix: 'Put comparisons, specs and prices in an HTML <table> with a header row; engines lift them as table snippets.',
    check: (page) =>
      page.content.tableCount >= 1
        ? pass(plural(page.content.tableCount, 'table'), page.content.tableCount)
        : warn('No data tables', 0),
  }),
];
