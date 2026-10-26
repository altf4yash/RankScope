import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, Copy, ExternalLink, Film, ImageIcon, Loader2, Sparkles, Square, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/confirm';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { MANUAL_TOOLS, TOOLS_CHECKED } from '@/lib/manualTools';
import { cn } from '@/lib/utils';

/**
 * The Manual tab: when the agent's picture or video is not liked, anyone can make it themselves. Copy a ready prompt,
 * paste it into a free AI tool, and upload the result here; the logo and contact strip (and a slide's text) can be
 * added by the app. The prompts are written on request (one AI call) and kept with the piece.
 */
export function ManualMaker({ siteId, content, editable, onChanged }) {
  const prompts = content.manualPrompts;
  const [writing, setWriting] = useState(false);
  const blocked = useBlockedReason('write');
  const refreshing = Boolean(prompts?.refreshing);
  const stale = prompts && !refreshing && prompts.version !== content.version;
  const pictures = refreshing ? [] : (prompts?.items ?? []).filter((item) => item.kind !== 'video');
  const video = refreshing ? null : (prompts?.items ?? []).find((item) => item.kind === 'video');

  // After a rewrite the server writes the prompts again for the new version: follow it until they are there
  useEffect(() => {
    if (!refreshing) return undefined;
    const timer = setInterval(onChanged, 4000);
    return () => clearInterval(timer);
  }, [refreshing, onChanged]);

  const write = async () => {
    setWriting(true);
    try {
      await api.writeManualPrompts(siteId, content.id);
      toast.success('Prompts ready');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWriting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-primary/5 p-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" /> Make it yourself
        </div>
        <p className="mt-1 text-[13px] text-muted-foreground">Not happy with the picture or video the agent made? Make your own in a free AI tool with a ready prompt, then upload it here.</p>
        <ol className="mt-2.5 grid gap-1.5 text-[13px] sm:grid-cols-3">
          {['Copy a prompt below', 'Open a free tool and paste it', 'Download the result and upload it here'].map((step, index) => (
            <li key={step} className="flex items-center gap-2">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      </div>

      {!prompts ? (
        <div className="space-y-2 rounded-lg border border-dashed p-4 text-center">
          <p className="text-[13px] text-muted-foreground">The agent writes a polished prompt for each picture, slide and video scene of this piece.</p>
          <Button size="sm" needs="write" disabled={writing} onClick={write}>
            {writing ? <Loader2 className="animate-spin" /> : <Sparkles />} {writing ? 'Writing the prompts…' : 'Write the prompts'}
          </Button>
          <p className="text-[11px] text-muted-foreground">About 1–2¢ of AI, once. They are kept with this piece.</p>
        </div>
      ) : refreshing ? (
        <div className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin" /> The piece was rewritten: writing the prompts again for the new version…
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Prompts written {timeAgo(prompts.at)}
              {stale && <span className="ml-1 text-amber-700 dark:text-amber-400">· for version {prompts.version}; the piece has changed since</span>}
            </span>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="write" disabled={writing} onClick={write}>
              {writing ? <Loader2 className="animate-spin" /> : <Sparkles />} Write them again
            </Button>
          </div>
          {prompts.setAside > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {prompts.setAside} of your clips were for scenes the rewrite changed, so they were set aside: upload new clips for those scenes.
            </p>
          )}
        </div>
      )}

      {pictures.length > 0 && <ToolGrid title="Free tools for pictures" tools={MANUAL_TOOLS.picture} />}
      {pictures.map((item) => (
        <PictureJob key={item.id} siteId={siteId} content={content} item={item} editable={editable && !blocked} onChanged={onChanged} />
      ))}
      {video && <VideoJob siteId={siteId} content={content} item={video} editable={editable && !blocked} onChanged={onChanged} />}
      {prompts && <p className="text-[11px] text-muted-foreground">Free plans were checked in {TOOLS_CHECKED} and change often; each tool shows its current limits when you sign in.</p>}
    </div>
  );
}

/** Copies text, with a toast either way. */
function copy(text, what = 'Copied') {
  navigator.clipboard
    .writeText(text ?? '')
    .then(() => toast.success(what))
    .catch(() => toast.error('Could not copy; select the text instead'));
}

/** The free tools for one step, each opening in a new tab: the best three first, the rest a click away. */
function ToolGrid({ title, tools }) {
  const [all, setAll] = useState(false);
  const shown = all ? tools : tools.slice(0, 3);
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        {shown.map((tool) => (
          <a key={tool.name} href={tool.url} target="_blank" rel="noreferrer" className="group flex min-w-0 items-start gap-2 rounded-md border bg-card px-2.5 py-2 hover:border-primary/40 hover:bg-primary/5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-[13px] font-medium">{tool.name}</span>
                <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">{tool.free}</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{tool.note}</p>
            </div>
            <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
          </a>
        ))}
      </div>
      {tools.length > 3 && (
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setAll((current) => !current)}>
          {all ? 'Show fewer' : `${tools.length - 3} more free tools`}
        </button>
      )}
    </div>
  );
}

/** A prompt in a box: a few lines until opened, and a big Copy button. */
function PromptBox({ text, label = 'Copy prompt' }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1.5">
      <div className="rounded-md bg-muted/50 p-2.5 text-[12.5px] leading-relaxed">
        <p className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', !open && 'line-clamp-4')}>{text}</p>
        {text.length > 280 && (
          <button type="button" className="mt-1 text-xs font-medium text-primary hover:underline" onClick={() => setOpen((current) => !current)}>
            {open ? 'Show less' : 'Show the whole prompt'}
          </button>
        )}
      </div>
      <Button size="sm" variant="outline" className="h-8" onClick={() => copy(text, 'Prompt copied: paste it into the tool')}>
        <Copy /> {label}
      </Button>
    </div>
  );
}

const COPY_TIP = 'That tool does not let its picture be dragged out. Right-click the picture → Copy image, then click the upload box here and press Ctrl+V.';

/**
 * Where the result goes: drop a file, drag a picture straight from the tool's tab, or copy it there (right-click →
 * Copy image) and press Ctrl+V here; "choose a file" for everything else. A dragged picture often arrives only as its
 * link: a public one is fetched by the server (`onLink`); a tool that keeps it private gets the copy-and-paste tip.
 */
export function DropZone({ title, kind = 'image', disabled, onFile, onLink }) {
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState(null);
  const busy = progress !== null;
  const accept = kind === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp';
  const run = async (work) => {
    setProgress(0);
    try {
      await work(setProgress);
    } finally {
      setProgress(null);
    }
  };
  const take = async (data) => {
    const file = [...(data?.files ?? [])][0] ?? [...(data?.items ?? [])].find((entry) => entry.kind === 'file')?.getAsFile();
    if (file) return run((onProgress) => onFile(file, onProgress));
    if (kind === 'video') return toast.error('Drop the video file itself, or choose it from your computer.');
    const html = data?.getData?.('text/html') ?? '';
    const listed = (data?.getData?.('text/uri-list') || data?.getData?.('text/plain') || '').split('\n').find((line) => line.trim() && !line.startsWith('#'));
    const src = (/<img[^>]+src="([^"]+)"/i.exec(html)?.[1] ?? listed ?? '').replace(/&amp;/g, '&').trim();
    if (!src) return toast.error('Nothing to upload there. Drop a picture, or copy it and press Ctrl+V.');
    if (src.startsWith('data:image/')) {
      const blob = await (await fetch(src)).blob();
      return run((onProgress) => onFile(new File([blob], `pasted.${blob.type.split('/')[1] || 'png'}`, { type: blob.type }), onProgress));
    }
    if (!/^https?:\/\//i.test(src)) return toast.error(COPY_TIP, { duration: 9000 });
    return run(() => onLink(src));
  };
  const off = disabled || busy;
  return (
    <div
      role="button"
      tabIndex={off ? -1 : 0}
      aria-disabled={off}
      aria-label={`${title}: drop, paste or choose a file`}
      onDragOver={(event) => {
        if (off) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!off) take(event.dataTransfer);
      }}
      onPaste={(event) => {
        if (off) return;
        event.preventDefault();
        take(event.clipboardData);
      }}
      className={cn(
        'rounded-lg border-2 border-dashed px-3 py-3.5 text-center outline-none transition-colors focus-visible:border-primary focus-visible:bg-primary/5',
        over ? 'border-primary bg-primary/5' : 'border-muted-foreground/25',
        off && 'opacity-60',
      )}
    >
      {busy ? (
        <div className="mx-auto max-w-60 space-y-1.5">
          <div className="flex items-center justify-center gap-1.5 text-[13px] font-medium">
            <Loader2 className="size-4 animate-spin" /> Uploading {Math.round(progress * 100)}%
          </div>
          <div className="h-1 overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-center gap-1.5 text-[13px] font-medium">
            <Upload className="size-4 text-primary" /> {title}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {/* A phone can neither drag between tabs nor press Ctrl+V: it gets the file picker alone */}
            <span className="hidden sm:inline">{kind === 'video' ? 'Drag the video file here, or ' : 'Drag it here from the tool, or copy it there and press Ctrl+V here, or '}</span>
            <label className={cn('font-medium text-primary underline-offset-2', off ? 'cursor-not-allowed' : 'cursor-pointer hover:underline')}>
              <span className="sm:hidden">Choose a file</span>
              <span className="hidden sm:inline">choose a file</span>
              <input
                type="file"
                accept={accept}
                className="sr-only"
                disabled={off}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) run((onProgress) => onFile(file, onProgress));
                }}
              />
            </label>
          </p>
        </>
      )}
    </div>
  );
}

/** One picture or slide: what is on the piece now, the prompt, the words to check, and the upload. */
function PictureJob({ siteId, content, item, editable, onChanged }) {
  const [brand, setBrand] = useState(true);
  const current = (content.media ?? [])[item.index];
  const shown = current?.url && current.kind !== 'video' ? current : null;
  const slide = item.kind === 'slide';
  const done = () => {
    toast.success(brand ? 'Uploaded, with your logo and contact strip' : 'Uploaded');
    onChanged();
  };
  const upload = async (file, onProgress) => {
    if (!file.type.startsWith('image/')) return toast.error('Choose a picture (JPEG, PNG or WebP).');
    try {
      await api.uploadManualMedia(siteId, content.id, item.index, file, { brand }, onProgress);
      done();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const fromLink = async (url) => {
    try {
      await api.manualFromLink(siteId, content.id, item.index, url, { brand });
      done();
    } catch (err) {
      toast.error(err.message, { duration: 9000 });
    }
  };
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <ImageIcon className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">{item.title}</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{item.ratio}</span>
          </div>
          {item.words?.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Check the spelling of:</span> {item.words.map((word) => `“${word}”`).join(' · ')}
            </p>
          )}
        </div>
        {shown && (
          <a href={shown.url} target="_blank" rel="noreferrer" className="shrink-0" title="On the piece now">
            <img src={shown.url} alt="" className="h-16 w-auto rounded-md border object-cover" loading="lazy" />
          </a>
        )}
      </div>
      <div className="mt-2.5 space-y-3">
        <PromptBox text={item.prompt} />
        <div className="space-y-2 border-t pt-3">
          <DropZone title={shown ? 'Your picture, to replace this one' : 'Your picture'} disabled={!editable} onFile={upload} onLink={fromLink} />
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={brand} onChange={(event) => setBrand(event.target.checked)} />
            Add my logo and contact strip{slide && item.body ? ', and the slide’s text' : ''}
          </label>
        </div>
      </div>
    </div>
  );
}

/**
 * The video: a prompt per scene for a clip tool and a box for the person's clip on each scene, then "Make my video":
 * the app's own video engine joins the clips and adds the voice, captions, logo, music and end card (the user,
 * 2026-10-23: no separate editing app and second upload). A finished video made elsewhere can still be uploaded.
 */
function VideoJob({ siteId, content, item, editable, onChanged }) {
  const current = (content.media ?? []).find((entry) => entry.kind === 'video' && entry.url);
  const withClips = item.scenes.filter((scene) => scene.clip?.url).length;
  const [job, setJob] = useState(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const making = job && ['queued', 'running'].includes(job.status);

  // A video started earlier keeps going on the server when the dialog closes: opened again, the tab picks it up
  // (found 2026-10-23: reopening showed "Make my video" while the video was half made)
  useEffect(() => {
    let alive = true;
    api
      .videoJob(siteId, content.id)
      .then(({ job: running }) => alive && running && ['queued', 'running'].includes(running.status) && setJob(running))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [siteId, content.id]);

  // Follow the video while it is made; when it is done it is on the piece
  useEffect(() => {
    if (!making) return undefined;
    const timer = setInterval(async () => {
      try {
        const { job: latest } = await api.videoJob(siteId, content.id);
        setJob(latest);
        if (latest?.status === 'done') {
          toast.success('Your video is on the piece');
          onChanged();
        }
        if (latest?.status === 'stopped') {
          toast('Video stopped. Your clips are kept.');
          onChanged();
        }
        if (latest?.status === 'failed') toast.error(`The video could not be made: ${latest.error}`);
      } catch {
        // The next tick tries again
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [making, siteId, content.id, onChanged]);

  const stop = async () => {
    if (!(await confirmAction({ title: 'Stop making this video?', description: 'The video made so far is discarded. Your clips, the prompts and the piece stay as they are, and you can make it again any time.', confirmLabel: 'Stop' }))) return;
    setStopping(true);
    try {
      setJob(await api.stopVideo(siteId, content.id));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStopping(false);
    }
  };

  const clipUpload = (scene) => async (file, onProgress) => {
    if (!file.type.startsWith('video/')) return toast.error('Choose the scene’s video clip (MP4 or MOV).');
    try {
      await api.uploadSceneClip(siteId, content.id, scene.number, file, onProgress);
      toast.success(`Clip added to scene ${scene.number}`);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const removeClip = async (scene) => {
    try {
      await api.removeSceneClip(siteId, content.id, scene.number);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const make = async () => {
    setStarting(true);
    try {
      setJob(await api.makeManualVideo(siteId, content.id));
      // The content list shows the video's progress on this piece's row, the dialog open or not
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStarting(false);
    }
  };
  const uploadFinished = async (file, onProgress) => {
    if (!file.type.startsWith('video/')) return toast.error('Choose the finished video (MP4 or MOV).');
    try {
      await api.uploadManualMedia(siteId, content.id, item.index, file, { brand: false }, onProgress);
      toast.success('Video uploaded');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <Step number="1" title={`Make each scene (${item.scenes.length})`} hint={`Paste a scene's prompt into a clip tool (${item.ratio === '9:16' ? 'choose vertical 9:16' : `choose ${item.ratio}`}), then drop the clip into that scene below.`}>
        <ToolGrid title="Free tools for clips" tools={MANUAL_TOOLS.clip} />
        <ol className="space-y-2">
          {item.scenes.map((scene) => (
            <li key={scene.number} className="rounded-lg border bg-card p-3">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <Film className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">Scene {scene.number}</span>
                {scene.seconds && <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{scene.seconds}s</span>}
                {scene.clip?.url && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="size-3" /> Your clip
                  </span>
                )}
              </div>
              {scene.voiceover && <p className="mb-2 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={scene.voiceover}>Voice: “{scene.voiceover}”</p>}
              <PromptBox text={scene.prompt} label="Copy scene prompt" />
              <div className="mt-2.5 border-t pt-2.5">
                {scene.clip?.url ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <video src={scene.clip.url} muted playsInline preload="metadata" controls className="h-24 w-auto rounded-md border bg-black" />
                    <div className="text-xs text-muted-foreground">
                      {scene.clip.seconds ? `${Math.round(scene.clip.seconds)}s` : 'Clip'}
                      {scene.clip.width && scene.clip.height ? ` · ${scene.clip.width}×${scene.clip.height}` : ''}
                    </div>
                    <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="write" disabled={!editable || making} onClick={() => removeClip(scene)}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <DropZone kind="video" title={`Your clip for scene ${scene.number}`} disabled={!editable || making} onFile={clipUpload(scene)} onLink={() => {}} />
                )}
              </div>
            </li>
          ))}
        </ol>
      </Step>
      <Step number="2" title="Make my video" hint="The app joins your clips in order and adds the voiceover, captions, music, your logo and the end card from your Brand kit. A scene without your clip gets stock footage or a picture.">
        {making ? (
          <div className="flex max-w-md items-end gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[13px] font-medium">
                <Loader2 className="size-4 shrink-0 animate-spin" /> <span className="truncate">{job.step || 'Making the video'}</span> · {job.progress}%
              </div>
              <div className="h-1.5 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-[width]" style={{ width: `${job.progress}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">You can close this window: the video keeps being made, and the content list shows its progress.</p>
            </div>
            <Button size="sm" variant="outline" className="h-8 shrink-0" needs="write" disabled={stopping} onClick={stop}>
              {stopping ? <Loader2 className="animate-spin" /> : <Square />} Stop
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" needs="write" disabled={!editable || starting || !withClips} onClick={make}>
              {starting ? <Loader2 className="animate-spin" /> : <Film />} Make my video
            </Button>
            <span className="text-xs text-muted-foreground">
              {withClips ? `${withClips} of ${item.scenes.length} scenes have your clips` : 'Add at least one clip above first'}
            </span>
            {current && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                <Check className="size-3.5" /> This piece has a video (making a new one replaces it)
              </span>
            )}
          </div>
        )}
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setElsewhere((open) => !open)}>
          {elsewhere ? 'Hide' : 'Already made the whole video in another app? Upload it instead'}
        </button>
        {elsewhere && (
          <div className="space-y-2">
            <DropZone kind="video" title="Your finished video" disabled={!editable || making} onFile={uploadFinished} onLink={() => {}} />
            {item.voiceover && (
              <Button size="sm" variant="outline" className="h-8" onClick={() => copy(item.voiceover, 'Voiceover copied')}>
                <Copy /> Copy the voiceover
              </Button>
            )}
            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <AlertTriangle className="mt-px size-3 shrink-0" /> A trending song added inside another app may be muted on Instagram and Facebook; use its free library music.
            </p>
          </div>
        )}
      </Step>
    </div>
  );
}

function Step({ number, title, hint, children }) {
  return (
    <section className="space-y-2">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">{number}</span>
        <div className="min-w-0">
          <div className="text-sm font-semibold">{title}</div>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      <div className="space-y-2 pl-7">{children}</div>
    </section>
  );
}
