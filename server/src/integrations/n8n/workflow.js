import { randomUUID } from 'node:crypto';
import { N8N_PLATFORMS, SECRET_HEADER } from './shape.js';

/**
 * The starter workflow a site downloads and imports into n8n (Workflows → Import from file), or that
 * RankScope creates through n8n's API (`setup.js`).
 *
 * The plumbing: a Webhook node checking the secret header, an answer to the app's ping, a "Your account
 * IDs" node (API versions and fallback ids), and a Switch on `platform`. Every post names its account
 * (`body.account.targetId`, registered in RankScope).
 *
 *   Facebook   one "Meta access token" credential reaches every Page: the branch asks Meta for the Page's
 *              own token, then posts text (/feed), one photo (/photos), several photos (each uploaded
 *              unpublished, then one /feed post with them attached) or a video (graph-video /videos). A Reel
 *              goes through the Reels upload (/video_reels start → Facebook fetches the file by link → finish),
 *              a Story as photo frames (/photos unpublished, then /photo_stories each) or a video (/video_stories).
 *   Instagram  one image or a Reel → /media; a carousel → one /media item per image, then a CAROUSEL
 *              container; then wait → /media_publish → the permalink. A Story: one STORIES container per frame
 *              (or the video), all created before any is published, then published in order.
 *   LinkedIn   one "LinkedIn OAuth2" credential posts as the person or any page they administer: the
 *              account id is the author (`urn:li:organization:…` or `urn:li:person:…`). Text and links, one
 *              image or several (each registered → downloaded → uploaded, then one post naming them all), or
 *              a video (registered with its size → downloaded → cut into the parts LinkedIn asks for →
 *              each part uploaded → finalized → posted), or a carousel as a PDF document (RankScope makes the PDF
 *              from the slides; registered → downloaded → uploaded → posted as `media` with a title).
 *   X          one "X OAuth2" credential per account: text posts.
 *   YouTube    one "YouTube OAuth2" credential per channel: YouTube's resumable upload as plain requests
 *              (start with the details → download the video → upload it). Not n8n's YouTube node: n8n 2.x
 *              refuses to publish a workflow whose YouTube node has no sign-in, and it can only get one after.
 *              A long video's custom thumbnail is set after the upload (/thumbnails/set); a refusal is a warning.
 *   Google Business Profile: one "Google Business Profile OAuth2" credential; each post names its location
 *              (`accounts/…/locations/…`): text, a photo and a button (/localPosts).
 *
 * A metrics run (`event: 'metrics'`, RankScope's daily task) takes its own branch: it reads followers and
 * each recent post's numbers from Facebook, Instagram and YouTube and answers them at once.
 *
 * What a branch cannot post it refuses with the reason (an X post with images, an X thread), so nothing goes
 * out half-done: a post with several images (or Story frames) goes out only if every one uploaded. Each step
 * that can fail answers RankScope with the platform's reason.
 * No secret or token is ever in the file: n8n holds them as credentials.
 *
 * Pure apart from fresh node ids.
 */

/** The Graph API version the Explorer offered on 2026-10-05. Editable in "Your account IDs". */
export const GRAPH_VERSION = 'v26.0';
/** LinkedIn's monthly API version (YYYYMM); versions are retired after about a year. Editable. */
export const LINKEDIN_VERSION = '202608';

const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ id: randomUUID(), name, type, typeVersion, position, parameters, ...extra });

// `.first()`, not `.item`: after a split and an aggregate, `.item` can match several items and fail
const POST = "$('RankScope sends a post').first().json.body";
const IDS = "$('Your account IDs').first().json";
const GRAPH = `'https://graph.facebook.com/' + ${IDS}.graphVersion`;
const PAGE_ID = `(${POST}.account?.targetId || ${IDS}.facebookPageId)`;
const IG_ID = `(${POST}.account?.targetId || ${IDS}.instagramAccountId)`;
const PAGE_TOKEN = "$('Get the Page token').first().json.access_token";

/** LinkedIn's "little text" format: these characters must be escaped or the post is cut or refused. */
const LINKEDIN_ESCAPE = String.raw`.replace(/[\\|{}@\[\]()<>#*_~]/g, (c) => '\\' + c)`;

const to = (name, index = 0) => ({ node: name, type: 'main', index });

/**
 * An HTTP Request node. `auth`: 'meta' (the "Meta access token" Query Auth credential), 'page' (the Page
 * token fetched for this post), or `{ predefined: '<n8n credential type>' }` (LinkedIn, X). A refusal
 * leaves through the second output so RankScope hears the reason.
 */
function httpNode(name, position, { method = 'POST', url, jsonBody = null, binaryBody = false, auth = 'meta', headers = null, fullResponse = false, file = false, continueOnFail = false, credentials = {} }) {
  const authParams =
    auth === 'page' || auth?.queryToken
      ? { authentication: 'none', sendQuery: true, queryParameters: { parameters: [{ name: 'access_token', value: `={{ ${auth?.queryToken ?? PAGE_TOKEN} }}` }] } }
      : auth === 'meta'
        ? { authentication: 'genericCredentialType', genericAuthType: 'httpQueryAuth' }
        : auth === 'secret'
          // This workflow's own Header Auth (the RankScope secret), for calls back into RankScope
          ? { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' }
          : auth?.predefined
          ? { authentication: 'predefinedCredentialType', nodeCredentialType: auth.predefined }
          : { authentication: 'none' };
  const options = {};
  if (fullResponse) options.response = { response: { fullResponse: true } };
  if (file) options.response = { response: { responseFormat: 'file', outputPropertyName: 'data' } };
  const credential = auth === 'meta' ? credentials.meta : auth === 'secret' ? credentials.secret : auth?.predefined ? credentials[auth.predefined] : null;
  const credentialKey = auth === 'meta' ? 'httpQueryAuth' : auth === 'secret' ? 'httpHeaderAuth' : auth?.predefined;
  return node(
    name,
    'n8n-nodes-base.httpRequest',
    4.2,
    position,
    {
      method,
      url: `={{ ${url} }}`,
      ...authParams,
      ...(headers ? { sendHeaders: true, headerParameters: { parameters: Object.entries(headers).map(([key, value]) => ({ name: key, value })) } } : {}),
      ...(jsonBody ? { sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${jsonBody}) }}` } : {}),
      // The file a previous node downloaded (its binary property `data`), sent as the request body
      ...(binaryBody ? { sendBody: true, contentType: 'binaryData', inputDataFieldName: 'data' } : {}),
      options,
    },
    {
      // A metrics read carries on with its error as data (continueRegularOutput), so one failure never
      // drops the rest; a publishing step answers RankScope through its error output instead
      onError: continueOnFail ? 'continueRegularOutput' : 'continueErrorOutput',
      ...(credential ? { credentials: { [credentialKey]: credential } } : {}),
    },
  );
}

const answer = (name, position, body) =>
  node(name, 'n8n-nodes-base.respondToWebhook', 1.1, position, { respondWith: 'json', responseBody: `={{ ${body} }}`, options: {} });

const refusal = (platform, hint = '') =>
  `{ "ok": false, "error": "${platform}: " + ($json.error?.message ?? $json.error?.detail ?? $json.message ?? $json.error ?? 'refused the post')${hint ? ` + " ${hint}"` : ''} }`;

/** An IF node on one boolean expression. */
const ifNode = (name, position, expression) =>
  node(name, 'n8n-nodes-base.if', 2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
      conditions: [{ id: randomUUID(), leftValue: `={{ ${expression} }}`, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });

/** The post's images as items, one per image (at most `max`): a Set node holding the list, then a Split Out. */
function splitImages(prefix, position, max = 10) {
  const set = node(`${prefix}: the images`, 'n8n-nodes-base.set', 3.4, position, {
    assignments: { assignments: [{ id: randomUUID(), name: 'images', value: `={{ ${POST}.images.slice(0, ${max}) }}`, type: 'array' }] },
    options: {},
  });
  const split = node(`${prefix}: one by one`, 'n8n-nodes-base.splitOut', 1, [position[0] + 220, position[1]], { fieldToSplitOut: 'images', options: {} });
  return { set, split };
}

/** The ids of the items it receives, as one list (`ids`). */
const aggregateIds = (name, position) =>
  node(name, 'n8n-nodes-base.aggregate', 1, position, {
    fieldsToAggregate: { fieldToAggregate: [{ fieldToAggregate: 'id', renameField: true, outputFieldName: 'ids' }] },
    options: {},
  });

/**
 * After the aggregate: did every image upload? A failed one answers RankScope through the error output,
 * but the others still reach the aggregate, and posting them would put out half a post.
 */
const everyImage = (name, position, max = 10) => ifNode(name, position, `($json.ids ?? []).length === Math.min(${POST}.images.length, ${max})`);
const notEveryImage = (name, position, platform) => answer(name, position, `{ "ok": false, "error": "${platform}: not every image uploaded, so nothing was posted." }`);

/** Facebook's upload host: a Reel or a video Story is sent there by link (Facebook fetches the file itself). */
const RUPLOAD = "'https://rupload.facebook.com/video-upload/' + " + `${IDS}.graphVersion`;
/** The most frames a Story is posted with (a drawn Story has 3–5). */
const STORY_MAX_FRAMES = 10;
const IS_STORY = `${POST}.format === 'story'`;

/**
 * A video by link to a Page's Reels or Stories (`edge`: video_reels or video_stories): start (Facebook
 * answers a video id and an upload address), hand Facebook the file's link, then finish (publish).
 */
function facebookVideoChain(prefix, edge, position, finishBody) {
  const [x, y] = position;
  const start = httpNode(`${prefix}: start`, [x, y], { url: `${GRAPH} + '/' + ${PAGE_ID} + '/${edge}'`, jsonBody: "{ upload_phase: 'start' }", auth: 'page' });
  const extra = finishBody ? `, ${finishBody}` : '';
  const send = httpNode(`${prefix}: send the video`, [x + 220, y], {
    url: `${RUPLOAD} + '/' + $('${prefix}: start').first().json.video_id`,
    auth: 'none',
    headers: { Authorization: `={{ 'OAuth ' + ${PAGE_TOKEN} }}`, file_url: `={{ ${POST}.video }}` },
  });
  const finish = httpNode(`${prefix}: publish`, [x + 440, y], {
    url: `${GRAPH} + '/' + ${PAGE_ID} + '/${edge}'`,
    jsonBody: `{ upload_phase: 'finish', video_id: $('${prefix}: start').first().json.video_id${extra} }`,
    auth: 'page',
  });
  return { start, send, finish };
}

function facebookBranch(y, credentials) {
  const token = httpNode('Get the Page token', [960, y], { method: 'GET', url: `${GRAPH} + '/' + ${PAGE_ID} + '?fields=access_token'`, credentials });

  // A Story: one vertical video, or its frames (each photo uploaded unpublished first; posted only when all are)
  const isStory = ifNode('Facebook: a Story?', [1180, y], IS_STORY);
  const sy = y + 760;
  const storyVideo = ifNode('Facebook Story: a video?', [1420, sy], `Boolean(${POST}.video)`);
  const vStory = facebookVideoChain('Facebook video Story', 'video_stories', [1660, sy - 140], null);
  const { set: storySet, split: storySplit } = splitImages('Facebook Story', [1660, sy + 60], STORY_MAX_FRAMES);
  const storyPhoto = httpNode('Facebook Story: upload a frame', [2100, sy + 60], { url: `${GRAPH} + '/' + ${PAGE_ID} + '/photos'`, jsonBody: '{ url: $json.url, published: false }', auth: 'page' });
  const storyIds = aggregateIds('Facebook Story: the frame ids', [2320, sy + 60]);
  const storyAll = everyImage('Facebook Story: every frame uploaded?', [2540, sy + 60], STORY_MAX_FRAMES);
  const storyHalf = notEveryImage('Facebook Story: frames missing', [2780, sy + 200], 'Facebook');
  const storyList = node('Facebook Story: frames in order', 'n8n-nodes-base.splitOut', 1, [2780, sy + 60], { fieldToSplitOut: 'ids', options: {} });
  const storyPost = httpNode('Facebook Story: post a frame', [3000, sy + 60], { url: `${GRAPH} + '/' + ${PAGE_ID} + '/photo_stories'`, jsonBody: '{ photo_id: $json.ids }', auth: 'page' });
  const storyDone = node('Facebook Story: posted', 'n8n-nodes-base.aggregate', 1, [3220, sy + 60], {
    fieldsToAggregate: { fieldToAggregate: [{ fieldToAggregate: 'post_id', renameField: true, outputFieldName: 'posts' }] },
    options: {},
  });
  const storyOk = answer('Answer: Facebook Story', [3440, sy], `{ "ok": true, "externalId": ($json.posts ?? [])[0] ?? $json.post_id ?? $('Facebook video Story: start').first().json.video_id, "url": "https://www.facebook.com/" + ${PAGE_ID} }`);

  // A Reel: Facebook's Reels upload (a Reel posted to /videos is an ordinary video, not a Reel)
  const isReel = ifNode('Facebook: a Reel?', [1420, y], `${POST}.format === 'reel' && Boolean(${POST}.video)`);
  const reel = facebookVideoChain('Facebook Reel', 'video_reels', [1660, y + 420], `video_state: 'PUBLISHED', description: ${POST}.caption`);
  const reelOk = answer('Answer: Facebook Reel', [2340, y + 420], `{ "ok": true, "externalId": $('Facebook Reel: start').first().json.video_id, "url": "https://www.facebook.com/reel/" + $('Facebook Reel: start').first().json.video_id }`);

  const several = ifNode('Several photos?', [1660, y], `!${POST}.video && ${POST}.images.length > 1`);
  const post = httpNode('Post to Facebook', [1900, y + 160], {
    url: `(${POST}.video ? 'https://graph-video.facebook.com/' + ${IDS}.graphVersion : ${GRAPH}) + '/' + ${PAGE_ID} + (${POST}.video ? '/videos' : ${POST}.images.length ? '/photos' : '/feed')`,
    jsonBody: `${POST}.video ? { file_url: ${POST}.video, description: ${POST}.caption } : ${POST}.images.length ? { url: ${POST}.images[0].url, caption: ${POST}.caption } : { message: ${POST}.caption }`,
    auth: 'page',
  });
  const { set, split } = splitImages('Facebook', [1900, y - 120]);
  const upload = httpNode('Upload a photo (unpublished)', [2340, y - 120], { url: `${GRAPH} + '/' + ${PAGE_ID} + '/photos'`, jsonBody: '{ url: $json.url, published: false }', auth: 'page' });
  const gather = aggregateIds('Facebook: the photo ids', [2560, y - 120]);
  const allFb = everyImage('Facebook: every photo uploaded?', [2780, y - 120]);
  const album = httpNode('Post the photos', [3000, y - 120], {
    url: `${GRAPH} + '/' + ${PAGE_ID} + '/feed'`,
    jsonBody: `{ message: ${POST}.caption, attached_media: $json.ids.map((id) => ({ media_fbid: id })) }`,
    auth: 'page',
  });
  const halfFb = notEveryImage('Facebook: photos missing', [3240, y - 260], 'Facebook');
  const ok = answer('Answer: Facebook', [3240, y + 20], `{ "ok": true, "externalId": $json.post_id ?? $json.id, "url": "https://www.facebook.com/" + ($json.post_id ?? $json.id) }`);
  const no = answer('Facebook refused it', [3240, y + 200], refusal('Facebook'));
  return {
    nodes: [
      token, isStory, storyVideo, vStory.start, vStory.send, vStory.finish, storySet, storySplit, storyPhoto, storyIds, storyAll, storyHalf, storyList, storyPost, storyDone, storyOk,
      isReel, reel.start, reel.send, reel.finish, reelOk,
      several, post, set, split, upload, gather, allFb, album, halfFb, ok, no,
    ],
    first: token.name,
    connections: {
      [token.name]: { main: [[to(isStory.name)], [to(no.name)]] },
      [isStory.name]: { main: [[to(storyVideo.name)], [to(isReel.name)]] },
      [storyVideo.name]: { main: [[to(vStory.start.name)], [to(storySet.name)]] },
      [vStory.start.name]: { main: [[to(vStory.send.name)], [to(no.name)]] },
      [vStory.send.name]: { main: [[to(vStory.finish.name)], [to(no.name)]] },
      [vStory.finish.name]: { main: [[to(storyOk.name)], [to(no.name)]] },
      [storySet.name]: { main: [[to(storySplit.name)]] },
      [storySplit.name]: { main: [[to(storyPhoto.name)]] },
      [storyPhoto.name]: { main: [[to(storyIds.name)], [to(no.name)]] },
      [storyIds.name]: { main: [[to(storyAll.name)]] },
      [storyAll.name]: { main: [[to(storyList.name)], [to(storyHalf.name)]] },
      [storyList.name]: { main: [[to(storyPost.name)]] },
      [storyPost.name]: { main: [[to(storyDone.name)], [to(no.name)]] },
      [storyDone.name]: { main: [[to(storyOk.name)]] },
      [isReel.name]: { main: [[to(reel.start.name)], [to(several.name)]] },
      [reel.start.name]: { main: [[to(reel.send.name)], [to(no.name)]] },
      [reel.send.name]: { main: [[to(reel.finish.name)], [to(no.name)]] },
      [reel.finish.name]: { main: [[to(reelOk.name)], [to(no.name)]] },
      [several.name]: { main: [[to(set.name)], [to(post.name)]] },
      [post.name]: { main: [[to(ok.name)], [to(no.name)]] },
      [set.name]: { main: [[to(split.name)]] },
      [split.name]: { main: [[to(upload.name)]] },
      [upload.name]: { main: [[to(gather.name)], [to(no.name)]] },
      [gather.name]: { main: [[to(allFb.name)]] },
      [allFb.name]: { main: [[to(album.name)], [to(halfFb.name)]] },
      [album.name]: { main: [[to(ok.name)], [to(no.name)]] },
    },
  };
}

/**
 * An Instagram Story: each frame (or the one video) becomes a STORIES container; once every one exists
 * they are published in order, so a frame Instagram refuses never leaves half a Story up.
 */
function instagramStory(y, credentials, no) {
  const frames = node('Instagram Story: the frames', 'n8n-nodes-base.set', 3.4, [1200, y], {
    assignments: {
      assignments: [
        { id: randomUUID(), name: 'frames', value: `={{ ${POST}.video ? [{ video: ${POST}.video }] : ${POST}.images.slice(0, ${STORY_MAX_FRAMES}).map((image) => ({ url: image.url })) }}`, type: 'array' },
      ],
    },
    options: {},
  });
  const each = node('Instagram Story: one by one', 'n8n-nodes-base.splitOut', 1, [1420, y], { fieldToSplitOut: 'frames', options: {} });
  const create = httpNode('Instagram Story: create a frame', [1640, y], {
    url: `${GRAPH} + '/' + ${IG_ID} + '/media'`,
    jsonBody: "$json.video ? { media_type: 'STORIES', video_url: $json.video } : { media_type: 'STORIES', image_url: $json.url }",
    credentials,
  });
  const gather = aggregateIds('Instagram Story: the frame ids', [1860, y]);
  const all = ifNode('Instagram Story: every frame created?', [2080, y], `($json.ids ?? []).length === (${POST}.video ? 1 : Math.min(${POST}.images.length, ${STORY_MAX_FRAMES}))`);
  const half = answer('Instagram Story: frames missing', [2300, y + 140], '{ "ok": false, "error": "Instagram: not every Story frame was accepted, so nothing was posted." }');
  // Instagram fetches each frame itself; a video needs longer
  const wait = node('Let Instagram process the Story', 'n8n-nodes-base.wait', 1.1, [2300, y], { amount: `={{ ${POST}.video ? 60 : 10 }}`, unit: 'seconds' }, { webhookId: randomUUID() });
  const list = node('Instagram Story: frames in order', 'n8n-nodes-base.splitOut', 1, [2520, y], { fieldToSplitOut: 'ids', options: {} });
  const publish = httpNode('Instagram Story: publish a frame', [2740, y], { url: `${GRAPH} + '/' + ${IG_ID} + '/media_publish'`, jsonBody: '{ creation_id: $json.ids }', credentials });
  const done = aggregateIds('Instagram Story: published', [2960, y]);
  const ok = answer('Answer: Instagram Story', [3180, y], '{ "ok": true, "externalId": ($json.ids ?? [])[0] ?? null, "url": null }');
  return {
    nodes: [frames, each, create, gather, all, half, wait, list, publish, done, ok],
    first: frames.name,
    connections: {
      [frames.name]: { main: [[to(each.name)]] },
      [each.name]: { main: [[to(create.name)]] },
      [create.name]: { main: [[to(gather.name)], [to(no.name)]] },
      [gather.name]: { main: [[to(all.name)]] },
      [all.name]: { main: [[to(wait.name)], [to(half.name)]] },
      [wait.name]: { main: [[to(list.name)]] },
      [list.name]: { main: [[to(publish.name)]] },
      [publish.name]: { main: [[to(done.name)], [to(no.name)]] },
      [done.name]: { main: [[to(ok.name)]] },
    },
  };
}

function instagramBranch(y, credentials) {
  const isStory = ifNode('Instagram: a Story?', [960, y], IS_STORY);
  const carousel = ifNode('Carousel?', [1200, y], `!${POST}.video && ${POST}.images.length > 1`);
  const create = httpNode('Create Instagram post', [1200, y + 160], {
    url: `${GRAPH} + '/' + ${IG_ID} + '/media'`,
    jsonBody: `${POST}.video ? { media_type: 'REELS', video_url: ${POST}.video, caption: ${POST}.caption } : { image_url: ${POST}.images[0]?.url, caption: ${POST}.caption }`,
    credentials,
  });
  const { set, split } = splitImages('Instagram', [1200, y - 120]);
  const item = httpNode('Create a carousel item', [1640, y - 120], { url: `${GRAPH} + '/' + ${IG_ID} + '/media'`, jsonBody: '{ image_url: $json.url, is_carousel_item: true }', credentials });
  const gather = aggregateIds('Instagram: the item ids', [1860, y - 120]);
  const allIg = everyImage('Instagram: every item created?', [2080, y - 260]);
  const halfIg = notEveryImage('Instagram: items missing', [2320, y - 260], 'Instagram');
  const container = httpNode('Create the carousel', [2080, y - 120], {
    url: `${GRAPH} + '/' + ${IG_ID} + '/media'`,
    jsonBody: `{ media_type: 'CAROUSEL', children: $json.ids.join(','), caption: ${POST}.caption }`,
    credentials,
  });
  // Instagram fetches the media itself; a Reel or a carousel needs longer before it can be published
  const wait = node('Let Instagram process it', 'n8n-nodes-base.wait', 1.1, [2320, y + 20], { amount: `={{ ${POST}.video ? 60 : ${POST}.images.length > 1 ? 20 : 10 }}`, unit: 'seconds' }, { webhookId: randomUUID() });
  const publish = httpNode('Publish on Instagram', [2540, y + 20], { url: `${GRAPH} + '/' + ${IG_ID} + '/media_publish'`, jsonBody: '{ creation_id: $json.id }', credentials });
  const link = httpNode('Get the Instagram link', [2760, y + 20], { method: 'GET', url: `${GRAPH} + '/' + $json.id + '?fields=permalink'`, credentials });
  const ok = answer('Answer: Instagram', [2980, y - 20], `{ "ok": true, "externalId": $('Publish on Instagram').first().json.id, "url": $json.permalink }`);
  const no = answer('Instagram refused it', [2980, y + 160], refusal('Instagram'));
  const story = instagramStory(y + 420, credentials, no);
  return {
    nodes: [isStory, carousel, create, set, split, item, gather, allIg, halfIg, container, wait, publish, link, ok, no, ...story.nodes],
    first: isStory.name,
    connections: {
      [isStory.name]: { main: [[to(story.first)], [to(carousel.name)]] },
      ...story.connections,
      [carousel.name]: { main: [[to(set.name)], [to(create.name)]] },
      [create.name]: { main: [[to(wait.name)], [to(no.name)]] },
      [set.name]: { main: [[to(split.name)]] },
      [split.name]: { main: [[to(item.name)]] },
      [item.name]: { main: [[to(gather.name)], [to(no.name)]] },
      [gather.name]: { main: [[to(allIg.name)]] },
      [allIg.name]: { main: [[to(container.name)], [to(halfIg.name)]] },
      [container.name]: { main: [[to(wait.name)], [to(no.name)]] },
      [wait.name]: { main: [[to(publish.name)]] },
      [publish.name]: { main: [[to(link.name)], [to(no.name)]] },
      // A missing permalink is not a failure: the post is live, so answer with what there is
      [link.name]: { main: [[to(ok.name)], [to(ok.name)]] },
    },
  };
}

/** The post's author: the page (urn:li:organization:…) or person (urn:li:person:…) the account names. */
const LINKEDIN_AUTHOR = `(String(${POST}.account?.targetId ?? '').startsWith('urn:') ? ${POST}.account.targetId : 'urn:li:organization:' + ${POST}.account?.targetId)`;
const LINKEDIN_HEADERS = { 'LinkedIn-Version': `={{ ${IDS}.linkedinVersion }}`, 'X-Restli-Protocol-Version': '2.0.0' };
/** LinkedIn's limit for a multi-image post. */
const LINKEDIN_MAX_IMAGES = 20;

/**
 * Cuts the downloaded video into the parts LinkedIn asked for (its upload instructions give each part's
 * byte range, 4 MB each). Runs in n8n's Code node; String.raw keeps the code as written.
 */
export const LINKEDIN_VIDEO_PARTS_CODE = String.raw`const init = $('Register the video with LinkedIn').first().json.value;
const buffer = await this.helpers.getBinaryDataBuffer(0, 'data');
const parts = [];
for (const [index, part] of (init.uploadInstructions ?? []).entries()) {
  const slice = buffer.subarray(Number(part.firstByte), Number(part.lastByte) + 1);
  const name = 'part-' + index + '.mp4';
  const binary = this.helpers.prepareBinaryData
    ? await this.helpers.prepareBinaryData(slice, name, 'application/octet-stream')
    : { data: slice.toString('base64'), mimeType: 'application/octet-stream', fileName: name };
  parts.push({ json: { index, uploadUrl: part.uploadUrl, bytes: slice.length }, binary: { data: binary } });
}
if (!parts.length) throw new Error('LinkedIn gave no upload instructions for the video.');
return parts;`;

/** The parts' ETags, in order: LinkedIn finalizes the upload with them. Runs in n8n's Code node. */
export const LINKEDIN_VIDEO_ETAGS_CODE = String.raw`const etags = $input.all().map((item) => item.json.headers?.etag ?? item.json.headers?.ETag);
if (etags.some((etag) => !etag)) throw new Error('A part of the video did not upload.');
return [{ json: { etags } }];`;

/**
 * Text, or images: each is registered with LinkedIn (which answers an upload address and the image's
 * URN), downloaded, and uploaded there; then one post names them all, as `media` (one) or `multiImage`
 * (2–20). Video is refused for now (it needs LinkedIn's multi-part upload).
 */
function linkedinBranch(y, credentials) {
  const auth = { predefined: 'linkedInOAuth2Api' };
  const video = ifNode('LinkedIn: video attached?', [960, y], `Boolean(${POST}.video)`);
  // A video: registered with its size, downloaded, cut into LinkedIn's parts, each part uploaded, finalized
  const vy = y - 460;
  const vRegister = httpNode('Register the video with LinkedIn', [1180, vy], {
    url: "'https://api.linkedin.com/rest/videos?action=initializeUpload'",
    auth,
    headers: LINKEDIN_HEADERS,
    jsonBody: `{ initializeUploadRequest: { owner: ${LINKEDIN_AUTHOR}, fileSizeBytes: Number(${POST}.videoSize), uploadCaptions: false, uploadThumbnail: false } }`,
    credentials,
  });
  const vDownload = httpNode('Download the LinkedIn video', [1400, vy], { method: 'GET', url: `${POST}.video`, auth: 'none', file: true });
  const vParts = node('LinkedIn: the video parts', 'n8n-nodes-base.code', 2, [1620, vy], { jsCode: LINKEDIN_VIDEO_PARTS_CODE }, { onError: 'continueErrorOutput' });
  const vUpload = httpNode('Upload a video part to LinkedIn', [1840, vy], { method: 'PUT', url: '$json.uploadUrl', auth, binaryBody: true, fullResponse: true, credentials });
  const vEtags = node('LinkedIn: the uploaded parts', 'n8n-nodes-base.code', 2, [2060, vy], { jsCode: LINKEDIN_VIDEO_ETAGS_CODE }, { onError: 'continueErrorOutput' });
  const vFinalize = httpNode('Finish the LinkedIn video upload', [2280, vy], {
    url: "'https://api.linkedin.com/rest/videos?action=finalizeUpload'",
    auth,
    headers: LINKEDIN_HEADERS,
    jsonBody: `{ finalizeUploadRequest: { video: $('Register the video with LinkedIn').first().json.value.video, uploadToken: $('Register the video with LinkedIn').first().json.value.uploadToken ?? '', uploadedPartIds: $json.etags } }`,
    credentials,
  });
  const vWait = node('Let LinkedIn process the video', 'n8n-nodes-base.wait', 1.1, [2500, vy], { amount: 15, unit: 'seconds' }, { webhookId: randomUUID() });
  const vId = node('LinkedIn: the video id', 'n8n-nodes-base.set', 3.4, [2720, vy], {
    assignments: { assignments: [{ id: randomUUID(), name: 'ids', value: "={{ [$('Register the video with LinkedIn').first().json.value.video] }}", type: 'array' }] },
    options: {},
  });
  // A carousel as a document: LinkedIn shows a PDF's pages as a swipeable carousel
  const dy = y + 300;
  const isDocument = ifNode('LinkedIn: a document?', [1180, y], `Boolean(${POST}.document)`);
  const dRegister = httpNode('Register the document with LinkedIn', [1420, dy], {
    url: "'https://api.linkedin.com/rest/documents?action=initializeUpload'",
    auth,
    headers: LINKEDIN_HEADERS,
    jsonBody: `{ initializeUploadRequest: { owner: ${LINKEDIN_AUTHOR} } }`,
    credentials,
  });
  const dDownload = httpNode('Download the LinkedIn document', [1640, dy], { method: 'GET', url: `${POST}.document.url`, auth: 'none', file: true });
  const dUpload = httpNode('Upload the document to LinkedIn', [1860, dy], {
    method: 'PUT',
    url: "$('Register the document with LinkedIn').first().json.value.uploadUrl",
    auth,
    binaryBody: true,
    credentials,
  });
  const dWait = node('Let LinkedIn process the document', 'n8n-nodes-base.wait', 1.1, [2080, dy], { amount: 10, unit: 'seconds' }, { webhookId: randomUUID() });
  const images = ifNode('LinkedIn: images attached?', [1420, y], `${POST}.images.length > 0`);
  const { set, split } = splitImages('LinkedIn', [1420, y - 160], LINKEDIN_MAX_IMAGES);
  const register = httpNode('Register the image with LinkedIn', [1860, y - 160], {
    url: "'https://api.linkedin.com/rest/images?action=initializeUpload'",
    auth,
    headers: LINKEDIN_HEADERS,
    jsonBody: `{ initializeUploadRequest: { owner: ${LINKEDIN_AUTHOR} } }`,
    credentials,
  });
  const download = httpNode('Download the image', [2080, y - 160], { method: 'GET', url: "$('LinkedIn: one by one').item.json.url", auth: 'none', file: true });
  const upload = httpNode('Upload the image to LinkedIn', [2300, y - 160], {
    method: 'PUT',
    url: "$('Register the image with LinkedIn').item.json.value.uploadUrl",
    auth,
    binaryBody: true,
    credentials,
  });
  const imageId = node('LinkedIn: the image id', 'n8n-nodes-base.set', 3.4, [2520, y - 160], {
    assignments: { assignments: [{ id: randomUUID(), name: 'id', value: "={{ $('Register the image with LinkedIn').item.json.value.image }}", type: 'string' }] },
    options: {},
  });
  const gather = aggregateIds('LinkedIn: the image ids', [2740, y - 160]);
  const all = everyImage('LinkedIn: every image uploaded?', [2960, y - 160], LINKEDIN_MAX_IMAGES);
  const half = notEveryImage('LinkedIn: images missing', [3180, y - 300], 'LinkedIn');
  const wait = node('Let LinkedIn process the images', 'n8n-nodes-base.wait', 1.1, [3180, y - 140], { amount: 5, unit: 'seconds' }, { webhookId: randomUUID() });
  const post = httpNode('Post to LinkedIn', [3400, y], {
    url: "'https://api.linkedin.com/rest/posts'",
    auth,
    headers: LINKEDIN_HEADERS,
    // A document is `media` with a title; `$json.ids` is there only when images were uploaded: one is
    // `media`, several are `multiImage`
    jsonBody: `{ author: ${LINKEDIN_AUTHOR}, commentary: ${POST}.caption${LINKEDIN_ESCAPE}, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false, ...(${POST}.document ? { content: { media: { title: ${POST}.document.title, id: $('Register the document with LinkedIn').first().json.value.document } } } : ($json.ids ?? []).length === 1 ? { content: { media: { id: $json.ids[0] } } } : ($json.ids ?? []).length > 1 ? { content: { multiImage: { images: $json.ids.map((id) => ({ id })) } } } : {}) }`,
    fullResponse: true,
    credentials,
  });
  const ok = answer('Answer: LinkedIn', [3640, y], `{ "ok": true, "externalId": $json.headers['x-restli-id'], "url": "https://www.linkedin.com/feed/update/" + $json.headers['x-restli-id'] }`);
  const no = answer('LinkedIn refused it', [3640, y + 160], refusal('LinkedIn'));
  return {
    nodes: [video, vRegister, vDownload, vParts, vUpload, vEtags, vFinalize, vWait, vId, isDocument, dRegister, dDownload, dUpload, dWait, images, set, split, register, download, upload, imageId, gather, all, half, wait, post, ok, no],
    first: video.name,
    connections: {
      [video.name]: { main: [[to(vRegister.name)], [to(isDocument.name)]] },
      [isDocument.name]: { main: [[to(dRegister.name)], [to(images.name)]] },
      [dRegister.name]: { main: [[to(dDownload.name)], [to(no.name)]] },
      [dDownload.name]: { main: [[to(dUpload.name)], [to(no.name)]] },
      [dUpload.name]: { main: [[to(dWait.name)], [to(no.name)]] },
      [dWait.name]: { main: [[to(post.name)]] },
      [vRegister.name]: { main: [[to(vDownload.name)], [to(no.name)]] },
      [vDownload.name]: { main: [[to(vParts.name)], [to(no.name)]] },
      [vParts.name]: { main: [[to(vUpload.name)], [to(no.name)]] },
      [vUpload.name]: { main: [[to(vEtags.name)], [to(no.name)]] },
      [vEtags.name]: { main: [[to(vFinalize.name)], [to(no.name)]] },
      [vFinalize.name]: { main: [[to(vWait.name)], [to(no.name)]] },
      [vWait.name]: { main: [[to(vId.name)]] },
      [vId.name]: { main: [[to(post.name)]] },
      [images.name]: { main: [[to(set.name)], [to(post.name)]] },
      [set.name]: { main: [[to(split.name)]] },
      [split.name]: { main: [[to(register.name)]] },
      [register.name]: { main: [[to(download.name)], [to(no.name)]] },
      [download.name]: { main: [[to(upload.name)], [to(no.name)]] },
      [upload.name]: { main: [[to(imageId.name)], [to(no.name)]] },
      [imageId.name]: { main: [[to(gather.name)]] },
      [gather.name]: { main: [[to(all.name)]] },
      [all.name]: { main: [[to(wait.name)], [to(half.name)]] },
      [wait.name]: { main: [[to(post.name)]] },
      [post.name]: { main: [[to(ok.name)], [to(no.name)]] },
    },
  };
}

/** One X account's chain (its own credential): text only; a thread or images are refused, not half-posted. */
function xChain(suffix, x, y, credentials) {
  const check = ifNode(`X${suffix}: text only?`, [x, y], `${POST}.images.length === 0 && !${POST}.video && (${POST}.thread ?? []).length === 0`);
  const post = httpNode(`Post to X${suffix}`, [x + 240, y], { url: "'https://api.x.com/2/tweets'", auth: { predefined: 'twitterOAuth2Api' }, jsonBody: `{ text: ${POST}.caption }`, credentials });
  const ok = answer(`Answer: X${suffix}`, [x + 480, y - 40], `{ "ok": true, "externalId": $json.data.id, "url": "https://x.com/i/web/status/" + $json.data.id }`);
  const no = answer(`X refused it${suffix}`, [x + 480, y + 100], refusal('X'));
  const refuse = answer(`X: by hand${suffix}`, [x + 240, y + 160], `{ "ok": false, "error": "X: the starter workflow posts single text posts. Threads and posts with images go by hand." }`);
  return {
    nodes: [check, post, ok, no, refuse],
    first: check.name,
    connections: { [check.name]: { main: [[to(post.name)], [to(refuse.name)]] }, [post.name]: { main: [[to(ok.name)], [to(no.name)]] } },
  };
}

/**
 * One YouTube channel's chain (its own sign-in): start a resumable upload with the video's details
 * (YouTube answers an upload address), download the video, then send it there; the answer is the video.
 */
function youtubeChain(suffix, x, y, credentials) {
  const auth = { predefined: 'youTubeOAuth2Api' };
  const startName = `Start the YouTube upload${suffix}`;
  const begin = httpNode(startName, [x, y], {
    url: "'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'",
    auth,
    // Titles: at most 100 characters and no angle brackets; at most 15 tags
    jsonBody: `{ snippet: { title: String(${POST}.title || ${POST}.caption || 'Video').replace(/[<>]/g, '').slice(0, 100), description: String(${POST}.description || ${POST}.caption || '').replace(/[<>]/g, '').slice(0, 5000), tags: (${POST}.tags ?? []).slice(0, 15), categoryId: '22' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } }`,
    fullResponse: true,
    credentials,
  });
  const download = httpNode(`Download the video${suffix}`, [x + 240, y], { method: 'GET', url: `${POST}.video`, auth: 'none', file: true });
  const upload = httpNode(`Upload to YouTube${suffix}`, [x + 480, y], {
    method: 'PUT',
    url: `$(${JSON.stringify(startName)}).item.json.headers.location`,
    auth,
    binaryBody: true,
    credentials,
  });
  // The custom thumbnail (a long video's; YouTube allows it only on a phone-verified channel). The video is
  // up by now, so a refused thumbnail is a warning on a published post, not a failure
  const uploaded = `$(${JSON.stringify(`Upload to YouTube${suffix}`)}).first().json.id`;
  const hasThumbnail = ifNode(`YouTube: a thumbnail?${suffix}`, [x + 720, y - 40], `Boolean(${POST}.thumbnail)`);
  const getThumbnail = httpNode(`Download the thumbnail${suffix}`, [x + 960, y - 120], { method: 'GET', url: `${POST}.thumbnail`, auth: 'none', file: true });
  const setThumbnail = httpNode(`Set the YouTube thumbnail${suffix}`, [x + 1200, y - 120], {
    url: `'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + ${uploaded}`,
    auth,
    binaryBody: true,
    credentials,
  });
  const ok = answer(`Answer: YouTube${suffix}`, [x + 1440, y - 40], `{ "ok": true, "externalId": ${uploaded}, "url": "https://youtu.be/" + ${uploaded} }`);
  const okWithout = answer(
    `Answer: YouTube, no thumbnail${suffix}`,
    [x + 1440, y + 100],
    `{ "ok": true, "externalId": ${uploaded}, "url": "https://youtu.be/" + ${uploaded}, "warning": "YouTube did not take the thumbnail (custom thumbnails need a phone-verified channel): " + ($json.error?.message ?? $json.message ?? 'refused') }`,
  );
  const no = answer(`YouTube refused it${suffix}`, [x + 720, y + 160], refusal('YouTube'));
  return {
    nodes: [begin, download, upload, hasThumbnail, getThumbnail, setThumbnail, ok, okWithout, no],
    first: begin.name,
    connections: {
      [begin.name]: { main: [[to(download.name)], [to(no.name)]] },
      [download.name]: { main: [[to(upload.name)], [to(no.name)]] },
      [upload.name]: { main: [[to(hasThumbnail.name)], [to(no.name)]] },
      [hasThumbnail.name]: { main: [[to(getThumbnail.name)], [to(ok.name)]] },
      [getThumbnail.name]: { main: [[to(setThumbnail.name)], [to(okWithout.name)]] },
      [setThumbnail.name]: { main: [[to(ok.name)], [to(okWithout.name)]] },
    },
  };
}

/** A Switch on the post's account, routing to one chain per account. */
function perAccount(platform, accounts, y, makeChain) {
  const label = N8N_PLATFORMS[platform];
  const named = accounts.length ? accounts : [{ platform, name: label, targetId: null }];
  if (named.length === 1) return makeChain('', 960, y);
  const chains = named.map((account, index) => makeChain(` · ${account.name}`, 1200, y + index * 300));
  const route = node(`Which ${label} account?`, 'n8n-nodes-base.switch', 3, [960, y], {
    rules: {
      values: named.map((account) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
          conditions: [{ id: randomUUID(), leftValue: `={{ ${POST}.account?.targetId }}`, rightValue: account.targetId ?? '', operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: account.name,
      })),
    },
    options: {},
  });
  return {
    nodes: [route, ...chains.flatMap((chain) => chain.nodes)],
    first: route.name,
    connections: { [route.name]: { main: chains.map((chain) => [to(chain.first)]) }, ...Object.assign({}, ...chains.map((chain) => chain.connections)) },
  };
}

/** The post's location: `accounts/1/locations/2` as registered, or the short `1:2`. */
const GBP_LOCATION_PATH = `(String(${POST}.account?.targetId ?? '').startsWith('accounts/') ? ${POST}.account.targetId : 'accounts/' + String(${POST}.account?.targetId ?? '').replace(':', '/locations/'))`;

/**
 * Google Business Profile: one "Google Business Profile OAuth2" sign-in manages every location it can
 * see; each post names its location. A standard update: the text, one photo (Google fetches it by link)
 * and the button. Google's Business Profile APIs must be enabled for the Google Cloud project first.
 */
function googleBusinessBranch(y, credentials) {
  const post = httpNode('Post to Google Business Profile', [960, y], {
    url: `'https://mybusiness.googleapis.com/v4/' + ${GBP_LOCATION_PATH} + '/localPosts'`,
    auth: { predefined: 'googleBusinessProfileOAuth2Api' },
    jsonBody: `{ languageCode: 'en', topicType: 'STANDARD', summary: String(${POST}.caption).slice(0, 1500), ...(${POST}.button ? { callToAction: ${POST}.button === 'CALL' ? { actionType: 'CALL' } : { actionType: ${POST}.button, url: ${POST}.link } } : {}), ...(${POST}.images.length ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: ${POST}.images[0].url }] } : {}) }`,
    credentials,
  });
  const ok = answer('Answer: Google Business Profile', [1200, y - 40], '{ "ok": true, "externalId": $json.name, "url": $json.searchUrl ?? null }');
  const no = answer('Google Business Profile refused it', [1200, y + 100], refusal('Google Business Profile'));
  return { nodes: [post, ok, no], first: post.name, connections: { [post.name]: { main: [[to(ok.name)], [to(no.name)]] } } };
}

/** A platform without a ready-built branch: one answer per account. */
function placeholderBranch(platform, accounts, y) {
  const label = N8N_PLATFORMS[platform];
  return perAccount(platform, accounts, y, (suffix, x, top) => {
    const name = suffix ? suffix.slice(3) : label;
    const entry = answer(`Answer: ${label}${suffix}`, [x, top], `{ "ok": false, "error": "Add the ${label} node for ${name.replace(/"/g, "'")} before this answer in n8n" }`);
    return { nodes: [entry], first: entry.name, connections: {} };
  });
}

// ---------------------------------------------------------------------------------------------------
// The metrics run: RankScope's daily `socialmetrics` task sends { event: 'metrics', accounts, posts };
// this branch reads the numbers with the sign-ins the workflow already has and answers them at once.
// Every read may fail on its own (continueRegularOutput), so one deleted post never loses the rest.

/** Builds what to read, with each request's address. Runs in n8n's Code node. */
export const METRICS_PLAN_CODE = `const body = $('RankScope sends a post').first().json.body;
const ids = $('Your account IDs').first().json;
const graph = 'https://graph.facebook.com/' + ids.graphVersion;
const facebook = [];
const instagram = [];
for (const account of body.accounts ?? []) {
  // The profile is read with the numbers, so the Social Profile SEO tool can compare against what is live
  if (account.platform === 'facebook') facebook.push({ kind: 'account', id: account.targetId, page: account.targetId, url: graph + '/' + account.targetId + '?fields=followers_count,fan_count,name,username,about,description,website,phone,emails,category,single_line_address,link' });
  if (account.platform === 'instagram') instagram.push({ kind: 'account', id: account.targetId, url: graph + '/' + account.targetId + '?fields=followers_count,media_count,name,username,biography,website', extraUrl: graph + '/' + account.targetId + '?fields=id' });
}
for (const post of body.posts ?? []) {
  if (post.platform === 'facebook') {
    const page = post.account || String(post.externalId).split('_')[0];
    // A Reel answers its video id (no underscore): a video has reactions and comments but no shares field
    const video = !String(post.externalId).includes('_');
    // The latest comments come back too, for the Inbox (each is answered from RankScope, never automatically)
    facebook.push({ kind: 'post', id: post.externalId, contentId: post.contentId, page, video, url: graph + '/' + post.externalId + '?fields=reactions.summary(total_count).limit(0),comments.summary(total_count).limit(25){id,message,from,created_time}' + (video ? '' : ',shares') });
  }
  if (post.platform === 'instagram') {
    instagram.push({ kind: 'post', id: post.externalId, contentId: post.contentId, url: graph + '/' + post.externalId + '?fields=like_count,comments_count,comments.limit(25){id,text,username,timestamp}', extraUrl: graph + '/' + post.externalId + '/insights?metric=views,reach,shares,saved' });
  }
}
const channel = (body.accounts ?? []).find((account) => account.platform === 'youtube')?.targetId ?? null;
const videos = (body.posts ?? []).filter((post) => post.platform === 'youtube').slice(0, 50).map((post) => ({ id: post.externalId, contentId: post.contentId }));
return [{ json: { facebook, instagram, youtube: { channel, videos } } }];`;

/**
 * Turns what came back into RankScope's metrics shape. Runs in n8n's Code node. String.raw: the code holds
 * regular expressions whose backslashes must reach n8n as written.
 */
export const METRICS_ANSWER_CODE = String.raw`const all = (name) => { try { return $(name).all().map((item) => item.json); } catch (error) { return []; } };
const plan = $('Metrics: what to measure').first().json;
const accounts = [];
const posts = [];
const errors = [];
// n8n wraps a platform's refusal as '400 - "{\"error\":{\"message\":…}}"': keep the platform's own words
const reason = (data) => {
  const raw = String(data?.error?.message ?? data?.error?.description ?? data?.message ?? 'failed');
  if (/does not exist|cannot be loaded|not found/i.test(raw)) return 'not found (deleted?)';
  const inner = raw.match(/message\\?"\s*:\s*\\?"([^"\\]+)/);
  return (inner ? inner[1] : raw).slice(0, 160);
};
const fail = (label, data) => errors.push(label + ': ' + reason(data));
const number = (value) => (value == null || value === '' ? null : Number(value));
const comments = [];
const ownInstagram = new Set();

const facebook = all('Metrics: read Facebook');
if (facebook.length) plan.facebook.forEach((request, index) => {
  const data = facebook[index] ?? {};
  if (data.error) return fail('Facebook ' + request.kind + ' ' + request.id, data);
  if (request.kind === 'account') accounts.push({ platform: 'facebook', targetId: request.id, followers: number(data.followers_count ?? data.fan_count), profile: { name: data.name ?? null, username: data.username ?? null, bio: data.about ?? null, description: data.description ?? null, website: data.website ?? null, phone: data.phone ?? null, email: (data.emails ?? [])[0] ?? null, category: data.category ?? null, address: data.single_line_address ?? null, link: data.link ?? null } });
  else {
    posts.push({ platform: 'facebook', externalId: request.id, contentId: request.contentId, likes: number(data.reactions?.summary?.total_count), comments: number(data.comments?.summary?.total_count), shares: request.video ? null : number(data.shares?.count ?? 0) });
    for (const comment of data.comments?.data ?? []) {
      if (comment.from?.id && comment.from.id === request.page) continue;
      comments.push({ platform: 'facebook', id: comment.id, postId: request.id, contentId: request.contentId, account: request.page, author: comment.from?.name ?? null, text: comment.message ?? '', at: comment.created_time ?? null });
    }
  }
});

const instagram = all('Metrics: read Instagram');
const insights = all('Metrics: Instagram views');
if (instagram.length) plan.instagram.forEach((request, index) => {
  const data = instagram[index] ?? {};
  if (data.error) return fail('Instagram ' + request.kind + ' ' + request.id, data);
  if (request.kind === 'account') {
    if (data.username) ownInstagram.add(data.username);
    return accounts.push({ platform: 'instagram', targetId: request.id, followers: number(data.followers_count), profile: { name: data.name ?? null, username: data.username ?? null, bio: data.biography ?? null, website: data.website ?? null } });
  }
  for (const comment of data.comments?.data ?? []) {
    if (ownInstagram.has(comment.username)) continue;
    comments.push({ platform: 'instagram', id: comment.id, postId: request.id, contentId: request.contentId, author: comment.username ?? null, text: comment.text ?? '', at: comment.timestamp ?? null });
  }
  const figures = {};
  for (const metric of insights[index]?.data ?? []) figures[metric.name] = metric.values?.[0]?.value ?? metric.total_value?.value ?? null;
  posts.push({ platform: 'instagram', externalId: request.id, contentId: request.contentId, likes: number(data.like_count), comments: number(data.comments_count), views: number(figures.views ?? figures.reach), shares: number(figures.shares) });
});

const channel = all('Metrics: read YouTube channel')[0];
if (plan.youtube.channel) {
  if (!channel || channel.error) fail('YouTube channel', channel);
  else if (channel.items?.[0]) {
    const item = channel.items[0];
    accounts.push({ platform: 'youtube', targetId: item.id, followers: number(item.statistics?.subscriberCount), views: number(item.statistics?.viewCount), profile: { name: item.snippet?.title ?? null, username: item.snippet?.customUrl ?? null, bio: item.snippet?.description ?? null, keywords: item.brandingSettings?.channel?.keywords ?? null } });
  }
}
const videos = all('Metrics: read YouTube videos')[0];
if (plan.youtube.videos.length) {
  if (!videos || videos.error) fail('YouTube videos', videos);
  else {
    for (const video of videos.items ?? []) {
      const asked = plan.youtube.videos.find((entry) => entry.id === video.id);
      posts.push({ platform: 'youtube', externalId: video.id, contentId: asked?.contentId ?? null, views: number(video.statistics?.viewCount), likes: number(video.statistics?.likeCount), comments: number(video.statistics?.commentCount) });
    }
    // YouTube leaves out a video it cannot show rather than refusing it
    for (const asked of plan.youtube.videos) if (!(videos.items ?? []).some((video) => video.id === asked.id)) errors.push('YouTube video ' + asked.id + ': not found (deleted?)');
  }
}
const threads = all('Metrics: read YouTube comments')[0];
const ownChannel = channel?.items?.[0]?.id ?? null;
for (const thread of threads?.items ?? []) {
  const top = thread.snippet?.topLevelComment;
  const said = top?.snippet ?? {};
  if (said.authorChannelId?.value && said.authorChannelId.value === ownChannel) continue;
  const asked = plan.youtube.videos.find((entry) => entry.id === said.videoId);
  comments.push({ platform: 'youtube', id: top?.id, postId: said.videoId ?? null, contentId: asked?.contentId ?? null, author: said.authorDisplayName ?? null, text: said.textOriginal ?? said.textDisplay ?? '', at: said.publishedAt ?? null });
}
return [{ json: { ok: true, accounts, posts, comments, errors } }];`;

const codeNode = (name, position, jsCode) => node(name, 'n8n-nodes-base.code', 2, position, { jsCode });

/** A list from the plan, one item per entry: a Set node holding it, then a Split Out. */
function planList(prefix, key, position) {
  const set = node(`Metrics: ${prefix} list`, 'n8n-nodes-base.set', 3.4, position, {
    assignments: { assignments: [{ id: randomUUID(), name: 'requests', value: `={{ $('Metrics: what to measure').first().json.${key} }}`, type: 'array' }] },
    options: {},
  });
  const split = node(`Metrics: each ${prefix} item`, 'n8n-nodes-base.splitOut', 1, [position[0] + 220, position[1]], { fieldToSplitOut: 'requests', options: {} });
  return { set, split };
}

const collapse = (name, position) => node(name, 'n8n-nodes-base.aggregate', 1, position, { aggregate: 'aggregateAllItemData', destinationFieldName: 'results', options: {} });

function metricsBranch(credentials) {
  const y = -900;
  const plan = codeNode('Metrics: what to measure', [960, y], METRICS_PLAN_CODE);
  const PLAN = "$('Metrics: what to measure').first().json";

  const anyFacebook = ifNode('Metrics: any Facebook?', [1180, y], `${PLAN}.facebook.length > 0`);
  const fb = planList('Facebook', 'facebook', [1400, y - 160]);
  const pageToken = httpNode('Metrics: Page token', [1840, y - 160], { method: 'GET', url: `${GRAPH} + '/' + $json.page + '?fields=access_token'`, continueOnFail: true, credentials });
  const readFacebook = httpNode('Metrics: read Facebook', [2060, y - 160], { method: 'GET', url: "$('Metrics: each Facebook item').item.json.url", auth: { queryToken: '$json.access_token' }, continueOnFail: true });
  const facebookDone = collapse('Metrics: Facebook done', [2280, y - 160]);

  const anyInstagram = ifNode('Metrics: any Instagram?', [2500, y], `${PLAN}.instagram.length > 0`);
  const ig = planList('Instagram', 'instagram', [2720, y - 160]);
  const readInstagram = httpNode('Metrics: read Instagram', [3160, y - 160], { method: 'GET', url: '$json.url', continueOnFail: true, credentials });
  const igViews = httpNode('Metrics: Instagram views', [3380, y - 160], { method: 'GET', url: "$('Metrics: each Instagram item').item.json.extraUrl", continueOnFail: true, credentials });
  const instagramDone = collapse('Metrics: Instagram done', [3600, y - 160]);

  const anyYoutube = ifNode('Metrics: any YouTube?', [3820, y], `Boolean(${PLAN}.youtube.channel) || ${PLAN}.youtube.videos.length > 0`);
  const youtube = { predefined: 'youTubeOAuth2Api' };
  const readChannel = httpNode('Metrics: read YouTube channel', [4040, y - 160], {
    method: 'GET',
    url: `'https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet,brandingSettings&' + (${PLAN}.youtube.channel ? 'id=' + ${PLAN}.youtube.channel : 'mine=true')`,
    auth: youtube,
    continueOnFail: true,
    credentials,
  });
  const readVideos = httpNode('Metrics: read YouTube videos', [4260, y - 160], {
    method: 'GET',
    url: `'https://www.googleapis.com/youtube/v3/videos?part=statistics&id=' + ${PLAN}.youtube.videos.map((video) => video.id).join(',')`,
    auth: youtube,
    continueOnFail: true,
    credentials,
  });

  const readComments = httpNode('Metrics: read YouTube comments', [4260, y + 60], {
    method: 'GET',
    url: `'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&maxResults=50&order=time&allThreadsRelatedToChannelId=' + ($('Metrics: read YouTube channel').first().json.items?.[0]?.id ?? '')`,
    auth: youtube,
    continueOnFail: true,
    credentials,
  });
  const result = codeNode('Metrics: the answer', [4480, y], METRICS_ANSWER_CODE);
  const reply = answer('Answer: metrics', [4700, y], '$json');
  return {
    nodes: [plan, anyFacebook, fb.set, fb.split, pageToken, readFacebook, facebookDone, anyInstagram, ig.set, ig.split, readInstagram, igViews, instagramDone, anyYoutube, readChannel, readVideos, readComments, result, reply],
    first: plan.name,
    connections: {
      [plan.name]: { main: [[to(anyFacebook.name)]] },
      [anyFacebook.name]: { main: [[to(fb.set.name)], [to(anyInstagram.name)]] },
      [fb.set.name]: { main: [[to(fb.split.name)]] },
      [fb.split.name]: { main: [[to(pageToken.name)]] },
      [pageToken.name]: { main: [[to(readFacebook.name)]] },
      [readFacebook.name]: { main: [[to(facebookDone.name)]] },
      [facebookDone.name]: { main: [[to(anyInstagram.name)]] },
      [anyInstagram.name]: { main: [[to(ig.set.name)], [to(anyYoutube.name)]] },
      [ig.set.name]: { main: [[to(ig.split.name)]] },
      [ig.split.name]: { main: [[to(readInstagram.name)]] },
      [readInstagram.name]: { main: [[to(igViews.name)]] },
      [igViews.name]: { main: [[to(instagramDone.name)]] },
      [instagramDone.name]: { main: [[to(anyYoutube.name)]] },
      [anyYoutube.name]: { main: [[to(readChannel.name)], [to(result.name)]] },
      [readChannel.name]: { main: [[to(readVideos.name)]] },
      [readVideos.name]: { main: [[to(readComments.name)]] },
      [readComments.name]: { main: [[to(result.name)]] },
      [result.name]: { main: [[to(reply.name)]] },
    },
  };
}

// ---------------------------------------------------------------------------------------------------
// A reply (the Inbox): RankScope sends { event: 'reply', platform, target, text, account } after a person
// approved the words. `target` is the comment to answer, or the post itself for a first comment
// (`kind: 'comment'`, e.g. a pinned comment). Nothing here decides what to say.

function replyBranch(credentials) {
  const y = -1500;
  const route = node('Reply: which platform?', 'n8n-nodes-base.switch', 3, [960, y], {
    rules: {
      values: ['facebook', 'instagram', 'youtube'].map((platform) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
          conditions: [{ id: randomUUID(), leftValue: `={{ ${POST}.platform }}`, rightValue: platform, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: N8N_PLATFORMS[platform],
      })),
    },
    options: { fallbackOutput: 'extra' },
  });
  const pageToken = httpNode('Reply: Page token', [1200, y - 200], { method: 'GET', url: `${GRAPH} + '/' + ${POST}.account + '?fields=access_token'`, credentials });
  const facebook = httpNode('Reply on Facebook', [1440, y - 200], {
    url: `${GRAPH} + '/' + ${POST}.target + '/comments'`,
    auth: { queryToken: "$('Reply: Page token').first().json.access_token" },
    jsonBody: `{ message: ${POST}.text }`,
  });
  const instagram = httpNode('Reply on Instagram', [1200, y], {
    url: `${GRAPH} + '/' + ${POST}.target + (${POST}.kind === 'comment' ? '/comments' : '/replies')`,
    jsonBody: `{ message: ${POST}.text }`,
    credentials,
  });
  const youtube = httpNode('Reply on YouTube', [1200, y + 200], {
    url: `${POST}.kind === 'comment' ? 'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet' : 'https://www.googleapis.com/youtube/v3/comments?part=snippet'`,
    auth: { predefined: 'youTubeOAuth2Api' },
    jsonBody: `${POST}.kind === 'comment' ? { snippet: { videoId: ${POST}.target, topLevelComment: { snippet: { textOriginal: ${POST}.text } } } } : { snippet: { parentId: ${POST}.target, textOriginal: ${POST}.text } }`,
    credentials,
  });
  const ok = answer('Answer: replied', [1700, y - 60], '{ "ok": true, "externalId": $json.id ?? null }');
  const no = answer('The platform refused the reply', [1700, y + 120], refusal('Reply'));
  const unknown = answer('Answer: no reply step', [1200, y + 380], `{ "ok": false, "error": "This workflow cannot reply on " + ${POST}.platform }`);
  return {
    nodes: [route, pageToken, facebook, instagram, youtube, ok, no, unknown],
    first: route.name,
    connections: {
      [route.name]: { main: [[to(pageToken.name)], [to(instagram.name)], [to(youtube.name)], [to(unknown.name)]] },
      [pageToken.name]: { main: [[to(facebook.name)], [to(no.name)]] },
      [facebook.name]: { main: [[to(ok.name)], [to(no.name)]] },
      [instagram.name]: { main: [[to(ok.name)], [to(no.name)]] },
      [youtube.name]: { main: [[to(ok.name)], [to(no.name)]] },
    },
  };
}

// The AI calling agent (`services/calling`). Four kinds of message, all `{ event: 'calling', type, … }`:
//   enquiry   the panel's backend posts a new enquiry here; it is forwarded to RankScope, which decides and dials
//   followup  a WhatsApp template (Meta's WhatsApp Cloud API) and a DLT SMS, each optional: after a missed call,
//             to an advisor (alerts, reminders) and to a customer who agreed to get details on WhatsApp
//   result    when a call ends: its result written to the enquiry in the panel as a remark
//   panel     asks the panel's backend to act (`action`): `notify` emails an advisor through its mailer,
//             `advisor-call` connects the advisor to a customer (Smartflo Click-to-Call: the advisor rings first).
//             Its address is the remark address's, with the action in place of "remark"
// Addresses that differ per business (the WhatsApp number's id, the SMS provider, the panel) live in the
// "Calling settings" node, edited in n8n: nothing typed in RankScope can aim this workflow at an address.

/** Placeholders in "Calling settings"; a step whose setting still starts with PASTE_ is skipped, with the reason. */
const CALLING_SETTINGS = [
  ['whatsappPhoneNumberId', 'PASTE_YOUR_WHATSAPP_PHONE_NUMBER_ID'],
  ['smsUrl', 'PASTE_YOUR_SMS_PROVIDER_URL'],
  ['smsSender', 'PASTE_YOUR_DLT_SENDER_ID'],
  ['panelRemarkUrl', 'PASTE_YOUR_PANEL_REMARK_URL'],
];
const CALLING = "$('Calling settings').first().json";
const isSet = (key) => `!String(${CALLING}.${key} ?? '').startsWith('PASTE_')`;

/** Reads what the follow-up steps did into one answer for RankScope: `{ ok, sent: { whatsapp, sms }, errors }`. */
const FOLLOWUP_RESULT_CODE = `const body = $('RankScope sends a post').first().json.body;
const settings = $('Calling settings').first().json;
const step = (name) => { try { return $(name).isExecuted ? $(name).first().json : null; } catch { return null; } };
const sent = {};
const errors = [];
const read = (channel, name, wanted, ready, missing) => {
  if (!wanted) return;
  if (!ready) { sent[channel] = false; errors.push(channel + ': ' + missing); return; }
  const answer = step(name);
  const error = answer?.error?.message ?? answer?.error?.error_user_msg ?? (typeof answer?.error === 'string' ? answer.error : null);
  sent[channel] = Boolean(answer) && !error;
  if (error) errors.push(channel + ': ' + error);
};
read('whatsapp', 'Calling: send the WhatsApp', body.whatsapp, !String(settings.whatsappPhoneNumberId ?? '').startsWith('PASTE_'), 'no WhatsApp phone number id in "Calling settings"');
read('sms', 'Calling: send the SMS', body.sms, !String(settings.smsUrl ?? '').startsWith('PASTE_'), 'no SMS provider address in "Calling settings"');
const ok = Object.values(sent).some(Boolean) || !Object.keys(sent).length;
return [{ json: { ok, sent, errors, error: ok ? null : errors.join('; ') } }];`;

function callingBranch(credentials, { appUrl, siteId }) {
  const y = -2300;
  const settings = node('Calling settings', 'n8n-nodes-base.set', 3.4, [960, y], {
    assignments: { assignments: CALLING_SETTINGS.map(([name, value]) => ({ id: randomUUID(), name, value, type: 'string' })) },
    options: {},
  });
  const route = node('Calling: what is it?', 'n8n-nodes-base.switch', 3, [1200, y], {
    rules: {
      values: ['enquiry', 'followup', 'result', 'panel'].map((type) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
          conditions: [{ id: randomUUID(), leftValue: `={{ ${POST}.type }}`, rightValue: type, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: type,
      })),
    },
    options: { fallbackOutput: 'extra' },
  });

  // A new enquiry: passed to RankScope as it came, with this workflow's own secret
  const forward = httpNode('Calling: pass the enquiry to RankScope', [1440, y - 260], {
    url: `'${appUrl}/api/hooks/calling/${siteId}/enquiry'`,
    auth: 'secret',
    jsonBody: `(({ version, event, type, ...enquiry }) => enquiry)(${POST})`,
    credentials,
  });
  const forwarded = answer('Answer: enquiry passed on', [1700, y - 320], '$json');
  const notForwarded = answer('RankScope refused the enquiry', [1700, y - 180], refusal('RankScope'));

  // After a missed call: the WhatsApp, then the SMS; each failure is kept, never stops the other
  const wantWhatsapp = ifNode('Calling: WhatsApp to send?', [1440, y], `Boolean(${POST}.whatsapp) && ${isSet('whatsappPhoneNumberId')}`);
  const whatsapp = httpNode('Calling: send the WhatsApp', [1680, y - 60], {
    url: `${GRAPH} + '/' + ${CALLING}.whatsappPhoneNumberId + '/messages'`,
    jsonBody: `{ messaging_product: 'whatsapp', to: '91' + ${POST}.phone, type: 'template', template: { name: ${POST}.whatsapp.template, language: { code: ${POST}.whatsapp.language || 'en' }, components: (${POST}.whatsapp.params ?? []).length ? [{ type: 'body', parameters: ${POST}.whatsapp.params.map((text) => ({ type: 'text', text: String(text) })) }] : [] } }`,
    continueOnFail: true,
    credentials,
  });
  const wantSms = ifNode('Calling: SMS to send?', [1920, y], `Boolean(${POST}.sms) && ${isSet('smsUrl')}`);
  const sms = httpNode('Calling: send the SMS', [2160, y - 60], {
    url: `${CALLING}.smsUrl`,
    auth: 'none',
    jsonBody: `{ to: '91' + ${POST}.phone, sender: ${CALLING}.smsSender, message: ${POST}.sms.text, template_id: ${POST}.sms.templateId }`,
    continueOnFail: true,
  });
  const followupResult = codeNode('Calling: what was sent', [2400, y], FOLLOWUP_RESULT_CODE);
  const followupAnswer = answer('Answer: follow-up', [2640, y], '$json');

  // When a call ends: its result on the enquiry in the panel ("table:id" → the row's own id and table).
  // The panel's backend checks this workflow's own secret, the one it sends new enquiries with.
  const wantRemark = ifNode('Calling: panel address set?', [1440, y + 260], isSet('panelRemarkUrl'));
  const remark = httpNode('Calling: add the remark in the panel', [1680, y + 200], {
    url: `${CALLING}.panelRemarkUrl`,
    auth: 'secret',
    jsonBody: `{ source_id: String(${POST}.call?.enquiryRef ?? '').split(':').pop() || null, source_table: String(${POST}.call?.enquiryRef ?? '').includes(':') ? String(${POST}.call.enquiryRef).split(':')[0] : null, remark: ${POST}.remark, ai_call: ${POST}.aiCall ?? null }`,
    credentials,
  });
  const remarked = answer('Answer: remark added', [1940, y + 160], '{ "ok": true }');
  const notRemarked = answer('The panel refused the remark', [1940, y + 300], refusal('Panel'));
  const noRemark = answer('Answer: no panel address', [1680, y + 380], '{ "ok": false, "error": "No panel remark address in the Calling settings node of the n8n workflow." }');
  // The panel's backend acting for an advisor (email, connected call, WhatsApp through its provider). Its address comes from the remark's:
  // ".../api/calling/remark" → ".../api/calling/<action>", checked with the same secret
  const wantPanel = ifNode('Calling: panel address set? (advisor)', [1440, y + 520], `${isSet('panelRemarkUrl')} && ['notify', 'advisor-call', 'whatsapp'].includes(${POST}.action)`);
  const panel = httpNode('Calling: ask the panel', [1680, y + 460], {
    url: `String(${CALLING}.panelRemarkUrl).split('/calling/remark')[0] + '/calling/' + ${POST}.action`,
    auth: 'secret',
    jsonBody: `(({ version, event, type, action, site, ...rest }) => rest)(${POST})`,
    credentials,
  });
  const panelDone = answer('Answer: the panel did it', [1940, y + 420], '$json');
  const panelRefused = answer('The panel refused it', [1940, y + 560], refusal('Panel'));
  const noPanel = answer('Answer: no panel address (advisor)', [1680, y + 640], '{ "ok": false, "error": "No panel remark address in the Calling settings node of the n8n workflow (the advisor email and call use the same address)." }');
  const unknown = answer('Answer: unknown calling message', [1440, y + 780], `{ "ok": false, "error": "This workflow has no calling step for " + ${POST}.type + ". Set up n8n again (Marketing → Publishing) to add it." }`);

  return {
    nodes: [settings, route, forward, forwarded, notForwarded, wantWhatsapp, whatsapp, wantSms, sms, followupResult, followupAnswer, wantRemark, remark, remarked, notRemarked, noRemark, wantPanel, panel, panelDone, panelRefused, noPanel, unknown],
    first: settings.name,
    connections: {
      [settings.name]: { main: [[to(route.name)]] },
      [route.name]: { main: [[to(forward.name)], [to(wantWhatsapp.name)], [to(wantRemark.name)], [to(wantPanel.name)], [to(unknown.name)]] },
      [wantPanel.name]: { main: [[to(panel.name)], [to(noPanel.name)]] },
      [panel.name]: { main: [[to(panelDone.name)], [to(panelRefused.name)]] },
      [forward.name]: { main: [[to(forwarded.name)], [to(notForwarded.name)]] },
      [wantWhatsapp.name]: { main: [[to(whatsapp.name)], [to(wantSms.name)]] },
      [whatsapp.name]: { main: [[to(wantSms.name)]] },
      [wantSms.name]: { main: [[to(sms.name)], [to(followupResult.name)]] },
      [sms.name]: { main: [[to(followupResult.name)]] },
      [followupResult.name]: { main: [[to(followupAnswer.name)]] },
      [wantRemark.name]: { main: [[to(remark.name)], [to(noRemark.name)]] },
      [remark.name]: { main: [[to(remarked.name)], [to(notRemarked.name)]] },
    },
  };
}

/** Rows of the "Your account IDs" node: fallbacks and versions, all editable, none secret. */
function idRows(list) {
  return [
    ['facebookPageId', list.find((account) => account.platform === 'facebook')?.targetId ?? 'PASTE_YOUR_FACEBOOK_PAGE_ID'],
    ['instagramAccountId', list.find((account) => account.platform === 'instagram')?.targetId ?? 'PASTE_YOUR_INSTAGRAM_ACCOUNT_ID'],
    ['graphVersion', GRAPH_VERSION],
    ['linkedinVersion', LINKEDIN_VERSION],
  ].map(([name, value]) => ({ id: randomUUID(), name, value, type: 'string' }));
}

/**
 * @param {object} options `{ siteName, siteId, webhookPath, accounts?, platforms?, appUrl, credentials? }` —
 *   `accounts` (several per platform) or the older `platforms` (one each); `credentials` maps a credential
 *   kind (`secret`, `meta`, an n8n type) to `{ id, name }` when RankScope creates the workflow itself
 */
export function starterWorkflow({ siteName = 'this site', siteId, webhookPath = '/webhook/rankscope-publish', accounts = null, platforms = Object.keys(N8N_PLATFORMS), appUrl, credentials = {} }) {
  const path = webhookPath.replace(/^\/webhook(-test)?\//, '');
  const hooks = `${appUrl}/api/hooks/n8n/${siteId}`;
  const list = (accounts?.length ? accounts : platforms.map((platform) => ({ platform, name: N8N_PLATFORMS[platform], targetId: null }))).filter((account) => N8N_PLATFORMS[account.platform]);
  const chosen = [...new Set(list.map((account) => account.platform))];
  const has = (platform) => chosen.includes(platform);
  const meta = has('facebook') || has('instagram');
  const accountsOn = (platform) => list.filter((account) => account.platform === platform);

  const webhook = node('RankScope sends a post', 'n8n-nodes-base.webhook', 2, [0, 200], { httpMethod: 'POST', path, authentication: 'headerAuth', responseMode: 'responseNode', options: {} }, {
    webhookId: randomUUID(),
    ...(credentials.secret ? { credentials: { httpHeaderAuth: credentials.secret } } : {}),
  });
  const ids = node('Your account IDs', 'n8n-nodes-base.set', 3.4, [240, 200], { assignments: { assignments: idRows(list) }, includeOtherFields: true, options: {} });
  const isPing = node('Is it a ping?', 'n8n-nodes-base.if', 2, [480, 200], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
      conditions: [{ id: randomUUID(), leftValue: `={{ ${POST}.event }}`, rightValue: 'ping', operator: { type: 'string', operation: 'equals' } }],
      combinator: 'and',
    },
    options: {},
  });
  const pong = answer('Answer the ping', [720, 40], '{ "ok": true }');
  const isMetrics = ifNode('Is it a metrics run?', [720, -300], `${POST}.event === 'metrics'`);
  const metrics = metricsBranch(credentials);
  const isReply = ifNode('Is it a reply?', [720, -1500], `${POST}.event === 'reply'`);
  const replies = replyBranch(credentials);
  const isCalling = ifNode('Is it AI calling?', [720, -2300], `${POST}.event === 'calling'`);
  const calling = callingBranch(credentials, { appUrl, siteId });
  const route = node('Which platform?', 'n8n-nodes-base.switch', 3, [720, 320], {
    rules: {
      values: chosen.map((platform) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
          conditions: [{ id: randomUUID(), leftValue: `={{ ${POST}.platform }}`, rightValue: platform, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: N8N_PLATFORMS[platform],
      })),
    },
    options: {},
  });

  let y = 160;
  const branches = chosen.map((platform) => {
    const top = y;
    const mine = accountsOn(platform);
    const perAccountRows = Math.max(1, mine.length);
    y += { facebook: 1200, instagram: 760, linkedin: 1400 }[platform] ?? (perAccountRows > 1 ? perAccountRows * 300 + 120 : 380);
    if (platform === 'facebook') return facebookBranch(top, credentials);
    if (platform === 'instagram') return instagramBranch(top, credentials);
    if (platform === 'linkedin') return linkedinBranch(top, credentials);
    if (platform === 'x') return perAccount('x', mine, top, (suffix, x, at) => xChain(suffix, x, at, credentials));
    if (platform === 'youtube') return perAccount('youtube', mine, top, (suffix, x, at) => youtubeChain(suffix, x, at, credentials));
    if (platform === 'google_business') return googleBusinessBranch(top, credentials);
    return placeholderBranch(platform, mine, top);
  });

  const steps = [
    `**Credentials → New → Header Auth**: name \`${SECRET_HEADER}\`, value = the secret from RankScope. Select it on "RankScope sends a post".`,
    ...(meta
      ? ['**Meta** (Facebook, Instagram): a **Query Auth** credential "Meta access token", name `access_token`, value = a **system user token** (or your long-lived user token while testing). Select it on every Graph node that asks (Generic Auth Type → Query Auth). Not a Page token: the workflow fetches each Page\'s own.']
      : []),
    ...(has('linkedin') ? ['**LinkedIn**: a "LinkedIn OAuth2 API" credential from your LinkedIn app (redirect URL: the one n8n shows), selected on every LinkedIn node (image and video steps too). Posting as yourself needs `w_member_social` (Share on LinkedIn); posting as a page needs a second LinkedIn app with only the Community Management API: sign in with a **LinkedIn Community Management OAuth2 API** credential and switch the Credential Type of the three LinkedIn nodes to it (it posts as you and as your pages; a rebuild keeps it). Select it on every LinkedIn node (image, video and document steps, and "Post to LinkedIn"); a rebuild carries it onto new ones. An account\'s ID in RankScope is `urn:li:organization:<id>` for a page or `urn:li:person:<id>` for a profile.'] : []),
    ...(has('x') ? ['**X**: an "X OAuth2 API" credential per account (scopes `tweet.write`, `users.read`, `offline.access`). Select each on its "Post to X" node.'] : []),
    ...(has('youtube') ? ['**YouTube**: a "YouTube OAuth2 API" credential per channel (signed in to that channel). Select it on its "Start the YouTube upload", "Upload to YouTube" and "Set the YouTube thumbnail" nodes (custom thumbnails need the channel to be phone-verified).'] : []),
    ...(has('google_business') ? ['**Google Business Profile**: in Google Cloud, enable the "My Business Business Information" and "Google My Business" APIs (Google approves Business Profile API access per project first). Then a "Google Business Profile OAuth2 API" credential, signed in with a manager of the profile, selected on "Post to Google Business Profile". An account\'s ID in RankScope is `accounts/<account id>/locations/<location id>`.'] : []),
    '**Results** (the "Metrics:" nodes, top): Facebook and Instagram read with the Meta credential; select the YouTube credential on "Metrics: read YouTube channel", "Metrics: read YouTube videos" and "Metrics: read YouTube comments". RankScope asks for numbers (and new comments) once a day.',
    '**Replies** (the "Reply" nodes, top): Instagram and the Page token use the Meta credential (it needs `pages_manage_engagement` and `instagram_manage_comments`); select the YouTube credential on "Reply on YouTube". RankScope sends a reply only after a person approves it.',
    '**AI calling** (the "Calling" nodes, top): fill **Calling settings**. WhatsApp uses Meta\'s WhatsApp Cloud API with the Meta credential (it needs `whatsapp_business_messaging`) and the number\'s **Phone number ID**; the template is named in RankScope (Calling → Settings) and must be approved by Meta. SMS posts `{ to, sender, message, template_id }` to your provider\'s address: edit "Calling: send the SMS" to match your provider (add its key as a header). The panel remark posts `{ source_table, source_id, remark }` to your panel\'s remark address with the same secret header (`panelRemarkUrl`; select the Header Auth credential on "Calling: add the remark in the panel"). A setting left as PASTE_… is skipped and RankScope shows why. Your panel posts each new enquiry here as `{ "event": "calling", "type": "enquiry", name, mobile, insurance_type, message, source_table, source_id }` with the same secret header; select the Header Auth credential on "Calling: pass the enquiry to RankScope" too.',
    '**Save, then Publish** (top right). n8n runs only the *published* version. Then press **Connect** in RankScope.',
  ];
  const note = node('How to finish this workflow', 'n8n-nodes-base.stickyNote', 1, [-40, -560], {
    width: 900,
    height: 700,
    content: [
      `## RankScope publishing for ${siteName}`,
      '',
      'Accounts registered in RankScope (each post names its own; add more there):',
      ...list.map((account) => `- ${N8N_PLATFORMS[account.platform]}: **${account.name}**${account.targetId ? ` (\`${account.targetId}\`)` : ''}`),
      '',
      ...steps.map((step, index) => `${index + 1}. ${step}`),
      '',
      'Slow uploads: answer `{ "accepted": true }` at once, then POST the outcome to',
      `\`${hooks}/result\` with \`{ idempotencyKey, ok, externalId, url, error }\` and the same header.`,
      `Metrics go to \`${hooks}/metrics\`; leads to \`${hooks}/lead\`; comments to \`${hooks}/comment\`.`,
    ].join('\n'),
  });

  const connections = {
    [webhook.name]: { main: [[to(ids.name)]] },
    [ids.name]: { main: [[to(isPing.name)]] },
    [isPing.name]: { main: [[to(pong.name)], [to(isMetrics.name)]] },
    [isMetrics.name]: { main: [[to(metrics.first)], [to(isCalling.name)]] },
    [isCalling.name]: { main: [[to(calling.first)], [to(isReply.name)]] },
    ...calling.connections,
    ...metrics.connections,
    [isReply.name]: { main: [[to(replies.first)], [to(route.name)]] },
    ...replies.connections,
    [route.name]: { main: branches.map((branch) => [to(branch.first)]) },
    ...Object.assign({}, ...branches.map((branch) => branch.connections)),
  };

  return {
    name: `RankScope – publish (${siteName})`,
    nodes: [note, webhook, ids, isPing, pong, isMetrics, ...metrics.nodes, isCalling, ...calling.nodes, isReply, ...replies.nodes, route, ...branches.flatMap((branch) => branch.nodes)],
    connections,
    settings: { executionOrder: 'v1' },
    pinData: {},
  };
}
