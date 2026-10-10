import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Clapperboard, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { premiumBlocker, usd } from './premium';

/**
 * Make the video for a Reel, Short or YouTube piece (M8 video engine): the script spoken in the brand's
 * voice over free stock footage, with captions, the logo and the end card. It renders in the background;
 * this polls its progress and refreshes the piece when the video is attached.
 */

/** What the video will be, in words, for the choices made. */
function describe(voice, captions) {
  if (voice && captions) return 'The script spoken in your brand voice over free stock footage, with captions';
  if (voice) return 'The script spoken in your brand voice over free stock footage, without captions';
  if (captions) return 'Free stock footage with the script as captions, timed for reading with the sound off';
  return 'Free stock footage with each scene\'s on-screen line only, at the lengths the script planned';
}

/** Whether a piece has a script to make a video from (the server decides the details). */
export const hasVideoScript = (content) => (content.body?.scenes?.length ?? 0) > 0 || (content.body?.chapters?.length ?? 0) > 0;

export function VideoMaker({ siteId, content, onChanged }) {
  const [job, setJob] = useState(null);
  const [starting, setStarting] = useState(false);
  // null until the brand kit's defaults are known
  const [voice, setVoice] = useState(null);
  const [captions, setCaptions] = useState(null);
  const [hook, setHook] = useState(null);
  const [music, setMusic] = useState(null);
  const [premium, setPremium] = useState(null);
  // What "Background music" uses: the free library, ElevenLabs (paid), or 'missing' (no tracks, no ElevenLabs)
  const [musicPlan, setMusicPlan] = useState(null);
  const timer = useRef(null);
  const hasVideo = (content.media ?? []).some((item) => item.kind === 'video' && item.url);
  const long = (content.body?.chapters?.length ?? 0) > 0;

  // Pick up a render already going (opened again mid-way), then follow it
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const { job: next, defaults, premium: status, music: musicNext } = await api.videoJob(siteId, content.id);
        if (!alive) return;
        setJob(next);
        setVoice((current) => current ?? defaults?.voice ?? true);
        setCaptions((current) => current ?? defaults?.captions ?? true);
        setHook((current) => current ?? defaults?.hook ?? false);
        setMusic((current) => current ?? defaults?.music ?? false);
        setPremium(status ?? null);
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
      toast.success('The video is ready');
      onChanged();
    }
    if (job && watched.current === job.id && job.status === 'failed') watched.current = null;
  }, [job, onChanged]);

  const start = async () => {
    setStarting(true);
    try {
      setJob(await api.startVideo(siteId, content.id, { voice: voice !== false, captions: captions !== false, hook: Boolean(hook), music: Boolean(music) }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStarting(false);
    }
  };

  const running = job && ['queued', 'running'].includes(job.status);
  // What the premium options would cost, from the script's planned length
  const plannedSeconds = (content.body?.scenes ?? []).reduce((sum, scene) => sum + (Number(scene.seconds) || 4), 0) + (content.body?.chapters?.length ?? 0) * 60 + 2.5;
  const hookCost = premium ? 4 * premium.prices.clipPerSecond : 0;
  const musicFrom = musicPlan?.source ?? 'elevenlabs';
  const musicCost = premium && musicFrom === 'elevenlabs' ? (Math.max(10, plannedSeconds) / 60) * premium.prices.musicPerMinute : 0;
  const hookBlocked = premiumBlocker(premium, 'fal');
  const musicBlocked = musicFrom === 'library' ? null : musicFrom === 'missing' ? 'Add tracks to the music library (Brand → Brand kit → Music for videos)' : premiumBlocker(premium, 'elevenlabs');
  // A paid voice (Sarvam, ElevenLabs) is priced by the characters it says; Google's is free
  const voiceProvider = premium?.voiceProvider ?? 'google';
  const voiceRate = premium ? (voiceProvider === 'sarvam' ? premium.prices.sarvamPerThousandChars ?? 0.04 : voiceProvider === 'elevenlabs' ? premium.prices.voicePerThousandChars : 0) : 0;
  const spokenCharacters = [...(content.body?.scenes ?? []).map((scene) => scene.voiceover ?? ''), ...(content.body?.chapters ?? []).map((chapter) => chapter.script ?? ''), content.body?.hook ?? ''].join(' ').length;
  const voiceCost = voice !== false ? (spokenCharacters / 1000) * voiceRate : 0;
  const voiceLabel = { sarvam: 'Sarvam', elevenlabs: 'ElevenLabs' }[voiceProvider];
  const chosenCost = (hook ? hookCost : 0) + (music ? musicCost : 0) + voiceCost;
  return (
    <div className="space-y-2 rounded-md border bg-card p-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">Make the video</div>
          <p className="text-xs text-muted-foreground">
            {describe(voice !== false, captions !== false)}, your logo and the end card. {voiceCost > 0 ? `The ${voiceLabel} voice is paid` : 'Free'}; {long ? 'a few minutes' : 'about a minute'}.
          </p>
        </div>
        <Button size="sm" needs="write" disabled={running || starting} onClick={start}>
          {running || starting ? <Loader2 className="animate-spin" /> : hasVideo ? <RotateCcw /> : <Clapperboard />} {hasVideo ? 'Make it again' : 'Make the video'}
        </Button>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <input type="checkbox" className="size-3.5 accent-primary" checked={voice !== false} disabled={running} onChange={(event) => setVoice(event.target.checked)} />
          Voiceover{voiceLabel ? <span className="text-muted-foreground"> ({voiceLabel} ~{usd((spokenCharacters / 1000) * voiceRate)})</span> : null}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <input type="checkbox" className="size-3.5 accent-primary" checked={captions !== false} disabled={running} onChange={(event) => setCaptions(event.target.checked)} />
          Captions
        </label>
        <label className={cn('flex items-center gap-2 text-xs', hookBlocked && !hook ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer')} title={hookBlocked ?? 'The first scene made by AI (fal.ai) from what the script says is filmed'}>
          <input type="checkbox" className="size-3.5 accent-primary" checked={Boolean(hook)} disabled={running || (Boolean(hookBlocked) && !hook)} onChange={(event) => setHook(event.target.checked)} />
          AI opening clip <span className="text-muted-foreground">~{usd(hookCost)}</span>
        </label>
        <label className={cn('flex items-center gap-2 text-xs', musicBlocked && !music ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer')} title={musicBlocked ?? (musicFrom === 'library' ? 'A track from your music library whose mood fits the script, quietly under the voice' : 'An original instrumental track under the video (ElevenLabs)')}>
          <input type="checkbox" className="size-3.5 accent-primary" checked={Boolean(music)} disabled={running || (Boolean(musicBlocked) && !music)} onChange={(event) => setMusic(event.target.checked)} />
          Background music <span className="text-muted-foreground">{musicFrom === 'library' ? '(free, your library)' : musicFrom === 'missing' ? '(add tracks first)' : `~${usd(musicCost)}`}</span>
        </label>
      </div>
      {(hookBlocked || (musicBlocked && musicFrom === 'elevenlabs')) && premium && !premium.budgetUsd && (
        <p className="text-xs text-muted-foreground">Premium options (paid) open once a monthly budget is set in Brand → Brand kit, with the fal.ai and ElevenLabs keys in Settings → Marketing.</p>
      )}
      {chosenCost > 0 && premium && (
        <p className="text-xs text-muted-foreground">
          Premium for this video: about {usd(chosenCost)} of the {usd(premium.remainingUsd)} left this month.
        </p>
      )}
      {running && (
        <div className="space-y-1">
          <div className="h-1.5 overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-[width] duration-700" style={{ width: `${Math.max(job.progress, 3)}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {job.progress}% · {job.step}
          </p>
        </div>
      )}
      {job?.status === 'failed' && <p className="text-xs text-red-600 [overflow-wrap:anywhere] dark:text-red-400">{job.error}</p>}
    </div>
  );
}
