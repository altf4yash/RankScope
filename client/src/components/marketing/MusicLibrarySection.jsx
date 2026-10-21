import { useRef, useState } from 'react';
import { ExternalLink, Loader2, Music, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/confirm';
import { api } from '@/lib/api';

/**
 * Brand → Brand kit → Music for videos: the site's own library of licensed tracks, each with a mood. Videos
 * get the track whose mood fits their script, free. Uploading adds a track at once; names, moods, sources,
 * licence links and removals are saved with the kit. Trending songs are not here on purpose: the platforms
 * license them only inside their apps.
 */

const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';
const minutes = (seconds) => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}` : '—');

export function MusicLibrarySection({ siteId, data, draft, setDraft, onUploaded, blocked }) {
  const [uploading, setUploading] = useState(null);
  const [mood, setMood] = useState('warm');
  const picker = useRef(null);
  const tracks = draft.music ?? [];
  const moods = data.musicMoods ?? [];
  const setTrack = (url, patch) => setDraft((current) => ({ ...current, music: current.music.map((track) => (track.url === url ? { ...track, ...patch } : track)) }));

  const upload = async (file) => {
    if (!file) return;
    if (file.type && !file.type.startsWith('audio/')) return toast.error('Choose an audio file: MP3, M4A, WAV or OGG.');
    setUploading(0);
    try {
      onUploaded(await api.uploadBrandMusic(siteId, file, { mood }, setUploading));
      toast.success('Track added. Add where it came from and its licence link, then save.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(null);
    }
  };

  const remove = async (track) => {
    const ok = await confirmAction({
      title: `Remove "${track.name}"?`,
      description: 'New videos stop using it once the kit is saved. Videos already made keep their music.',
      confirmLabel: 'Remove',
    });
    if (ok) setDraft((current) => ({ ...current, music: current.music.filter((entry) => entry.url !== track.url) }));
  };

  return (
    <section className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium">
            <Music className="size-3.5" /> Music for videos
          </h3>
          <p className="text-xs text-muted-foreground">
            Your own tracks, played quietly under the voice and faded in and out. Each video gets the track whose mood fits its script. Free.
          </p>
        </div>
        <select
          aria-label="Background music for videos"
          value={draft.musicSource ?? 'none'}
          disabled={Boolean(blocked)}
          onChange={(event) => setDraft((current) => ({ ...current, musicSource: event.target.value }))}
          className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px] sm:w-auto"
        >
          {(data.musicSources ?? []).map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
      </div>
      {draft.musicSource === 'library' && !tracks.length && <p className="text-xs text-amber-700 dark:text-amber-400">Add at least one track; until then videos are made without music.</p>}
      {draft.musicSource === 'fal' && (
        <p className="text-xs text-muted-foreground">
          Each video gets a new instrumental made for its mood (warm, calm, upbeat or serious), about $0.10 from the monthly premium budget. Needs the fal.ai key (Settings → Marketing → Media) and a budget on the Premium tab.
        </p>
      )}

      {tracks.length > 0 && (
        <ul className="divide-y rounded-md border">
          {tracks.map((track) => (
            <li key={track.url} className="space-y-2 p-2.5">
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <input aria-label="Track name" value={track.name} maxLength={120} disabled={Boolean(blocked)} onChange={(event) => setTrack(track.url, { name: event.target.value })} className={field} />
                <select aria-label="Mood" value={track.mood} disabled={Boolean(blocked)} onChange={(event) => setTrack(track.url, { mood: event.target.value })} className={`${field} sm:w-56`}>
                  {moods.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs tabular-nums text-muted-foreground">{minutes(track.seconds)}</span>
                  <Button size="icon" variant="ghost" className="size-8" needs="write" aria-label={`Remove ${track.name}`} onClick={() => remove(track)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
              <audio controls preload="none" src={track.url} className="h-8 w-full" />
              <div className="grid gap-2 sm:grid-cols-2">
                <input aria-label="Where it came from" value={track.source ?? ''} maxLength={80} placeholder="Where it came from, e.g. Pixabay Music" disabled={Boolean(blocked)} onChange={(event) => setTrack(track.url, { source: event.target.value })} className={field} />
                <div className="flex min-w-0 items-center gap-1.5">
                  <input aria-label="Licence link" value={track.licenceUrl ?? ''} maxLength={300} placeholder="Licence or track page link (proof if a platform flags it)" disabled={Boolean(blocked)} onChange={(event) => setTrack(track.url, { licenceUrl: event.target.value.trim() })} className={field} />
                  {/^https?:\/\//.test(track.licenceUrl ?? '') && (
                    <a href={track.licenceUrl} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Open the licence">
                      <ExternalLink className="size-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">New track&apos;s mood</span>
        <select aria-label="Mood of the next track" value={mood} disabled={Boolean(blocked) || uploading !== null} onChange={(event) => setMood(event.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-[13px]">
          {moods.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
        <input
          ref={picker}
          type="file"
          accept="audio/*,.mp3,.m4a,.wav,.ogg"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            upload(file);
          }}
        />
        <Button size="sm" variant="outline" needs="write" disabled={uploading !== null || tracks.length >= (data.musicMax ?? 30)} onClick={() => picker.current?.click()}>
          {uploading !== null ? <Loader2 className="animate-spin" /> : <Upload />} {uploading !== null ? `Uploading ${Math.round(uploading * 100)}%` : 'Add a track'}
        </Button>
        <span className="text-[11px] text-muted-foreground">
          {tracks.length}/{data.musicMax ?? 30} tracks · MP3, M4A, WAV or OGG, up to 30 MB
        </span>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Use music licensed for business use: <a className="underline" href="https://pixabay.com/music/" target="_blank" rel="noreferrer">Pixabay Music</a> or{' '}
        <a className="underline" href="https://mixkit.co/free-stock-music/" target="_blank" rel="noreferrer">Mixkit</a> (free, no credit needed), or YouTube Audio Library tracks marked
        &ldquo;no attribution required&rdquo;. Never film or chart songs: the platforms mute or block them. For a trending sound, post the Reel by hand and add the sound in the app.
      </p>
    </section>
  );
}
