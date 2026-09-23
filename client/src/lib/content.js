// lucide-react dropped its brand icons (no Linkedin/Youtube), so these are generic stand-ins
import { FileText, Megaphone, Video, Wand2 } from 'lucide-react';

/** The four content formats, in display order. Mirrors `services/content/options.js` on the server. */
export const CONTENT_FORMATS = [
  {
    key: 'linkedin',
    label: 'LinkedIn post',
    icon: Megaphone,
    description: 'A hook that survives the "see more" fold, short lines, one CTA and 3–5 hashtags.',
  },
  {
    key: 'youtube',
    label: 'YouTube script',
    icon: Video,
    description: 'Title options, a 0–15s hook, timestamped chapters, description and tags.',
  },
  {
    key: 'blog',
    label: 'Blog article',
    icon: FileText,
    description: 'SEO metadata, key takeaways, question-shaped H2s, an FAQ and pasteable FAQPage JSON-LD.',
  },
  {
    key: 'optimize',
    label: 'Optimize a page',
    icon: Wand2,
    description: 'Rewrites a page you already crawled, using its own SEO/AEO/GEO findings.',
  },
];

export const formatMeta = (key) => CONTENT_FORMATS.find((format) => format.key === key);

export const TONES = ['professional', 'conversational', 'authoritative', 'friendly', 'technical'];

export const LENGTHS = [
  { key: 'short', label: 'Short' },
  { key: 'medium', label: 'Medium' },
  { key: 'long', label: 'Long' },
];

/** Colour for the keyword-density verdict returned with every generation. */
export const BAND_TONE = {
  ok: 'text-emerald-600',
  low: 'text-amber-600',
  high: 'text-red-600',
  none: 'text-muted-foreground',
};
