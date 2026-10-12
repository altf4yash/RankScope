/**
 * Journalist-request and expert-source platforms: reporters post questions, businesses answer, and a quote
 * that runs links back. Code-owned like the directory catalog; every `url` was opened live when added
 * (a 403 is bot protection on a real site).
 */
export const PLATFORMS = [
  {
    id: 'qwoted',
    name: 'Qwoted',
    domain: 'qwoted.com',
    url: 'https://www.qwoted.com/',
    regions: ['*'],
    cost: 'Freemium',
    why: 'Reporters post source requests by topic; a free account answers a few a month.',
  },
  {
    id: 'featured',
    name: 'Featured.com',
    domain: 'featured.com',
    url: 'https://featured.com/',
    regions: ['*'],
    cost: 'Freemium',
    why: 'Answer expert questions; published answers appear in partner publications with a link.',
  },
  {
    id: 'haro',
    name: 'HARO (Help a Reporter)',
    domain: 'helpareporter.com',
    url: 'https://www.helpareporter.com/',
    regions: ['*'],
    cost: 'Free',
    why: 'Daily journalist queries by email; answer quickly and specifically.',
  },
  {
    id: 'mentionmatch',
    name: 'MentionMatch (formerly Help a B2B Writer)',
    domain: 'mentionmatch.com',
    url: 'https://mentionmatch.com/',
    regions: ['*'],
    cost: 'Free',
    why: 'Writers of business content ask for expert input; B2B topics.',
  },
  {
    id: 'sourcebottle',
    name: 'SourceBottle',
    domain: 'sourcebottle.com',
    url: 'https://www.sourcebottle.com/',
    regions: ['AU', 'NZ', 'GB', 'US', 'IN', 'SG'],
    cost: 'Free',
    why: 'Media call-outs for sources and stories, strong in Australia and Asia.',
  },
  {
    id: 'responsesource',
    name: 'ResponseSource',
    domain: 'responsesource.com',
    url: 'https://www.responsesource.com/',
    regions: ['GB'],
    cost: 'Paid',
    why: 'UK journalist enquiry service; paid, widely used by UK press.',
  },
];
