import { registrableDomain } from '../../gsc/metrics.js';
import { domainOf } from '../links/shape.js';

/**
 * Social profiles: what each platform's profile holds, its limits, where it is edited, and the checks
 * that score it. Pure. Code owns the limits and the score; the model only suggests the words.
 *
 * `readable`: n8n reads this profile live with the sign-in it already holds (Facebook Page, Instagram,
 * YouTube). The others are compared against what a person pastes, until their APIs are connected.
 */

export const PROFILE_PLATFORMS = {
  instagram: {
    label: 'Instagram',
    readable: true,
    editUrl: () => 'https://www.instagram.com/accounts/edit/',
    fields: [
      { key: 'name', label: 'Name', limit: 30, note: 'Instagram searches this field: the brand and one keyword.' },
      { key: 'bio', label: 'Bio', limit: 150 },
      { key: 'website', label: 'Link' },
    ],
  },
  facebook: {
    label: 'Facebook Page',
    readable: true,
    editUrl: (id) => (id ? `https://www.facebook.com/${id}/about` : 'https://www.facebook.com/pages/?category=your_pages'),
    fields: [
      { key: 'name', label: 'Page name', limit: 75, note: 'The real business name: Meta rejects a name stuffed with keywords.' },
      { key: 'bio', label: 'Bio', limit: 101 },
      { key: 'category', label: 'Category' },
      { key: 'website', label: 'Website' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
    ],
  },
  youtube: {
    label: 'YouTube channel',
    readable: true,
    editUrl: () => 'https://studio.youtube.com/',
    fields: [
      { key: 'name', label: 'Channel name', limit: 100 },
      { key: 'bio', label: 'Description', limit: 1000, note: 'The first two lines show in search: say what the channel is and who it is for.' },
      { key: 'keywords', label: 'Channel keywords', limit: 500, note: 'YouTube Studio → Settings → Channel → Keywords.' },
      { key: 'website', label: 'Link' },
    ],
  },
  linkedin: {
    label: 'LinkedIn Company Page',
    readable: false,
    editUrl: () => 'https://www.linkedin.com/company/admin/',
    fields: [
      { key: 'name', label: 'Page name', limit: 100 },
      { key: 'tagline', label: 'Tagline', limit: 120 },
      { key: 'bio', label: 'About', limit: 2000 },
      { key: 'keywords', label: 'Specialties', limit: 256, note: 'Comma separated, up to 20.' },
      { key: 'website', label: 'Website' },
    ],
  },
  x: {
    label: 'X profile',
    readable: false,
    editUrl: () => 'https://x.com/settings/profile',
    fields: [
      { key: 'name', label: 'Name', limit: 50 },
      { key: 'bio', label: 'Bio', limit: 160 },
      { key: 'location', label: 'Location', limit: 30 },
      { key: 'website', label: 'Website' },
    ],
  },
  google_business: {
    label: 'Google Business Profile',
    readable: false,
    editUrl: () => 'https://business.google.com/',
    fields: [
      { key: 'name', label: 'Business name', limit: 100, note: 'The real-world name only: keywords in the name can get the profile suspended.' },
      { key: 'category', label: 'Primary category' },
      { key: 'bio', label: 'Description', limit: 750, note: 'No links or phone numbers in the description.' },
      { key: 'website', label: 'Website' },
      { key: 'phone', label: 'Phone' },
    ],
  },
};

/** Fields the model never writes: they are facts, from the brand. */
export const FACT_FIELDS = new Set(['website', 'phone', 'email']);

const squash = (value) => String(value ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const words = (value) => String(value ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
const CTA = /\b(call|whatsapp|dm|message us|book|get a quote|quote|visit|link below|tap|compare|apply|sign up|enquire|contact|shop|subscribe|learn more)\b/i;
const STOP = new Set(['in', 'for', 'the', 'a', 'an', 'of', 'and', 'to', 'best', 'online']);

/**
 * What a profile does well, checked by code. `values` are the fields (current or suggested). Pure.
 * @returns {{ checks: { id, label, pass }[], score: number }}
 */
export function checkProfile(platform, values = {}, { keyword = '', brand = '', domain = '' } = {}) {
  const spec = PROFILE_PLATFORMS[platform];
  const bioLimit = spec?.fields.find((field) => field.key === 'bio')?.limit ?? null;
  const text = `${values.name ?? ''} ${values.tagline ?? ''} ${values.bio ?? ''} ${values.keywords ?? ''}`;
  const wanted = words(keyword).filter((word) => !STOP.has(word));
  const found = wanted.filter((word) => words(text).includes(word));
  const home = registrableDomain(domainOf(domain) ?? domain);
  const bio = String(values.bio ?? '');
  const checks = [
    { id: 'brand', label: 'Name carries the brand', pass: Boolean(brand) && squash(values.name).includes(squash(brand).slice(0, 12)) },
    { id: 'keyword', label: `Says "${keyword}"`, pass: wanted.length > 0 && found.length >= Math.ceil(wanted.length / 2) },
    { id: 'website', label: 'Links to your website', pass: Boolean(home) && registrableDomain(domainOf(values.website ?? '') ?? '') === home },
    { id: 'length', label: bioLimit ? `Uses the room (${bioLimit} characters)` : 'Has a description', pass: bio.length > 0 && (!bioLimit || (bio.length <= bioLimit && bio.length >= bioLimit * 0.4)) },
    { id: 'cta', label: 'Asks for one action', pass: CTA.test(bio) },
  ];
  if (spec?.fields.some((field) => field.key === 'phone' || field.key === 'email')) {
    checks.push({ id: 'contact', label: 'Shows a phone or email', pass: Boolean(values.phone || values.email) });
  }
  return { checks, score: Math.round((checks.filter((check) => check.pass).length / checks.length) * 100) };
}

/**
 * A suggestion made to fit its field, because the model does not count: a keyword list loses whole
 * keywords from the end, a name is cut back at its last whole word, a bio at its last full sentence
 * (else a word). Never an ellipsis in a profile. Pure.
 * @returns {{ value: string, trimmed: boolean }}
 */
export function fitField(key, value, limit) {
  const text = String(value ?? '').trim();
  if (!limit || text.length <= limit) return { value: text, trimmed: false };
  if (key === 'keywords') {
    const kept = [];
    for (const item of text.split(/\s*,\s*/).filter(Boolean)) {
      if ([...kept, item].join(', ').length > limit) break;
      kept.push(item);
    }
    return { value: kept.join(', '), trimmed: true };
  }
  const head = text.slice(0, limit);
  if (key === 'name' || key === 'tagline') {
    // The last whole word, then no dangling separator: "Acme | Pet insurance | India |" → "Acme | Pet insurance | India"
    const word = head.lastIndexOf(' ');
    return { value: head.slice(0, word > 0 ? word : limit).replace(/[\s|,:·-]+$/, ''), trimmed: true };
  }
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  // A shorter whole sentence beats a bio that stops mid-phrase ("…with help from a licensed")
  if (sentence > limit * 0.25) return { value: head.slice(0, sentence + 1), trimmed: true };
  const word = head.lastIndexOf(' ');
  return { value: head.slice(0, word > 0 ? word : limit).replace(/[\s,;:-]+$/, ''), trimmed: true };
}

/** The live profile's values by field key (a Facebook Page's "about" is its bio). Pure. */
export function liveValues(profile) {
  if (!profile) return null;
  return {
    name: profile.name ?? null,
    bio: profile.bio ?? profile.description ?? null,
    website: profile.website ?? null,
    phone: profile.phone ?? null,
    email: profile.email ?? null,
    category: profile.category ?? null,
    keywords: profile.keywords ?? null,
  };
}

/** The public address of a live profile, for structured data (sameAs). Pure. */
export function profileUrl(platform, profile) {
  if (!profile) return null;
  if (profile.link) return profile.link;
  if (platform === 'instagram' && profile.username) return `https://www.instagram.com/${profile.username}`;
  if (platform === 'facebook' && profile.username) return `https://www.facebook.com/${profile.username}`;
  if (platform === 'youtube' && profile.username) return `https://www.youtube.com/${profile.username.startsWith('@') ? profile.username : `@${profile.username}`}`;
  return null;
}
