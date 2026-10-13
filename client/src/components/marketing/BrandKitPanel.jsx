import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Save, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { PremiumKitSection } from './PremiumKitSection';
import { MusicLibrarySection } from './MusicLibrarySection';
import { confirmAction } from '@/components/confirm';
import { useAssistantFields, useDataChanged } from '@/lib/assistant';

/**
 * Brand → Brand kit (M8): how the images the agent draws look. The preview is drawn by the server from
 * the unsaved kit, with the same code that draws the real slides and cards.
 */

const COLORS = [
  { key: 'primary', label: 'Primary', hint: 'Bold slides, badges' },
  { key: 'accent', label: 'Accent', hint: 'Highlight bars, the call-to-action pill' },
  { key: 'dark', label: 'Dark', hint: 'Headings, the last slide' },
  { key: 'light', label: 'Light', hint: 'Background of light slides' },
];
const ASPECTS = ['4:5', '1:1', '16:9'];
const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';
const editable = (kit) => ({
  colors: kit.colors,
  fonts: kit.fonts,
  voice: kit.voice,
  videoVoice: kit.videoVoice !== false,
  videoCaptions: kit.videoCaptions !== false,
  videoCaptionStyle: kit.videoCaptionStyle ?? 'kinetic',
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
  return (
    <Panel>
      <PanelHeader
        info="Colours, fonts, logo, voice and music the media agent uses for cards, slides and videos."
        title="Brand kit"
        description="How the slides and cards the agent draws look. Every image uses these colours, fonts, your logo and the footer line."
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
      <div className="grid gap-6 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="min-w-0 space-y-5">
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
                {busy === 'logo' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {logo ? 'Replace logo' : 'Upload logo'}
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
            <p className="text-xs text-muted-foreground">It sits on a white rounded chip, so a logo on a white background works too. A PNG with a transparent background looks best.</p>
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

          <section className="grid gap-3 sm:grid-cols-2">
            {['heading', 'body'].map((key) => (
              <label key={key} className="min-w-0 space-y-1">
                <span className="text-[13px] font-medium">{key === 'heading' ? 'Heading font' : 'Body font'}</span>
                <select value={draft.fonts[key]} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, fonts: { ...current.fonts, [key]: event.target.value } }))} className={field}>
                  {data.fonts.map((font) => (
                    <option key={font.id} value={font.id}>
                      {font.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className="min-w-0 space-y-1">
              <span className="text-[13px] font-medium">Footer line</span>
              <input value={draft.footer} maxLength={120} disabled={Boolean(blocked)} placeholder="yourdomain.com" onChange={(event) => setDraft((current) => ({ ...current, footer: event.target.value }))} className={field} />
            </label>
            <label className="min-w-0 space-y-1">
              <span className="text-[13px] font-medium">Handle</span>
              <input value={draft.handle} maxLength={60} disabled={Boolean(blocked)} placeholder="@yourbrand" onChange={(event) => setDraft((current) => ({ ...current, handle: event.target.value }))} className={field} />
            </label>
            <label className="min-w-0 space-y-1">
              <span className="text-[13px] font-medium">Phone</span>
              <input value={draft.phone ?? ''} maxLength={30} disabled={Boolean(blocked)} placeholder="+91 98765 43210" onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))} className={field} />
              <span className="block text-xs text-muted-foreground">Shown in the Brand poster&apos;s footer strip, beside the footer line.</span>
            </label>
          </section>
          <section className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 space-y-1">
              <span className="text-[13px] font-medium">Video voice: language</span>
              <select value={draft.voice?.language ?? 'en-IN'} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, voice: { ...current.voice, language: event.target.value } }))} className={field}>
                {data.voices.languages.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 space-y-1">
              <span className="text-[13px] font-medium">Video voice</span>
              <select value={draft.voice?.gender ?? 'FEMALE'} disabled={Boolean(blocked)} onChange={(event) => setDraft((current) => ({ ...current, voice: { ...current.voice, gender: event.target.value } }))} className={field}>
                {data.voices.genders.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
          </section>
          <label className="flex items-start gap-2.5 rounded-md border p-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={draft.videoVoice}
              disabled={Boolean(blocked)}
              onChange={(event) => setDraft((current) => ({ ...current, videoVoice: event.target.checked }))}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">Videos have a voiceover</span>
              <span className="block text-xs text-muted-foreground">On: the script is spoken in the voice above. Off: no voice; each scene stays up long enough to read. Each video can still choose.</span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 rounded-md border p-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={draft.videoCaptions}
              disabled={Boolean(blocked)}
              onChange={(event) => setDraft((current) => ({ ...current, videoCaptions: event.target.checked }))}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">Videos have captions</span>
              <span className="block text-xs text-muted-foreground">On: the script shows as captions while it is said. Off: only the footage, your logo and each scene&apos;s on-screen line. Each video can still choose.</span>
              {draft.videoCaptions && (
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
              )}
              {draft.videoCaptions && draft.videoCaptionStyle !== 'box' && <span className="mt-1 block text-xs text-muted-foreground">Reels and Shorts; long YouTube videos keep a few words at a time in a box.</span>}
            </span>
          </label>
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
          <PremiumKitSection siteId={siteId} draft={draft} setDraft={setDraft} blocked={blocked} voices={data.voices} />
          <label className="flex items-start gap-2.5 rounded-md border p-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={draft.autoMedia}
              disabled={Boolean(blocked)}
              onChange={(event) => setDraft((current) => ({ ...current, autoMedia: event.target.checked }))}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">Make the pictures and videos automatically</span>
              <span className="block text-xs text-muted-foreground">
                As soon as the agent writes a piece that passes its review, it makes the carousel slides, the post&apos;s picture or the Reel/Short/YouTube video, so the piece waits for approval ready to publish. Free.
              </span>
              {draft.autoMedia && (
                <select
                  aria-label="Photos for post pictures"
                  value={draft.autoPhotoSource ?? 'stock'}
                  disabled={Boolean(blocked)}
                  onChange={(event) => setDraft((current) => ({ ...current, autoPhotoSource: event.target.value }))}
                  className="mt-2 h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px] sm:w-auto"
                >
                  {(data.photoSources ?? []).map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              )}
              {draft.autoMedia && draft.autoPhotoSource === 'free-ai' && !data.cloudflare && (
                <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">Add the Cloudflare account ID and API token in Settings → Marketing → Media; until then stock photos are used.</span>
              )}
            </span>
          </label>
          <p className="text-xs text-muted-foreground">
            The video voice reads Reels, Shorts and YouTube scripts as written (Google&apos;s most natural voice for the language). The footer line and handle are printed small on every image. Disclaimers stay in the caption, where they are added word for word.
          </p>
        </div>

        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-medium">Preview{dirty ? ' (not saved)' : ''}</h3>
            <div className="flex items-center gap-1.5">
              <select aria-label="Preview style" value={preview.template} onChange={(event) => setPreview((current) => ({ ...current, template: event.target.value }))} className="h-7 rounded-md border border-input bg-background px-1.5 text-xs">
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
    </Panel>
  );
}
