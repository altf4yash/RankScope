import { categoryLabel, ENQUIRY_SOURCES } from './rules.js';

/**
 * What the agent says after its name, built in code from where the enquiry came from, so the greeting
 * fits the person: one sentence, in English (the call starts in English and follows the customer's
 * language from there). Every site's own categories name the product; nothing here is about one business.
 *
 *   form              a form that posted to the site's backend
 *   website-request   "Call me back", "Get a quote" and other requests for a call
 *   website-journey   a quote journey left unfinished on the website
 *   upload / agent    a lead an advisor passed on (with `reference`, the advisor's name)
 */
export const SOURCES = ENQUIRY_SOURCES;

/** "health" → "health insurance" (an insurance site's "Health insurance" category), else the category as written. Pure. */
export function productPhrase(category, siteCategories = []) {
  const label = String(categoryLabel(category, siteCategories) ?? '').trim();
  if (!label) return '';
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** A lead source that is a place online, not a person: the website, an ad, a social network, the app. */
const ONLINE = /^(website|web ?site|web|online|internet|google|facebook|fb|instagram|insta|meta|linkedin|youtube|social( media)?|ads?|app|portal|landing page|whatsapp)\b/i;
const TITLES = /^(mr|mrs|ms|miss|dr|shri|smt|sri|prof)\.?\s+/i;

/** Is this lead source a place online ("Website", "Facebook ad") rather than a person? Pure. */
export const isOnlineSource = (reference) => ONLINE.test(String(reference ?? '').trim());

/**
 * The first name of the person a lead came from, as a colleague says it: "Pritesh L Mehetre" → "Pritesh",
 * "Dr. anita rao" → "Anita". Null for an online source, an empty one, or one with no letters. Pure.
 */
export function referenceName(reference) {
  const text = String(reference ?? '').trim().replace(/\s+/g, ' ');
  if (!text || isOnlineSource(text)) return null;
  const first = text.replace(TITLES, '').split(' ')[0].replace(/[^\p{L}'-]/gu, '');
  if (!first) return null;
  return first === first.toLowerCase() ? first.charAt(0).toUpperCase() + first.slice(1) : first;
}

/**
 * The intro sentence for one call. Pure. A call purpose (a partnership list) opens with its own line,
 * never with "you sent us an enquiry", which these people did not.
 */
export function introLine({ source, category, siteCategories = [], reference = null, purpose = null }) {
  if (purpose) {
    const opening = String(purpose.opening ?? '').trim();
    if (opening) return opening;
    const name = String(purpose.name ?? '').trim();
    return `I'm calling about ${name.charAt(0).toLowerCase()}${name.slice(1)}.`;
  }
  const product = productPhrase(category, siteCategories);
  const about = product ? ` about ${product}` : '';
  if (source === 'upload' || source === 'agent') {
    // An uploaded sheet's lead source: "Website" (or another online source) is a website enquiry, a person's
    // name is said by first name only, as a colleague would ("Pritesh L Mehetre" → "Pritesh")
    if (isOnlineSource(reference)) return `You recently sent us an enquiry on our website${about}.`;
    const who = referenceName(reference);
    if (who) return `${who} from our team mentioned you would like to know more${about}.`;
  }
  if (source === 'website-journey') {
    return product ? `I saw you started a ${product} quote on our website.` : 'I saw you started a quote on our website.';
  }
  if (source === 'website-request') return `You recently asked us to call you${about}.`;
  // Messaging's inbox: they wrote "call me" on WhatsApp
  if (source === 'whatsapp') return `You asked us on WhatsApp to give you a call${about}.`;
  return `You recently sent us an enquiry${about}.`;
}
