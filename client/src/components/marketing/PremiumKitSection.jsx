import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { usd } from './premium';

/**
 * Brand kit pieces that depend on the paid services: who speaks the videos (Google free, Sarvam or ElevenLabs
 * paid) and the premium budget with what videos get by default. Part of the kit's draft; saved with the kit.
 */

const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';

/** What the premium services are set up and spent (shared by the voice choice and the budget). */
export function usePremiumStatus(siteId) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    api.premium(siteId).then(setStatus).catch(() => setStatus(null));
  }, [siteId]);
  return status;
}

/** Who speaks the videos, and the provider's own voice when it has a list. */
export function VoiceChoice({ siteId, draft, setDraft, blocked, voices, status }) {
  const [elevenVoices, setElevenVoices] = useState(null);
  const provider = draft.voice?.provider ?? 'google';
  useEffect(() => {
    if (status?.elevenlabs && provider === 'elevenlabs' && !elevenVoices) {
      api
        .premiumVoices(siteId)
        .then((data) => setElevenVoices(data.voices))
        .catch(() => setElevenVoices([]));
    }
  }, [siteId, status?.elevenlabs, provider, elevenVoices]);
  const setVoice = (patch) => setDraft((current) => ({ ...current, voice: { ...current.voice, ...patch } }));

  return (
    <>
      <label className="min-w-0 space-y-1">
        <span className="text-[13px] font-medium">Who speaks</span>
        <select value={provider} disabled={Boolean(blocked)} onChange={(event) => setVoice({ provider: event.target.value })} className={field}>
          {(voices.providers ?? []).map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
      </label>
      {provider === 'sarvam' && (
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
          <span className="block text-xs text-muted-foreground">About {status ? usd(status.prices.sarvamPerThousandChars ?? 0.04) : '$0.04'} per 1,000 characters, roughly ₹2 for a Reel.</span>
        </label>
      )}
      {provider === 'elevenlabs' && (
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
    </>
  );
}

/** The monthly budget for paid media, and the paid extra videos get by default. */
export function PremiumKitSection({ draft, setDraft, blocked, status }) {
  const set = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const budget = Number(draft.premiumMonthlyUsd) || 0;

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Paid extras: AI photos and an AI opening clip (fal.ai), a Sarvam or ElevenLabs voice, and ElevenLabs music. Nothing is spent beyond this month&apos;s budget, and each choice shows its cost first. Everything else the agent makes is free.
      </p>
      <label className="block max-w-xs space-y-1">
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
          {budget ? `About ₹${Math.round(budget * 88).toLocaleString('en-IN')} a month.` : '0 keeps every paid extra off.'}
          {status ? ` Spent this month: ${usd(status.spentUsd)}.` : ''}
        </span>
      </label>
      <label className="flex items-start gap-2.5 rounded-md border p-2.5">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={Boolean(draft.videoHookClip)} disabled={Boolean(blocked)} onChange={(event) => set({ videoHookClip: event.target.checked })} />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">Videos open with an AI clip</span>
          <span className="block text-xs text-muted-foreground">
            {status ? `~${usd(4 * status.prices.clipPerSecond)} a video: ` : ''}the first scene made by AI (fal.ai), where viewers decide to stay. Used when the budget allows; each video can still choose.
          </span>
        </span>
      </label>
    </div>
  );
}
