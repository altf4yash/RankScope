/**
 * A publishing failure in words a person can act on. Pure.
 *
 * A failure is stored as the service said it (n8n passes on the platform's answer, often JSON inside a
 * string). The screen shows this explanation first and the raw message under "Details". Matching is on
 * the platform's error codes and stable phrases; anything not recognised returns null and is shown as it is.
 */

const PLATFORMS = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', twitter: 'X', google: 'Google Business Profile', gbp: 'Google Business Profile' };

const META_PERMISSIONS = 'pages_manage_posts, pages_read_engagement, pages_show_list, instagram_basic, instagram_content_publish (and read_insights, instagram_manage_insights for results)';
const NEW_META_TOKEN = `Make a new Meta token. Best: a System User token that never expires (Meta Business Suite → Business settings → Users → System users → Generate new token, expiry Never, with ${META_PERMISSIONS}, and the Pages and Instagram accounts assigned to it). While testing, a long-lived user token from Graph API Explorer also works.`;
const REPLACE_TOKEN = 'In RankScope: Marketing → Publishing → n8n → Meta access token → Replace, paste the new token, then press Rebuild in n8n.';
const RETRY = 'Press Retry on this line.';

/** The platform's own message, code and subcode, from a message that may hold escaped JSON. */
export function platformError(raw) {
  const text = String(raw ?? '');
  const field = (name) => text.match(new RegExp(`\\\\*"${name}\\\\*"\\s*:\\s*\\\\*"(.+?)\\\\*"\\s*[,}]`))?.[1] ?? null;
  const number = (name) => {
    const found = text.match(new RegExp(`\\\\*"${name}\\\\*"\\s*:\\s*(\\d+)`))?.[1];
    return found ? Number(found) : null;
  };
  return { message: field('message'), code: number('code'), subcode: number('error_subcode') };
}

/** Which platform a message is about: its "Facebook: …" prefix, else the destination's. */
function platformOf(raw, hint) {
  const named = String(raw ?? '').match(/^(?:n8n:\s*)?(Facebook|Instagram|LinkedIn|YouTube|X|Google Business(?: Profile)?)\s*:/i)?.[1];
  if (named) return PLATFORMS[named.toLowerCase().split(' ')[0]] ?? named;
  return PLATFORMS[String(hint ?? '').toLowerCase()] ?? null;
}

const result = (title, why, steps, extra = {}) => ({ title, why, steps, ...extra });

/**
 * @param {string} raw the failure as stored on the delivery
 * @param {{ platform?: string }} [hint] the destination's platform, when the message does not name it
 * @returns {{ title: string, why: string, steps: string[], link: 'publishing' | null, platformSays: string | null } | null}
 */
export function explainPublishError(raw, { platform = null } = {}) {
  const text = String(raw ?? '');
  if (!text.trim()) return null;
  const said = platformError(text);
  const message = said.message ?? text;
  const where = platformOf(text, platform);
  const isMeta = where === 'Facebook' || where === 'Instagram' || /graph\.facebook|OAuthException/i.test(text);
  const out = (title, why, steps, link = null) => result(title, why, steps, { link, platformSays: said.message });

  // Meta: the token stopped working
  if (isMeta && (said.code === 190 || /Error validating access token|session has been invalidated|access token has expired/i.test(message))) {
    const why =
      said.subcode === 460
        ? 'Facebook cancelled the token because the person who made it changed their Facebook password, or Facebook ended their sessions for security. Every token made from that login stopped at once.'
        : said.subcode === 463
          ? 'The token expired. Tokens made from a person\'s login last about 60 days at most.'
          : 'Facebook no longer accepts the token n8n posts with (expired, revoked, or the app lost access).';
    return out('The Meta access token stopped working', why, [NEW_META_TOKEN, REPLACE_TOKEN, RETRY], 'publishing');
  }

  // Meta: the ID gets no posting token: a personal profile, or a Page the token was not given
  if (isMeta && /nonexisting field \(access_token\)/i.test(message)) {
    return out(
      'This Facebook ID is not a Page the token can post to',
      'Facebook gives an app a posting token only for a Page it manages. This ID is a personal profile (Facebook lets no app post to a personal profile, since 2018), or a Page the token was not given.',
      [
        'A personal profile: remove it under Marketing → Publishing → Accounts, then Save accounts and Rebuild in n8n. To show the post on a profile, share the Page\'s post from it, or tick Post by hand when scheduling.',
        'A Page: check its ID (Graph API Explorer: GET /me/accounts lists the Pages the token can use, with their IDs), and make the token again with this Page ticked (or assigned to the System User).',
        'Then press Take off on this line, or Retry once the ID or token is fixed.',
      ],
      'publishing',
    );
  }

  // Meta: the account ID does not exist (or the token cannot see it). Before the permission check: this
  // message says "cannot be loaded due to missing permissions" too
  if (isMeta && said.code === 100 && /does not exist|Unsupported (post|get) request|cannot be loaded/i.test(message)) {
    return out(
      `${where ?? 'Facebook'} cannot find this account`,
      'The ID saved for this account is wrong, or the token was not given this Page or Instagram account.',
      [
        'Check the ID under Marketing → Publishing → Accounts (Graph API Explorer: GET /me/accounts?fields=id,name,instagram_business_account lists the right IDs).',
        'If the ID is right, make the token again with this account ticked, then Replace it and Rebuild in n8n.',
        RETRY,
      ],
      'publishing',
    );
  }

  // Meta: a permission is missing
  const permission = message.match(/\b(pages_[a-z_]+|instagram_[a-z_]+|publish_video|business_management|read_insights)\b/)?.[1] ?? null;
  if (isMeta && (said.code === 10 || (said.code >= 200 && said.code < 300) || /permission|not authorized/i.test(message))) {
    return out(
      permission ? `The Meta token is missing the ${permission} permission` : 'The Meta token is missing a permission',
      `Facebook refused because the token was made without a permission this post needs${permission ? ` (${permission})` : ''}, or without access to this Page.`,
      [`Make the token again with ${META_PERMISSIONS}, and this Page and its Instagram account given to it.`, REPLACE_TOKEN, RETRY],
      'publishing',
    );
  }

  // Too many requests
  if ([4, 17, 32, 613].includes(said.code) || /rate limit|too many (calls|requests)|request limit reached|\b429\b/i.test(text)) {
    return out(`${where ?? 'The platform'} asked us to slow down`, 'Too many requests were sent in a short time. Nothing is wrong with the post.', ['Wait about an hour.', RETRY]);
  }

  // Blocked as spam or by the platform's rules
  if (said.code === 368 || /temporarily blocked|blocked.*(spam|abusive)|against our community standards/i.test(message)) {
    return out(
      `${where ?? 'The platform'} blocked this post`,
      'The platform treated the post as possible spam or against its rules (often: many similar posts in a short time, or a link it distrusts).',
      [`Open the account on ${where ?? 'the platform'} and check its notifications or Page quality for the reason.`, 'Wait a few hours; if it repeats, change the wording or the link, approve it again, and publish.'],
    );
  }

  // An exact repeat
  if (said.code === 506 || /duplicate/i.test(message)) {
    return out(`${where ?? 'The platform'} refuses an exact repeat`, 'The same text was already posted on this account recently.', ['Change the wording a little (Edit, then approve again), or wait a day before posting it again.']);
  }

  // The platform could not fetch our picture or video
  if (/download failed|could not be (downloaded|fetched|retrieved)|failed to (download|fetch)|media.*(403|404)|\b(2207052|9004)\b/i.test(text)) {
    return out(
      `${where ?? 'The platform'} could not download the picture or video`,
      'The platform fetches each picture and video from its link on the internet. The link did not open for it (a computer-only address, a link that needs signing in, or a file that was removed).',
      ['Open the media link in a private browser window: it must open without signing in, on the public address.', 'If it does not, attach the media again on the server (not on a laptop), approve, and press Retry.'],
    );
  }

  // Instagram: picture shape
  if (/aspect ratio|\b(2207009|36003)\b/i.test(text)) {
    return out('Instagram does not accept this picture shape', 'Instagram takes pictures from 4:5 (tall) to 1.91:1 (wide), and Reels at 9:16.', ['Draw or attach the picture again at a shape Instagram takes, approve, and press Retry.']);
  }

  // Instagram: still processing
  if (/media.*not (ready|finished)|\b(2207027|9007)\b/i.test(text)) {
    return out('Instagram was still processing the video', 'Instagram had not finished preparing the upload when it was asked to post it.', ['Wait a few minutes.', RETRY]);
  }

  // YouTube: daily allowance
  if (/quotaExceeded|exceeded your quota/i.test(text)) {
    return out('YouTube\'s daily upload allowance is used up', 'The Google project behind the YouTube sign-in has used its daily API allowance (about 6 uploads a day by default).', ['Wait until it resets at midnight Pacific time (12:30 pm India time).', RETRY]);
  }

  // LinkedIn, YouTube, X, Google: the sign-in in n8n expired
  if (where && !isMeta && /\b401\b|invalid_grant|unauthori[sz]ed|invalid access token|token.*(expired|revoked)|REVOKED_ACCESS_TOKEN/i.test(text)) {
    return out(
      `The ${where} sign-in in n8n has expired`,
      `n8n posts to ${where} with a sign-in held in n8n, and ${where} no longer accepts it.`,
      [`Open n8n → Credentials → the ${where} credential → Reconnect (sign in again).`, RETRY],
    );
  }

  // n8n itself
  if (/n8n answered 404/i.test(text)) {
    return out('The n8n workflow is not listening', 'n8n only takes posts while the workflow is published (active), at the address RankScope has.', ['Open n8n and publish (activate) the workflow, or press Rebuild in n8n under Marketing → Publishing.', RETRY], 'publishing');
  }
  if (/n8n answered (401|403)/i.test(text)) {
    return out('n8n refused RankScope\'s secret', 'The secret in the workflow\'s Webhook node no longer matches the one RankScope sends.', ['Press Rebuild in n8n under Marketing → Publishing (it sets both sides again).', RETRY], 'publishing');
  }
  if (/n8n did not answer|N8N_URL is not set/i.test(text)) {
    return out('n8n could not be reached', 'RankScope could not open a connection to n8n, so the post was not sent.', ['Check that n8n is running and its address is right.', 'Then press Retry.']);
  }

  // Unsure whether it went out
  if (/did not report back|was interrupted|may still have reached|may have reached/i.test(text)) {
    return out(
      'Unsure whether it went out',
      'The post was sent, but no answer came back, so it may or may not be live. Retrying blindly could post it twice.',
      [`Open the account on ${where ?? 'the platform'} and look for the post.`, 'If it is there, press Posted… on this line and paste its link. If not, press Retry.'],
    );
  }

  return null;
}
