import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { exportKnowledge, listKnowledge, noteKnowledgeUse, setPageEnabled, updateKnowledge } from '../src/services/calling/index.js';
import { knowledgeFile, namesWithCapitals, packUnits, passagesFromPages, reviewReasons, skippedPage, unglue } from '../src/services/calling/knowledge.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The calling knowledge base: cleaned when built, reviewed by exception, exported for Muktam. */

const page = (path, text, headings = []) => ({
  url: `https://acme.example.com${path}`,
  status: 200,
  meta: { title: `Acme ${path}` },
  headings: { items: headings },
  content: { text },
});

describe('building it clean', () => {
  test('glued words are split, names written with capitals are kept', () => {
    const keep = namesWithCapitals(['Message us on WhatsApp.', 'WhatsApp us now.', 'Or on WhatsApp today.']);
    assert.ok(keep.has('WhatsApp'));
    assert.equal(unglue('Claim support from a real personWe raise your claim. Chat on WhatsApp.', keep), 'Claim support from a real person We raise your claim. Chat on WhatsApp.');
    assert.equal(unglue('+91 84700 67555whatsapp us'), '+91 84700 67555 whatsapp us');
    // Glued pairs a site repeats on every page are still two words when the second starts a sentence or a button
    // The names are learned from the same pages that are cleaned: here they mention TommyAndFurry, LinkedIn, WhatsApp
    const repeated = namesWithCapitals(Array(5).fill('Get quotesAn advisor helps. Your policyYour advisor. The policy is yours. TommyAndFurry, LinkedIn and WhatsApp.'));
    assert.equal(unglue('Get quotesAn advisor helps.', repeated), 'Get quotes An advisor helps.');
    assert.equal(unglue('the policyYour advisor', repeated), 'the policy Your advisor');
    assert.equal(unglue('Share details & KYCAdd the details', repeated), 'Share details & KYC Add the details');
    assert.equal(unglue('2Get quotes and 3Share details', repeated), '2 Get quotes and 3 Share details');
    assert.equal(unglue('Brought to you by TommyAndFurry on LinkedIn and WhatsApp.', repeated), 'Brought to you by TommyAndFurry on LinkedIn and WhatsApp.');
    assert.equal(unglue('A 4G phone and the IDV value.', repeated), 'A 4G phone and the IDV value.');
  });

  test('pages a caller never needs are skipped', () => {
    for (const path of ['/careers', '/careers/sales', '/privacy-policy', '/cookies', '/login', '/sign-up', '/cart']) assert.equal(skippedPage(`https://acme.example.com${path}`), true, path);
    for (const path of ['/insurance/motor', '/faqs', '/claims', '/terms']) assert.equal(skippedPage(`https://acme.example.com${path}`), false, path);
  });

  test("a page's short sections are packed into full passages, never split", () => {
    const units = Array.from({ length: 10 }, (_, i) => `Section ${i}: ${'word '.repeat(25).trim()}.`);
    const packed = packUnits(units, 400);
    assert.ok(packed.length < units.length);
    assert.equal(packed.join(' ').split('Section ').length - 1, 10, 'every section is still there, once');
    assert.ok(packed.every((text) => text.length <= 400 || !text.includes('Section 1:', 1)));
  });

  test('a sentence on many pages is kept once, site-wide; a heading answer is not stored twice', () => {
    const frame = 'Call us on +91 84700 67555 for help with any claim.';
    const pages = Array.from({ length: 8 }, (_, i) =>
      page(`/insurance/plan-${i}`, `Plan ${i} covers hospital bills up to the sum insured for the family. ${frame}`, [
        { level: 2, text: `What plan ${i} covers`, answer: `Plan ${i} covers hospital bills up to the sum insured for the family.` },
      ]),
    );
    pages.push(page('/careers', 'We are hiring sales people in Pune for the motor team.'));
    const out = passagesFromPages(pages);
    assert.equal(out.filter((passage) => passage.text.includes('84700 67555')).length, 1, 'the footer line, once');
    assert.equal(out.find((passage) => passage.text.includes('84700 67555')).title, 'Across the website');
    assert.ok(!out.some((passage) => passage.url?.endsWith('/careers')), 'careers is skipped');
    const plan0 = out.filter((passage) => passage.url?.endsWith('/plan-0'));
    assert.equal(plan0.map((passage) => passage.text).join(' ').split('Plan 0 covers hospital bills').length - 1, 1, 'the heading answer, not again as page text');
  });
});

describe('reviewed by exception', () => {
  test('only money, percentages, lakh/crore amounts and real promises need a look', () => {
    assert.deepEqual(reviewReasons('Ambulance charges are covered up to ₹2,000 per claim.'), ['figures']);
    assert.deepEqual(reviewReasons('Depreciation is 15% for a car aged 6 months to a year.'), ['figures']);
    assert.deepEqual(reviewReasons('Cover up to 5 lakh for the family.'), ['figures']);
    assert.deepEqual(reviewReasons('Guaranteed claim settlement in 2 hours.'), ['promise']);
    for (const text of ['Call +91 84700 67555 in 2026.', 'Fidelity guarantee cover for staff.', 'A large sum assured for a fixed term.', 'Always check the policy wording before you buy.']) {
      assert.deepEqual(reviewReasons(text), [], text);
    }
  });

  test('the file for Muktam: facts first, then each page under its title, switched-off passages left out', () => {
    const text = knowledgeFile(
      [
        { source: 'fact', title: 'Phone', text: 'Phone: +91 84700 67555', enabled: true },
        { source: 'crawl', url: 'https://acme.example.com/motor', title: 'Motor insurance', text: 'Motor cover protects your car.', enabled: true },
        { source: 'crawl', url: 'https://acme.example.com/motor', title: 'Motor insurance', text: 'An old line we switched off.', enabled: false },
        { source: 'crawl', url: null, title: 'Across the website', text: 'Read the policy wording before you buy.', enabled: true },
      ],
      { brandName: 'Acme', builtAt: '2026-10-15T10:00:00Z' },
    );
    assert.match(text, /^Acme: knowledge for the calling agent/);
    assert.ok(text.indexOf('## Facts') < text.indexOf('## Motor insurance (https://acme.example.com/motor)'));
    assert.ok(!text.includes('switched off'));
    assert.match(text, /## Across the website\nRead the policy wording/);
  });

  describe('on a site', () => {
    let site;
    before(async () => {
      _resetCalling();
      site = await siteStore.create({ domain: `kb-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
      await callingStore.knowledge.insertMany([
        { siteId: site.id, source: 'crawl', url: 'https://acme.example.com/health', title: 'Health', text: 'Health insurance pays hospital bills for the whole family up to the sum insured, with cashless treatment at network hospitals.', enabled: true },
        { siteId: site.id, source: 'crawl', url: 'https://acme.example.com/health', title: 'Health', text: 'Room rent is covered up to 1% of the sum insured per day.', enabled: true },
        { siteId: site.id, source: 'crawl', url: 'https://acme.example.com/motor', title: 'Motor', text: 'Motor insurance covers damage to your own car and your liability to others.', enabled: true },
      ]);
    });

    test("a call's answers count the passages they relied on", async () => {
      const used = await noteKnowledgeUse(site, [
        { role: 'agent', text: 'Health insurance pays hospital bills for the whole family, with cashless treatment at network hospitals.' },
        { role: 'customer', text: 'And for my car?' },
        { role: 'agent', text: 'Okay.' },
      ]);
      assert.equal(used, 1);
      const rows = await listKnowledge(site);
      const health = rows.find((row) => row.text.startsWith('Health insurance pays'));
      assert.equal(health.usedCount, 1);
      assert.ok(health.lastUsedAt);
      assert.deepEqual(rows.find((row) => row.text.startsWith('Room rent')).reasons, ['figures']);
    });

    test('"Looks right" takes a passage off the list; a whole page switches with one click', async () => {
      const room = (await listKnowledge(site)).find((row) => row.text.startsWith('Room rent'));
      await updateKnowledge(site, room.id, { reviewed: true }, { username: 'yash' });
      const marked = (await listKnowledge(site)).find((row) => row.id === room.id);
      assert.ok(marked.reviewedAt);
      assert.equal(marked.reviewedBy, 'yash');
      assert.deepEqual(await setPageEnabled(site, { url: 'https://acme.example.com/health', enabled: false }), { changed: 2 });
      const rows = await listKnowledge(site);
      assert.equal(rows.filter((row) => row.url?.endsWith('/health') && row.enabled === false).length, 2);
      assert.equal(rows.find((row) => row.url?.endsWith('/motor')).enabled, true);
    });

    test('the export names the file after the brand and leaves out what is switched off', async () => {
      const { filename, text } = await exportKnowledge(site);
      assert.match(filename, /-knowledge\.txt$/);
      assert.match(text, /Motor insurance covers damage/);
      assert.ok(!text.includes('Room rent'), 'the health page was switched off');
    });
  });
});
