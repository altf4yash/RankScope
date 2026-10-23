import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { ChevronDown, Clapperboard, Loader2, RotateCcw, Square } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/confirm';
import { api } from '@/lib/api';
import { premiumBlocker, usd } from './premium';

/**
 * Make the video for a Reel, Short or YouTube piece (M8 video engine): the script spoken in the brand's
 * voice over free stock footage, with captions, the logo and the end card. It renders in the background;
 * this polls its progress and refreshes the piece when the video is attached.
 *
 * One line says what the video will be; the choices (voice, captions, music, AI opening) are folded away
 * under Options, since the brand kit's defaults are usually what is wanted.
 */

const VOICE_NAMES = { google: 'Google', sarvam: 'Sarvam', elevenlabs: 'ElevenLabs' };

/** Whether a piece has a script to make a video from (the server decides the details). */
export const hasVideoScript = (content) => (content.body?.scenes?.length ?? 0) > 0 || (content.body?.chapters?.length ?? 0) > 0;

export function VideoMaker({ siteId, content, onChanged }) {
  const [job, setJob] = useState(null);
  const [starting, setStarting] = useState(false);
  const [options, setOptions] = useState(false);
  // null until the brand kit's defaults are known
  const [voice, setVoice] = useState(null);
  const [captions, setCaptions] = useState(null);
  const [hook, setHook] = useState(null);
  const [music, setMusic] = useState(null);
  const [premium, setPremium] = useState(null);
  // Why the kit's voice cannot speak (not set up, or paid with no budget): the voiceover stays off until it can
  const [voiceBlocked, setVoiceBlocked] = useState(null);
  // What "Background music" uses: the free library, ElevenLabs (paid), or 'missing' (no tracks, no ElevenLabs)
  const [musicPlan, setMusicPlan] = useState(null);
  const timer = useRef(null);
  const hasVideo = (content.media ?? []).some((item) => item.kind === 'video' && item.url);
  const long = (content.body?.chapters?.length ?? 0) > 0;

  // Pick up a render already going (the media agent's, or opened again mid-way), then follow it
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const { job: next, defaults, premium: status, music: musicNext, voiceBlocked: blockedNext } = await api.videoJob(siteId, content.id);
        if (!alive) return;
        setJob(next);
        setVoice((current) => current ?? defaults?.voice ?? true);
        setCaptions((current) => current ?? defaults?.captions ?? true);
        setHook((current) => current ?? defaults?.hook ?? false);
        setMusic((current) => current ?? defaults?.music ?? false);
        setPremium(status ?? null);
        setVoiceBlocked(blockedNext ?? null);
        setMusicPlan(musicNext ?? null);
        if (next && ['queued', 'running'].includes(next.status)) timer.current = setTimeout(poll, 2000);
      } catch {
        // a failed poll is retried on the next open
      }
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer.current);
    };
    // Re-run when a render is started from here (job id changes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, content.id, job?.id]);

  // Tell the piece to reload once the render that was being watched finishes
  const watched = useRef(null);
  useEffect(() => {
    if (job && ['queued', 'running'].includes(job.status)) watched.current = job.id;
    if (job && watched.current === job.id && job.status === 'done') {
      watched.current = null;
      toast.success(job.voiceSkipped ? 'The video is ready, without a voice' : 'The video is ready', job.styleFallback ? { description: 'Made in the standard style: the motion version could not be made this time.' } : undefined);
      onChanged();
    }
    if (job && watched.current === job.id && ['failed', 'stopped'].includes(job.status)) {
      watched.current = null;
      onChanged();
    }
  }, [job, onChanged]);

  const start = async () => {
    setStarting(true);
    try {
      setJob(await api.startVideo(siteId, content.id, { voice: voice !== false && !voiceBlocked, captions: captions !== false, hook: Boolean(hook), music: Boolean(music) }));
      // The content list shows the video's progress on this piece's row, the dialog open or not
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStarting(false);
    }
  };

  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    if (!(await confirmAction({ title: 'Stop making this video?', description: 'The video made so far is discarded. The piece and its current media stay as they are, and you can make it again any time.', confirmLabel: 'Stop' }))) return;
    setStopping(true);
    try {
      setJob(await api.stopVideo(siteId, content.id));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStopping(false);
    }
  };

  const running = job && ['queued', 'running'].includes(job.status);
  const spoken = voice !== false && !voiceBlocked;
  // What the premium options would cost, from the script's planned length
  const plannedSeconds = (content.body?.scenes ?? []).reduce((sum, scene) => sum + (Number(scene.seconds) || 4), 0) + (content.body?.chapters?.length ?? 0) * 60 + 2.5;
  const hookCost = premium ? 4 * premium.prices.clipPerSecond : 0;
  const musicFrom = musicPlan?.source ?? 'elevenlabs';
  // ElevenLabs composes by the minute; fal's Lyria makes one 30-second track that is looped
  const musicCost = !premium ? 0 : musicFrom === 'elevenlabs' ? (Math.max(10, plannedSeconds) / 60) * premium.prices.musicPerMinute : musicFrom === 'fal' ? (premium.prices.falMusicPerTrack ?? 0.1) : 0;
  const hookBlocked = premiumBlocker(premium, 'fal');
  const musicBlocked = musicFrom === 'library' ? null : musicFrom === 'missing' ? 'Add tracks to the music library (Brand → Brand kit → Video)' : premiumBlocker(premium, musicFrom === 'fal' ? 'fal' : 'elevenlabs');
  // A paid voice (Sarvam, ElevenLabs) is priced by the characters it says; Google's is free
  const voiceProvider = premium?.voiceProvider ?? 'google';
  const voiceRate = premium ? (voiceProvider === 'sarvam' ? premium.prices.sarvamPerThousandChars ?? 0.04 : voiceProvider === 'elevenlabs' ? premium.prices.voicePerThousandChars : 0) : 0;
  const spokenCharacters = [...(content.body?.scenes ?? []).map((scene) => scene.voiceover ?? ''), ...(content.body?.chapters ?? []).map((chapter) => chapter.script ?? ''), content.body?.hook ?? ''].join(' ').length;
  const voiceCost = spoken ? (spokenCharacters / 1000) * voiceRate : 0;
  const chosenCost = (hook ? hookCost : 0) + (music ? musicCost : 0) + voiceCost;

  // One line: what this video will be
  const summary = [
    spoken ? `${VOICE_NAMES[voiceProvider] ?? 'Google'} voice` : voiceBlocked ? 'No voice (not set up)' : 'No voice',
    captions !== false ? 'captions' : 'no captions',
    music ? 'music' : null,
    hook ? 'AI opening' : null,
    chosenCost > 0 ? `about ${usd(chosenCost)}` : 'free',
    long ? 'a few minutes to make' : 'about a minute to make',
  ].filter(Boolean);

  const check = (label, checked, onChange, { disabled = false, note = null, hint } = {}) => (
    <label className={cn('flex items-start gap-2 text-xs', disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer')}>
      <input type="checkbox" className="mt-px size-3.5 shrink-0 accent-primary" checked={checked} disabled={disabled || running} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0">
        <span className="font-medium text-foreground">{label}</span>
        {note && <span className="text-muted-foreground"> {note}</span>}
        {hint && <span className="block text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );

  return (
    <div className="space-y-2 rounded-lg border bg-card p-2.5 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Clapperboard className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-[12rem] flex-1">
          <div className="font-medium">{hasVideo ? 'Make the video again' : 'Make the video'}</div>
          <p className="text-xs text-muted-foreground">{summary.join(' · ')}</p>
        </div>
        <div className="ml-auto flex shrink-0 gap-1.5">
          <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" aria-expanded={options} onClick={() => setOptions((current) => !current)}>
            Options <ChevronDown className={cn('transition-transform', options && 'rotate-180')} />
          </Button>
          <Button size="sm" variant={hasVideo ? 'outline' : 'default'} needs="write" disabled={running || starting} onClick={start}>
            {running || starting ? <Loader2 className="animate-spin" /> : hasVideo ? <RotateCcw /> : <Clapperboard />} {hasVideo ? 'Remake' : 'Make it'}
          </Button>
        </div>
      </div>

      {options && (
        <div className="grid gap-2 border-t pt-2 sm:grid-cols-2">
          {check('Voiceover', spoken, setVoice, {
            disabled: Boolean(voiceBlocked),
            note: voiceRate && !voiceBlocked ? `(${VOICE_NAMES[voiceProvider]}, ~${usd((spokenCharacters / 1000) * voiceRate)})` : null,
            hint: voiceBlocked ? `Off until it is set up: ${voiceBlocked}.` : 'The script read aloud in the brand kit’s voice.',
          })}
          {check('Captions', captions !== false, setCaptions, { hint: 'The script on screen while it is said.' })}
          {check('Background music', Boolean(music), setMusic, {
            disabled: Boolean(musicBlocked) && !music,
            note: musicFrom === 'library' ? '(free, your library)' : musicFrom === 'missing' ? null : `~${usd(musicCost)}`,
            hint: musicBlocked ?? (musicFrom === 'library' ? 'A track from your library whose mood fits the script.' : 'An original instrumental track (ElevenLabs).'),
          })}
          {check('AI opening clip', Boolean(hook), setHook, {
            disabled: Boolean(hookBlocked) && !hook,
            note: `~${usd(hookCost)}`,
            hint: hookBlocked ?? 'The first scene made by AI (fal.ai).',
          })}
          {chosenCost > 0 && premium && <p className="text-xs text-muted-foreground sm:col-span-2">Premium for this video: about {usd(chosenCost)} of the {usd(premium.remainingUsd)} left this month.</p>}
        </div>
      )}

      {running && (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="h-1.5 overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary transition-[width] duration-700" style={{ width: `${Math.max(job.progress, 3)}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">
              {job.progress}% · {job.step}
            </p>
          </div>
          <Button size="sm" variant="outline" className="h-7 shrink-0" needs="write" disabled={stopping} onClick={stop}>
            {stopping ? <Loader2 className="animate-spin" /> : <Square />} Stop
          </Button>
        </div>
      )}
      {job?.status === 'stopped' && <p className="text-xs text-muted-foreground">Stopped. Nothing on the piece changed.</p>}
      {job?.status === 'failed' && <p className="text-xs text-red-600 [overflow-wrap:anywhere] dark:text-red-400">{job.error}</p>}
    </div>
  );
}
