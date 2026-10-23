import { HttpError } from '../../../utils/errors.js';
import { contrast } from '../tools/plan.js';
import { MUSIC_MOODS, MUSIC_SOURCES } from '../video/music.js';

/**
 * A site's brand kit: what the images the agent draws look like. Pure.
 *
 * Industry-agnostic: nothing here knows about any brand. A site with no kit draws with `defaultKit`,
 * which is neutral; the Brand page sets the real one (logo, colours, fonts, footer line).
 */

/** Fonts bundled in server/assets/fonts (SIL OFL), so the server needs nothing installed. */
export const FONTS = {
  outfit: { label: 'Outfit', file: 'outfit.woff2' },
  'plus-jakarta-sans': { label: 'Plus Jakarta Sans', file: 'plus-jakarta-sans.woff2' },
  geist: { label: 'Geist', file: 'geist.woff2' },
  'playfair-display': { label: 'Playfair Display (serif)', file: 'playfair-display.woff2' },
  fredoka: { label: 'Fredoka (rounded)', file: 'fredoka.woff2' },
};

/** The type styles code letters a headline in (the art director's `typeStyle`) and the font each uses. */
export const TYPE_STYLES = { serif: 'playfair-display', rounded: 'fredoka' };

/**
 * The kit's colours. `primary` fills bold slides and badges, `accent` marks highlights, `dark` is
 * headings and dark slides, `light` is the background of light slides.
 */
export const COLOR_KEYS = ['primary', 'accent', 'dark', 'light'];

const HEX = /^#[0-9a-f]{6}$/i;
const WHITE = '#ffffff';

/** Languages the video voiceover can speak in (the words are spoken as written, in this accent). */
export const VOICE_LANGUAGES = {
  'en-IN': 'English (India)',
  'hi-IN': 'Hindi',
  'mr-IN': 'Marathi',
  'gu-IN': 'Gujarati',
  'bn-IN': 'Bengali',
  'ta-IN': 'Tamil',
  'te-IN': 'Telugu',
  'kn-IN': 'Kannada',
  'ml-IN': 'Malayalam',
  'pa-IN': 'Punjabi',
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
};
export const VOICE_GENDERS = { FEMALE: 'Female', MALE: 'Male' };
/** Who speaks the videos: Google (free tier), Sarvam (Indian voices) or ElevenLabs (premium, most natural). */
export const VOICE_PROVIDERS = { google: 'Google (free)', sarvam: 'Sarvam AI (Indian voices, about ₹2 a Reel)', elevenlabs: 'ElevenLabs (premium)' };
/** Sarvam's Bulbul v3 speakers, by voice. The first of each is the default. */
export const SARVAM_SPEAKERS = {
  FEMALE: ['priya', 'ritu', 'neha', 'pooja', 'simran', 'kavya', 'ishita', 'shreya', 'roopa', 'tanya', 'shruti', 'suhani', 'kavitha', 'rupali'],
  MALE: ['shubh', 'aditya', 'rahul', 'rohan', 'amit', 'dev', 'ratan', 'varun', 'manan', 'sumit', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand', 'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'mohit', 'rehan', 'soham'],
};
/** How captions look: word by word with the spoken word highlighted, or a few words at a time in a box. */
export const CAPTION_STYLES = { kinetic: 'Word by word (the spoken word highlighted)', box: 'A few words at a time, in a box' };
/**
 * How Reels, Shorts and Stories are put together: Standard (ffmpeg, a minute or two) or Motion (HyperFrames:
 * designed scenes that slide in, animated headlines and an end card; several minutes to render). Long landscape
 * videos are always Standard; a Motion render that fails is made in Standard (video/motion.js, index.js).
 */
export const VIDEO_STYLES = {
  standard: 'Standard: clips with a title box and captions (quick to make)',
  motion: 'Motion: designed and animated, like an agency edit (takes several minutes)',
};
/** Where the media agent's photos come from: free stock photos, or free AI photos (Cloudflare Workers AI). */
export const PHOTO_SOURCES = {
  stock: 'Stock photos (Pixabay)',
  'free-ai': 'Free AI photos (Cloudflare), stock when unavailable',
  // Premium: the whole post designed by AI, every word it draws checked (designed.js); within the monthly budget
  designed: 'AI-designed posts and carousels (premium, about $0.04 an image, at most $0.08 when the first drawing has a real defect), every word checked',
};
const COUNTRY_NAMES ={ IN: 'India', US: 'the United States', GB: 'the United Kingdom', AE: 'the United Arab Emirates', SG: 'Singapore', AU: 'Australia', CA: 'Canada' };

/**
 * Where AI photos and clips are set: a choice from this list, never typed, since the value goes into every photo
 * prompt word for word ("Set in India.") and a misspelt place gave the model nothing to go on. The value is the
 * phrase the prompt uses ("the United States"); the label is what the screen shows.
 */
export const PLACES = [
  'India', 'the United States', 'the United Kingdom', 'the United Arab Emirates', 'Singapore', 'Australia', 'Canada',
  'Bangladesh', 'Brazil', 'China', 'Egypt', 'France', 'Germany', 'Hong Kong', 'Indonesia', 'Ireland', 'Italy', 'Japan',
  'Kenya', 'Malaysia', 'Mexico', 'Nepal', 'the Netherlands', 'New Zealand', 'Nigeria', 'Pakistan', 'the Philippines',
  'Qatar', 'Saudi Arabia', 'South Africa', 'South Korea', 'Spain', 'Sri Lanka', 'Thailand', 'Turkey', 'Vietnam',
].map((value) => ({ value, label: value.replace(/^the /, '') })).sort((a, b) => a.label.localeCompare(b.label));

/** A place from `PLACES` as its prompt phrase, matched without case or a leading "the"; anything else is ''. Pure. */
export function placeOf(value) {
  const wanted = String(value ?? '').trim().replace(/^the\s+/i, '').toLowerCase();
  return PLACES.find((place) => place.label.toLowerCase() === wanted)?.value ?? '';
}

export function defaultKit(site = {}) {
  return {
    colors: { primary: '#4f46e5', accent: '#f59e0b', dark: '#111827', light: '#f5f7fb' },
    fonts: { heading: 'outfit', body: 'plus-jakarta-sans' },
    voice: { language: 'en-IN', gender: 'FEMALE', provider: 'google', elevenVoiceId: '', sarvamSpeaker: '' },
    // Premium (paid): the monthly budget (0 = off), and what videos get by default when it allows
    premiumMonthlyUsd: 0,
    videoMusic: false,
    videoHookClip: false,
    // Background music: none, the site's own library of licensed tracks (free), or ElevenLabs (paid)
    musicSource: 'none',
    music: [],
    // Where AI photos and clips are set, so the people and places look like the brand's market
    setting: COUNTRY_NAMES[String(site.country ?? '').toUpperCase()] ?? '',
    // The media agent makes a piece's pictures or video as soon as it is written
    autoMedia: true,
    // ...and its photos are stock ones unless free AI photos are chosen
    autoPhotoSource: 'stock',
    // Videos are spoken by default (a voice that is not set up is skipped); off makes them with captions only
    videoVoice: true,
    // ...and captioned by default; off leaves the footage, the logo and each scene's on-screen line
    videoCaptions: true,
    // Vertical videos show captions word by word (kinetic); long landscape videos always use the box
    videoCaptionStyle: 'kinetic',
    // ...and put together in the standard style unless Motion is chosen (vertical videos only)
    videoStyle: 'standard',
    footer: site.domain ? String(site.domain).replace(/^www\./, '') : '',
    handle: '',
    // Printed in the poster's footer strip beside the website
    phone: '',
    // Beside the logo on AI-designed posts; only the business can say it
    tagline: '',
    logo: null,
  };
}

/** A colour typed as "#abc", "ABCDEF" or "#AbCdEf", as "#abcdef"; null when it is not one. Pure. */
export function normalizeHex(value) {
  let text = String(value ?? '').trim().toLowerCase();
  if (!text.startsWith('#')) text = `#${text}`;
  if (/^#[0-9a-f]{3}$/.test(text)) text = `#${[...text.slice(1)].map((c) => c + c).join('')}`;
  return HEX.test(text) ? text : null;
}

/**
 * Checks and completes what the Brand page sends. Throws HttpError(400) with a message for the screen.
 * `logo` is kept from `current` unless given: null removes it; an object must be one of our stored uploads.
 */
export function cleanKit(input = {}, current = defaultKit()) {
  const colors = { ...current.colors };
  for (const key of COLOR_KEYS) {
    if (input.colors?.[key] === undefined) continue;
    const hex = normalizeHex(input.colors[key]);
    if (!hex) throw new HttpError(400, `The ${key} colour is not a colour (use a hex code like #0a773c).`);
    colors[key] = hex;
  }
  const fonts = { ...current.fonts };
  for (const key of ['heading', 'body']) {
    if (input.fonts?.[key] === undefined) continue;
    if (!FONTS[input.fonts[key]]) throw new HttpError(400, `Choose the ${key} font from the list.`);
    fonts[key] = input.fonts[key];
  }
  const footer = input.footer === undefined ? current.footer : String(input.footer ?? '').trim();
  if (footer.length > 120) throw new HttpError(400, 'Keep the footer line to 120 characters (it is printed small on every image).');
  const voice = { ...(current.voice ?? { language: 'en-IN', gender: 'FEMALE' }) };
  if (input.voice?.language !== undefined) {
    if (!VOICE_LANGUAGES[input.voice.language]) throw new HttpError(400, 'Choose the voice language from the list.');
    voice.language = input.voice.language;
  }
  if (input.voice?.gender !== undefined) {
    if (!VOICE_GENDERS[input.voice.gender]) throw new HttpError(400, 'Choose a female or male voice.');
    voice.gender = input.voice.gender;
  }
  if (input.voice?.provider !== undefined) {
    if (!VOICE_PROVIDERS[input.voice.provider]) throw new HttpError(400, 'Choose Google, Sarvam or ElevenLabs for the voice.');
    voice.provider = input.voice.provider;
  }
  if (input.voice?.sarvamSpeaker !== undefined) {
    const speaker = String(input.voice.sarvamSpeaker ?? '').trim().toLowerCase();
    if (speaker && ![...SARVAM_SPEAKERS.FEMALE, ...SARVAM_SPEAKERS.MALE].includes(speaker)) throw new HttpError(400, 'Choose a Sarvam voice from the list.');
    voice.sarvamSpeaker = speaker;
  }
  if (input.voice?.elevenVoiceId !== undefined) {
    const id = String(input.voice.elevenVoiceId ?? '').trim();
    if (id && !/^[A-Za-z0-9]{8,40}$/.test(id)) throw new HttpError(400, 'That is not an ElevenLabs voice id.');
    voice.elevenVoiceId = id;
  }
  let premiumMonthlyUsd = Number(current.premiumMonthlyUsd) || 0;
  if (input.premiumMonthlyUsd !== undefined) {
    premiumMonthlyUsd = Number(input.premiumMonthlyUsd);
    if (!Number.isFinite(premiumMonthlyUsd) || premiumMonthlyUsd < 0 || premiumMonthlyUsd > 1000) throw new HttpError(400, 'The premium budget is a number of dollars a month, from 0 to 1000.');
    premiumMonthlyUsd = Number(premiumMonthlyUsd.toFixed(2));
  }
  const setting = placeOf(input.setting === undefined ? current.setting : input.setting);
  // A kit saved before the library had only ElevenLabs music (`videoMusic`): that choice carries over
  // (`videoMusic` is kept equal to "ElevenLabs is the source" on every save, so it is safe to read first)
  let musicSource = current.videoMusic ? 'elevenlabs' : MUSIC_SOURCES[current.musicSource] ? current.musicSource : 'none';
  if (input.musicSource !== undefined) {
    if (!MUSIC_SOURCES[input.musicSource]) throw new HttpError(400, 'Choose no music, the music library or ElevenLabs.');
    musicSource = input.musicSource;
  }
  if (input.videoMusic !== undefined && input.musicSource === undefined) musicSource = input.videoMusic ? 'elevenlabs' : musicSource === 'elevenlabs' ? 'none' : musicSource;
  const videoMusic = musicSource === 'elevenlabs';
  const music = input.music === undefined ? cleanMusic(current.music ?? []) : cleanMusic(input.music);
  const videoHookClip = input.videoHookClip === undefined ? Boolean(current.videoHookClip) : Boolean(input.videoHookClip);
  const handle = input.handle === undefined ? current.handle : String(input.handle ?? '').trim();
  if (handle.length > 60) throw new HttpError(400, 'The handle is at most 60 characters.');
  const phone = input.phone === undefined ? current.phone ?? '' : String(input.phone ?? '').replace(/\s+/g, ' ').trim();
  if (phone && !/^\+?[0-9][0-9 ()-]{5,24}$/.test(phone)) throw new HttpError(400, 'The phone is digits, spaces and dashes, e.g. +91 84700 67555.');
  // The brand's short line beside the logo on designed posts ("Because their tomorrow matters")
  const tagline = input.tagline === undefined ? current.tagline ?? '' : String(input.tagline ?? '').replace(/\s+/g, ' ').trim();
  if (tagline.length > 60) throw new HttpError(400, 'The tagline is at most 60 characters.');
  const autoMedia = input.autoMedia === undefined ? current.autoMedia !== false : Boolean(input.autoMedia);
  const videoVoice = input.videoVoice === undefined ? current.videoVoice !== false : Boolean(input.videoVoice);
  const videoCaptions = input.videoCaptions === undefined ? current.videoCaptions !== false : Boolean(input.videoCaptions);
  let autoPhotoSource = PHOTO_SOURCES[current.autoPhotoSource] ? current.autoPhotoSource : 'stock';
  if (input.autoPhotoSource !== undefined) {
    if (!PHOTO_SOURCES[input.autoPhotoSource]) throw new HttpError(400, 'Choose stock photos, free AI photos or AI-designed posts.');
    autoPhotoSource = input.autoPhotoSource;
  }
  let videoCaptionStyle = CAPTION_STYLES[current.videoCaptionStyle] ? current.videoCaptionStyle : 'kinetic';
  if (input.videoCaptionStyle !== undefined) {
    if (!CAPTION_STYLES[input.videoCaptionStyle]) throw new HttpError(400, 'Choose word-by-word or boxed captions.');
    videoCaptionStyle = input.videoCaptionStyle;
  }
  let videoStyle = VIDEO_STYLES[current.videoStyle] ? current.videoStyle : 'standard';
  if (input.videoStyle !== undefined) {
    if (!VIDEO_STYLES[input.videoStyle]) throw new HttpError(400, 'Choose the standard or the motion video style.');
    videoStyle = input.videoStyle;
  }
  return { colors, fonts, voice, autoMedia, autoPhotoSource, videoVoice, videoCaptions, videoCaptionStyle, videoStyle, premiumMonthlyUsd, videoMusic, musicSource, music, videoHookClip, setting, footer, handle, phone, tagline, logo: input.logo === undefined ? current.logo ?? null : cleanLogo(input.logo) };
}

const MUSIC_FILE = /\/api\/public\/media\/[0-9a-f]{32}\.(mp3|m4a|wav|ogg)$/;
export const MUSIC_MAX = 30;

/**
 * The music library as stored: our own uploaded audio files only, each with a mood, a name, where it came
 * from and its licence link (the proof if a platform ever flags it). Pure.
 */
export function cleanMusic(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'The music library is a list of tracks.');
  if (list.length > MUSIC_MAX) throw new HttpError(400, `The music library holds at most ${MUSIC_MAX} tracks.`);
  const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return list
    .filter((track) => MUSIC_FILE.test(String(track?.url ?? '')))
    .map((track) => {
      const licenceUrl = text(track.licenceUrl, 300);
      if (licenceUrl && !/^https?:\/\/\S+$/i.test(licenceUrl)) throw new HttpError(400, `"${text(track.name, 60)}": the licence link must be a web address.`);
      return {
        url: String(track.url),
        name: text(track.name, 120) || 'Track',
        mood: MUSIC_MOODS[track.mood] ? track.mood : 'warm',
        seconds: Number.isFinite(Number(track.seconds)) && Number(track.seconds) > 0 ? Number(Number(track.seconds).toFixed(1)) : null,
        source: text(track.source, 80),
        licenceUrl,
      };
    });
}

/** A stored logo (one of our own uploads), or null. Pure. */
function cleanLogo(logo) {
  if (!logo) return null;
  const url = String(logo.url ?? '');
  if (!/\/api\/public\/media\/[0-9a-f]{32}\.(png|jpg|gif|webp)$/.test(url)) return null;
  return { url, width: Number(logo.width) || null, height: Number(logo.height) || null, name: String(logo.name ?? '').slice(0, 200) || null };
}

/**
 * Why the kit's video voice cannot speak now, or null when it can. `ready` says which voice services are
 * set up ({ google, sarvam, elevenlabs }). A video made automatically skips a voice that cannot speak and is
 * captioned instead, until the voice is set up. Pure.
 */
export function voiceBlocker(kit, ready = {}) {
  const provider = kit?.voice?.provider ?? 'google';
  if (provider === 'google') return ready.google ? null : 'the Google voice needs the Google service account (Settings → SEO → Google)';
  const name = provider === 'sarvam' ? 'Sarvam AI' : 'ElevenLabs';
  if (!ready[provider]) return `the ${name} voice needs its API key (Settings → Marketing → Media)`;
  if (!(Number(kit.premiumMonthlyUsd) > 0)) return `the ${name} voice is paid and the premium budget is 0 (Brand → Brand kit → Premium)`;
  return null;
}

/** White or the kit's dark colour, whichever reads better on `background` (WCAG contrast). Pure. */
export function inkOn(background, dark = '#111827') {
  return contrast(background, WHITE) >= contrast(background, dark) ? WHITE : dark;
}

/** Problems a person should know about before drawing with this kit. Pure. */
export function kitWarnings(kit) {
  const warnings = [];
  const { primary, dark, light } = kit.colors;
  if (contrast(primary, inkOn(primary, dark)) < 4.5) warnings.push('Text on the primary colour will be hard to read; choose a darker or lighter primary.');
  if (contrast(light, dark) < 4.5) warnings.push('The dark and light colours are too close; text on light slides will be hard to read.');
  // Found 2026-10-21: the logo taken from the website was a 784×242 JPEG wordmark, soft beside an agency's crisp badge
  const logo = kit.logo;
  if (logo && /\.jpe?g$/i.test(String(logo.name ?? logo.url ?? ''))) warnings.push('The logo is a JPEG, so it has a box around it and soft edges. Upload a PNG with a transparent background (your round badge if you have one) for a sharp logo.');
  if (logo?.width && logo?.height && Math.min(logo.width, logo.height) < 300) warnings.push(`The logo is only ${logo.width}×${logo.height} pixels. Upload one at least 600 pixels on its shorter side so it stays sharp.`);
  return warnings;
}

/** Pixel sizes for the aspect ratios the content formats ask for. */
export const SIZES = {
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '9:16': [1080, 1920],
  '16:9': [1280, 720],
  '1.91:1': [1200, 628],
  '4:3': [1200, 900],
};

/** The size for a format's aspect ("1.91:1 or 4:5" takes the first it knows). Pure. */
export function sizeFor(aspect) {
  const options = String(aspect ?? '').split(/\s*or\s*/);
  const known = options.map((option) => option.trim()).find((option) => SIZES[option]);
  const [width, height] = SIZES[known ?? '1:1'];
  return { aspect: known ?? '1:1', width, height };
}
