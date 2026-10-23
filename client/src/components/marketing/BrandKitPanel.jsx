import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Save, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { PremiumKitSection, usePremiumStatus, VoiceChoice } from './PremiumKitSection';
import { MusicLibrarySection } from './MusicLibrarySection';
import { ReferenceDesigns } from './ReferenceDesigns';
import { confirmAction } from '@/components/confirm';
import { useAssistantFields, useDataChanged } from '@/lib/assistant';

/**
 * Brand → Brand kit (M8), in five tabs: Look (logo, colours, fonts; the preview is drawn by the server from
 * the unsaved kit, with the code that draws the real slides and cards), Automatic media, Video (voice, captions,
 * music), Premium (the paid budget) and Design references (agency posts the designs follow; saved on their own).
 */

const COLORS = [
  { key: 'primary', label: 'Primary', hint: 'Bold slides, badges' },
  { key: 'accent', label: 'Accent', hint: 'Highlight bars, the call-to-action pill' },
  { key: 'dark', label: 'Dark', hint: 'Headings, the last slide' },
  { key: 'light', label: 'Light', hint: 'Background of light slides' },
];
const ASPECTS = ['4:5', '1:1', '16:9'];
/** The kit in four parts, so each screenful is about one thing. */
const SECTIONS = [
  { id: 'look', label: 'Look' },
  { id: 'auto', label: 'Automatic media' },
  { id: 'video', label: 'Video' },
  { id: 'premium', label: 'Premium' },
  { id: 'references', label: 'Design references' },
];
const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';
const editable = (kit) => ({
  colors: kit.colors,
  fonts: kit.fonts,
  voice: kit.voice,
  videoVoice: kit.videoVoice !== false,
  videoCaptions: kit.videoCaptions !== false,
  videoCaptionStyle: kit.videoCaptionStyle ?? 'kinetic',
  videoStyle: kit.videoStyle ?? 'standard',
  autoMedia: kit.autoMedia !== false,
  autoPhotoSource: kit.autoPhotoSource ?? 'stock',
  premiumMonthlyUsd: kit.premiumMonthlyUsd ?? 0,
  musicSource: kit.musicSource ?? (kit.videoMusic ? 'elevenlabs' : 'none'),
  music: kit.music ?? [],
  videoHookClip: Boolean(kit.videoHookClip),
  setting: kit.setting ?? '',
  footer: kit.footer,
  handle: kit.handle,
  phone: kit.phone ?? '',
  tagline: kit.tagline ?? '',
});

/** "#0a773c", "0A773C" or "#fff" as "#0a773c"; null while it is not a whole colour yet. */
function toHex(text) {
  let value = String(text ?? '').trim().toLowerCase();
  if (!value.startsWith('#')) value = `#${value}`;
  if (/^#[0-9a-f]{3}$/.test(value)) value = `#${[...value.slice(1)].map((c) => c + c).join('')}`;
  return /^#[0-9a-f]{6}$/.test(value) ? value : null;
}

/**
 * A hex code typed by hand: it keeps its own text while it is being typed and applies a colour only
 * once it has all six digits, so the swatch and the preview never see "#0a7" (which is itself a short
 * colour, and would be expanded mid-typing). A three-digit code counts when the box is left.
 */
function HexInput({ label, value, disabled, onChange }) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  const valid = toHex(text) !== null;
  return (
    <input
      aria-label={`${label} hex code`}
      value={text}
      disabled={disabled}
      aria-invalid={!valid}
      onFocus={() => (focused.current = true)}
      onChange={(event) => {
        setText(event.target.value);
        if (/^#?[0-9a-f]{6}$/i.test(event.target.value.trim())) {
          const hex = toHex(event.target.value);
          if (hex !== value) onChange(hex);
        }
      }}
      onBlur={() => {
        focused.current = false;
        const hex = toHex(text);
        if (hex && hex !== value) onChange(hex);
        setText(hex ?? value);
      }}
      className={cn('h-7 w-24 rounded-md border bg-background px-2 font-mono text-xs', valid ? 'border-input' : 'border-red-400')}
    />
  );
}

export function BrandKitPanel({ siteId }) {
  const blocked = useBlockedReason('write');
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(null);
  const [preview, setPreview] = useState({ url: null, template: 'poster', aspect: '4:5', loading: false, error: null });
  const previewUrl = useRef(null);
  const [section, setSection] = useState('look');
  const premiumStatus = usePremiumStatus(siteId);

  const loadKit = useCallback(
    () =>
      api
        .brandKit(siteId)
        .then((next) => {
          setData(next);
          setDraft(editable(next.kit));
        })
        .catch((err) => toast.error(err.message)),
    [siteId],
  );
  useEffect(() => {
    loadKit();
  }, [loadKit]);

  const dirty = useMemo(() => data && draft && JSON.stringify(draft) !== JSON.stringify(editable(data.kit)), [data, draft]);
  // The assistant set the logo or colours: shown at once. Unsaved edits here are kept (a reload would lose them),
  // so the kit is re-read only while the form is unchanged
  const dirtyNow = useRef(false);
  dirtyNow.current = Boolean(dirty);
  useDataChanged('brand', () => {
    if (!dirtyNow.current) loadKit();
  });

  // Redraw the preview a moment after the last change (the server draws it from the unsaved kit)
  useEffect(() => {
    if (!draft || blocked) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setPreview((current) => ({ ...current, loading: true, error: null }));
      try {
        const url = await api.previewBrandKit(siteId, { kit: draft, template: preview.template, aspect: preview.aspect });
        if (cancelled) return URL.revokeObjectURL(url);
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
        previewUrl.current = url;
        setPreview((current) => ({ ...current, url, loading: false }));
      } catch (err) {
        if (!cancelled) setPreview((current) => ({ ...current, loading: false, error: err.message }));
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [siteId, draft, preview.template, preview.aspect, blocked, data?.kit.logo?.url]);

  useEffect(() => () => previewUrl.current && URL.revokeObjectURL(previewUrl.current), []);

  // Saved from the latest draft: the assistant's "Apply & save" saves right after applying
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const save = async () => {
    setBusy('save');
    try {
      const next = await api.saveBrandKit(siteId, draftRef.current);
      setData(next);
      setDraft(editable(next.kit));
      toast.success('Brand kit saved');
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const put = (key) => (value) => setDraft((current) => (current ? { ...current, [key]: String(value) } : current));
  useAssistantFields(
    draft
      ? [
          { id: 'kit.footer', label: 'Brand kit: footer line printed on every image', value: draft.footer ?? '', limit: 120, apply: put('footer') },
          // A handle and a phone number belong to the business: only what it gave
          { id: 'kit.handle', label: 'Brand kit: social handle', value: draft.handle ?? '', limit: 60, fact: true, apply: put('handle') },
          { id: 'kit.phone', label: 'Brand kit: phone on the poster', value: draft.phone ?? '', limit: 30, fact: true, apply: put('phone') },
          { id: 'kit.tagline', label: 'Brand kit: tagline beside the logo on AI-designed posts', value: draft.tagline ?? '', limit: 60, fact: true, apply: put('tagline') },
        ]
      : [],
    { save, dirty: Boolean(dirty) },
  );

  if (!data || !draft) return null;
  const setColor = (key, value) => setDraft((current) => ({ ...current, colors: { ...current.colors, [key]: value } }));

  const uploadLogo = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast.error('Choose a PNG (best, with a transparent background) or a JPEG.');
    setBusy('logo');
    try {
      const next = await api.uploadBrandLogo(siteId, file);
      setData(next);
      toast.success('Logo uploaded');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const removeLogo = async () => {
    if (!(await confirmAction({ title: 'Remove the logo?', description: 'New images are drawn without it; images already made keep theirs.', confirmLabel: 'Remove' }))) return;
    setBusy('logo');
    try {
      setData(await api.saveBrandKit(siteId, { logo: null }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const logo = data.kit.logo;
  const setVoiceField = (patch) => setDraft((current) => ({ ...current, voice: { ...current.voice, ...patch } }));
  const voiceBlocked = voiceProblem(draft, data.voiceServices ?? {});
  const checkbox = (key, label, hint, extra = null) => (
    <label className="flex items-start gap-2.5 rounded-md border p-2.5">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={Boolean(draft[key])} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.checked }))} />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
        {extra}
      </span>
    </label>
  );

  return (
    <Panel>
      <PanelHeader
        info="Colours, fonts, logo, voice and music the media agent uses for cards, slides and videos."
        title="Brand kit"
        description="What the pictures and videos the agent makes look and sound like."
        actions={
          <>
            {dirty && (
              <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => setDraft(editable(data.kit))}>
                Undo changes
              </Button>
            )}
            <Button size="sm" className="h-8" needs="write" disabled={!dirty || busy === 'save'} onClick={save}>
              {busy === 'save' ? <Loader2 className="animate-spin" /> : <Save />} Save
            </Button>
          </>
        }
      />
      <Tabs value={section} onValueChange={setSection} className="gap-0">
        <div className="overflow-x-auto overflow-y-hidden border-b px-4 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabsList variant="line" className="h-9">
            {SECTIONS.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id} className="text-[13px]">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>

      {section === 'look' && (
        <div className="grid gap-6 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
          <div className="min-w-0 space-y-6">
            <section className="space-y-2">
              <h3 className="text-[13px] font-medium">Logo</h3>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-16 w-44 items-center justify-center rounded-md border bg-white p-2">
                  {logo ? <img src={logo.url} alt="Logo" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground">No logo yet</span>}
                </div>
                <label
                  title={blocked ?? undefined}
                  className={cn('inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[13px] font-medium', blocked || busy === 'logo' ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-muted')}
                >
                  {busy === 'logo' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {logo ? 'Replace' : 'Upload logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    aria-label="Upload logo"
                    disabled={Boolean(blocked) || busy === 'logo'}
                    onChange={(event) => {
                      uploadLogo(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                </label>
                {logo && (
                  <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" needs="write" disabled={busy === 'logo'} onClick={removeLogo}>
                    Remove
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">A PNG with a transparent background looks best; it sits on a white chip, so one on white works too.</p>
            </section>

            <section className="space-y-2">
              <h3 className="text-[13px] font-medium">Colours</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {COLORS.map((entry) => (
                  <div key={entry.key} className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="color"
                      aria-label={`${entry.label} colour`}
                      value={draft.colors[entry.key]}
                      disabled={Boolean(blocked)}
                      onChange={(event) => setColor(entry.key, event.target.value)}
                      className="size-9 shrink-0 cursor-pointer rounded-md border bg-background p-0.5 disabled:cursor-not-allowed"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium">{entry.label}</span>
                        <HexInput label={entry.label} value={draft.colors[entry.key]} disabled={Boolean(blocked)} onChange={(value) => setColor(entry.key, value)} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{entry.hint}</p>
                    </div>
                  </div>
                ))}
              </div>
              {data.warnings.map((warning) => (
                <p key={warning} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {warning}
                </p>
              ))}
            </section>

            <section className="space-y-2">
              <h3 className="text-[13px] font-medium">Fonts</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {['heading', 'body'].map((key) => (
                  <label key={key} className="min-w-0 space-y-1">
                    <span className="text-xs text-muted-foreground">{key === 'heading' ? 'Headings' : 'Body text'}</span>
                    <select value={draft.fonts[key]} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, fonts: { ...current.fonts, [key]: event.target.value } }))} className={field}>
                      {data.fonts.map((font) => (
                        <option key={font.id} value={font.id}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-[13px] font-medium">Printed on every image</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-muted-foreground">Footer line</span>
                  <input value={draft.footer} maxLength={120} disabled={Boolean(blocked)} placeholder="yourdomain.com" onChange={(event) => setDraft((current) => ({ ...current, footer: event.target.value }))} className={field} />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-muted-foreground">Handle</span>
                  <input value={draft.handle} maxLength={60} disabled={Boolean(blocked)} placeholder="@yourbrand" onChange={(event) => setDraft((current) => ({ ...current, handle: event.target.value }))} className={field} />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-xs text-muted-foreground">Phone (on the poster)</span>
                  <input value={draft.phone ?? ''} maxLength={30} disabled={Boolean(blocked)} placeholder="+91 98765 43210" onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))} className={field} />
                </label>
                <label className="min-w-0 space-y-1 sm:col-span-3">
                  <span className="text-xs text-muted-foreground">Tagline (beside the logo on AI-designed posts)</span>
                  <input value={draft.tagline ?? ''} maxLength={60} disabled={Boolean(blocked)} placeholder="Your brand's short promise" onChange={(event) => setDraft((current) => ({ ...current, tagline: event.target.value }))} className={field} />
                </label>
              </div>
              <p className="text-xs text-muted-foreground">Printed small. Disclaimers stay in the caption, where they are added word for word.</p>
            </section>
          </div>

          <div className="min-w-0 space-y-2 lg:sticky lg:top-4 lg:self-start">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-medium">Preview{dirty ? ' (not saved)' : ''}</h3>
              <div className="flex items-center gap-1.5">
                <select aria-label="Preview style" value={preview.template} onChange={(event) => setPreview((current) => ({ ...current, template: event.target.value }))} className="h-7 rounded-md border border-input bg-background px-1.5 text-xs">
                  <option value="poster">Brand poster</option>
                  <option value="bold">Bold colour</option>
                  <option value="light">Light</option>
                </select>
                <select aria-label="Preview size" value={preview.aspect} onChange={(event) => setPreview((current) => ({ ...current, aspect: event.target.value }))} className="h-7 rounded-md border border-input bg-background px-1.5 text-xs">
                  {ASPECTS.map((aspect) => (
                    <option key={aspect} value={aspect}>
                      {aspect}
                    </option>
                  ))}
                </select>
                {preview.loading && <RefreshCw className="size-3.5 animate-spin text-muted-foreground" />}
              </div>
            </div>
            <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
              {blocked ? (
                <p className="p-6 text-center text-xs text-muted-foreground">{blocked}</p>
              ) : preview.error ? (
                <p className="p-6 text-center text-xs text-red-600">{preview.error}</p>
              ) : preview.url ? (
                <img src={preview.url} alt="Preview of a card in this brand kit" className={cn('block w-full', preview.loading && 'opacity-60')} />
              ) : (
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'auto' && (
        <div className="max-w-3xl space-y-4 p-4">
          {checkbox(
            'autoMedia',
            'Make the pictures and videos automatically',
            'As soon as the agent writes a piece that passes its review, it makes what the piece needs, so the piece waits for approval ready to publish. Anything can still be remade or replaced on the piece.',
          )}
          {draft.autoMedia && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  ['Reel, Short, YouTube', 'the video'],
                  ['Carousel', 'the slides'],
                  ['Story', 'the frames'],
                  ['Post with a picture', 'a brand poster'],
                ].map(([format, made]) => (
                  <div key={format} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs">
                    <span className="font-medium">{format}</span>
                    <span className="text-muted-foreground">{made}</span>
                  </div>
                ))}
              </div>
              <section className="space-y-2">
                <h3 className="text-[13px] font-medium">Photos</h3>
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Photos for posts and videos">
                  {[
                    { id: 'stock', title: 'Stock photos', hint: 'The best match on Pixabay for what the piece shows. Free.', missing: data.pixabay ? null : 'Add the Pixabay key in Settings → Marketing → Media; until then the poster is drawn without a photo.' },
                    { id: 'free-ai', title: 'Free AI photos', hint: 'Made for the piece by Cloudflare (about 40 a day, free); a stock photo when the day’s allowance is used.', missing: data.cloudflare ? null : 'Add the Cloudflare account ID and token in Settings → Marketing → Media; until then stock photos are used.' },
                    {
                      id: 'designed',
                      title: 'AI-designed posts (premium)',
                      hint: 'Posts and carousel slides designed by AI with the headline drawn in, every word checked; your logo, tagline, phone and website added exactly. About $0.04 an image (at most $0.08 when the first drawing has a real defect), within the monthly budget.',
                      missing: !data.designReady
                        ? 'Needs the fal.ai key (Settings → Marketing → Media) and a Gemini, Claude or OpenAI key to check the words (Settings → AI); until then free AI or stock photos are used.'
                        : !(Number(draft.premiumMonthlyUsd) > 0)
                          ? 'Set a monthly premium budget (Premium, below); until then free AI or stock photos are used.'
                          : null,
                    },
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={draft.autoPhotoSource === option.id}
                      disabled={Boolean(blocked)}
                      onClick={() => setDraft((current) => ({ ...current, autoPhotoSource: option.id }))}
                      className={cn('space-y-1 rounded-md border p-2.5 text-left', draft.autoPhotoSource === option.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50')}
                    >
                      <span className="block text-[13px] font-medium">{option.title}</span>
                      <span className="block text-xs text-muted-foreground">{option.hint}</span>
                      {option.missing && draft.autoPhotoSource === option.id && <span className="block text-xs text-amber-700 dark:text-amber-400">{option.missing}</span>}
                    </button>
                  ))}
                </div>
              </section>
              <label className="block max-w-sm space-y-1">
                <span className="text-[13px] font-medium">Where photos and clips are set</span>
                <select value={draft.setting ?? ''} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, setting: event.target.value }))} className={field}>
                  <option value="">Anywhere (no particular country)</option>
                  {(data.places ?? []).map((place) => (
                    <option key={place.value} value={place.value}>
                      {place.label}
                    </option>
                  ))}
                </select>
                <span className="block text-xs text-muted-foreground">So the people and places in AI photos look like your market.</span>
              </label>
            </>
          )}
        </div>
      )}

      {section === 'video' && (
        <div className="max-w-3xl space-y-6 p-4">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-medium">Voice</h3>
              {draft.videoVoice &&
                (voiceBlocked ? (
                  <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">Not set up: videos are captioned instead</span>
                ) : (
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Ready</span>
                ))}
            </div>
            {checkbox(
              'videoVoice',
              'Videos have a voiceover',
              'The script read aloud. A voice that is not set up yet is skipped: the video is made with captions until it is. Each video can still choose.',
            )}
            {draft.videoVoice && (
              <>
                {voiceBlocked && <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {voiceBlocked[0].toUpperCase() + voiceBlocked.slice(1)}.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <VoiceChoice siteId={siteId} draft={draft} setDraft={setDraft} blocked={blocked} voices={data.voices} status={premiumStatus} />
                  <label className="min-w-0 space-y-1">
                    <span className="text-[13px] font-medium">Language</span>
                    <select value={draft.voice?.language ?? 'en-IN'} disabled={Boolean(blocked)} onChange={(event) => setVoiceField({ language: event.target.value })} className={field}>
                      {data.voices.languages.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0 space-y-1">
                    <span className="text-[13px] font-medium">Voice</span>
                    <select value={draft.voice?.gender ?? 'FEMALE'} disabled={Boolean(blocked)} onChange={(event) => setVoiceField({ gender: event.target.value })} className={field}>
                      {data.voices.genders.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-[13px] font-medium">Video style</h3>
            <select
              aria-label="Video style"
              value={draft.videoStyle ?? 'standard'}
              disabled={Boolean(blocked)}
              onChange={(event) => setDraft((current) => ({ ...current, videoStyle: event.target.value }))}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px] sm:w-auto"
            >
              {(data.videoStyles ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {draft.videoStyle === 'motion'
                ? 'Reels, Shorts and Stories: scenes slide in, headlines rise word by word, the end card builds itself. Free, but a minute of video takes several minutes to make. Long YouTube videos stay standard; if a motion video cannot be made, the standard one is.'
                : 'Clips with a title box, word-by-word captions and an end card. Made in a minute or two.'}
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="text-[13px] font-medium">Captions</h3>
            {checkbox(
              'videoCaptions',
              'Videos have captions',
              'The script on screen while it is said. Off: only the footage, your logo and each scene’s on-screen line.',
              draft.videoCaptions && (
                <select
                  aria-label="Caption style"
                  value={draft.videoCaptionStyle ?? 'kinetic'}
                  disabled={Boolean(blocked)}
                  onChange={(event) => setDraft((current) => ({ ...current, videoCaptionStyle: event.target.value }))}
                  className="mt-2 h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px] sm:w-auto"
                >
                  {(data.captionStyles ?? []).map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              ),
            )}
          </section>

          <MusicLibrarySection
            siteId={siteId}
            data={data}
            draft={draft}
            setDraft={setDraft}
            blocked={blocked}
            onUploaded={(next) => {
              setData(next);
              // The new track joins the list; unsaved edits to the others are kept
              setDraft((current) => ({ ...current, music: [...current.music, ...(next.kit.music ?? []).filter((track) => !current.music.some((entry) => entry.url === track.url))] }));
            }}
          />
        </div>
      )}

      {section === 'references' && <ReferenceDesigns siteId={siteId} />}

      {section === 'premium' && (
        <div className="max-w-3xl p-4">
          <PremiumKitSection draft={draft} setDraft={setDraft} blocked={blocked} status={premiumStatus} />
        </div>
      )}
    </Panel>
  );
}

/**
 * Why the chosen voice cannot speak yet, or null: the server's rule (`voiceBlocker` in media/kit.js) on the
 * unsaved choice, so the screen answers as the provider is changed.
 */
function voiceProblem(draft, ready) {
  const provider = draft.voice?.provider ?? 'google';
  if (provider === 'google') return ready.google ? null : 'the Google voice needs the Google service account (Settings → SEO → Google)';
  const name = provider === 'sarvam' ? 'Sarvam AI' : 'ElevenLabs';
  if (!ready[provider]) return `the ${name} voice needs its API key (Settings → Marketing → Media)`;
  if (!(Number(draft.premiumMonthlyUsd) > 0)) return `the ${name} voice is paid: set a monthly budget on the Premium tab`;
  return null;
}
