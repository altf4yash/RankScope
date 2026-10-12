import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { checkProfile, fitField, liveValues, PROFILE_PLATFORMS, profileUrl } from '../src/services/marketing/profiles/platforms.js';
import { finishProfiles } from '../src/services/marketing/tools/grow.js';

/** Social Profile SEO: live profiles from n8n, suggestions within each platform's limits, scored by code. */

const ctx = { keyword: 'pet insurance India', brand: 'Acme', domain: 'https://acme.in' };

describe('scoring a profile', () => {
  test('code checks the brand, the keyword, the link, the length and a call to action', () => {
    const weak = checkProfile('instagram', { name: 'acme.official', bio: 'Hello!', website: 'https://linktr.ee/acme' }, ctx);
    assert.deepEqual(weak.checks.filter((check) => check.pass).map((check) => check.id), ['brand']);
    const strong = checkProfile('instagram', { name: 'Acme | Pet insurance', bio: 'Pet insurance in India from several insurers, compared for you. Claims help included. Get a quote at the link below.', website: 'https://www.acme.in/pet' }, ctx);
    assert.equal(strong.score, 100);
  });

  test('a page with a phone field is also checked for a contact', () => {
    const page = checkProfile('facebook', { name: 'Acme', bio: 'x', phone: null, email: null }, ctx);
    assert.ok(page.checks.some((check) => check.id === 'contact' && !check.pass));
  });

  test('the live profile maps onto the fields, and gives its public address', () => {
    assert.deepEqual(liveValues({ name: 'Acme', description: 'About us', website: 'https://acme.in' }).bio, 'About us');
    assert.equal(profileUrl('instagram', { username: 'acme.in' }), 'https://www.instagram.com/acme.in');
    assert.equal(profileUrl('youtube', { username: '@acme' }), 'https://www.youtube.com/@acme');
    assert.equal(liveValues(null), null);
  });

  test('every platform the tools know has its fields and an edit link', () => {
    for (const platform of ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'google_business']) {
      assert.ok(PROFILE_PLATFORMS[platform].fields.some((field) => field.key === 'bio'), platform);
      assert.match(PROFILE_PLATFORMS[platform].editUrl(null), /^https:\/\//, platform);
    }
  });
});

describe('fitting a suggestion to its field (the model does not count)', () => {
  test('names cut at a separator, keyword lists lose whole keywords, bios end on a sentence', () => {
    assert.deepEqual(fitField('name', 'TommyAndFurry | Pet Insurance India', 30), { value: 'TommyAndFurry | Pet Insurance', trimmed: true });
    assert.deepEqual(fitField('keywords', 'pet insurance, dog insurance, cat insurance', 30), { value: 'pet insurance, dog insurance', trimmed: true });
    assert.equal(fitField('bio', 'Compare cover from several insurers. Claims help included. Get a quote today at the link.', 60).value, 'Compare cover from several insurers. Claims help included.');
    assert.deepEqual(fitField('bio', 'Short.', 150), { value: 'Short.', trimmed: false });
  });
});

describe('the tool’s result', () => {
  test('live values beside suggestions; facts from the brand; limits counted; score before and after', () => {
    const out = finishProfiles(
      { profiles: [{ platform: 'instagram', fields: [{ key: 'name', value: 'Acme | Pet insurance | India | Compare' }, { key: 'bio', value: 'Pet insurance in India, compared across insurers. Get a quote at the link below.' }, { key: 'website', value: 'https://invented.example' }], why: 'Adds the keyword' }] },
      { platforms: ['instagram', 'linkedin'], keyword: 'pet insurance India', website: '' },
      {
        brand: { name: 'Acme', domain: 'acme.in', facts: [{ key: 'phone', label: 'Phone', value: '+91 98765 43210' }] },
        prepared: { live: { instagram: { platform: 'instagram', targetId: 'IG1', name: 'acme', username: 'acme', bio: 'Hi', website: null } }, readAt: '2026-10-12T10:00:00Z', blocker: null },
      },
    );
    assert.equal(out.version, 2);
    const instagram = out.profiles.find((row) => row.platform === 'instagram');
    assert.equal(instagram.live, true);
    assert.equal(instagram.fields.find((field) => field.key === 'bio').current, 'Hi');
    assert.equal(instagram.fields.find((field) => field.key === 'website').suggested, 'https://acme.in', 'the website is the brand’s, never the model’s');
    const name = instagram.fields.find((field) => field.key === 'name');
    assert.ok(name.suggested.length <= 30 && name.trimmed, 'fitted to the 30-character name field');
    assert.ok(instagram.after.score > instagram.before.score);
    const linkedin = out.profiles.find((row) => row.platform === 'linkedin');
    assert.equal(linkedin.live, false);
    assert.equal(linkedin.before, null, 'no score for a profile we could not read');
    assert.match(out.jsonLd, /instagram\.com\/acme/, 'structured data uses the real profile link');
  });
});
