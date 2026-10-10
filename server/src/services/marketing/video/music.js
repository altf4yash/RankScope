/**
 * Background music for videos. Pure.
 *
 * Free by default: each site keeps a small library of licensed tracks in its brand kit (uploaded once,
 * from free commercial-use libraries such as Pixabay Music or Mixkit), each tagged with a mood. A video
 * gets the track whose mood fits its script, the same one for the same piece every time, different ones
 * across pieces. ElevenLabs (an original track, paid within the premium budget) stays as the other source.
 *
 * Trending songs cannot be added this way and must not be: the platforms license them only inside their
 * apps, and a hit mixed into our file gets the video muted or blocked. A trending sound is added by hand
 * in the app (post by hand).
 */

export const MUSIC_MOODS = {
  warm: 'Warm (family, love, trust)',
  calm: 'Calm (reassuring, gentle)',
  upbeat: 'Upbeat (tips, quick wins, festive)',
  serious: 'Serious (rules, claims, warnings)',
};

/** Where a site's videos get music: none, its own library (free) or ElevenLabs (paid). */
export const MUSIC_SOURCES = {
  none: 'No background music',
  library: 'From the music library (free)',
  elevenlabs: 'An original track by ElevenLabs (paid, ~$0.08 a video)',
};

const MOOD_WORDS = {
  upbeat: /\b(tips?|quick|easy|simple|fun|celebrat\w*|festival|festive|diwali|holi|happy|joy\w*|new|smart|hacks?|win\w*|bonus|offer|exciting|ready)\b/gi,
  serious: /\b(claims?|rejected|regulat\w*|rules?|irdai|law|legal|mistakes?|avoid|warning|risks?|exclusions?|fraud|penalt\w*|compliance|deadline|lapse\w*|denied)\b/gi,
  calm: /\b(worr\w*|stress\w*|anxi\w*|relax\w*|peace\w*|calm|gentle|care|caring|senior|older|recover\w*|sleep\w*|comfort\w*|relief|relieved|breathe)\b/gi,
  warm: /\b(love\w*|famil\w*|bond\w*|home|together|trust\w*|companion\w*|heart\w*|best friend|kids?|children|memor\w*|thank\w*)\b/gi,
};

/** The mood a script reads as, by its words; warm when nothing stands out. Pure. */
export function moodFor(text) {
  const words = String(text ?? '');
  let best = 'warm';
  let most = 0;
  for (const [mood, pattern] of Object.entries(MOOD_WORDS)) {
    const count = (words.match(pattern) ?? []).length;
    if (count > most) {
      best = mood;
      most = count;
    }
  }
  return best;
}

/** A stable small number for a key, to spread pieces across tracks. Pure. */
function spread(key) {
  let hash = 0;
  for (const char of String(key ?? '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/**
 * The track for a video: one of the library's tracks in the wanted mood (any track when none has it),
 * chosen by the piece's id, so a remade video keeps its music and the next piece likely gets another. Pure.
 */
export function pickTrack(tracks, { mood = 'warm', key = '' } = {}) {
  const usable = (tracks ?? []).filter((track) => track?.url);
  if (!usable.length) return null;
  const matching = usable.filter((track) => track.mood === mood);
  const pool = matching.length ? matching : usable;
  return pool[spread(key) % pool.length];
}

/**
 * Where a video's music comes from: 'library', 'elevenlabs' or null. `requested` is the person's choice for
 * this video (true, false, or undefined for the kit's default); `eleven` whether ElevenLabs can be used (its
 * key and a premium budget). Asked for music with no library, ElevenLabs is used when it can be. Pure.
 */
export function musicSourceFor(kit, requested, { eleven = false } = {}) {
  if (requested === false) return null;
  const library = (kit?.music ?? []).length > 0;
  const preferred = kit?.musicSource ?? 'none';
  if (requested === undefined) {
    if (preferred === 'library') return library ? 'library' : null;
    if (preferred === 'elevenlabs') return eleven ? 'elevenlabs' : null;
    return null;
  }
  // Asked for music: the kit's paid choice when it is set up, else the free library, else ElevenLabs
  if (preferred === 'elevenlabs' && eleven) return 'elevenlabs';
  if (library) return 'library';
  return eleven ? 'elevenlabs' : 'missing';
}
