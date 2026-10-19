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
  const who = String(reference ?? '').trim();
  if ((source === 'upload' || source === 'agent') && who) {
    return `${who} from our team mentioned you would like to know more${about}.`;
  }
  if (source === 'website-journey') {
    return product ? `I saw you started a ${product} quote on our website.` : 'I saw you started a quote on our website.';
  }
  if (source === 'website-request') return `You recently asked us to call you${about}.`;
  return `You recently sent us an enquiry${about}.`;
}
