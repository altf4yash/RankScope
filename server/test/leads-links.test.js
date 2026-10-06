import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { addFollowup, createLead, leadFromInbound, listLeads, logActivity, setFollowup } from '../src/services/marketing/leads/index.js';
import { applyActivity, changeFollowup, dueToday, intoWindow, MAX_PER_30_DAYS, normalisePhone, parseLeadInput, scheduleFollowups } from '../src/services/marketing/leads/rules.js';
import { checkLink, createLink, linksCsv, runLinkChecks, updateLink } from '../src/services/marketing/links/index.js';
import { domainOf, findLinks, linkType, parseLinkInput } from '../src/services/marketing/links/shape.js';
import { utcToZoned } from '../src/services/marketing/publishing/time.js';

/** Marketing M7: the leads pipeline and the link tracker. */

const IST = 'Asia/Kolkata';
const at = (iso) => new Date(iso);
const localOf = (iso) => utcToZoned(iso, IST);

describe('leads: what a lead may hold', () => {
  test('phones get their country code; bad input is refused with a reason', () => {
    assert.equal(normalisePhone('98765 43210'), '+919876543210');
    assert.equal(normalisePhone('09876543210'), '+919876543210');
    assert.equal(normalisePhone('12'), null);
    assert.match(parseLeadInput({ name: '' }).error, /name/);
    assert.match(parseLeadInput({ name: 'A', phone: '12' }).error, /phone/);
    assert.match(parseLeadInput({ name: 'A', email: 'nope' }).error, /email/);
    assert.match(parseLeadInput({ name: 'A', stage: 'maybe' }).error, /Stage/);
    assert.equal(parseLeadInput({ name: 'A' }).lead.stage, 'new');
  });
});

describe('leads: follow-ups follow the rules, whatever was suggested', () => {
  const now = at('2026-10-06T16:00:00Z'); // 21:30 in India

  test('a time outside 10:00–21:00 moves into the window', () => {
    assert.deepEqual(localOf(intoWindow('2026-10-06T16:00:00Z', IST)), { date: '2026-10-07', time: '10:00' });
    assert.deepEqual(localOf(intoWindow('2026-10-06T01:00:00Z', IST)), { date: '2026-10-06', time: '10:00' });
    assert.equal(intoWindow('2026-10-06T08:00:00Z', IST), '2026-10-06T08:00:00.000Z');
  });

  test('at most one a day, in order, and never more than four in 30 days', () => {
    const { followups, dropped } = scheduleFollowups(
      [
        { inHours: 0, message: 'one', channel: 'whatsapp' },
        { inHours: 1, message: 'two' },
        { inHours: 2, time: '11:30', message: 'three' },
        { inHours: 48, message: 'four' },
        { inHours: 72, message: 'five' },
      ],
      { now, timezone: IST, sentBefore: ['2026-10-01T06:00:00Z'] },
    );
    assert.equal(followups.length, MAX_PER_30_DAYS - 1, 'one already sent this month');
    assert.match(dropped[0], /more than 4 messages in 30 days/);
    const days = followups.map((followup) => localOf(followup.due).date);
    assert.equal(new Set(days).size, days.length, 'one a day');
    assert.deepEqual(days, [...days].sort());
    for (const followup of followups) {
      const hour = Number(localOf(followup.due).time.slice(0, 2));
      assert.ok(hour >= 10 && hour < 21, `${followup.due} is inside the window`);
    }
    assert.equal(followups[0].channel, 'WhatsApp');
  });

  test('STOP opts the person out and stops everything; a reply skips "no reply" follow-ups', () => {
    const lead = {
      stage: 'new',
      activity: [],
      followups: [
        { id: 'a', status: 'pending', due: '2026-10-07T05:00:00.000Z', onlyIf: 'no reply yet', text: 'x' },
        { id: 'b', status: 'pending', due: '2026-10-08T05:00:00.000Z', onlyIf: '', text: 'y' },
      ],
    };
    const replied = applyActivity(lead, { dir: 'in', channel: 'WhatsApp', text: 'Yes, send the quote' }, now);
    assert.deepEqual(replied.followups.map((followup) => followup.status), ['skipped', 'pending']);
    assert.equal(replied.stage, 'contacted');
    assert.equal(replied.replanNeeded, true);
    assert.equal(replied.nextDue, '2026-10-08T05:00:00.000Z');

    const stopped = applyActivity(lead, { dir: 'in', text: 'Please stop messaging me' }, now);
    assert.equal(stopped.optedOut, true);
    assert.equal(stopped.stage, 'lost');
    assert.ok(stopped.followups.every((followup) => followup.status === 'skipped'));
    assert.equal(stopped.nextDue, null);
  });

  test('marking sent logs the message; nothing can be sent to someone who opted out', () => {
    const lead = { stage: 'new', activity: [], followups: [{ id: 'a', status: 'pending', due: '2026-10-07T05:00:00.000Z', channel: 'Email', text: 'Here is the quote' }] };
    const { patch } = changeFollowup(lead, 'a', 'sent', { now });
    assert.equal(patch.activity[0].dir, 'out');
    assert.equal(patch.stage, 'contacted');
    assert.equal(patch.nextDue, null);
    assert.match(changeFollowup({ ...lead, optedOut: true }, 'a', 'sent').error, /opted out/);
    assert.match(changeFollowup(lead, 'zz', 'sent').error, /not on this lead/);
    const moved = changeFollowup(lead, 'a', 'snooze', { timezone: IST }).patch.followups[0];
    assert.equal(localOf(moved.due).date, '2026-10-08');
  });

  test('due today: pending follow-ups up to midnight in the brand\'s timezone, opted-out people left out', () => {
    const leads = [
      { id: '1', name: 'A', followups: [{ id: 'x', status: 'pending', due: '2026-10-06T05:00:00.000Z' }, { id: 'y', status: 'pending', due: '2026-10-07T05:00:00.000Z' }] },
      { id: '2', name: 'B', optedOut: true, followups: [{ id: 'z', status: 'pending', due: '2026-10-06T05:00:00.000Z' }] },
    ];
    const due = dueToday(leads, { now: at('2026-10-06T10:00:00Z'), timezone: IST });
    assert.deepEqual(due.map((entry) => entry.id), ['x']);
    assert.equal(due[0].late, true);
  });
});

describe('leads pipeline (memory stores)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };

  test('n8n leads land in the pipeline; the same phone again is the same lead', async () => {
    const first = await leadFromInbound(site, { name: 'Asha', phone: '98765 43210', message: 'Quote for my beagle?', platform: 'instagram', campaign: 'monsoon' });
    assert.equal(first.phone, '+919876543210');
    assert.equal(first.source, 'n8n');
    assert.match(first.notes, /campaign: monsoon/);
    const second = await leadFromInbound(site, { full_name: 'Asha K', mobile: '+91 98765 43210', text: 'Any update?' });
    assert.equal(second.id, first.id);
    assert.equal(second.activity.length, 2);
    const bad = await leadFromInbound(site, { name: 'Ravi', phone: '12', message: 'hi' });
    assert.match(bad.notes, /As sent: phone 12/, 'a bad number is kept in notes, not lost');
  });

  test('a follow-up written by hand goes to the next allowed slot; STOP from them ends it', async () => {
    const lead = await createLead(site, { name: 'Meera', contact: '@meera' }, person, { message: 'Interested' });
    const withOne = await addFollowup(site, lead.id, { text: 'Sharing the plan details', channel: 'WhatsApp' }, person);
    assert.equal(withOne.followups.length, 1);
    const stopped = await logActivity(site, lead.id, { dir: 'in', channel: 'WhatsApp', text: 'Not interested, thanks' }, person);
    assert.equal(stopped.optedOut, true);
    await assert.rejects(setFollowup(site, lead.id, withOne.followups[0].id, 'sent', person), /already done|opted out/);
    await assert.rejects(addFollowup(site, lead.id, { text: 'One more' }, person), /opted out/);
    const { counts } = await listLeads(site);
    assert.equal(counts.lost, 1);
  });
});

describe('links: what a page says about links to the site', () => {
  test('domains and types are read loosely, records strictly', () => {
    assert.equal(domainOf('https://www.JustDial.com/Pune'), 'justdial.com');
    assert.equal(domainOf('not a domain'), null);
    assert.equal(linkType('guest post'), 'Guest article');
    assert.equal(linkType('HARO request'), 'Journalist request');
    assert.equal(linkType('local listing'), 'Directory');
    assert.match(parseLinkInput({ siteName: '' }).error, /Name the site/);
    assert.match(parseLinkInput({ siteName: 'X', url: 'ftp://x' }).error, /http/);
    assert.equal(parseLinkInput({ siteName: 'X', url: 'https://x.com/a' }).link.status, 'live', 'a live URL typed in makes it live');
  });

  test('followed, nofollow (ugc and sponsored too), subdomains, the right page, and unlinked mentions', () => {
    const page = (anchor) => `<html><body><p>About Acme.</p>${anchor}</body></html>`;
    const followed = findLinks(page('<a href="https://www.acme.in/pet">cover</a>'), 'https://dir.com/a', { domain: 'acme.in', target: 'https://acme.in/pet' });
    assert.equal(followed.linkType, 'dofollow');
    assert.equal(followed.toTarget, true);
    assert.equal(findLinks(page('<a rel="ugc nofollow" href="https://acme.in">x</a>'), 'https://dir.com', { domain: 'acme.in' }).linkType, 'nofollow');
    assert.equal(findLinks(page('<a rel="sponsored" href="/x">x</a><a href="https://insurance.acme.in/">y</a>'), 'https://dir.com', { domain: 'acme.in' }).linkType, 'dofollow');
    assert.equal(findLinks(page('<a href="https://notacme.in">x</a>'), 'https://dir.com', { domain: 'acme.in' }).found, false, 'a lookalike domain is not the site');
    const mention = findLinks(page(''), 'https://dir.com', { domain: 'acme.in', brand: 'Acme' });
    assert.equal(mention.found, false);
    assert.equal(mention.mention, true);
  });
});

describe('link tracker: the crawler checks (stand-in pages, memory stores)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = config.crawler.allowPrivateUrls;
  let server;
  let base;
  let listed = true;

  before(async () => {
    // The fetcher's SSRF guard blocks localhost unless test fixtures are allowed
    config.crawler.allowPrivateUrls = true;
    server = http.createServer((req, res) => {
      if (req.url === '/listing') return res.writeHead(200, { 'content-type': 'text/html' }).end(listed ? '<a href="https://acme.in/">Acme</a>' : '<p>Acme was here</p>');
      res.writeHead(404).end('gone');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    config.crawler.allowPrivateUrls = saved;
    server.close();
  });

  test('a found link makes it live and followed; a lost one is reported by the weekly check', async () => {
    const link = await createLink(site, { siteName: 'Local directory', type: 'Directory' }, person);
    assert.equal(link.status, 'todo');
    await assert.rejects(checkLink(site, link.id), /Add the URL/);
    await updateLink(site, link.id, { url: `${base}/listing`, status: 'submitted' }, person);
    const checked = await checkLink(site, link.id, person);
    assert.equal(checked.status, 'live');
    assert.equal(checked.linkType, 'dofollow');
    assert.match(checked.checkResult.verdict, /Links to acme\.in/);

    listed = false;
    const weekly = await runLinkChecks(site);
    assert.deepEqual(weekly, { checked: 1, found: 0, lost: 1 });

    const missing = await createLink(site, { siteName: 'Gone', url: `${base}/nope` }, person);
    const result = await checkLink(site, missing.id);
    assert.match(result.checkResult.verdict, /answered 404/);
    assert.match(await linksCsv(site), /"Local directory"/);
  });
});
