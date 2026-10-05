import { randomUUID } from 'node:crypto';
import { N8N_PLATFORMS, SECRET_HEADER } from './shape.js';

/**
 * The starter workflow a site downloads and imports into n8n (Workflows → Import from file).
 *
 * The plumbing: a Webhook node checking the secret header, an answer to the app's ping, a "Your account
 * IDs" node (Graph API version and fallback ids), and a Switch on `platform`.
 *
 * **Facebook and Instagram come ready-built, for any number of Pages and accounts.** Every post names
 * its account (`body.account.targetId`: the Page id or Instagram account id registered in RankScope).
 * One "Meta access token" credential (a Business system-user token, or a long-lived user token while
 * testing) can reach every Page the business manages, so the Facebook branch first asks Meta for that
 * Page's own token and posts with it. Adding a Page is a line in RankScope; nothing changes here.
 *
 *   Facebook: page token → text /{page}/feed, one image /{page}/photos, a video graph-video /{page}/videos
 *   Instagram: one image or a Reel → /{ig}/media → wait → /{ig}/media_publish → the post's permalink
 *
 * Other platforms get a placeholder answer per account (behind a Switch on the account when there are
 * several), where that platform's node goes. Each step that can fail answers RankScope with the
 * platform's own reason. No secret or token is ever in the file: n8n holds them as credentials.
 *
 * Pure apart from fresh node ids.
 */

/** The Graph API version the Explorer offered on 2026-10-05. Editable in "Your account IDs". */
export const GRAPH_VERSION = 'v26.0';

const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ id: randomUUID(), name, type, typeVersion, position, parameters, ...extra });

const POST = "$('RankScope sends a post').item.json.body";
const IDS = "$('Your account IDs').item.json";
const GRAPH = `'https://graph.facebook.com/' + ${IDS}.graphVersion`;
const PAGE_ID = `(${POST}.account?.targetId || ${IDS}.facebookPageId)`;
const IG_ID = `(${POST}.account?.targetId || ${IDS}.instagramAccountId)`;

/**
 * An HTTP Request node to the Graph API. Signed with the "Meta access token" Query Auth credential, or,
 * with `pageToken`, with the Page token the previous step fetched. A refusal leaves through the second
 * output so RankScope hears the reason.
 */
function graphRequest(name, position, { method = 'POST', url, jsonBody = null, pageToken = false }) {
  return node(
    name,
    'n8n-nodes-base.httpRequest',
    4.2,
    position,
    {
      method,
      url: `={{ ${url} }}`,
      ...(pageToken
        ? { authentication: 'none', sendQuery: true, queryParameters: { parameters: [{ name: 'access_token', value: "={{ $('Get the Page token').item.json.access_token }}" }] } }
        : { authentication: 'genericCredentialType', genericAuthType: 'httpQueryAuth' }),
      ...(jsonBody ? { sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${jsonBody}) }}` } : {}),
      options: {},
    },
    { onError: 'continueErrorOutput' },
  );
}

const answer = (name, position, body) =>
  node(name, 'n8n-nodes-base.respondToWebhook', 1.1, position, { respondWith: 'json', responseBody: `={{ ${body} }}`, options: {} });

const refusal = (platform, hint = '') =>
  `{ "ok": false, "error": "${platform}: " + ($json.error?.message ?? $json.error ?? 'refused the post')${hint ? ` + " ${hint}"` : ''} }`;

function facebookBranch(y) {
  const token = graphRequest('Get the Page token', [960, y], { method: 'GET', url: `${GRAPH} + '/' + ${PAGE_ID} + '?fields=access_token'` });
  const post = graphRequest('Post to Facebook', [1200, y], {
    url: `(${POST}.video ? 'https://graph-video.facebook.com/' + ${IDS}.graphVersion : ${GRAPH}) + '/' + ${PAGE_ID} + (${POST}.video ? '/videos' : ${POST}.images.length ? '/photos' : '/feed')`,
    jsonBody: `${POST}.video ? { file_url: ${POST}.video, description: ${POST}.caption } : ${POST}.images.length ? { url: ${POST}.images[0].url, caption: ${POST}.caption } : { message: ${POST}.caption }`,
    pageToken: true,
  });
  const ok = answer('Answer: Facebook', [1440, y - 40], `{ "ok": true, "externalId": $json.post_id ?? $json.id, "url": "https://www.facebook.com/" + ($json.post_id ?? $json.id) }`);
  const no = answer('Facebook refused it', [1440, y + 100], refusal('Facebook'));
  const toNo = { node: no.name, type: 'main', index: 0 };
  return {
    nodes: [token, post, ok, no],
    first: token.name,
    connections: {
      [token.name]: { main: [[{ node: post.name, type: 'main', index: 0 }], [toNo]] },
      [post.name]: { main: [[{ node: ok.name, type: 'main', index: 0 }], [toNo]] },
    },
  };
}

function instagramBranch(y) {
  const hint = 'The starter workflow posts one image or a Reel; carousels and Stories go by hand.';
  const create = graphRequest('Create Instagram post', [960, y], {
    url: `${GRAPH} + '/' + ${IG_ID} + '/media'`,
    jsonBody: `${POST}.video ? { media_type: 'REELS', video_url: ${POST}.video, caption: ${POST}.caption } : { image_url: ${POST}.images[0]?.url, caption: ${POST}.caption }`,
  });
  // Instagram fetches the image or video itself; a Reel needs time to process before it can be published
  const wait = node('Let Instagram process it', 'n8n-nodes-base.wait', 1.1, [1200, y], { amount: `={{ ${POST}.video ? 60 : 10 }}`, unit: 'seconds' }, { webhookId: randomUUID() });
  const publish = graphRequest('Publish on Instagram', [1440, y], {
    url: `${GRAPH} + '/' + ${IG_ID} + '/media_publish'`,
    jsonBody: `{ creation_id: $('Create Instagram post').item.json.id }`,
  });
  const link = graphRequest('Get the Instagram link', [1680, y], { method: 'GET', url: `${GRAPH} + '/' + $json.id + '?fields=permalink'` });
  const ok = answer('Answer: Instagram', [1920, y - 40], `{ "ok": true, "externalId": $('Publish on Instagram').item.json.id, "url": $json.permalink }`);
  const no = answer('Instagram refused it', [1920, y + 120], refusal('Instagram', hint));
  const toNo = { node: no.name, type: 'main', index: 0 };
  return {
    nodes: [create, wait, publish, link, ok, no],
    first: create.name,
    connections: {
      [create.name]: { main: [[{ node: wait.name, type: 'main', index: 0 }], [toNo]] },
      [wait.name]: { main: [[{ node: publish.name, type: 'main', index: 0 }]] },
      [publish.name]: { main: [[{ node: link.name, type: 'main', index: 0 }], [toNo]] },
      // A missing permalink is not a failure: the post is live, so answer with what there is
      [link.name]: { main: [[{ node: ok.name, type: 'main', index: 0 }], [{ node: ok.name, type: 'main', index: 0 }]] },
    },
  };
}

/**
 * A platform without a ready-built branch: one answer per account, where that platform's node goes. With
 * several accounts (LinkedIn profiles, say) a Switch on the account's id routes to each.
 */
function placeholderBranch(platform, accounts, y) {
  const label = N8N_PLATFORMS[platform];
  const named = accounts.length ? accounts : [{ platform, name: label, targetId: null }];
  const answers = named.map((account, index) =>
    answer(named.length > 1 ? `Answer: ${label} · ${account.name}` : `Answer: ${label}`, [1200, y + index * 120], `{ "ok": false, "error": "Add the ${label} node for ${account.name.replace(/"/g, "'")} before this answer in n8n" }`),
  );
  if (named.length === 1) return { nodes: answers, first: answers[0].name, connections: {} };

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
    nodes: [route, ...answers],
    first: route.name,
    connections: { [route.name]: { main: answers.map((entry) => [{ node: entry.name, type: 'main', index: 0 }]) } },
  };
}

/**
 * @param {object} options `{ siteName, siteId, webhookPath, accounts?, platforms?, appUrl }` — `accounts`
 *   (several per platform) or the older `platforms` (one account each)
 */
export function starterWorkflow({ siteName = 'this site', siteId, webhookPath = '/webhook/rankscope-publish', accounts = null, platforms = Object.keys(N8N_PLATFORMS), appUrl }) {
  const path = webhookPath.replace(/^\/webhook(-test)?\//, '');
  const hooks = `${appUrl}/api/hooks/n8n/${siteId}`;
  const list = (accounts?.length ? accounts : platforms.map((platform) => ({ platform, name: N8N_PLATFORMS[platform], targetId: null }))).filter((account) => N8N_PLATFORMS[account.platform]);
  const chosen = [...new Set(list.map((account) => account.platform))];
  const meta = chosen.some((platform) => platform === 'facebook' || platform === 'instagram');
  const metaAccounts = list.filter((account) => account.platform === 'facebook' || account.platform === 'instagram');

  const webhook = node('RankScope sends a post', 'n8n-nodes-base.webhook', 2, [0, 200], {
    httpMethod: 'POST',
    path,
    authentication: 'headerAuth',
    responseMode: 'responseNode',
    options: {},
  }, { webhookId: randomUUID() });

  // Fallback ids for a post that names no account; they are not secret, so they live in the workflow
  const ids = node('Your account IDs', 'n8n-nodes-base.set', 3.4, [240, 200], {
    assignments: {
      assignments: [
        { id: randomUUID(), name: 'facebookPageId', value: list.find((account) => account.platform === 'facebook')?.targetId ?? 'PASTE_YOUR_FACEBOOK_PAGE_ID', type: 'string' },
        { id: randomUUID(), name: 'instagramAccountId', value: list.find((account) => account.platform === 'instagram')?.targetId ?? 'PASTE_YOUR_INSTAGRAM_ACCOUNT_ID', type: 'string' },
        { id: randomUUID(), name: 'graphVersion', value: GRAPH_VERSION, type: 'string' },
      ],
    },
    includeOtherFields: true,
    options: {},
  });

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
    const mine = list.filter((account) => account.platform === platform);
    y += platform === 'facebook' || platform === 'instagram' ? 320 : Math.max(1, mine.length) * 120 + 200;
    if (platform === 'facebook') return facebookBranch(top);
    if (platform === 'instagram') return instagramBranch(top);
    return placeholderBranch(platform, mine, top);
  });

  const accountLines = list.map((account) => `- ${N8N_PLATFORMS[account.platform]}: **${account.name}**${account.targetId ? ` (\`${account.targetId}\`)` : ''}`);
  const note = node('How to finish this workflow', 'n8n-nodes-base.stickyNote', 1, [-40, -460], {
    width: 860,
    height: 600,
    content: [
      `## RankScope publishing for ${siteName}`,
      '',
      'Accounts registered in RankScope (each post names its own):',
      ...accountLines,
      '',
      `1. **Credentials → New → Header Auth**: name \`${SECRET_HEADER}\`, value = the secret from RankScope. Select it on "RankScope sends a post".`,
      ...(meta
        ? [
            '2. On **Get the Page token**, **Create Instagram post**, **Publish on Instagram** and **Get the Instagram link**: Generic Auth Type → **Query Auth** → credential "Meta access token": name `access_token`, value = a **system user token** from Meta Business settings (never expires, covers every Page you assign), or your long-lived **user** token while testing. Not a Page token: the workflow fetches each Page\'s own.',
            `3. ${metaAccounts.length ? 'Your Pages and Instagram accounts come from RankScope; add more there, not here.' : 'Register your Pages and Instagram accounts (with their IDs) in RankScope → Channels.'}`,
          ]
        : []),
      `${meta ? '4' : '2'}. Other platforms: add that platform's node before each of its Answer nodes (one per account) and answer \`{ "ok": true, "externalId", "url" }\`.`,
      `${meta ? '5' : '3'}. **Save, then Publish** (top right). n8n runs only the *published* version: a saved change does nothing until it is published. Then press **Connect** in RankScope.`,
      '',
      'Slow uploads: answer `{ "accepted": true }` at once, then POST the outcome to:',
      `\`${hooks}/result\` with \`{ idempotencyKey, ok, externalId, url, error }\` and the same header.`,
      '',
      `Metrics go to \`${hooks}/metrics\`; leads to \`${hooks}/lead\`; comments to \`${hooks}/comment\`.`,
    ].join('\n'),
  });

  const connections = {
    [webhook.name]: { main: [[{ node: ids.name, type: 'main', index: 0 }]] },
    [ids.name]: { main: [[{ node: isPing.name, type: 'main', index: 0 }]] },
    [isPing.name]: { main: [[{ node: pong.name, type: 'main', index: 0 }], [{ node: route.name, type: 'main', index: 0 }]] },
    [route.name]: { main: branches.map((branch) => [{ node: branch.first, type: 'main', index: 0 }]) },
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
