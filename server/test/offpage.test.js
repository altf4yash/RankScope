import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, beforeEach, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { checkBacklinks, checkListings, getOffPage, importLinksExport, runBacklinkTask, runMentionTask, scanMentions, scoreDomains, syncSources } from '../src/services/offpage/index.js';
import { marketingStore } from '../src/store/marketingStore.js';
import {
  bandOf,
  buildProfile,
  classifyAnchor,
  isOwnPage,
  listingCheck,
  phoneKey,
  realValue,
  lostLinkAlert,
  newsQuery,
  normalizeUrl,
  parseLinksExport,
  readLinkCounts,
  readNewsArticles,
  readPageRanks,
  readUrlLinks,
  sourceHash,
} from '../src/services/offpage/shape.js';
import { bingSiteCandidates, brandSitesIn } from '../src/services/offpage/sources.js';
import { registrableDomain } from '../src/services/gsc/metrics.js';
import { parseLinkInput } from '../src/services/marketing/links/shape.js';
import { alertStore } from '../src/store/alertStore.js';
import { metricsStore } from '../src/store/metricsStore.js';
import { _resetOffpage, offpageStore } from '../src/store/offpageStore.js';

/** M9 Off-page SEO. The free sources are stubbed and the linking pages served locally: nothing leaves the machine. */

describe('off-page shapes (pure)', () => {
  test('a linking page has one name, whatever source reported it', () => {
    assert.equal(normalizeUrl('https://WWW.Example.com/Blog/Post/#top'), 'https://example.com/Blog/Post');
    assert.equal(normalizeUrl('https://example.com/'), 'https://example.com');
    assert.equal(normalizeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(normalizeUrl('ftp://example.com/x'), null);
    assert.equal(normalizeUrl('not a url'), null);
    assert.equal(sourceHash(normalizeUrl('https://www.example.com/a/')), sourceHash(normalizeUrl('https://example.com/a')));
    assert.equal(isOwnPage('https://blog.acme.in/post', 'acme.in'), true, 'a subdomain is the site itself');
    assert.equal(isOwnPage('https://news.example.com/acme', 'acme.in'), false);
  });

  test('a Search Console Links export: pages are imported, site-only rows are counted', () => {
    const latest = 'Linking page,Last crawled\r\n"https://www.dogs.example.com/best-insurers",2026-09-30\r\nhttps://blog.example.org/pets,2026-09-12\r\nhttps://dogs.example.com/best-insurers,2026-09-30\r\n';
    const parsed = parseLinksExport(`﻿${latest}`);
    assert.deepEqual(parsed.urls, [
      { url: 'https://dogs.example.com/best-insurers', lastCrawled: '2026-09-30' },
      { url: 'https://blog.example.org/pets', lastCrawled: '2026-09-12' },
    ]);
    const sites = parseLinksExport('Site,Linking pages,Target pages\nexample.com,12,3\npetblog.in,4,1\n');
    assert.equal(sites.urls.length, 0);
    assert.equal(sites.domainsOnly, 2);
  });

  test('the sources\' answers are read in their own shapes', () => {
    assert.deepEqual(readLinkCounts({ d: { Links: [{ Count: 14, Url: 'https://acme.in/a' }], TotalPages: 3 } }), { pages: [{ url: 'https://acme.in/a', count: 14 }], totalPages: 3 });
    assert.deepEqual(readUrlLinks({ d: { Details: [{ AnchorText: ' Acme ', Url: 'https://x.com/p' }], TotalPages: 1 } }).links, [{ url: 'https://x.com/p', anchor: 'Acme' }]);
    assert.deepEqual(readPageRanks({ results: [{ domain: 'GitHub.com', found: true, open_page_rank: 9.674, rank: 30, referring_domains: 282833 }, { domain: 'nowhere.test', found: false }] }), [
      { domain: 'github.com', found: true, pageRank: 9.67, globalRank: 30, referringDomains: 282833 },
      { domain: 'nowhere.test', found: false, pageRank: null, globalRank: null, referringDomains: null },
    ]);
    assert.deepEqual(readPageRanks({ status_code: 200, response: [{ status_code: 200, page_rank_decimal: 4.54, rank: '12000', domain: 'pets.in' }, { status_code: 404, page_rank_decimal: '', domain: 'x.in' }] }).map((row) => row.pageRank), [4.54, null]);
    assert.deepEqual(readNewsArticles('Please limit requests to one every 5 seconds'), { throttled: true, articles: [] });
    assert.equal(readNewsArticles(JSON.stringify({ articles: [{ url: 'https://news.in/a#x', title: 'T', domain: 'news.in' }] })).articles[0].url, 'https://news.in/a');
    assert.deepEqual(bingSiteCandidates({ domain: 'www.acme.in' }), ['https://acme.in/', 'https://www.acme.in/', 'http://acme.in/', 'http://www.acme.in/']);
    assert.deepEqual(brandSitesIn([{ Url: 'https://new.tommyandfurry.com/', IsVerified: true }, { Url: 'https://tommyandfurry.com/', IsVerified: true }, { Url: 'https://nottommyandfurry.com/', IsVerified: true }, { Url: 'https://x.tommyandfurry.com/', IsVerified: false }], 'tommyandfurry.com'), ['https://new.tommyandfurry.com/', 'https://tommyandfurry.com/']);
    assert.deepEqual([registrableDomain('new.tommyandfurry.com'), registrableDomain('www.acme.co.in'), registrableDomain('acme.in')], ['tommyandfurry.com', 'acme.co.in', 'acme.in']);
  });

  test('the news query names the brand, never a generic word', () => {
    assert.equal(newsQuery({ name: 'Tommy And Furry', domain: 'new.tommyandfurry.com', brandTerms: ['TommyAndFurry Insurance'] }), '("Tommy And Furry" OR "TommyAndFurry Insurance" OR tommyandfurry)');
    assert.equal(newsQuery({ name: 'Acme', domain: 'acme.in' }), 'Acme');
    assert.equal(newsQuery({ name: 'TF', domain: 'tf.in' }), null, 'too short to search the news for');
  });

  test('anchor text is sorted into brand, address, keyword, generic', () => {
    const options = { brandKeys: ['tommyandfurry', 'tommyfurry'], keywords: ['pet insurance'] };
    assert.equal(classifyAnchor('Tommy & Furry', options), 'brand');
    assert.equal(classifyAnchor('https://tommyandfurry.com/plans', options), 'url');
    assert.equal(classifyAnchor('tommyandfurry.com', options), 'url');
    assert.equal(classifyAnchor('best pet insurance in India', options), 'keyword');
    assert.equal(classifyAnchor('Click here', options), 'generic');
    assert.equal(classifyAnchor('', options), 'empty');
    assert.equal(classifyAnchor('a useful guide', options), 'other');
  });

  test('the profile counts sites, follows, strength, anchors and what was lost lately', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    const row = (domain, extra = {}) => ({ sourceDomain: domain, sourceUrl: `https://${domain}/p`, sourceHash: domain.padEnd(64, '0'), status: 'live', linkType: 'dofollow', anchor: 'Acme', targets: ['https://acme.in/plans'], firstSeenAt: '2026-10-01T00:00:00Z', ...extra });
    const profile = buildProfile(
      [
        row('a.com'),
        row('a.com', { sourceUrl: 'https://a.com/q', anchor: 'click here' }),
        row('b.in', { linkType: 'nofollow', anchor: 'pet insurance plans', firstSeenAt: '2026-01-15T00:00:00Z' }),
        row('c.org', { status: 'lost', lostAt: '2026-10-01T00:00:00Z' }),
        row('d.net', { status: 'unchecked' }),
      ],
      { site: { name: 'Acme', domain: 'acme.in', categories: ['Pet Insurance'] }, domains: [{ domain: 'a.com', pageRank: 6.2 }, { domain: 'b.in', pageRank: 2.1 }], now },
    );
    assert.equal(profile.referringDomains, 2);
    assert.equal(profile.followedDomains, 1);
    assert.equal(profile.liveLinks, 3);
    assert.equal(profile.nofollowLinks, 1);
    assert.equal(profile.lost30, 1);
    assert.equal(profile.unchecked, 1);
    assert.equal(profile.newDomains30, 1, 'b.in was first seen in January');
    assert.equal(profile.averageStrength, 4.2);
    assert.deepEqual(profile.bands, { strong: 1, good: 0, fair: 1, weak: 0 });
    assert.deepEqual(profile.anchorKinds, { brand: 1, keyword: 1, url: 0, generic: 1, other: 0, empty: 0 });
    assert.deepEqual(profile.topPages, [{ url: 'https://acme.in/plans', links: 3 }]);
    assert.equal(profile.months.at(-1).month, '2026-10');
    assert.equal(profile.months.at(-1).newDomains, 1);
    assert.ok(profile.notes.some((note) => /disappeared/.test(note)));
    assert.deepEqual([bandOf(7), bandOf(4), bandOf(2.5), bandOf(0.4), bandOf(null)], ['strong', 'good', 'fair', 'weak', null]);
  });

  test('a lost strong link is a high alert, once per page per day', () => {
    const row = { sourceHash: 'f'.repeat(64), sourceDomain: 'news.in', sourceUrl: 'https://news.in/a' };
    const alert = lostLinkAlert(row, { pageRank: 5.5, at: new Date('2026-10-08T00:00:00Z') });
    assert.equal(alert.kind, 'backlink_lost');
    assert.equal(alert.severity, 'high');
    assert.match(alert.fingerprint, /^lost:f{40}:2026-10-08$/);
    assert.equal(lostLinkAlert(row, { pageRank: 1, nofollow: true }).kind, 'backlink_nofollow');
  });

  test('a directory listing is compared with the business\'s own name, address and phone', () => {
    const nap = { name: 'TommyAndFurry Insurance', address: '4th Floor, Kumar Business Park, Baner Road, Pune 411045', phone: '020-451-37318' };
    const keys = ['tommyandfurry', 'tommyandfurryinsurance'];
    const same = listingCheck('Tommy & Furry Insurance · Kumar Business Park, Baner, Pune - 411045 · Call +91 20 4513 7318', nap, keys);
    assert.deepEqual(same, { name: true, phone: true, address: 'match', consistent: true });
    const moved = listingCheck('TommyAndFurry Insurance, Shivaji Nagar, Pune 411005. Phone 98220 12345', nap, keys);
    assert.deepEqual([moved.phone, moved.address, moved.consistent], [false, 'missing', false]);
    assert.equal(listingCheck('Tommy and Furry, Kumar Business Park, Baner Road', nap, keys).address, 'partial', 'the right words without the PIN code');
    assert.deepEqual(listingCheck('Anything', { name: 'Acme', address: null, phone: null }, ['acme']), { name: false, phone: null, address: null, consistent: false });
    assert.equal(phoneKey('+91 98220-12345'), phoneKey('098220 12345'));
    assert.equal(realValue('[add in Brand → Facts]'), null);
  });

  test('the link tracker takes a contact and a follow-up date', () => {
    assert.deepEqual(parseLinkInput({ contact: ' editor@news.in ', followUpAt: '2026-10-20' }, { partial: true }).link, { contact: 'editor@news.in', followUpAt: '2026-10-20' });
    assert.match(parseLinkInput({ followUpAt: 'next week' }, { partial: true }).error, /date like/);
    assert.equal(parseLinkInput({ type: 'cited by AI' }, { partial: true }).link.type, 'AI-cited source');
  });
});

describe('off-page service (local pages, stubbed sources, memory stores)', () => {
  const saved = { private: config.crawler.allowPrivateUrls, bing: config.offpage.bingApiKey, opr: config.offpage.openPageRankApiKey, fetch: globalThis.fetch };
  const pages = new Map();
  let server;
  let base;
  let site;
  const stubs = [];

  before(async () => {
    config.crawler.allowPrivateUrls = true;
    server = http.createServer((req, res) => {
      const html = pages.get(req.url);
      if (html == null) return res.writeHead(404).end('gone');
      res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    // The outside APIs are answered here; the local pages go through the real fetch
    globalThis.fetch = async (url, options) => {
      const stub = stubs.find(([match]) => String(url).includes(match));
      if (stub) return stub[1](String(url), options);
      return saved.fetch(url, options);
    };
  });
  after(async () => {
    config.crawler.allowPrivateUrls = saved.private;
    config.offpage.bingApiKey = saved.bing;
    config.offpage.openPageRankApiKey = saved.opr;
    globalThis.fetch = saved.fetch;
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => {
    _resetOffpage();
    pages.clear();
    stubs.length = 0;
    config.offpage.bingApiKey = '';
    config.offpage.openPageRankApiKey = '';
    site = { id: randomUUID(), domain: 'acme.in', name: 'Acme Pet Cover', categories: ['Pet Insurance'] };
  });

  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const linking = (href, rel = '') => `<html><body><p>Read <a href="${href}" ${rel ? `rel="${rel}"` : ''}>Acme Pet Cover</a> for plans.</p></body></html>`;

  test('nothing set up: the weekly task waits, without asking anyone', async () => {
    const result = await runBacklinkTask(site);
    assert.match(result.skip, /Bing Webmaster key/);
  });

  test('an export is imported, checked, and a link that goes away is lost with an alert', async () => {
    pages.set('/a', linking('https://acme.in/plans'));
    pages.set('/b', '<html><body>No link here.</body></html>');
    const csv = `Linking page,Last crawled\n${base}/a,2026-09-30\n${base}/b,2026-09-29\nhttps://acme.in/internal,2026-09-01\n`;
    const imported = await importLinksExport(site, csv, person);
    assert.deepEqual([imported.added, imported.skipped], [2, 1], 'a page on the site itself is not a backlink');
    await assert.rejects(importLinksExport(site, 'Site,Linking pages\nexample.com,3\n', person), /lists sites, not pages/);

    let result = await checkBacklinks(site);
    assert.deepEqual([result.checked, result.live, result.lost], [2, 1, 0]);
    let rows = await offpageStore.backlinks.find({ siteId: site.id });
    const a = rows.find((row) => row.sourceUrl.endsWith('/a'));
    const b = rows.find((row) => row.sourceUrl.endsWith('/b'));
    assert.deepEqual([a.status, a.linkType, a.anchor], ['live', 'dofollow', 'Acme Pet Cover']);
    assert.deepEqual([b.status, b.lostAt], ['lost', null], 'never linked: not counted as a loss');

    // The page drops its link: lost, dated, alerted
    pages.set('/a', '<html><body>Removed.</body></html>');
    result = await checkBacklinks(site, { ids: [a.id] });
    assert.equal(result.lost, 1);
    rows = await offpageStore.backlinks.find({ siteId: site.id });
    assert.ok(rows.find((row) => row.id === a.id).lostAt);
    const alerts = await alertStore.find({ siteId: site.id });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].kind, 'backlink_lost');
    assert.match(alerts[0].title, /127\.0\.0\.1/);
  });

  test('a live link that turns nofollow is flagged; one page that will not open is not a loss', async () => {
    pages.set('/n', linking('https://www.acme.in/'));
    await importLinksExport(site, `${base}/n\n${base}/down\n`, person);
    await checkBacklinks(site);
    pages.set('/n', linking('https://acme.in/', 'nofollow sponsored'));
    const [row] = await offpageStore.backlinks.find({ siteId: site.id, status: 'live' });
    await checkBacklinks(site, { ids: [row.id] });
    assert.equal((await alertStore.find({ siteId: site.id }))[0].kind, 'backlink_nofollow');

    // A live page that fails once stays live
    pages.delete('/n');
    await checkBacklinks(site, { ids: [row.id] });
    const after = await offpageStore.backlinks.get(site.id, row.id);
    assert.equal(after.status, 'live');
    assert.equal(after.checkResult.failures, 1);
    const down = (await offpageStore.backlinks.find({ siteId: site.id })).find((entry) => entry.sourceUrl.endsWith('/down'));
    assert.equal(down.status, 'unreachable');
  });

  test('Bing\'s links are collected for the address it knows the site by; strength is scored once', async () => {
    config.offpage.bingApiKey = 'bing-test-key-123';
    config.offpage.openPageRankApiKey = 'opr-test-key-123';
    const asked = [];
    stubs.push([
      'ssl.bing.com',
      (url) => {
        const params = new URL(url).searchParams;
        const method = url.match(/json\/(\w+)/)[1];
        asked.push([method, params.get('siteUrl')]);
        // The account holds the brand's sites and someone else's; only the brand's are read
        if (method === 'GetUserSites') return Response.json({ d: [{ Url: 'https://www.acme.in/', IsVerified: true }, { Url: 'https://shop.acme.in/', IsVerified: true }, { Url: 'https://other.example/', IsVerified: true }] });
        if (method === 'GetLinkCounts') {
          if (params.get('siteUrl') === 'https://shop.acme.in/') return Response.json({ d: { Links: [], TotalPages: 0 } });
          return Response.json({ d: { Links: [{ Count: 2, Url: 'https://www.acme.in/plans' }], TotalPages: 1 } });
        }
        assert.equal(params.get('siteUrl'), 'https://www.acme.in/', 'a page\'s links are asked of the site Bing filed it under');
        return Response.json({ d: { Details: [{ AnchorText: 'Acme plans', Url: `${base}/bing-1` }, { AnchorText: '', Url: 'https://acme.in/self' }, { AnchorText: 'shop', Url: 'https://shop.acme.in/x' }], TotalPages: 1 } });
      },
    ]);
    let oprCalls = 0;
    stubs.push([
      'openpagerank',
      (url, options) => {
        oprCalls += 1;
        assert.match(options.headers.authorization, /^Bearer opr-test/);
        const { domains } = JSON.parse(options.body);
        return Response.json({ results: domains.map((domain) => ({ domain, found: true, open_page_rank: 3.3, rank: 999 })) });
      },
    ]);
    pages.set('/bing-1', linking('https://acme.in/plans'));

    const synced = await syncSources(site, person);
    assert.deepEqual(synced.bing.siteUrls, ['https://www.acme.in/', 'https://shop.acme.in/']);
    assert.deepEqual([synced.bing.added, synced.bing.skipped], [1, 2], 'the brand\'s own pages (any subdomain) are not backlinks');
    assert.ok(!asked.some(([, siteUrl]) => siteUrl === 'https://other.example/'), 'another brand in the same account is not read');

    const scored = await scoreDomains(site);
    assert.equal(scored.scored, 1);
    assert.equal((await scoreDomains(site)).scored, 0, 'a fresh score is not asked for again');
    assert.equal(oprCalls, 1);

    const line = await runBacklinkTask(site);
    assert.match(line, /Bing reported 3 \(0 new\)/);
    assert.match(line, /checked 1: 1 linking/);
    const offpage = await getOffPage(site);
    assert.equal(offpage.profile.referringDomains, 1);
    assert.equal(offpage.backlinks[0].pageRank, 3.3);
    assert.deepEqual(offpage.setup, { bing: true, openPageRank: true });
  });

  test('a site on a subdomain counts the brand\'s links to the main domain, and its sister sites are not backlinks', async () => {
    const sub = { ...site, domain: 'new.acme.in' };
    pages.set('/main', linking('https://acme.in/'));
    const imported = await importLinksExport(sub, `${base}/main\nhttps://insurance.acme.in/page\n`, person);
    assert.deepEqual([imported.added, imported.skipped], [1, 1]);
    const result = await checkBacklinks(sub);
    assert.equal(result.live, 1, 'a link to acme.in is the brand\'s link');
  });

  test('directory listings are checked for the link and the same name, address and phone', async () => {
    await marketingStore.saveFact(site.id, { key: 'address', label: 'Registered address', value: '12 Lake View Road, Pune 411045' });
    await marketingStore.saveFact(site.id, { key: 'phone', label: 'Phone', value: '+91 20 4513 7318' });
    pages.set('/listing-good', `<html><body><h1>Acme Pet Cover</h1><p>12 Lake View Road, Pune 411045</p><p>020 4513 7318</p><a href="https://acme.in/">Website</a></body></html>`);
    pages.set('/listing-old', `<html><body><h1>Acme Pet Cover</h1><p>Old Market, Mumbai 400001</p><p>022 1111 2222</p></body></html>`);
    await metricsStore.links.insert({ siteId: site.id, siteName: 'Good directory', siteUrl: 'good.example', type: 'Directory', status: 'submitted', url: `${base}/listing-good`, linkType: 'check' });
    await metricsStore.links.insert({ siteId: site.id, siteName: 'Old directory', siteUrl: 'old.example', type: 'Directory', status: 'live', url: `${base}/listing-old`, linkType: 'check' });
    await metricsStore.links.insert({ siteId: site.id, siteName: 'Not listed yet', siteUrl: 'todo.example', type: 'Directory', status: 'todo', linkType: 'check' });

    const result = await checkListings(site, person);
    assert.deepEqual(result, { checked: 2, consistent: 1, different: 1 });
    const { listings } = await getOffPage(site);
    assert.deepEqual(listings.nap, { name: 'Acme Pet Cover', address: '12 Lake View Road, Pune 411045', phone: '+91 20 4513 7318' });
    assert.equal(listings.rows.length, 3);
    const good = listings.rows.find((row) => row.siteName === 'Good directory');
    const old = listings.rows.find((row) => row.siteName === 'Old directory');
    assert.equal(good.status, 'live', 'the link was found');
    assert.equal(good.nap.consistent, true);
    assert.deepEqual([old.nap.phone, old.nap.address], [false, 'missing']);
    const [oldLink] = await metricsStore.links.find({ siteId: site.id, siteName: 'Old directory' });
    assert.match(oldLink.checkResult.verdict, /phone missing or different, address missing or different/);
  });

  test('news mentions: a linking article becomes a backlink, a naming one goes to the tracker', async () => {
    pages.set('/news-linked', linking('https://acme.in/'));
    pages.set('/news-named', '<html><body><p>Acme Pet Cover launched a new plan.</p></body></html>');
    stubs.push([
      'api.gdeltproject.org',
      (url) => {
        assert.equal(new URL(url).searchParams.get('query'), '("Acme Pet Cover" OR acme)');
        return new Response(JSON.stringify({ articles: [{ url: `${base}/news-linked`, title: 'Linked', domain: 'news-a.in' }, { url: `${base}/news-named`, title: 'Named', domain: 'news-b.in' }, { url: 'https://acme.in/blog', title: 'Ours', domain: 'acme.in' }] }), { status: 200 });
      },
    ]);
    const result = await scanMentions(site, person);
    assert.deepEqual([result.articles, result.opened, result.linked, result.unlinked], [3, 2, 1, 1]);
    const backlinks = await offpageStore.backlinks.find({ siteId: site.id });
    assert.deepEqual(backlinks.map((row) => [row.origin, row.status]), [['news', 'live']]);
    const tracked = await metricsStore.links.find({ siteId: site.id });
    assert.equal(tracked.length, 1);
    assert.equal(tracked[0].type, 'Unlinked mention');
    assert.equal(tracked[0].status, 'todo');
    assert.match(tracked[0].notes, /without a link/);

    // Throttled: recorded as a run, not a skip, so the task does not ask again every 15 minutes
    stubs.length = 0;
    stubs.push(['api.gdeltproject.org', () => new Response('Please limit requests to one every 5 seconds', { status: 200 })]);
    assert.match(await runMentionTask(site), /asked us to wait/);
  });
});
