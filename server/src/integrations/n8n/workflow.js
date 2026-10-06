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
 *              unpublished, then one /feed post with them attached) or a video (graph-video /videos).
 *   Instagram  one image or a Reel → /media; a carousel → one /media item per image, then a CAROUSEL
 *              container; then wait → /media_publish → the permalink.
 *   LinkedIn   one "LinkedIn OAuth2" credential posts as the person or any page they administer: the
 *              account id is the author (`urn:li:organization:…` or `urn:li:person:…`). Text and links, one
 *              image or several (each registered → downloaded → uploaded, then one post naming them all).
 *   X          one "X OAuth2" credential per account: text posts.
 *   YouTube    one "YouTube OAuth2" credential per channel: YouTube's resumable upload as plain requests
 *              (start with the details → download the video → upload it). Not n8n's YouTube node: n8n 2.x
 *              refuses to publish a workflow whose YouTube node has no sign-in, and it can only get one after.
 *   Google Business Profile: a placeholder answer per account, where that node goes.
 *
 * What a branch cannot post it refuses with the reason (a LinkedIn video, an X post with images, an X
 * thread), so nothing goes out half-done: a post with several images goes out only if every one uploaded. Each step that can fail answers RankScope with the platform's reason.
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
function httpNode(name, position, { method = 'POST', url, jsonBody = null, binaryBody = false, auth = 'meta', headers = null, fullResponse = false, file = false, credentials = {} }) {
  const authParams =
    auth === 'page'
      ? { authentication: 'none', sendQuery: true, queryParameters: { parameters: [{ name: 'access_token', value: `={{ ${PAGE_TOKEN} }}` }] } }
      : auth === 'meta'
        ? { authentication: 'genericCredentialType', genericAuthType: 'httpQueryAuth' }
        : auth?.predefined
          ? { authentication: 'predefinedCredentialType', nodeCredentialType: auth.predefined }
          : { authentication: 'none' };
  const options = {};
  if (fullResponse) options.response = { response: { fullResponse: true } };
  if (file) options.response = { response: { responseFormat: 'file', outputPropertyName: 'data' } };
  const credential = auth === 'meta' ? credentials.meta : auth?.predefined ? credentials[auth.predefined] : null;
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
      onError: 'continueErrorOutput',
      ...(credential ? { credentials: { [auth === 'meta' ? 'httpQueryAuth' : auth.predefined]: credential } } : {}),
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

function facebookBranch(y, credentials) {
  const token = httpNode('Get the Page token', [960, y], { method: 'GET', url: `${GRAPH} + '/' + ${PAGE_ID} + '?fields=access_token'`, credentials });
  const several = ifNode('Several photos?', [1180, y], `!${POST}.video && ${POST}.images.length > 1`);
  const post = httpNode('Post to Facebook', [1420, y + 160], {
    url: `(${POST}.video ? 'https://graph-video.facebook.com/' + ${IDS}.graphVersion : ${GRAPH}) + '/' + ${PAGE_ID} + (${POST}.video ? '/videos' : ${POST}.images.length ? '/photos' : '/feed')`,
    jsonBody: `${POST}.video ? { file_url: ${POST}.video, description: ${POST}.caption } : ${POST}.images.length ? { url: ${POST}.images[0].url, caption: ${POST}.caption } : { message: ${POST}.caption }`,
    auth: 'page',
  });
  const { set, split } = splitImages('Facebook', [1420, y - 120]);
  const upload = httpNode('Upload a photo (unpublished)', [1860, y - 120], { url: `${GRAPH} + '/' + ${PAGE_ID} + '/photos'`, jsonBody: '{ url: $json.url, published: false }', auth: 'page' });
  const gather = aggregateIds('Facebook: the photo ids', [2080, y - 120]);
  const allFb = everyImage('Facebook: every photo uploaded?', [2300, y - 120]);
  const album = httpNode('Post the photos', [2520, y - 120], {
    url: `${GRAPH} + '/' + ${PAGE_ID} + '/feed'`,
    jsonBody: `{ message: ${POST}.caption, attached_media: $json.ids.map((id) => ({ media_fbid: id })) }`,
    auth: 'page',
  });
  const halfFb = notEveryImage('Facebook: photos missing', [2760, y - 260], 'Facebook');
  const ok = answer('Answer: Facebook', [2760, y + 20], `{ "ok": true, "externalId": $json.post_id ?? $json.id, "url": "https://www.facebook.com/" + ($json.post_id ?? $json.id) }`);
  const no = answer('Facebook refused it', [2760, y + 200], refusal('Facebook'));
  return {
    nodes: [token, several, post, set, split, upload, gather, allFb, album, halfFb, ok, no],
    first: token.name,
    connections: {
      [token.name]: { main: [[to(several.name)], [to(no.name)]] },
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

function instagramBranch(y, credentials) {
  const hint = 'Stories go by hand.';
  const carousel = ifNode('Carousel?', [960, y], `!${POST}.video && ${POST}.images.length > 1`);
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
  const no = answer('Instagram refused it', [2980, y + 160], refusal('Instagram', hint));
  return {
    nodes: [carousel, create, set, split, item, gather, allIg, halfIg, container, wait, publish, link, ok, no],
    first: carousel.name,
    connections: {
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
 * Text, or images: each is registered with LinkedIn (which answers an upload address and the image's
 * URN), downloaded, and uploaded there; then one post names them all, as `media` (one) or `multiImage`
 * (2–20). Video is refused for now (it needs LinkedIn's multi-part upload).
 */
function linkedinBranch(y, credentials) {
  const auth = { predefined: 'linkedInOAuth2Api' };
  const video = ifNode('LinkedIn: video attached?', [960, y], `Boolean(${POST}.video)`);
  const refuse = answer('LinkedIn: video goes by hand', [1180, y - 300], `{ "ok": false, "error": "LinkedIn: the starter workflow posts text and images. Post this video by hand." }`);
  const images = ifNode('LinkedIn: images attached?', [1180, y], `${POST}.images.length > 0`);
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
    // `$json.ids` is there only when images were uploaded: one is `media`, several are `multiImage`
    jsonBody: `{ author: ${LINKEDIN_AUTHOR}, commentary: ${POST}.caption${LINKEDIN_ESCAPE}, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false, ...(($json.ids ?? []).length === 1 ? { content: { media: { id: $json.ids[0] } } } : ($json.ids ?? []).length > 1 ? { content: { multiImage: { images: $json.ids.map((id) => ({ id })) } } } : {}) }`,
    fullResponse: true,
    credentials,
  });
  const ok = answer('Answer: LinkedIn', [3640, y], `{ "ok": true, "externalId": $json.headers['x-restli-id'], "url": "https://www.linkedin.com/feed/update/" + $json.headers['x-restli-id'] }`);
  const no = answer('LinkedIn refused it', [3640, y + 160], refusal('LinkedIn'));
  return {
    nodes: [video, refuse, images, set, split, register, download, upload, imageId, gather, all, half, wait, post, ok, no],
    first: video.name,
    connections: {
      [video.name]: { main: [[to(refuse.name)], [to(images.name)]] },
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
  const ok = answer(`Answer: YouTube${suffix}`, [x + 720, y - 40], `{ "ok": true, "externalId": $json.id, "url": "https://youtu.be/" + $json.id }`);
  const no = answer(`YouTube refused it${suffix}`, [x + 720, y + 100], refusal('YouTube'));
  return {
    nodes: [begin, download, upload, ok, no],
    first: begin.name,
    connections: {
      [begin.name]: { main: [[to(download.name)], [to(no.name)]] },
      [download.name]: { main: [[to(upload.name)], [to(no.name)]] },
      [upload.name]: { main: [[to(ok.name)], [to(no.name)]] },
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

/** A platform without a ready-built branch (Google Business Profile): one answer per account. */
function placeholderBranch(platform, accounts, y) {
  const label = N8N_PLATFORMS[platform];
  return perAccount(platform, accounts, y, (suffix, x, top) => {
    const name = suffix ? suffix.slice(3) : label;
    const entry = answer(`Answer: ${label}${suffix}`, [x, top], `{ "ok": false, "error": "Add the ${label} node for ${name.replace(/"/g, "'")} before this answer in n8n" }`);
    return { nodes: [entry], first: entry.name, connections: {} };
  });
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
    y += { facebook: 520, instagram: 520, linkedin: 620 }[platform] ?? (perAccountRows > 1 ? perAccountRows * 300 + 120 : 380);
    if (platform === 'facebook') return facebookBranch(top, credentials);
    if (platform === 'instagram') return instagramBranch(top, credentials);
    if (platform === 'linkedin') return linkedinBranch(top, credentials);
    if (platform === 'x') return perAccount('x', mine, top, (suffix, x, at) => xChain(suffix, x, at, credentials));
    if (platform === 'youtube') return perAccount('youtube', mine, top, (suffix, x, at) => youtubeChain(suffix, x, at, credentials));
    return placeholderBranch(platform, mine, top);
  });

  const steps = [
    `**Credentials → New → Header Auth**: name \`${SECRET_HEADER}\`, value = the secret from RankScope. Select it on "RankScope sends a post".`,
    ...(meta
      ? ['**Meta** (Facebook, Instagram): a **Query Auth** credential "Meta access token", name `access_token`, value = a **system user token** (or your long-lived user token while testing). Select it on every Graph node that asks (Generic Auth Type → Query Auth). Not a Page token: the workflow fetches each Page\'s own.']
      : []),
    ...(has('linkedin') ? ['**LinkedIn**: a "LinkedIn OAuth2 API" credential from your LinkedIn app (redirect URL: the one n8n shows). Posting as yourself needs `w_member_social` (Share on LinkedIn); posting as a page needs a second LinkedIn app with only the Community Management API: sign in with a **LinkedIn Community Management OAuth2 API** credential and switch the Credential Type of the three LinkedIn nodes to it (it posts as you and as your pages; a rebuild keeps it). Select it on "Register the image with LinkedIn", "Upload the image to LinkedIn" and "Post to LinkedIn". An account\'s ID in RankScope is `urn:li:organization:<id>` for a page or `urn:li:person:<id>` for a profile.'] : []),
    ...(has('x') ? ['**X**: an "X OAuth2 API" credential per account (scopes `tweet.write`, `users.read`, `offline.access`). Select each on its "Post to X" node.'] : []),
    ...(has('youtube') ? ['**YouTube**: a "YouTube OAuth2 API" credential per channel (signed in to that channel). Select it on its "Start the YouTube upload" and "Upload to YouTube" nodes.'] : []),
    ...(has('google_business') ? ['**Google Business Profile**: add its node before each of its Answer nodes, answering `{ "ok": true, "externalId", "url" }`.'] : []),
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
    [isPing.name]: { main: [[to(pong.name)], [to(route.name)]] },
    [route.name]: { main: branches.map((branch) => [to(branch.first)]) },
    ...Object.assign({}, ...branches.map((branch) => branch.connections)),
  };

  return {
    name: `RankScope – publish (${siteName})`,
    nodes: [note, webhook, ids, isPing, pong, route, ...branches.flatMap((branch) => branch.nodes)],
    connections,
    settings: { executionOrder: 'v1' },
    pinData: {},
  };
}
