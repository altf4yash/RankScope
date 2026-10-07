import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { attachMedia } from '../src/services/marketing/content/index.js';
import { cleanFileName, currentMediaUrl, isPrivateLink, mediaFile, storeUpload } from '../src/services/marketing/publishing/uploads.js';
import { supports } from '../src/integrations/n8n/shape.js';
import { contentStore } from '../src/store/contentStore.js';

/** Uploads from a person's computer: kept on this server, identified from their bytes, served by a random name. */

function png(width = 1080, height = 1920) {
  const bytes = Buffer.alloc(64);
  bytes.writeUInt32BE(0x89504e47, 0);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4096)]);

describe('media uploads', () => {
  const saved = { dir: config.media.dir, base: config.publicBaseUrl };
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'rankscope-media-'));
    config.media.dir = dir;
    config.publicBaseUrl = 'https://app.example.com';
  });
  after(async () => {
    config.media.dir = saved.dir;
    config.publicBaseUrl = saved.base;
    await rm(dir, { recursive: true, force: true });
  });
  const leftovers = async () => (await readdir(dir)).filter((name) => name.startsWith('.'));

  test('an image is measured and a video identified from its bytes, then served at a random public name', async () => {
    const image = await storeUpload(Readable.from([png()]), { declaredType: 'image/png', name: 'Card%201.png' });
    assert.equal(image.kind, 'image');
    assert.deepEqual([image.width, image.height, image.format, image.name], [1080, 1920, 'png', 'Card 1.png']);
    assert.match(image.url, /^https:\/\/app\.example\.com\/api\/public\/media\/[0-9a-f]{32}\.png$/);

    const video = await storeUpload(Readable.from([mp4()]), { declaredType: 'video/mp4', name: 'short.mp4' });
    assert.deepEqual([video.kind, video.format, video.size], ['video', 'mp4', mp4().length]);
    assert.ok(await mediaFile(video.url.split('/').pop()));
    assert.deepEqual(await leftovers(), []);
  });

  test('what the browser claims is not trusted, and nothing refused is kept', async () => {
    await assert.rejects(storeUpload(Readable.from([Buffer.from('<html>hello</html>')]), { declaredType: 'image/png' }), /not an image/);
    await assert.rejects(storeUpload(Readable.from([Buffer.from('#!/bin/sh')]), { declaredType: 'application/x-sh' }), /Upload an image/);
    await assert.rejects(storeUpload(Readable.from([png(), Buffer.alloc(16 * 1024 * 1024)]), { declaredType: 'image/png' }), /larger than 15 MB/);
    await assert.rejects(storeUpload(Readable.from([]), { declaredType: 'video/mp4' }), /empty/);
    assert.deepEqual(await leftovers(), []);
  });

  test('our links follow the public address; Facebook and Instagram are not handed a link to this computer', () => {
    const file = '0123456789abcdef0123456789abcdef.mp4';
    assert.equal(currentMediaUrl(`http://localhost:5173/api/public/media/${file}`), `https://app.example.com/api/public/media/${file}`, 'made on a laptop, posted from the server');
    assert.equal(currentMediaUrl('https://cdn.example.com/a.mp4'), 'https://cdn.example.com/a.mp4', 'not ours: left alone');
    assert.deepEqual(['http://localhost:5173/x', 'http://192.168.1.4/x', 'http://127.0.0.1:5000/x', 'https://app.example.com/x'].map(isPrivateLink), [true, true, true, false]);

    const reel = { format: 'reel', media: [{ kind: 'video', url: 'https://cdn.example.com/v.mp4' }] };
    assert.equal(supports(reel, { platform: 'instagram' }).ok, true);
    const local = { format: 'reel', media: [{ kind: 'video', url: 'http://localhost:5173/v.mp4' }] };
    assert.match(supports(local, { platform: 'instagram' }).reason, /Instagram downloads the video from the internet, but it is on this computer \(localhost:5173\)/);
    assert.equal(supports(local, { platform: 'youtube' }).ok, true, 'n8n on this computer downloads it for YouTube');
    const saved = config.publicBaseUrl;
    config.publicBaseUrl = 'http://localhost:5173';
    assert.equal(supports({ format: 'reel', media: [{ kind: 'video', url: `https://old.example.com/api/public/media/${file}` }] }, { platform: 'facebook' }).ok, false, 'our own media follows the current address');
    config.publicBaseUrl = saved;
  });

  test('only our own names are served; a name is a label, never a path', async () => {
    assert.equal(await mediaFile('../secrets/key.json'), null);
    assert.equal(await mediaFile('.0123456789abcdef0123456789abcdef.part'), null);
    assert.equal(await mediaFile('0123456789abcdef0123456789abcdef.png'), null, 'well-formed but not there');
    assert.equal(cleanFileName('..%2F..%2Fetc/passwd'), '.._.._etc_passwd');
    assert.equal(cleanFileName(''), null);
  });

  test('an upload attaches to the piece (and sends an approved one back), and the public link serves it', async () => {
    const site = { id: randomUUID(), domain: 'acme.in' };
    const media = [{ type: 'video', description: 'A beagle at the vet', aspectRatio: '9:16' }];
    const piece = await contentStore.items.insert({ siteId: site.id, platform: 'youtube', format: 'short', title: 'Vet visit', body: { media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'approved', approvalStatus: 'approved', version: 1 });

    const updated = await attachMedia(site, piece.id, 0, {}, { type: 'user', id: 'u1', username: 'dev2' }, () => storeUpload(Readable.from([mp4()]), { declaredType: 'video/mp4', name: 'vet.mp4' }));
    assert.equal(updated.media[0].kind, 'video');
    assert.equal(updated.media[0].description, 'A beagle at the vet', 'the brief is kept');
    assert.equal(updated.status, 'pending_approval', 'a new video is approved again');
    // A refused upload leaves the piece as it was, and an unknown position is refused before anything is stored
    await assert.rejects(attachMedia(site, piece.id, 3, {}, null, () => assert.fail('not stored')), /No such media item/);

    // A post that described no media (sent from Tools) takes one at the end of the list
    const bare = await contentStore.items.insert({ siteId: site.id, platform: 'facebook', format: 'post', title: 'Tip', body: { media: [] }, text: 'x', media: [], hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const added = await attachMedia(site, bare.id, 0, {}, null, () => storeUpload(Readable.from([png(1080, 1080)]), { declaredType: 'image/png', name: 'card.png' }));
    assert.deepEqual([added.media.length, added.media[0].type, added.media[0].kind, added.body.media.length], [1, 'image', 'image', 1]);
    await assert.rejects(attachMedia(site, bare.id, 2, {}, null, () => assert.fail('not stored')), /No such media item/, 'only one past the end');

    const server = createApp().listen(0);
    try {
      const base = `http://127.0.0.1:${server.address().port}/api/public/media/`;
      const file = updated.media[0].url.split('/').pop();
      const res = await fetch(base + file);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'video/mp4');
      assert.equal((await res.arrayBuffer()).byteLength, mp4().length);
      const ranged = await fetch(base + file, { headers: { Range: 'bytes=0-11' } });
      assert.equal(ranged.status, 206, 'Instagram and n8n can read it in parts');
      assert.equal((await fetch(base + 'nope.mp4')).status, 404);
    } finally {
      server.close();
    }
  });
});
