import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { measure, proseOf, scoreVoice, sentencesOf, specifics, voiceRules } from '../src/services/pipeline/voice.js';

/** Runs one rule by id against a measured draft, the way `evaluateRules` would. */
const check = (ruleId, content) => {
  const rule = voiceRules.find((candidate) => candidate.id === ruleId);
  assert.ok(rule, `no rule "${ruleId}"`);
  return rule.check(measure(content), {});
};

/** Body copy long enough to clear MIN_WORDS, built from a repeated sentence pattern. */
const filler = (sentence, times) => Array.from({ length: times }, () => sentence).join(' ');

describe('pipeline/voice — reading the draft', () => {
  it('takes body copy and leaves headings, metadata and sources out', () => {
    const prose = proseOf({
      title: 'SEO title',
      metaDescription: 'A meta description',
      h1: 'Page heading',
      intro: 'The intro.',
      keyTakeaways: ['A takeaway.'],
      sections: [
        {
          heading: 'What does IDV mean?',
          directAnswer: 'The answer.',
          body: 'The body.',
          subheadings: [{ heading: 'A subheading', body: 'The sub body.' }],
        },
      ],
      faq: [{ question: 'A question?', answer: 'The faq answer.' }],
      conclusion: 'The conclusion.',
      sources: [{ url: 'https://irdai.gov.in', title: 'IRDAI' }],
    });

    for (const included of ['The intro.', 'A takeaway.', 'The answer.', 'The body.', 'The sub body.', 'The faq answer.', 'The conclusion.']) {
      assert.ok(prose.includes(included), `missing ${included}`);
    }
    // Headings are written as questions because the AEO rules grade them that way; counting them
    // would make that deliberate uniformity look like a rhythm problem
    for (const excluded of ['SEO title', 'A meta description', 'Page heading', 'What does IDV mean?', 'A subheading', 'A question?', 'irdai.gov.in']) {
      assert.ok(!prose.includes(excluded), `should not include ${excluded}`);
    }
  });

  it('strips markdown down to the prose underneath, and drops table rows', () => {
    const prose = proseOf({
      intro: '## Heading\n\n**Bold** and *italic* and `code`.\n\n- A bullet\n1. A number\n\n[Anchor text](https://example.com)\n\n| a | b |\n| 1 | 2 |',
    });
    assert.equal(prose, 'Bold and italic and code.\n\nA bullet\nA number\n\nAnchor text');
  });

  it('does not split a sentence on an abbreviation or a decimal', () => {
    assert.deepEqual(sentencesOf('Cover starts at Rs. 2,499 a year. That is 3.5% less than last year.'), [
      'Cover starts at Rs. 2,499 a year.',
      'That is 3.5% less than last year.',
    ]);
  });

  it('counts an unfilled [[token]] as the one figure it will become', () => {
    // A token must not spell its id out as words, and must count as a concrete term: otherwise a
    // reviewer filling in a real premium would move the draft's voice score for a reason that has
    // nothing to do with the writing
    const base = filler('Riders are priced separately by each insurer.', 20);
    const withToken = measure({ intro: `Cover starts from [[starting-premium]] a year. ${base}` });
    const without = measure({ intro: `Cover starts from a year. ${base}` });

    assert.equal(withToken.wordCount, without.wordCount + 1, 'one word, not its id spelled out');
    assert.equal(specifics(withToken), specifics(without) + 1, 'and it counts as a figure');
  });
});

describe('pipeline/voice — rules', () => {
  it('fails a draft whose sentences are all the same length, passes one that varies', () => {
    const flat = filler('The policy covers accidental damage to the insured vehicle today.', 20);
    assert.equal(check('sentence-variance', { intro: flat }).status, 'fail');

    const varied = filler(
      'It pays out. The policy covers accidental damage to the insured vehicle, third-party liability, and the cost of towing it to an approved garage after a collision. Not theft.',
      8,
    );
    assert.equal(check('sentence-variance', { intro: varied }).status, 'pass');
  });

  it('fails a draft with no short sentences and passes one with a few', () => {
    const long = filler('The insurer settles the claim once the surveyor has filed a report on the damage.', 20);
    assert.equal(check('short-sentences', { intro: long }).status, 'fail');
    assert.equal(check('short-sentences', { intro: `${long} ${filler('Then it pays.', 4)}` }).status, 'pass');
  });

  it('fails on a stock phrase and reports which one', () => {
    const result = check('stock-phrases', {
      intro: `When it comes to pet insurance, cover varies. ${filler('Each insurer prices its own riders.', 20)}`,
    });
    assert.equal(result.status, 'fail');
    assert.match(result.message, /when it comes to/i);
  });

  it('passes copy that avoids the stock phrases', () => {
    assert.equal(check('stock-phrases', { intro: filler('Each insurer prices its own riders.', 25) }).status, 'pass');
  });

  it('judges tired phrasing by rate, not by presence', () => {
    // "peace of mind" once on an insurance page is honest; five times is a tic
    const once = `Cover gives you peace of mind. ${filler('Each insurer prices its own riders differently every year.', 30)}`;
    assert.equal(check('tired-phrases', { intro: once }).status, 'pass');

    const often = filler('Comprehensive cover gives you peace of mind and a robust, seamless claims process.', 12);
    assert.equal(check('tired-phrases', { intro: often }).status, 'fail');
  });

  it('flags a connective at the front of too many sentences', () => {
    const stocky = filler('Moreover, the insurer settles the claim. Furthermore, the surveyor files a report.', 12);
    assert.equal(check('stock-openers', { intro: stocky }).status, 'fail');
    assert.equal(check('stock-openers', { intro: filler('The insurer settles the claim quickly.', 25) }).status, 'pass');
  });

  it('flags hedging by rate and tolerates the accurate kind', () => {
    const hedged = filler('Premiums may generally vary and could possibly differ, so cover might typically change.', 15);
    assert.equal(check('hedging', { intro: hedged }).status, 'fail');

    const honest = `Premiums vary by insurer. ${filler('Each insurer files its own rates with the regulator each year.', 25)}`;
    assert.equal(check('hedging', { intro: honest }).status, 'pass');
  });

  it('flags passive voice and passes active copy', () => {
    const passive = filler('The claim is settled by the insurer. The report was filed by the surveyor.', 12);
    assert.equal(check('passive-voice', { intro: passive }).status, 'fail');
    assert.equal(check('passive-voice', { intro: filler('The insurer settles the claim after the surveyor files a report.', 20) }).status, 'pass');
  });

  it('fails copy with no figures or named entities', () => {
    const vague = filler('Our plans give you the cover you need at a price that works for you.', 20);
    assert.equal(check('specificity', { intro: vague }).status, 'fail');

    const concrete = filler('IRDAI data puts the 2024 claim settlement ratio at 98.2% for Tata AIG and 97.1% for ICICI Lombard.', 12);
    assert.equal(check('specificity', { intro: concrete }).status, 'pass');
  });

  it('returns na rather than a verdict when there is too little prose to measure', () => {
    for (const ruleId of ['sentence-variance', 'short-sentences', 'hedging', 'specificity']) {
      assert.equal(check(ruleId, { intro: 'Too short to judge.' }).status, 'na', ruleId);
    }
  });
});

describe('pipeline/voice — scoring', () => {
  it('grades a whole draft with the same shape the other pillars return', () => {
    const result = scoreVoice({
      intro: `It pays out fast. ${filler('IRDAI put the 2024 settlement ratio at 98.2% for Tata AIG, which files its own rates each year.', 10)}`,
      sections: [{ heading: 'How long does a claim take?', directAnswer: 'Ten days. Tata AIG settled 98.2% of claims in 2024.', body: 'The surveyor files a report first.', subheadings: [] }],
    });

    assert.ok(result.score > 0 && result.score <= 100);
    assert.ok(['A', 'B', 'C', 'D', 'F'].includes(result.grade));
    for (const key of ['counts', 'issues', 'passed', 'metrics']) assert.ok(key in result, key);
    assert.ok(result.metrics.wordCount > 0);
    assert.ok(result.issues.every((issue) => issue.pillar === 'voice'));
  });

  it('scores a draft of stock phrases below one written plainly', () => {
    const stock = scoreVoice({
      intro: filler(
        'In today\'s fast-paced world, when it comes to insurance, it is important to note that cover plays a crucial role. Rest assured, our comprehensive solution is a game-changer.',
        8,
      ),
    });
    const plain = scoreVoice({
      intro: `It pays out fast. ${filler('IRDAI put the 2024 settlement ratio at 98.2% for Tata AIG, which files its own rates with the regulator each year.', 10)}`,
    });
    assert.ok(plain.score > stock.score, `${plain.score} should beat ${stock.score}`);
  });

  it('never throws on an empty or malformed draft', () => {
    for (const content of [{}, { intro: null }, { sections: [{}] }, { faq: [{}] }, { keyTakeaways: [null] }]) {
      assert.doesNotThrow(() => scoreVoice(content));
    }
  });
});
