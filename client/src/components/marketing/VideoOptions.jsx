import { useState } from 'react';
import { toast } from 'sonner';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const isVideo = (item) => item?.kind === 'video' && item.url;
const madeBy = (video) => (video.drawn?.ownClips ? 'your clips' : video.drawn?.template === 'video' ? 'the agent' : 'an upload');

/**
 * The piece's video and its other versions, to choose from (the user, 2026-10-23): a new video replaces the piece's
 * video and the old one is kept here (`videoOptions`); a piece from before that may still carry two videos, and the
 * second is offered too. "Use this" makes it the one that is posted; an approved piece then goes back for approval.
 */
export function VideoOptions({ siteId, content, editable, onChanged }) {
  const [busy, setBusy] = useState(null);
  const media = content.media ?? [];
  const first = media.findIndex(isVideo);
  const current = first === -1 ? null : media[first];
  const extra = media.map((item, index) => ({ item, index })).filter(({ item, index }) => isVideo(item) && index !== first);
  const versions = [
    ...extra.map(({ item, index }) => ({ key: `media-${index}`, video: item, choose: { mediaIndex: index } })),
    ...(content.videoOptions ?? []).filter((option) => option.url !== current?.url).map((option) => ({ key: option.id, video: option, choose: { optionId: option.id } })),
  ];
  if (!versions.length) return null;

  const use = async (version) => {
    setBusy(version.key);
    try {
      await api.useVideo(siteId, content.id, version.choose);
      toast.success('Video changed: this is the one that is posted');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const card = (key, video, action) => (
    <div key={key} className={cn('min-w-0 overflow-hidden rounded-lg bg-muted/40 ring-1 ring-foreground/10', !action && 'ring-2 ring-primary')}>
      <video src={video.url} muted playsInline controls preload="metadata" className={cn('w-full bg-black object-contain', video.width > video.height ? 'aspect-video' : 'aspect-[9/16]')} />
      <div className="space-y-1.5 p-2">
        <p className="text-[11px] text-muted-foreground">
          {video.seconds ? `${Math.round(video.seconds)}s · ` : ''}made from {madeBy(video)}
        </p>
        {action ?? (
          <div className="flex h-7 items-center gap-1 text-xs font-medium text-primary">
            <Check className="size-3.5" /> In use
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Versions of the video</div>
        <div className="text-[11px] text-muted-foreground">One is posted: choose which</div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {current && card('current', current, null)}
        {versions.map((version) =>
          card(
            version.key,
            version.video,
            <Button size="sm" variant="outline" className="h-7 w-full" needs="write" disabled={!editable || busy != null} onClick={() => use(version)}>
              {busy === version.key ? <Loader2 className="animate-spin" /> : null} Use this
            </Button>,
          ),
        )}
      </div>
    </div>
  );
}
