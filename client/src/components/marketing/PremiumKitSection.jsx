import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { usd } from './premium';

/**
 * Brand kit → Premium (paid): the monthly budget, the voice service and which ElevenLabs voice, what videos
 * get by default, and where AI photos and clips are set. Part of the kit's draft; saved with the kit.
 */

const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';

export function PremiumKitSection({ siteId, draft, setDraft, blocked, voices }) {
  const [status, setStatus] = useState(null);
  const [elevenVoices, setElevenVoices] = useState(null);

  useEffect(() => {
    api.premium(siteId).then(setStatus).catch(() => setStatus(null));
  }, [siteId]);

  useEffect(() => {
    if (status?.elevenlabs && draft.voice?.provider === 'elevenlabs' && !elevenVoices) {
      api
        .premiumVoices(siteId)
        .then((data) => setElevenVoices(data.voices))
        .catch(() => setElevenVoices([]));
    }
  }, [siteId, status?.elevenlabs, draft.voice?.provider, elevenVoices]);

  const set = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const setVoice = (patch) => setDraft((current) => ({ ...current, voice: { ...current.voice, ...patch } }));
  const budget = Number(draft.premiumMonthlyUsd) || 0;

  return (
    <section className="space-y-3 rounded-md border border-primary/25 bg-primary/[0.03] p-3">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0">
          <h3 className="text-[13px] font-medium">Premium (paid)</h3>
          <p className="text-xs text-muted-foreground">
            AI photos and an AI opening clip (fal.ai), a more natural voice and background music (ElevenLabs). Nothing is spent beyond this month&apos;s budget; each choice shows its cost first.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 space-y-1">
          <span className="text-[13px] font-medium">Monthly budget (US$)</span>
          <input
            type="number"
            min="0"
            max="1000"
            step="1"
            value={draft.premiumMonthlyUsd ?? 0}
            disabled={Boolean(blocked)}
            onChange={(event) => set({ premiumMonthlyUsd: event.target.value === '' ? 0 : Number(event.target.value) })}
            className={field}
          />
          <span className="block text-xs text-muted-foreground">
            {budget ? `About ₹${Math.round(budget * 88).toLocaleString('en-IN')} a month.` : '0 keeps premium off.'}
            {status ? ` Spent this month: ${usd(status.spentUsd)}.` : ''}
          </span>
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-[13px] font-medium">Where photos and clips are set</span>
          <input value={draft.setting ?? ''} maxLength={60} disabled={Boolean(blocked)} placeholder="e.g. India" onChange={(event) => set({ setting: event.target.value })} className={field} />
          <span className="block text-xs text-muted-foreground">So the people and places look like your market.</span>
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-[13px] font-medium">Who speaks the videos</span>
          <select value={draft.voice?.provider ?? 'google'} disabled={Boolean(blocked)} onChange={(event) => setVoice({ provider: event.target.value })} className={field}>
            {(voices.providers ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          {draft.voice?.provider === 'elevenlabs' && status && !status.elevenlabs && <span className="block text-xs text-amber-700 dark:text-amber-400">Add the ElevenLabs API key in Settings → Marketing → Media.</span>}
          {draft.voice?.provider === 'sarvam' && status && !status.sarvam && <span className="block text-xs text-amber-700 dark:text-amber-400">Add the Sarvam AI API key in Settings → Marketing → Media.</span>}
          {['sarvam', 'elevenlabs'].includes(draft.voice?.provider) && !budget && <span className="block text-xs text-amber-700 dark:text-amber-400">A paid voice needs a monthly premium budget above 0.</span>}
        </label>
        {draft.voice?.provider === 'sarvam' && (
          <label className="min-w-0 space-y-1">
            <span className="text-[13px] font-medium">Sarvam voice</span>
            <select value={draft.voice?.sarvamSpeaker ?? ''} disabled={Boolean(blocked)} onChange={(event) => setVoice({ sarvamSpeaker: event.target.value })} className={field}>
              <option value="">Default {draft.voice?.gender === 'MALE' ? 'male' : 'female'} voice</option>
              {[['FEMALE', 'Female'], ['MALE', 'Male']].map(([gender, label]) => (
                <optgroup key={gender} label={label}>
                  {(voices.sarvamSpeakers?.[gender] ?? []).map((speaker) => (
                    <option key={speaker.id} value={speaker.id}>
                      {speaker.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <span className="block text-xs text-muted-foreground">Speaks the voice language chosen above (English, Hindi, Marathi and eight more). About {status ? usd(status.prices.sarvamPerThousandChars ?? 0.04) : '$0.04'} per 1,000 characters, roughly ₹2 for a Reel.</span>
          </label>
        )}
        {draft.voice?.provider === 'elevenlabs' && (
          <label className="min-w-0 space-y-1">
            <span className="text-[13px] font-medium">ElevenLabs voice</span>
            {elevenVoices?.length ? (
              <select value={draft.voice?.elevenVoiceId ?? ''} disabled={Boolean(blocked)} onChange={(event) => setVoice({ elevenVoiceId: event.target.value })} className={field}>
                <option value="">ElevenLabs&apos; default voice</option>
                {elevenVoices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.name}
                    {voice.accent ? ` · ${voice.accent}` : ''}
                    {voice.gender ? ` · ${voice.gender}` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input value={draft.voice?.elevenVoiceId ?? ''} disabled={Boolean(blocked)} placeholder="Voice id (the list shows once the key is added)" onChange={(event) => setVoice({ elevenVoiceId: event.target.value.trim() })} className={field} />
            )}
          </label>
        )}
      </div>

      <div className="space-y-1.5">
        {[
          ['videoMusic', 'Videos get background music', status ? `~${usd((30 / 60) * status.prices.musicPerMinute)} for a 30-second video (ElevenLabs).` : 'ElevenLabs.'],
          ['videoHookClip', 'Videos open with an AI clip', status ? `~${usd(4 * status.prices.clipPerSecond)} a video: the first scene made by AI (fal.ai), where viewers decide to stay.` : 'fal.ai.'],
        ].map(([key, label, hint]) => (
          <label key={key} className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={Boolean(draft[key])} disabled={Boolean(blocked)} onChange={(event) => set({ [key]: event.target.checked })} />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{hint} Used by default when the budget allows; each video can still choose.</span>
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}
