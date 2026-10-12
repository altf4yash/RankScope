import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { PROVIDERS } from '../src/services/ai/providers.js';
import { finishStories } from '../src/services/marketing/tools/create.js';
import { commentDrafterTool, hookExtractorTool } from '../src/services/marketing/tools/create.js';
import { finishQualify } from '../src/services/marketing/tools/engage.js';
import { organizationJsonLd, profileOptimizerTool } from '../src/services/marketing/tools/grow.js';
import { getRun, listTools, runAction, runTool } from '../src/services/marketing/tools/index.js';
import { anonymiseLeads, contrast, finishGrid, finishPersonas } from '../src/services/marketing/tools/plan.js';
import { bodyFromText, finishHumanise, finishVirality, rewriteGuards, scoreText } from '../src/services/marketing/tools/rewrite.js';
import { finishBacklinks, finishDirectory, napFrom, pressReleaseTool } from '../src/services/marketing/tools/search.js';
import { checkCopy, normalizeSections } from '../src/services/marketing/tools/sections.js';
import { humanTells, naturalScore, platformId } from '../src/services/marketing/tools/style.js';
import { listLeads } from '../src/services/marketing/leads/index.js';
import { listLinks } from '../src/services/marketing/links/index.js';
import { marketingStore } from '../src/store/marketingStore.js';

/** Marketing M7: Postroom's toolkit. Code owns every count, score and guard; the model only writes. */

describe('house style, checked by code', () => {
  test('finds stock phrases, template openers, em dashes and emoji overload, quoting what it found', () => {
    const tells = humanTells('In today\'s fast-paced world, we unlock the power of insurance — seamlessly 🐶🐶🐶🐶');
    const found = tells.map((tell) => tell.text.toLowerCase());
    assert.ok(found.some((text) => text.startsWith("in today's")));
    assert.ok(found.some((text) => text.includes('unlock the power')));
    assert.ok(found.includes('—'));
    assert.ok(found.some((text) => text.includes('emoji')));
    assert.equal(naturalScore('Your dog chewed the sofa. Here is what the claim needs.'), 100);
  });

  test('platform names the model writes are read back to ids', () => {
    assert.equal(platformId('Instagram'), 'instagram');
    assert.equal(platformId('Twitter'), 'x');
    assert.equal(platformId('Google Business Profile'), 'google_business');
    assert.equal(platformId('myspace'), null);
  });
});

describe('the sections shape', () => {
  test('tables are squared, empty sections dropped, copy measured against the platform', () => {
    const out = normalizeSections({
      summary: 'Do this [1].',
      sections: [
        { heading: 'Plan', text: '', bullets: [], table: { columns: ['Time', 'Do'], rows: [{ cells: ['0 min'] }, { cells: ['10 min', 'Reply', 'extra'] }, { cells: ['', ''] }] }, copy: [] },
        { heading: 'Empty', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [] },
        { heading: 'Post', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: 'X post', platform: 'Twitter', text: 'x'.repeat(300) }] },
      ],
    });
    assert.equal(out.summary, 'Do this.');
    assert.deepEqual(out.sections.map((section) => section.heading), ['Plan', 'Post']);
    assert.deepEqual(out.sections[0].table.rows, [['0 min', ''], ['10 min', 'Reply']]);
    const block = out.sections[1].copy[0];
    assert.equal(block.platform, 'x');
    assert.equal(block.limit, 280);
    assert.equal(block.over, true);
  });

  test('a tool can set its own limit: a bio is not a post', () => {
    const limitFor = (block) => profileOptimizerTool.finish({ sections: [{ heading: 'Rewrites', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [block] }] }, { platform: 'instagram' }, {}).sections[0].copy[0].limit;
    assert.equal(limitFor({ label: 'Bio option 1', platform: 'Instagram', text: 'Pet cover, explained.' }), 150);
    assert.equal(limitFor({ label: 'Name field option 1', platform: 'Instagram', text: 'Acme | Pet insurance' }), 30);
    assert.equal(checkCopy({ label: 'x', platform: '', text: 'hello' }).limit, null);
  });

  test('a hook that adds a figure is flagged; a comment loses any link', () => {
    const hooks = hookExtractorTool.finish(
      { summary: '', sections: [{ heading: 'Number', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: '', platform: 'instagram', text: '73% of dogs need surgery' }, { label: '', platform: 'instagram', text: 'Most dogs see a vet twice a year' }] }] },
      { source: 'Most dogs see a vet twice a year.' },
      {},
    );
    assert.deepEqual(hooks.sections[0].copy[0].invented, ['73%']);
    assert.equal(hooks.sections[0].copy[1].invented, undefined);

    const comments = commentDrafterTool.finish({ summary: '', sections: [{ heading: 'Comments', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: 'Short', platform: 'linkedin', text: 'Great point, more at https://acme.in/blog' }] }] }, { post: 'Their post' }, {});
    assert.equal(comments.sections[0].copy[0].text, 'Great point, more at');
    assert.match(comments.sections[0].copy[0].removed, /link was removed/);
    // Find mode (no post pasted): one entry per conversation found, links removed from every option
    const found = commentDrafterTool.finish({ comments: [{ id: 't1', options: ['Good question, see www.acme.in', 'Claims take 7 days'], why: 'Active thread' }, { id: 'zz', options: ['invented'], why: '' }] }, { topic: 'claims' }, { prepared: { targets: [{ id: 't1', title: 'How long do claims take?', url: 'https://reddit.com/r/x', where: 'Reddit' }] } });
    assert.equal(found.version, 2);
    assert.equal(found.targets.length, 1, 'only conversations the app found');
    assert.equal(found.targets[0].options[0], 'Good question, see');
  });

  test('a press release figure nobody gave is flagged, and so is an unmarked quote', () => {
    const out = pressReleaseTool.finish(
      { summary: '', sections: [{ heading: 'Press release', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: 'Press release', platform: '', text: 'Pune, 6 October 2026: Acme launched cover for 40,000 pets. "We are proud," said the founder.' }] }] },
      { news: 'Acme launched pet cover', facts: '', date: '6 October 2026' },
      {},
    );
    const block = out.sections[0].copy[0];
    assert.deepEqual(block.invented, ['40000']);
    assert.match(block.unmarkedQuote, /draft quote for approval/);
  });
});

describe('Humaniser and Virality Engine: scored by code', () => {
  test('a tell is kept only if it quotes the text; the app adds the ones the model missed', () => {
    const input = 'Unlock the power of pet cover — rest assured, we cover 80% of costs. See https://acme.in';
    const out = finishHumanise(
      { tells: [{ text: 'rest assured', why: 'stock', fix: 'cut it' }, { text: 'synergy', why: 'not even there', fix: '' }], rewrite: 'Pet cover pays most of the bill. We cover 90% of costs.', variants: [] },
      { platform: 'instagram', text: input },
      { digest: '' },
    );
    const texts = out.tells.map((tell) => tell.text.toLowerCase());
    assert.ok(texts.includes('rest assured'));
    assert.ok(!texts.includes('synergy'), 'a tell not in the text is dropped');
    assert.ok(texts.some((text) => text.includes('unlock the power')), 'the code check adds what the model missed');
    assert.ok(out.before.score < out.rewrite.score);
    assert.deepEqual(out.rewrite.addedFigures, ['90%']);
    assert.deepEqual(out.rewrite.lostFigures, ['80%']);
    assert.deepEqual(out.rewrite.lostLinks, ['https://acme.in']);
  });

  test('a pasted post is read like a written one: hashtags lifted, the closing call to action found', () => {
    const body = bodyFromText('instagram', 'Your dog ate a sock. Here is what happens next.\nDM us for a quote\n#dogs #petcare');
    assert.deepEqual(body.hashtags, ['dogs', 'petcare']);
    assert.equal(body.cta, 'DM us for a quote');
    assert.equal(body.caption, 'Your dog ate a sock. Here is what happens next.');
    const linkedin = bodyFromText('linkedin', 'Hook line\nBody one\nBody two');
    assert.equal(linkedin.hook, 'Hook line');
    assert.equal(linkedin.body, 'Body one\nBody two');
    assert.ok(scoreText('instagram', 'Hi').score < scoreText('instagram', 'Your dog ate a sock: 3 things to do now.\nDM us for a quote\n#dogs #petcare #pune').score);
  });

  test('a rewrite that scores lower is called worse, whatever it reads like', () => {
    const draft = 'Your dog ate a sock: 3 things to do now.\nDM us for a quote\n#dogs #petcare #pune';
    const out = finishVirality({ verdict: 'Good', fixes: ['Shorter'], rewrite: 'We are pleased to announce our new product.' }, { platform: 'instagram', draft, keyword: null }, {});
    assert.equal(out.worse, true);
    assert.ok(out.before.score > out.rewrite.score);
  });

  test('guards compare figures and links both ways', () => {
    assert.deepEqual(rewriteGuards('Save 20% at https://a.in', 'Save 25%'), { addedFigures: ['25%'], addedNames: [], lostFigures: ['20%'], lostLinks: ['https://a.in'] });
  });
});

describe('structured tools: code fixes what the model cannot be trusted with', () => {
  test('stories: the frame count asked for, real stickers only, long text flagged', () => {
    const out = finishStories(
      {
        title: 'Claims week',
        frames: [
          { type: 'Photo', visual: 'Dog', text: 'Ever been surprised by a vet bill', sticker: 'Poll', stickerContent: 'Yes / No', note: '' },
          { type: 'Text', visual: '', text: 'one two three four five six seven eight nine ten eleven twelve thirteen', sticker: 'Quiz', stickerContent: 'Q', note: '' },
          { type: 'Text', visual: '', text: 'Extra', sticker: 'None', stickerContent: '', note: '' },
        ],
        highlight: { name: 'A highlight name that is far too long', cover: 'Paw' },
        dmFollowup: 'Thanks for voting!',
        postTime: '7pm',
      },
      { platform: 'facebook', frames: '3' },
    );
    assert.equal(out.frames.length, 3);
    assert.equal(out.frames[1].sticker, 'None');
    assert.match(out.frames[1].unsupported, /no "Quiz" sticker/);
    assert.equal(out.frames[1].tooLong, true);
    assert.equal(out.highlight.name, 'A highlight', 'cut at a word, within 15 characters');
  });

  test('grid: unreadable text colours are replaced, side-by-side Reels and too few lead tiles are flagged', () => {
    assert.ok(contrast('#000000', '#FFFFFF') > 20);
    const out = finishGrid(
      { theme: 'Monsoon', tiles: [{ format: 'Reel', headline: 'A', visual: '', captionHook: '', bg: '#FFFFFF', fg: '#EEEEEE', leadCapture: false }, { format: 'reel', headline: 'B', visual: '', captionHook: '', bg: 'red', fg: '#000', leadCapture: true }], notes: [] },
      { count: '9', colors: '#1F9E1F' },
    );
    assert.equal(out.tiles[0].fg, '#111111');
    assert.equal(out.tiles[0].fgFixed, true);
    assert.equal(out.tiles[1].bg, '#1F9E1F', 'an invalid colour falls back to the brand palette');
    assert.ok(out.warnings.some((line) => /two Reels side by side/.test(line)));
    assert.ok(out.warnings.some((line) => /1 lead-capture tile/.test(line)));
    assert.ok(out.warnings.some((line) => /Asked for 9/.test(line)));
  });

  test('personas: sensitive traits are removed, existing ones marked, leads sent as patterns only', () => {
    const out = finishPersonas(
      { personas: [{ name: 'First-time puppy parent', segment: 'Retail', who: 'Young couples', goals: ['Peace of mind', 'Hindu festival gifting'], worries: ['Income is tight'], triggers: [], objections: [], channels: ['Instagram', 'WhatsApp'], content: [], words: [], closing: '', share: '' }, { name: '', who: 'no name' }] },
      {},
      { brand: { personas: [{ name: 'First-time puppy parent' }] }, leadsUsed: 3 },
    );
    assert.equal(out.personas.length, 1);
    assert.deepEqual(out.personas[0].goals, ['Peace of mind']);
    assert.deepEqual(out.personas[0].worries, []);
    assert.equal(out.removed, 2);
    assert.deepEqual(out.personas[0].channels, ['instagram']);
    assert.equal(out.personas[0].exists, true);
    const shared = anonymiseLeads([{ name: 'Asha', phone: '+919999999999', contact: '@asha', segment: 'Retail', stage: 'won', need: 'cover' }]);
    assert.equal(JSON.stringify(shared).includes('Asha'), false);
    assert.equal(JSON.stringify(shared).includes('9999'), false);
    assert.equal(shared[0].won, true);
  });

  test('qualifier: segment from the brand\'s personas, careful topics always flagged', () => {
    const out = finishQualify(
      { name: 'Ravi', segment: 'vets', intent: 'HOT', need: 'Partner', summary: '', redFlags: [], questions: [], nextMessage: 'Hi Ravi — thanks', capture: [], handoff: '' },
      { platform: 'instagram', message: 'What commission do vets earn? Is the claim guaranteed?', handle: '@ravi' },
      { brand: { personas: [{ name: 'Vets' }] } },
    );
    assert.equal(out.segment, 'Vets');
    assert.equal(out.intent, 'hot');
    assert.ok(out.redFlags.some((flag) => /commission/.test(flag)));
    assert.ok(out.redFlags.some((flag) => /guarantee/.test(flag)));
    assert.ok(out.nextMessage.tells.some((tell) => tell.text === '—'));
    assert.equal(finishQualify({ segment: 'Martians', intent: 'maybe' }, { platform: 'x', message: 'hi' }, {}).segment, 'Martians');
    assert.equal(finishQualify({ segment: '', intent: 'maybe' }, { platform: 'x', message: 'hi' }, {}).intent, 'warm');
  });

  test('directory kit: every directory from the catalog, its fields from verified facts, the tracker marked', () => {
    const brand = { name: 'Acme', domain: 'acme.in', market: 'IN', industry: 'Insurance', categories: ['pet'], facts: [{ key: 'phone', label: 'Phone', value: '+91 20 1234 5678' }] };
    assert.deepEqual(napFrom(brand), { name: 'Acme', address: '[add in Brand → Facts]', phone: '+91 20 1234 5678', email: '[add in Brand → Facts]', website: 'https://acme.in' });
    const out = finishDirectory(
      { descriptions: [{ limit: 750, text: 'Acme helps pet owners compare insurance. Visit acme.in or call +91 20 1234 5678.' }], taglines: [], categories: [{ id: 'google-business', category: 'Insurance broker' }], defaultCategory: 'Insurance agency', services: ['Pet insurance'], keywords: [] },
      { keyword: 'pet insurance' },
      { brand, links: [{ siteUrl: 'justdial.com' }] },
    );
    assert.equal(out.version, 2);
    const google = out.directories.find((row) => row.id === 'google-business');
    assert.equal(google.fields.find((field) => field.key === 'category').value, 'Insurance broker');
    assert.doesNotMatch(google.fields.find((field) => field.key === 'description').value, /acme\.in|1234/, 'no links or phone numbers on Google');
    assert.equal(google.fields.find((field) => field.key === 'phone').value, '+91 20 1234 5678');
    assert.ok(google.missing.includes('address'));
    assert.equal(out.directories.find((row) => row.id === 'justdial').tracked, true);
    assert.equal(out.directories.find((row) => row.id === 'facebook-page').fields.find((field) => field.key === 'category').value, 'Insurance agency');
  });

  test('backlinks: targets are code\'s, emails the model\'s, the avoid list always complete', () => {
    const prepared = {
      candidates: [{ id: 'search-petsworld.in', name: 'Pets World', url: 'https://petsworld.in/resources', domain: 'petsworld.in', root: 'petsworld.in', type: 'Resource page', source: 'search', why: 'Lists insurers', tracked: false }],
      reads: { 'search-petsworld.in': { readable: true, finalUrl: 'https://petsworld.in/resources', title: 'Pet resources', emails: ['editor@petsworld.in'], contactUrl: null, guidelinesUrl: null, linksHere: false } },
      strengths: { 'petsworld.in': 4.2 },
    };
    const out = finishBacklinks(
      { outreach: [{ id: 'search-petsworld.in', subject: 'Your resources page', body: 'Subject: Your resources page\n\nHello, your list of pet resources...', angle: 'Their readers compare cover' }, { id: 'invented', subject: 'x', body: 'y', angle: '' }], expertTopics: ['Claims'], linkableAsset: 'A claims study', avoid: ['Never buy links'] },
      { target: 'https://acme.in/x' },
      { prepared },
    );
    assert.equal(out.version, 2);
    assert.equal(out.opportunities.length, 1, 'only the opportunities the app found, never one the model adds');
    assert.equal(out.opportunities[0].contact.emails[0], 'editor@petsworld.in');
    assert.equal(out.opportunities[0].strength, 4.2);
    assert.equal(out.opportunities[0].outreach.subject, 'Your resources page');
    assert.match(out.opportunities[0].outreach.body, /^Hello/, 'the subject is not repeated in the body');
    assert.equal(out.opportunities[0].watch, true, 'a resource page is where the link will appear');
    assert.equal(out.avoid.length, 5, 'one line per never-do, without doubling the one already there');
  });

  test('the structured-data snippet is built from verified facts, never invented', () => {
    const json = JSON.parse(organizationJsonLd({ name: 'Acme', domain: 'acme.in', facts: [{ key: 'support-email', label: 'Email', value: 'hi@acme.in' }], platforms: ['instagram'] }));
    assert.equal(json.email, 'hi@acme.in');
    assert.equal(json.telephone, undefined);
    assert.deepEqual(json.sameAs, ['https://www.instagram.com/[your-handle]']);
  });
});

describe('running M7 tools and their actions (fake AI provider, no spend)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = config.ai.provider;
  const answers = {
    qualify: { name: 'Asha', segment: 'Pet parents', intent: 'hot', need: 'Cover for a beagle', summary: 'Wants a quote this week.', redFlags: [], questions: ['Age of the dog?'], nextMessage: 'Hi Asha, happy to help. How old is your beagle?', capture: ['Dog age'], handoff: 'Sales, today' },
    directory: { descriptions: { short: 'Pet insurance, explained.', medium: 'm', long: 'l' }, categories: ['Insurance'], keywords: ['pet insurance'], directories: [{ name: 'JustDial', url: 'justdial.com', type: 'Local', priority: 'High', cost: 'Free', fill: 'Add photos' }, { name: 'Crunchbase', url: 'crunchbase.com', type: 'Startup', priority: 'Medium', cost: 'Freemium', fill: '' }], rules: ['Same phone everywhere'] },
    personas: { personas: [{ name: 'Busy pet parent', segment: 'Retail', who: 'Works long hours', goals: ['Quick claims'], worries: ['Paperwork'], triggers: [], objections: [{ objection: 'Too costly', answer: 'Start small' }], channels: ['Instagram'], content: [], words: [], closing: 'Send a quote', share: '' }] },
  };
  let seen = [];

  before(() => {
    PROVIDERS['fake-kit'] = {
      grounded: false,
      async generate({ prompt }) {
        seen.push(prompt);
        const key = /qualify a lead/.test(prompt) ? 'qualify' : /directory listings/.test(prompt) ? 'directory' : 'personas';
        return { text: JSON.stringify(answers[key]), usage: { cost: { total_cost: 0.002 } } };
      },
    };
    config.ai['fake-kit'] = { apiKey: 'test', model: 'fake' };
    config.ai.provider = 'fake-kit';
  });
  after(() => {
    config.ai.provider = saved;
    delete config.ai['fake-kit'];
    delete PROVIDERS['fake-kit'];
  });

  test('every tool is listed with its fields and actions, never a prompt or schema', () => {
    const tools = listTools();
    // 18 since M10: Social Profile SEO reads the live profile, so Profile Optimizer is no longer a separate tool
    assert.equal(tools.length, 18);
    assert.equal(new Set(tools.map((tool) => tool.id)).size, 18);
    assert.ok(!tools.some((tool) => tool.id === 'profile'));
    for (const tool of tools) assert.equal('prompt' in tool || 'schema' in tool, false, tool.id);
    assert.deepEqual(tools.find((tool) => tool.id === 'qualify').actions, [{ id: 'saveLead', label: 'Save to leads', needsInput: null }]);
    assert.equal(tools.find((tool) => tool.id === 'humanise').actions[0].needsInput, 'piece', 'apply is offered only for a text that came from a draft');
  });

  test('a qualified lead is saved to the pipeline, with the message as its first activity', async () => {
    const run = await runTool(site, 'qualify', { platform: 'instagram', message: 'Need cover for my beagle', handle: '@asha' }, person);
    assert.match(seen.at(-1), /## How to write/, 'writing tools carry the house style');
    const result = await runAction(site, run.id, 'saveLead', person);
    assert.match(result.message, /Saved "Asha"/);
    const { leads, counts } = await listLeads(site);
    assert.equal(counts.new, 1);
    assert.equal(leads[0].activity[0].text, 'Need cover for my beagle');
    assert.equal(leads[0].source, 'Lead Qualifier');
    // The same person again is the same lead
    await runAction(site, run.id, 'saveLead', person);
    assert.equal((await listLeads(site)).total, 1);
  });

  test('a directory kit fills the link tracker once, however often it is pressed', async () => {
    // Web search off: a test never spends (the .env has a real Perplexity key)
    const run = await runTool(site, 'directory', { discover: 'No, only the known directories' }, person);
    assert.equal(run.output.facts.website, 'https://acme.in');
    const total = run.output.directories.length;
    assert.ok(total >= 15, 'the catalog, not a model, decides the directories');
    const first = await runAction(site, run.id, 'addLinks', person);
    assert.equal(first.added, total);
    const again = await runAction(site, run.id, 'addLinks', person);
    assert.equal(again.added, 0);
    assert.equal(again.skipped, total);
    const { counts } = await listLinks(site);
    assert.equal(counts.todo, total);
  });

  test('personas built from leads are saved to the brand, and not twice', async () => {
    const run = await runTool(site, 'personas', { source: 'My leads and brand' }, person);
    assert.match(seen.at(-1), /1 anonymised lead profiles/);
    assert.equal(seen.at(-1).includes('@asha'), false, 'no handle leaves the pipeline');
    await runAction(site, run.id, 'savePersonas', person);
    assert.deepEqual((await marketingStore.listPersonas(site.id)).map((persona) => persona.name), ['Busy pet parent']);
    const rerun = await runTool(site, 'personas', { source: 'Brand only' }, person);
    assert.equal((await getRun(site, rerun.id)).output.personas[0].exists, true);
    await assert.rejects(runAction(site, rerun.id, 'savePersonas', person), /already on the brand/);
  });
});

describe('small things the screenshots caught', () => {
  test('a day name is not an added name; a stock opener is one tell; a Highlight name is cut at a word', async () => {
    const { highlightName } = await import('../src/services/marketing/tools/create.js');
    assert.deepEqual(rewriteGuards('My dog ate a sock.', 'My dog ate a sock on Sunday night.').addedNames, []);
    assert.equal(humanTells("In today's fast-paced world, dogs need cover.").length, 1);
    assert.equal(highlightName('Monsoon care tips'), 'Monsoon care');
    assert.equal(highlightName('Claims'), 'Claims');
  });
});

describe('Send to Content', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };

  test('only posts can be sent: the sections that hold them are marked', () => {
    const out = normalizeSections(
      { summary: '', sections: [{ heading: 'Caption', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: 'c', platform: 'instagram', text: 'A post' }] }, { heading: 'Outreach DM', text: '', bullets: [], table: { columns: [], rows: [] }, copy: [{ label: 'd', platform: 'instagram', text: 'A DM' }] }] },
      { postsIn: /caption/i },
    );
    assert.deepEqual(out.sections.map((section) => section.copy[0].post), [true, false]);
  });

  test('a pasted post becomes a reviewed piece waiting for approval, with the brand\'s disclaimer added by code', async () => {
    const { importPiece } = await import('../src/services/marketing/content/index.js');
    const { emptyProfile } = await import('../src/services/marketing/brand/profile.js');
    const profile = emptyProfile(site.id);
    await marketingStore.saveProfile(site.id, { ...profile, compliance: { ...(profile.compliance ?? {}), disclaimers: ['Insurance is the subject matter of solicitation.'] } });
    const piece = await importPiece(site, { platform: 'instagram', text: 'Your dog ate a sock: 3 things to do now.\nDM us for a quote\n#dogs #petcare #pune', source: 'Viral Kit' }, person);
    assert.equal(piece.format, 'post');
    assert.equal(piece.body.cta, 'DM us for a quote');
    assert.deepEqual(piece.body.hashtags, ['dogs', 'petcare', 'pune']);
    assert.ok(['pending_approval', 'draft'].includes(piece.status));
    assert.equal(piece.version, 1);
    assert.match(piece.text, /Insurance is the subject matter of solicitation./, 'the disclaimer is added by code');
    await assert.rejects(importPiece(site, { platform: 'youtube', text: 'x' }, person), /Only a post for/);
  });
});
