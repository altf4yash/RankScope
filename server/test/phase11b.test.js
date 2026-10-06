import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { buildAlerts, lostCitations, newCompetitors, rankDrops, trafficDrop, weekOf } from '../src/services/alerts/detect.js';
import { dismissAlert, listAlerts, runAlerts } from '../src/services/alerts/index.js';
import { articleMarkdown, cleanAdapterSettings, githubFilePath, savePublishSettings, signature, testPublishSettings } from '../src/services/publish/adapters.js';
import { publishDraft, withdrawPublication } from '../src/services/publish/index.js';
import { buildAgentReport } from '../src/services/report/index.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetAlerts } from '../src/store/alertStore.js';
import { draftStore } from '../src/store/draftStore.js';
import { publicationStore } from '../src/store/publicationStore.js';
import { siteStore } from '../src/store/siteStore.js';
import { visibilityStore } from '../src/store/visibilityStore.js';

/** Phase 11b: per-site publish adapters, alerts, and the agent report. */

const admin = { type: 'user', id: 'u1', username: 'admin', name: 'Admin', role: 'admin' };

const DRAFT_CONTENT = {
  title: 'Pet insurance cost in India | Tommy & Furry',
  h1: 'What does pet insurance cost in India?',
  slug: 'pet-insurance-cost-india',
  metaDescription: 'What pet insurance costs in India, what changes the premium, and the waiting periods that apply, so you can decide whether a policy is worth buying.',
  keyTakeaways: ['Premiums run 1-5% of the sum insured.'],
  intro: 'Pet insurance in India covers the vet bills you cannot plan for.',
  sections: [{ heading: 'How much does it cost?', directAnswer: 'Annual premiums run between 1 and 5 percent of the sum insured.', body: 'Price scales with risk.' }],
  faq: [{ question: 'Is vaccination covered?', answer: 'No, it is preventive care.' }],
};

async function approvedDraft(site, slug = 'pet-insurance-cost-india') {
  return draftStore.create({
    siteId: site.id,
    status: 'approved',
    kind: 'article',
    format: 'blog',
    title: 'Pet insurance cost in India',
    brief: { keywords: ['pet insurance cost'], evidence: { category: 'Pet' } },
    content: { ...DRAFT_CONTENT, slug },
    markdown: '# What does pet insurance cost in India?\n\nPet insurance in India covers the vet bills.',
  });
}

describe('publish adapters: settings and files', () => {
  test('settings are checked per method', () => {
    assert.deepEqual(cleanAdapterSettings('manual', {}), { type: 'manual' });
    assert.throws(() => cleanAdapterSettings('ftp', {}), /one of/);
    assert.throws(() => cleanAdapterSettings('webhook', {}), /Endpoint is needed/);
    assert.throws(() => cleanAdapterSettings('webhook', { url: 'ftp://x' }), /https/);
    assert.throws(() => cleanAdapterSettings('github', { repo: 'not a repo' }), /owner\/name/);
    assert.throws(() => cleanAdapterSettings('github', { repo: 'a/b', path: 'content/../secrets' }), /"\."/);
    assert.deepEqual(cleanAdapterSettings('github', { repo: 'acme/site', path: '/content/blog/', format: 'markdown' }), { type: 'github', repo: 'acme/site', path: 'content/blog', format: 'markdown' });
  });

  test('the webhook signature is HMAC-SHA256 of "<timestamp>.<body>"', () => {
    const expected = createHmac('sha256', 'shh').update('100.{"a":1}').digest('hex');
    assert.equal(signature('shh', '100', '{"a":1}'), `sha256=${expected}`);
  });

  test('a Markdown file keeps awkward titles safe and drops the duplicate H1', () => {
    const md = articleMarkdown({ title: 'Cost: "real" numbers', slug: 's', description: 'd', publishedAt: '2026-10-06', updatedAt: '2026-10-06', faqs: [{ q: 'Q?', a: 'A.' }] }, '# Cost\n\nBody text.');
    assert.match(md, /^---\ntitle: "Cost: \\"real\\" numbers"\n/);
    assert.match(md, /faqs:\n {2}- q: "Q\?"\n {4}a: "A\."/);
    assert.match(md, /---\n\nBody text\.\n$/);
    assert.equal(md.includes('# Cost'), false);
  });

  test('file paths cannot escape the folder', () => {
    assert.equal(githubFilePath({ path: 'content/blog', format: 'json' }, 'my-post'), 'content/blog/my-post.json');
    assert.equal(githubFilePath({ format: 'markdown' }, 'my-post'), 'content/blog/my-post.md');
    assert.throws(() => githubFilePath({}, '../etc/passwd'), /not a usable file name/);
  });
});

describe('publishing through a site\'s own method (memory stores)', () => {
  const saved = { vault: config.vault.key, allowPrivate: config.crawler.allowPrivateUrls };
  let site;
  let receiver;
  let receiverUrl;
  const received = [];
  let answer = 200;

  before(async () => {
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    // The fake website listens on localhost, which the webhook's address guard would otherwise refuse
    config.crawler.allowPrivateUrls = true;
    receiver = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(answer, { 'content-type': 'application/json' });
        res.end(answer < 300 ? '{"url":"https://example.com/blog/x"}' : '{"error":"nope"}');
      });
    });
    await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    receiverUrl = `http://127.0.0.1:${receiver.address().port}/rankscope`;
    site = await siteStore.create({ domain: `p11b-${Date.now()}.example.com`, name: 'Example', publish: null, categories: [], competitors: [] });
  });
  after(() => {
    config.vault.key = saved.vault;
    _resetVaultKey();
    config.crawler.allowPrivateUrls = saved.allowPrivate;
    receiver.close();
  });

  test('a push method that is not set up refuses before anything is built', async () => {
    await savePublishSettings(site, { type: 'webhook', settings: { url: receiverUrl } }, admin);
    site = await siteStore.get(site.id);
    const draft = await approvedDraft(site, 'not-ready');
    await assert.rejects(publishDraft(site, draft.id), /needs its signing secret/);
    assert.equal((await draftStore.get(site.id, draft.id)).status, 'approved');
  });

  test('webhook: the article is sent signed, then recorded; a refusal records nothing', async () => {
    await savePublishSettings(site, { type: 'webhook', settings: { url: receiverUrl }, secret: 'whsec-0123456789' }, admin);
    site = await siteStore.get(site.id);
    assert.equal(JSON.stringify(site.publish).includes('whsec'), false, 'the secret is not in the site');

    const draft = await approvedDraft(site);
    const result = await publishDraft(site, draft.id);
    assert.equal(result.delivery.method, 'webhook');
    const call = received.at(-1);
    const body = JSON.parse(call.body);
    assert.deepEqual([body.event, body.slug, body.article.title], ['publish', 'pet-insurance-cost-india', 'What does pet insurance cost in India?']);
    assert.equal(call.headers['x-rankscope-signature'], signature('whsec-0123456789', call.headers['x-rankscope-timestamp'], call.body));
    assert.equal((await draftStore.get(site.id, draft.id)).status, 'published');

    answer = 500;
    const other = await approvedDraft(site, 'refused-post');
    await assert.rejects(publishDraft(site, other.id), /answered 500/);
    assert.equal(await publicationStore.getBySlug(site.id, 'refused-post'), null, 'nothing recorded');
    assert.equal((await draftStore.get(site.id, other.id)).status, 'approved');

    // Withdrawing a live one: refused by the site, it stays live here
    await assert.rejects(withdrawPublication(site, result.publication.id), /answered 500/);
    assert.equal((await publicationStore.get(site.id, result.publication.id)).status, 'live');
    answer = 200;
    await withdrawPublication(site, result.publication.id);
    assert.equal(JSON.parse(received.at(-1).body).event, 'withdraw');
    assert.equal((await publicationStore.get(site.id, result.publication.id)).status, 'withdrawn');

    assert.match((await testPublishSettings(site, admin)).message, /accepted a test event/);
  });

  test('GitHub: the file is committed with the article, and deleted on withdraw', async () => {
    await savePublishSettings(site, { type: 'github', settings: { repo: 'acme/site', branch: 'main', path: 'content/blog' }, secret: 'github_pat_0123456789' }, admin);
    site = await siteStore.get(site.id);
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization });
      const respond = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
      if ((init.method ?? 'GET') === 'GET') return calls.filter((c) => c.method === 'PUT').length ? respond(200, { sha: 'abc123' }) : respond(404, {});
      if (init.method === 'PUT') return respond(201, { content: { html_url: 'https://github.com/acme/site/blob/main/content/blog/gh-post.json' }, commit: { sha: 'c1' } });
      return respond(200, { commit: { sha: 'c2' } });
    };
    try {
      const draft = await approvedDraft(site, 'gh-post');
      const result = await publishDraft(site, draft.id);
      const put = calls.find((c) => c.method === 'PUT');
      assert.match(put.url, /\/repos\/acme\/site\/contents\/content\/blog\/gh-post\.json$/);
      assert.equal(put.auth, 'Bearer github_pat_0123456789');
      assert.equal(JSON.parse(Buffer.from(put.body.content, 'base64').toString()).slug, 'gh-post');
      assert.match(result.delivery.message, /Committed content\/blog\/gh-post\.json/);

      await withdrawPublication(site, result.publication.id);
      const del = calls.find((c) => c.method === 'DELETE');
      assert.deepEqual([del.body.sha, del.body.branch], ['abc123', 'main']);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('switching method drops the old secret; by hand sends nothing', async () => {
    const settings = await savePublishSettings(site, { type: 'manual', settings: {} }, admin);
    assert.equal(settings.hasSecret, false);
    site = await siteStore.get(site.id);
    const before = received.length;
    const draft = await approvedDraft(site, 'by-hand');
    const result = await publishDraft(site, draft.id);
    assert.equal(received.length, before);
    assert.match(result.delivery.message, /Nothing was sent/);
  });
});

describe('alerts: what got worse', () => {
  const week = '2026-09-28';

  test('weeks start on Monday', () => {
    assert.equal(weekOf('2026-10-04'), '2026-09-28');
    assert.equal(weekOf('2026-09-28'), '2026-09-28');
  });

  test('ranking drops: real queries only, page one losses first, brand left out', () => {
    const previous = [
      { query: 'pet insurance cost', clicks: 40, impressions: 900, position: 6.2 },
      { query: 'dog insurance india', clicks: 20, impressions: 400, position: 2.4 },
      { query: 'tiny query', clicks: 0, impressions: 5, position: 3 },
      { query: 'tommy and furry', clicks: 90, impressions: 300, position: 1.1 },
      { query: 'cat insurance', clicks: 5, impressions: 200, position: 8 },
      { query: 'steady', clicks: 9, impressions: 100, position: 5 },
    ];
    const current = [
      { query: 'pet insurance cost', clicks: 10, impressions: 700, position: 12.5 },
      { query: 'dog insurance india', clicks: 12, impressions: 380, position: 5.6 },
      { query: 'tiny query', clicks: 0, impressions: 2, position: 40 },
      { query: 'tommy and furry', clicks: 10, impressions: 100, position: 9 },
      { query: 'steady', clicks: 9, impressions: 100, position: 6 },
    ];
    const drops = rankDrops(current, previous, { brandKeys: ['tommyandfurry', 'tommy and furry'], week });
    assert.deepEqual(drops.map((d) => d.detail.query), ['pet insurance cost', 'dog insurance india', 'cat insurance']);
    assert.equal(drops[0].severity, 'high');
    assert.match(drops[0].title, /off page one/);
    assert.match(drops[2].title, /stopped showing/);
    assert.equal(drops[0].fingerprint, `rank_drop:pet insurance cost:${week}`);
  });

  test('a fall in clicks of 30% or more', () => {
    assert.equal(trafficDrop({ clicks: 80 }, { clicks: 100 }, { week }).length, 0);
    const [alert] = trafficDrop({ clicks: 40 }, { clicks: 100 }, { week });
    assert.deepEqual([alert.severity, alert.title], ['high', 'Clicks from Google down 60% this week (100 → 40)']);
    assert.equal(trafficDrop({ clicks: 1 }, { clicks: 10 }, { week }).length, 0, 'too few clicks to mean anything');
  });

  const check = (queryId, query, cited, domains = []) => ({ queryId, query, status: 'ok', cited, domains });
  test('citations lost, and competitors newly cited', () => {
    const previous = [check('q1', 'best pet insurance', true), check('q2', 'cat cover', false, [{ domain: 'oldrival.in', citedRank: 1 }])];
    const latest = [
      check('q1', 'best pet insurance', false, [{ domain: 'newrival.in', citedRank: 1 }, { domain: 'irdai.gov.in', citedRank: 2 }]),
      check('q2', 'cat cover', false, [{ domain: 'newrival.in', citedRank: 2 }, { domain: 'oldrival.in', citedRank: 1 }, { domain: 'tracked.in', citedRank: 3 }]),
      check('q3', 'dog cover', false, [{ domain: 'tracked.in', citedRank: 1 }]),
    ];
    const lost = lostCitations(latest, previous, { sweepId: 's2' });
    assert.deepEqual(lost.map((a) => a.title), ['No longer cited for "best pet insurance"']);
    const found = newCompetitors(latest, previous, { ourDomain: 'example.com', known: ['tracked.in'] });
    assert.deepEqual(found.map((a) => a.detail.domain), ['newrival.in'], 'not the government site, not one already cited, not one tracked');
    assert.equal(buildAlerts({ visibility: { sweepId: 's2', latest, previous }, ourDomain: 'example.com', knownCompetitors: ['tracked.in'] }).length, 2);
  });

  test('the daily run raises each finding once, and dismissing is final', async () => {
    _resetAlerts();
    const site = await siteStore.create({ domain: `alerts-${Date.now()}.example.com`, name: 'Alerts', categories: [], competitors: [] });
    for (const [id, cited, at] of [['sweep-a', true, '2026-09-20T10:00:00.000Z'], ['sweep-b', false, '2026-09-27T10:00:00.000Z']]) {
      await visibilityStore.createSweep({ id, siteId: site.id, startedAt: at, finishedAt: at, succeeded: 1, cited: cited ? 1 : 0 });
      await visibilityStore.saveCheck({ id: `${id}-1`, sweepId: id, siteId: site.id, queryId: 'q1', query: 'best pet insurance', status: 'ok', cited, domains: [] });
    }
    const first = await runAlerts(site);
    assert.equal(first.raised.length, 1);
    assert.equal((await runAlerts(site)).raised.length, 0, 'not raised twice');
    const [alert] = await listAlerts(site);
    await dismissAlert(site, alert.id, admin);
    assert.equal((await listAlerts(site)).length, 0);
    assert.equal((await runAlerts(site)).raised.length, 0, 'a dismissed finding stays dismissed');

    const report = await buildAgentReport(site, { days: 7, now: new Date('2026-09-30T00:00:00Z') });
    assert.equal(report.days, 7);
    assert.deepEqual(report.moved.visibility.latest, { at: '2026-09-27T10:00:00.000Z', asked: 1, cited: 0, share: 0 });
    assert.equal(report.waiting.drafts.count, 0);
    assert.deepEqual(report.alerts, []);
  });
});
