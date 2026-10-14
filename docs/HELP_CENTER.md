# Help center (`/docs`)

The in-app guide for the people who use the dashboard: one guide per screen, plus getting started, roles,
the assistant, a glossary and Q&A, with screenshots and short walkthrough videos captured from the real app.

| Piece | Where |
|-------|-------|
| Guide text | `client/src/lib/docs.js` (`DOCS`): one entry per guide, plain data |
| Screens | `client/src/pages/DocsPage.jsx`: `/docs` (index + search) and `/docs/:slug` |
| Glossary | generated from `TERMS` in `client/src/lib/help.js` (`glossaryTerms()`), so it never drifts from the "i" tips |
| Media | `client/public/guide/`: `<name>.webp` screenshots, `<name>.mp4` videos, `<name>-poster.webp` |
| Capture | `client/scripts/capture-guide.cjs` (`npm run guide:capture -w client`) |
| Voiceover | `server/scripts/guide-voice.js` (`npm run guide:voice -w server`), cache in `client/scripts/voice/` (gitignored) |

Entry points: **Help center** in the sidebar footer, and the **?** in the top bar, which opens the guide for the
screen you are on (`docForPath`, matched on each guide's `paths`). The assistant may link to `/docs`.

## Editing a guide

Each entry has `slug`, `group` (one of `DOC_GROUPS`), `icon`, `title`, `summary`, optional `open` (the screen it
describes), `paths` (URL patterns that open it from the "?"), `media` (`shot(name, caption)` or
`video(name, caption)`) and `sections`. A section takes any of `text` (string or list), `steps` (numbered),
`items` (`[label, text]` rows), `tip` (a callout) and its own `media`.

- `**bold**` is bold; `{assistant}` becomes the assistant's name (an App setting, never written in code).
- Write for the person using the screen, not for developers. Keep examples neutral: every site can be any business.
- A new screen gets a guide with `paths`, or the "?" falls back to the help center index.
- Check a claim against the screen before writing it (button labels especially), then screenshot the guide at 1440 and 390.

## Refreshing screenshots and videos

The capture script drives a real browser through the app. It never presses Start crawl, Approve, Run or Send:
the videos type into forms and open dialogs only.

1. Build the client: `npm run build`.
2. Start a second server that needs no sign-in (leaves your own `npm run dev` alone), from `server/`:
   `PORT=5055 GSC_SYNC=off IDENTITY_MODE=basic IDENTITY_DEV_USER=Docs node src/index.js`
   (PowerShell: set each with `$env:NAME='value';` first). Basic mode registers a passwordless "docs" user row.
3. `npm run guide:capture -w client -- http://localhost:5055 all` (or `shots`, `videos`, or one name like `tour`).
4. Rebuild the client so `client/dist` carries the new files, and look at the guides.

It picks the first site and its latest finished crawl. It hides capture-only artefacts (the basic-mode user
chip, Settings' "stopped by GSC_SYNC=off" lines). Needs ffmpeg on the PATH (or `FFMPEG_PATH`).

Videos are recorded from Chrome's own screencast frames with their timestamps, then encoded with exact frame
durations. Puppeteer's built-in recorder rounds each frame's length, which made the picture drift up to a second
behind the voice. A 1px animation keeps frames coming, so the last still scene is not dropped.

## Voiceover

The videos are narrated by **Sarvam AI** (Bulbul v3, Indian English, speaker "priya"), using the Sarvam key in
Settings → Marketing → Media, the same voice the marketing videos can use. Captions stay on screen as well.

`npm run guide:voice -w server` says every caption line in the capture script, once, into `client/scripts/voice/`
(gitignored), after printing what it will cost. `-- --speaker=shubh` picks another Sarvam voice (the list is
`SARVAM_SPEAKERS` in `services/marketing/media/kit.js`). All 39 lines are about 2,000 characters, about $0.08
(₹7) at $0.04 per 1,000; a re-run pays only for new or changed lines. Then re-run the video capture: each caption
waits for the previous line to finish, stays as long as its own line takes, and the voice is mixed in where the
caption appeared (AAC). Without the cache, or with `GUIDE_VOICE=off`, videos are silent with captions.

A caption is written for the eye and said for the ear: `spokenForm()` in the voice script turns "the ? button" into
"question-mark button", "&" into "and" and drops ellipses. Google Text-to-Speech was not used because its Cloud
project asked for a prepayment.

Videos depend on the data on screen (a plan's "Write this week's content" button exists only while posts are
unwritten), so a step can be skipped; the script prints how many lines each video spoke. Compare it with the
captions in its script after a capture.
