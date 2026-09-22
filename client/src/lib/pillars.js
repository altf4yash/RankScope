import { MessageCircleQuestion, Search, Sparkles } from 'lucide-react';

/** The three analysis pillars, in display order. */
export const PILLARS = [
  {
    key: 'seo',
    label: 'SEO',
    name: 'Search engine optimization',
    description: 'Ranking in classic search: meta tags, content, keywords, links and technical health.',
    icon: Search,
    phase: 2,
  },
  {
    key: 'aeo',
    label: 'AEO',
    name: 'Answer engine optimization',
    description: 'Featured snippets and voice answers: question headings, direct answers, lists and schema.',
    icon: MessageCircleQuestion,
    phase: 3,
  },
  {
    key: 'geo',
    label: 'GEO',
    name: 'Generative engine optimization',
    description: 'Getting cited by ChatGPT, Perplexity and AI Overviews: authority, data, freshness and AI crawler access.',
    icon: Sparkles,
    phase: 3,
  },
];

export const pillarMeta = (key) => PILLARS.find((pillar) => pillar.key === key);
