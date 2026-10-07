import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ImageIcon, Layers, Loader2, Search, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { premiumBlocker, usd } from './premium';
import { useBlockedReason } from '@/lib/auth';
import { cn } from '@/lib/utils';

/**
 * Make the pictures for a piece (M8 media studio): a carousel's slides, a Story's frames, or one card for a post, drawn
 * in the site's brand kit with the piece's own words. Free; an approved piece goes back for approval.
 */

const TEMPLATES = [
  { id: 'photo', label: 'Photo with headline', photo: true },
  { id: 'bold', label: 'Bold colour' },
  { id: 'light', label: 'Light' },
  { id: 'plain', label: 'Photo only', photo: true },
];
const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';

/** The first sentence of the piece's opening, as a headline to start from. */
function startingHeadline(content) {
  const body = content.body ?? {};
  const text = body.hook || body.slides?.[0]?.heading || body.caption || body.text || content.title || '';
  const first = String(text).split(/(?<=[.?!])\s|\n/)[0] ?? '';
  return first.slice(0, 160);
}

export function VisualsPanel({ siteId, content, onChanged }) {
  const blocked = useBlockedReason('write');
  const slides = (content.body?.slides ?? []).filter((slide) => slide?.heading || slide?.body);
  const isCarousel = content.format === 'carousel' && slides.length >= 2;
  const frames = (content.body?.frames ?? []).filter((frame) => String(frame?.text ?? '').trim());
  // A set of images drawn from the piece's own parts: a carousel's slides or a Story's frames
  const multi = isCarousel
    ? { kind: 'slides', count: slides.length, noun: 'slides', cover: 'The cover slide' }
    : content.format === 'story' && frames.length
      ? { kind: 'story', count: frames.length, noun: frames.length === 1 ? 'Story frame' : 'Story frames', cover: 'The first frame' }
      : null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [template, setTemplate] = useState('photo');
  const [heading, setHeading] = useState(() => startingHeadline(content));
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(null);
  const free = (content.media ?? []).map((item, index) => ({ item, index })).filter(({ item }) => !item.url);
  const [slot, setSlot] = useState('');
  const needsPhoto = TEMPLATES.find((entry) => entry.id === template)?.photo;
  // The photo: a free stock one, or one made by AI for this piece (premium, paid)
  const [source, setSource] = useState('stock');
  const [premium, setPremium] = useState(null);
  useEffect(() => {
    if (open && !multi && !premium) api.premium(siteId).then(setPremium).catch(() => {});
  }, [open, multi, premium, siteId]);
  const aiBlocked = premiumBlocker(premium, 'fal');
  const useAi = needsPhoto && source === 'ai';

  const run = async (body, done) => {
    setBusy(true);
    try {
      await api.drawVisuals(siteId, content.id, body);
      toast.success(done);
      setOpen(false);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border bg-card p-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">Make the pictures</div>
          <p className="text-xs text-muted-foreground">
            Drawn in your <Link to={`/marketing/${siteId}/brand?tab=kit`} className="underline">brand kit</Link> with this piece&apos;s own words. Free.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {multi && (
            <Button size="sm" needs="write" disabled={busy} onClick={() => run({ kind: multi.kind, photoId: open && photo ? photo.id : null }, `Drew ${multi.count} ${multi.noun}`)}>
              {busy && !open ? <Loader2 className="animate-spin" /> : <Layers />} Draw {multi.count} {multi.noun}
            </Button>
          )}
          <Button size="sm" variant="outline" needs="write" disabled={busy} onClick={() => setOpen((current) => !current)}>
            <Wand2 /> {multi ? 'Cover photo…' : open ? 'Close' : 'Make a card'}
          </Button>
        </div>
      </div>
      {isCarousel && (
        <p className="text-xs text-muted-foreground">
          Drawing the slides replaces this piece&apos;s media with one image per slide.
          {content.platform === 'linkedin' && ' LinkedIn gets them as one PDF document (made when it is published), which shows as a swipeable carousel there.'}
        </p>
      )}
      {multi?.kind === 'story' && (
        <p className="text-xs text-muted-foreground">
          Drawing replaces this piece&apos;s media with one 9:16 image per frame; the last carries the call to action and the small print. A sticker (poll, question) cannot be added through Instagram&apos;s or Facebook&apos;s API: add it in the app if you want one.
        </p>
      )}

      {open && (
        <div className="space-y-3 border-t pt-3">
          {!multi && (
            <>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Style">
                {TEMPLATES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="radio"
                    aria-checked={template === entry.id}
                    disabled={Boolean(blocked)}
                    onClick={() => setTemplate(entry.id)}
                    className={cn('rounded-md border px-2.5 py-1 text-xs', template === entry.id ? 'border-primary bg-primary/5 font-medium text-primary' : 'hover:bg-muted')}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              {template !== 'plain' && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="min-w-0 space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium">Headline</span>
                    <input value={heading} maxLength={160} onChange={(event) => setHeading(event.target.value)} className={field} />
                  </label>
                  <label className="min-w-0 space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium">Line under it (optional)</span>
                    <input value={text} maxLength={300} onChange={(event) => setText(event.target.value)} className={field} />
                  </label>
                </div>
              )}
              {free.length > 0 && (
                <label className="block min-w-0 space-y-1">
                  <span className="text-xs font-medium">Use it for</span>
                  <select value={slot} onChange={(event) => setSlot(event.target.value)} className={field}>
                    {free.map(({ item, index }) => (
                      <option key={index} value={String(index)}>
                        {index + 1}. {item.type}
                        {item.aspectRatio ? ` · ${item.aspectRatio}` : ''} — {String(item.description ?? '').slice(0, 70)}
                      </option>
                    ))}
                    <option value={String((content.media ?? []).length)}>A new image</option>
                  </select>
                </label>
              )}
            </>
          )}
          {!multi && needsPhoto && (
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Photo">
              {[
                ['stock', 'Stock photo (free)'],
                ['ai', `AI photo ~${usd(premium?.prices.photo ?? 0.035)}`],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={source === id}
                  disabled={id === 'ai' && Boolean(aiBlocked)}
                  title={id === 'ai' ? aiBlocked ?? 'Made by AI (fal.ai) from what this piece says the picture shows; no text in it' : undefined}
                  onClick={() => setSource(id)}
                  className={cn('rounded-md border px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50', source === id ? 'border-primary bg-primary/5 font-medium text-primary' : 'hover:bg-muted')}
                >
                  {label}
                </button>
              ))}
              {aiBlocked && <span className="text-[11px] text-muted-foreground">AI photo: {aiBlocked}.</span>}
            </div>
          )}
          {useAi && <p className="text-xs text-muted-foreground">Made by AI from what this piece says the picture shows, set in your market, with no text in it (the headline is drawn on top). Takes about half a minute.</p>}
          {(multi || (needsPhoto && !useAi)) && <PhotoPicker key={slot} siteId={siteId} suggest={() => api.suggestPhotos(siteId, content.id, multi ? undefined : slot)} selected={photo} onSelect={setPhoto} />}
          {!multi && (
            <Button
              size="sm"
              needs="write"
              disabled={busy || (needsPhoto && !useAi && !photo) || (template !== 'plain' && !heading.trim())}
              onClick={() => run({ kind: 'card', template, heading, body: text, ...(useAi ? { photoSource: 'ai' } : { photoId: needsPhoto ? photo?.id : null }), index: slot === '' ? undefined : Number(slot) }, useAi ? 'AI photo made' : 'Picture added')}
            >
              {busy ? <Loader2 className="animate-spin" /> : <ImageIcon />} {useAi ? (template === 'plain' ? 'Make the AI photo' : 'Make it with an AI photo') : template === 'plain' ? 'Use this photo' : 'Draw the card'}
            </Button>
          )}
          {multi && <p className="text-xs text-muted-foreground">{photo ? `${multi.cover} will use this photo. Now press "Draw ${multi.count} ${multi.noun}".` : `Pick a photo for ${multi.cover.toLowerCase()}, or draw without one.`}</p>}
        </div>
      )}
    </div>
  );
}

/** A search result's picture: Pixabay's CDN thumbnail, or the preview through this server if that fails. */
function PhotoThumb({ siteId, photo }) {
  const proxied = `/api/sites/${siteId}/marketing/media/photos/${photo.id}/preview`;
  const [src, setSrc] = useState(photo.thumb || proxied);
  return <img src={src} alt={photo.tags} loading="lazy" className="size-full object-cover" onError={() => src !== proxied && setSrc(proxied)} />;
}

/**
 * Pick one photo (only the chosen one is downloaded, when the picture is drawn). It opens with photos
 * suggested from what the piece says the picture shows, the best one already picked; a person can
 * choose another or search their own words.
 */
function PhotoPicker({ siteId, suggest, selected, onSelect }) {
  const [q, setQ] = useState('');
  const [orientation, setOrientation] = useState('all');
  const [result, setResult] = useState(null);
  const [suggested, setSuggested] = useState(null); // the words the suggestion used

  useEffect(() => {
    let alive = true;
    setBusy(true);
    suggest()
      .then((found) => {
        if (!alive) return;
        setQ(found.query);
        setOrientation(found.orientation);
        setResult({ photos: found.photos });
        setSuggested(found.query);
        if (found.photos[0] && !selected) onSelect(found.photos[0]);
      })
      .catch((err) => alive && toast.error(err.message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
    // Suggest once when the picker opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [busy, setBusy] = useState(false);

  const search = async (event) => {
    setSuggested(null);
    event?.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    try {
      setResult(await api.searchPhotos(siteId, q.trim(), orientation));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <form onSubmit={search} className="flex flex-wrap gap-2">
        <input aria-label="Search photos" placeholder="Search free photos, e.g. dog at the vet" value={q} onChange={(event) => setQ(event.target.value)} className={cn(field, 'min-w-48 flex-1')} />
        <select aria-label="Orientation" value={orientation} onChange={(event) => setOrientation(event.target.value)} className="h-8 rounded-md border border-input bg-background px-1.5 text-xs">
          <option value="all">Any shape</option>
          <option value="vertical">Tall</option>
          <option value="horizontal">Wide</option>
        </select>
        <Button type="submit" size="sm" variant="outline" disabled={busy || !q.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Search
        </Button>
      </form>
      {result && (
        <>
          {result.photos.length === 0 ? (
            <p className="text-xs text-muted-foreground">No photos found. Try other words.</p>
          ) : (
            <div className="grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto sm:grid-cols-4">
              {result.photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onSelect(selected?.id === photo.id ? null : photo)}
                  className={cn('relative aspect-square overflow-hidden rounded-md border', selected?.id === photo.id && 'ring-2 ring-primary')}
                  title={photo.tags}
                >
                  <PhotoThumb siteId={siteId} photo={photo} />
                  {selected?.id === photo.id && (
                    <span className="absolute right-1 top-1 rounded-full bg-primary p-0.5 text-primary-foreground">
                      <Check className="size-3" />
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {suggested ? `Suggested for this piece (searched "${suggested}"); the best match is picked. ` : ''}Photos from Pixabay, free to use. The one you pick is copied to RankScope when the picture is drawn.
          </p>
        </>
      )}
    </div>
  );
}
