import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { contactsFrom, rankEmails, realEmail } from '../src/services/marketing/backlinks/page.js';
import { assembleCandidates, buildBacklinkOutput } from '../src/services/marketing/backlinks/plan.js';
import { PLATFORMS } from '../src/services/marketing/backlinks/platforms.js';

/** The Backlink Planner: real pages from four sources, each read for its contact before it is shown. */

describe('reading a target page', () => {
  test('finds who to write to, the guidelines and the contact page, and ignores look-alike emails', () => {
    const html = `<html><head><title>Pet care resources | PetsWorld</title><meta name="description" content="Guides for pet parents."></head>
      <body><main>Useful links for pet owners. Write to info@petsworld.in or editor@petsworld.in. logo@2x.png support@sentry.io</main>
      <a href="/contact-us">Contact</a><a href="/write-for-us">Write for us</a><a href="https://other.com/contact">Elsewhere</a>
      <a href="mailto:press@petsworld.in?subject=Hi">Press</a></body></html>`;
    const out = contactsFrom(html, 'https://www.petsworld.in/resources');
    assert.equal(out.title, 'Pet care resources | PetsWorld');
    assert.equal(out.description, 'Guides for pet parents.');
    assert.deepEqual(out.emails, ['editor@petsworld.in', 'press@petsworld.in', 'info@petsworld.in'], 'an editor first, then press, then the general inbox');
    assert.equal(out.contactUrl, 'https://www.petsworld.in/contact-us');
    assert.equal(out.guidelinesUrl, 'https://www.petsworld.in/write-for-us');
    assert.match(out.snippet, /Useful links for pet owners/);
  });

  test("emails on the page's own domain come before others", () => {
    assert.deepEqual(rankEmails(['hello@gmail.com', 'team@site.in'], 'https://site.in/x'), ['team@site.in', 'hello@gmail.com']);
    assert.deepEqual(rankEmails(['noreply@site.in', 'name@example.com', 'abc@gmail.com'], 'https://site.in/'), []);
    assert.deepEqual(rankEmails(['claims@site.in', 'editor@site.in'], 'https://site.in/'), ['editor@site.in', 'claims@site.in'], 'a service inbox last');
  });

  test('text glued after an address is cut back to the real ending (found live on Indiatimes)', () => {
    assert.equal(realEmail('grievance.toi@timesinternet.inthe'), 'grievance.toi@timesinternet.in');
    assert.equal(realEmail('hi@acme.comcontact'), 'hi@acme.com');
    assert.equal(realEmail('team@x.insurance'), 'team@x.insurance');
    assert.equal(realEmail('me@y.co.in'), 'me@y.co.in');
  });
});

describe('assembling opportunities', () => {
  test('one per site, the easiest source wins, our own site and linking sites left out', () => {
    const candidates = assembleCandidates({
      mentions: [{ id: 'm1', siteName: 'Pune News', url: 'https://punenews.in/story', notes: 'Names Acme' }],
      cited: [
        { domain: 'punenews.in', cited: 2, queries: ['best insurer'], linksHere: false },
        { domain: 'policyguide.in', cited: 3, queries: ['claim help'], linksHere: false },
        { domain: 'alreadylinks.in', cited: 1, queries: [], linksHere: true },
      ],
      found: [{ name: 'Acme blog', url: 'https://www.acme.in/blog', type: 'guest', why: '' }, { name: 'Resource list', url: 'https://petlinks.in/useful', type: 'resource page', why: 'lists insurers' }],
      platforms: PLATFORMS,
      market: 'IN',
      own: 'acme.in',
    });
    const ids = candidates.map((row) => row.id);
    assert.equal(ids[0], 'mention-m1', 'an article that already names us comes first');
    assert.ok(!ids.includes('cited-punenews.in'), 'one row per site');
    assert.ok(ids.includes('cited-policyguide.in'));
    assert.ok(!ids.some((id) => id.includes('alreadylinks')), 'a site that already links is not an opportunity');
    assert.ok(!ids.some((id) => id.includes('acme.in')), 'never our own site');
    assert.equal(candidates.find((row) => row.id === 'search-petlinks.in').type, 'Resource page');
    assert.ok(ids.includes('platform-qwoted') && !ids.includes('platform-responsesource'), 'platforms for the market only');
  });

  test('a page that is gone is dropped, one that already links is reported, contacts rank first', () => {
    const candidates = [
      { id: 'a', name: 'A', url: 'https://a.in', domain: 'a.in', root: 'a.in', type: 'Resource page', source: 'search' },
      { id: 'b', name: 'B', url: 'https://b.in', domain: 'b.in', root: 'b.in', type: 'Resource page', source: 'search' },
      { id: 'c', name: 'C', url: 'https://c.in', domain: 'c.in', root: 'c.in', type: 'Award', source: 'search' },
      { id: 'd', name: 'D', url: 'https://d.in', domain: 'd.in', root: 'd.in', type: 'Award', source: 'search' },
    ];
    const reads = {
      a: { readable: true, emails: [], linksHere: false },
      b: { readable: true, emails: ['hi@b.in'], linksHere: false },
      c: { readable: false, status: 404, emails: [] },
      d: { readable: true, emails: [], linksHere: true },
    };
    const out = buildBacklinkOutput({ target: 'https://acme.in', candidates, reads });
    assert.deepEqual(out.opportunities.map((row) => row.id), ['b', 'a']);
    assert.deepEqual(out.alreadyLinking, ['D']);
    assert.equal(out.counts.withContact, 1);
  });
});
