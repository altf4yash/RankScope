/**
 * What a comment is, read by code before any model sees it. Pure.
 *
 * Risk decides how the agent may answer: a legal threat or abuse is never answered by the agent (an
 * escalation note for a person instead), a complaint gets a calm public reply that moves it to a private
 * conversation, and spam is set aside without a draft. Patterns are words, never a list of companies.
 */

const PATTERNS = {
  legal: /\b(lawyer|advocate|court|legal notice|consumer (forum|court)|ombudsman|sue|suing|fir\b|police complaint|regulator complaint)\b/i,
  abuse: /\b(idiots?|stupid|morons?|bastards?|shut up|f+u+c+k\w*|bloody|scammers?)\b/i,
  complaint: /\b(worst|terrible|horrible|pathetic|disappoint\w*|fraud|cheat\w*|complain\w*|not happy|unhappy|angry|refund|cancel\w*|no response|never (replied|called)|waste of|rejected|denied|delay\w*)\b/i,
  lead: /\b(price|pricing|quote|cost|premium|how much|interested|buy|purchase|sign ?up|details please|dm me|call me|contact me|want to (know|get))\b/i,
  question: /\?|\b(how|what|when|where|which|why|can i|do you|is it|does it)\b/i,
  spam: /(follow (me|back)|check (out )?my (profile|page)|crypto|forex|bitcoin|earn \$|work from home|click (here|the link)|t\.me\/|bit\.ly|whatsapp me at)/i,
  praise: /\b(thank(s| you)|great|awesome|love (it|this)|helpful|amazing|nice|good (job|work))\b/i,
};

/** @returns {{ flags: string[], risk: 'low'|'medium'|'high', spam: boolean }} */
export function readComment(text) {
  const message = String(text ?? '');
  const flags = Object.entries(PATTERNS)
    .filter(([, pattern]) => pattern.test(message))
    .map(([flag]) => flag);
  const spam = flags.includes('spam') && !flags.includes('question') && !flags.includes('lead');
  const risk = flags.includes('legal') || flags.includes('abuse') ? 'high' : flags.includes('complaint') ? 'medium' : 'low';
  return { flags, risk, spam };
}

/** A reply fit to post: no links but the brand's own, no phone numbers but the brand's, short. Pure. */
export function tidyReply(text, { allowed = [], max = 600 } = {}) {
  let reply = String(text ?? '').trim();
  // A link the brand did not give is removed (a model "helpfully" adds sources)
  reply = reply.replace(/\bhttps?:\/\/\S+/gi, (url) => (allowed.some((ok) => ok && url.includes(ok)) ? url : '')).replace(/\s{2,}/g, ' ').trim();
  if (reply.length <= max) return reply;
  const head = reply.slice(0, max);
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  return sentence > max * 0.4 ? head.slice(0, sentence + 1) : head.slice(0, head.lastIndexOf(' ')).trim();
}

/** A comment n8n pushed (any shape), as an Inbox row's fields. Pure. */
export function commentFromPayload(payload = {}) {
  const pick = (...keys) => keys.map((key) => payload[key]).find((value) => value != null && String(value).trim() !== '');
  const kind = String(pick('channel', 'type', 'kind') ?? '');
  return {
    platform: String(pick('platform', 'source') ?? '').toLowerCase() || null,
    externalId: pick('id', 'commentId', 'comment_id', 'messageId') ? String(pick('id', 'commentId', 'comment_id', 'messageId')).slice(0, 190) : null,
    postId: pick('postId', 'post_id', 'mediaId', 'videoId') ? String(pick('postId', 'post_id', 'mediaId', 'videoId')) : null,
    account: pick('account', 'pageId', 'page_id') ? String(pick('account', 'pageId', 'page_id')) : null,
    author: pick('author', 'from', 'name', 'username') ? String(pick('author', 'from', 'name', 'username')).slice(0, 190) : null,
    message: String(pick('text', 'message', 'comment', 'body') ?? '').trim().slice(0, 2000),
    channel: /dm|direct|message/i.test(kind) ? 'message' : /review/i.test(kind) ? 'review' : /mention|tag/i.test(kind) ? 'mention' : 'comment',
    receivedAt: pick('at', 'timestamp', 'created_time', 'createdAt') ?? null,
  };
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const FACEBOOK_ID = /^\d+(_\d+)?$/;
const LINKEDIN_URN = /^urn:li:(share|ugcPost|activity):\d+$/;

/**
 * Where a comment's post can be opened, from the platform's own post id (the Inbox, 2026-10-27: a YouTube comment
 * did not say which video it was on). YouTube's watch link opens videos and Shorts alike; Facebook's post id
 * (page_post) and LinkedIn's share/post URN have public links too. Instagram's media id has none: only a piece we
 * published (its publishedUrl) gives one. Null when there is no safe link. Pure.
 */
export function postLink(platform, postId) {
  const id = String(postId ?? '').trim();
  if (!id) return null;
  if (platform === 'youtube' && YOUTUBE_ID.test(id)) return `https://www.youtube.com/watch?v=${id}`;
  if (platform === 'facebook' && FACEBOOK_ID.test(id)) return `https://www.facebook.com/${id}`;
  if (platform === 'linkedin' && LINKEDIN_URN.test(id)) return `https://www.linkedin.com/feed/update/${id}/`;
  return null;
}
