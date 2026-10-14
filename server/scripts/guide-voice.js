/**
 * The help center videos' voiceover: has Sarvam AI (Bulbul v3, Indian English) say every caption line in
 * client/scripts/capture-guide.cjs, once, into client/scripts/voice/ (gitignored). The capture script then
 * times each caption to its spoken line and mixes the voice into the video.
 *
 *   npm run guide:voice -w server                      speaker "priya" (female), en-IN
 *   npm run guide:voice -w server -- --speaker=shubh   another Sarvam voice (see SARVAM_SPEAKERS in media/kit.js)
 *
 * Uses the Sarvam key from Settings → Marketing → Media, so it reads DATABASE_URL from server/.env. Paid per
 * character (about $0.04 per 1,000): all the captions together are under 2,000 characters, roughly $0.08.
 * A line already said by the same speaker is not asked for again, so a re-run pays only for changed lines.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeStore, initStore } from '../src/store/index.js';
import { loadSettings } from '../src/services/settings/index.js';
import { SARVAM_SPEAKERS } from '../src/services/marketing/media/kit.js';
import { prices } from '../src/services/marketing/premium/index.js';
import { isSarvamConfigured, sarvamSpeak } from '../src/services/marketing/premium/sarvam.js';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => {
      const [key, ...rest] = arg.slice(2).split('=');
      return [key, rest.join('=')];
    }),
);
const speaker = (args.speaker || SARVAM_SPEAKERS.FEMALE[0]).toLowerCase();
if (![...SARVAM_SPEAKERS.FEMALE, ...SARVAM_SPEAKERS.MALE].includes(speaker)) {
  console.error(`"${speaker}" is not a Sarvam voice. Female: ${SARVAM_SPEAKERS.FEMALE.join(', ')}. Male: ${SARVAM_SPEAKERS.MALE.join(', ')}.`);
  process.exit(1);
}
const gender = SARVAM_SPEAKERS.MALE.includes(speaker) ? 'MALE' : 'FEMALE';

const here = path.dirname(fileURLToPath(import.meta.url));
const captureScript = path.resolve(here, '../../client/scripts/capture-guide.cjs');
const voiceDir = path.resolve(here, '../../client/scripts/voice');

// Every caption the videos show: `caption(page, '<text>', …)`. Lines are single-quoted literals.
const lines = [...new Set([...fs.readFileSync(captureScript, 'utf8').matchAll(/caption\(page, '((?:[^'\\]|\\.)+)'/g)].map((match) => match[1].replace(/\\'/g, "'")))];

/** What is said for a caption, where its written form would be read oddly ("the ? button", "&"). */
const spokenForm = (text) =>
  text
    .replace(/ \? button/g, ' question-mark button')
    .replace(/ & /g, ' and ')
    .replace(/…/g, ', ')
    .replace(/[“”]/g, '');

/** The cache key: the caption's words and the voice. client/scripts/capture-guide.cjs computes the same. */
const voiceKey = (text, voice) => createHash('sha1').update(`${voice}\n${text}`).digest('hex').slice(0, 16);

await initStore();
await loadSettings();
fs.mkdirSync(voiceDir, { recursive: true });
const indexFile = path.join(voiceDir, 'index.json');
const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
const voiceLabel = `sarvam/${speaker}`;

const missing = lines.filter((text) => {
  const key = voiceKey(text, voiceLabel);
  return !(index[key] && fs.existsSync(path.join(voiceDir, `${key}.wav`)));
});
const perThousand = prices().sarvamPerThousandChars;
const characters = missing.reduce((sum, text) => sum + spokenForm(text).length, 0);
console.log(`${lines.length} caption lines, ${missing.length} to say (${characters} characters, about $${((characters / 1000) * perThousand).toFixed(3)}) with Sarvam "${speaker}".`);

try {
  if (missing.length && !isSarvamConfigured()) throw new Error('No Sarvam AI key: add it in Settings → Marketing → Media.');
  for (const text of missing) {
    const key = voiceKey(text, voiceLabel);
    const { wav, seconds } = await sarvamSpeak(spokenForm(text), { language: 'en-IN', gender, sarvamSpeaker: speaker });
    fs.writeFileSync(path.join(voiceDir, `${key}.wav`), wav);
    index[key] = { text, seconds, voice: voiceLabel };
    console.log(`${seconds.toFixed(1)}s  ${text}`);
  }
  index._voice = voiceLabel;
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2));
  console.log('Done. Now re-record the videos: npm run guide:capture -w client -- <base> videos');
} catch (err) {
  // Lines said before the failure are kept, so a re-run does not pay for them twice
  index._voice = voiceLabel;
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2));
  console.error(`Could not make the voiceover: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeStore();
}
