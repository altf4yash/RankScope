import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Globe,
  Heart,
  ImageIcon,
  MessageCircle,
  MessageSquare,
  Play,
  Repeat2,
  Send,
  Share2,
  ThumbsUp,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A piece as it will look on its network: the caption that is actually posted (the server's `caption`, the
 * publisher's own text) with the media attached, laid out like an Instagram, Facebook, LinkedIn, YouTube, X
 * or Google Business post. An approver reads the post, not the script.
 *
 * A likeness, not a copy: generic icons (lucide has no brand marks), each network's text cut-off ("… more")
 * and media shape. Nothing here is sent anywhere.
 */

/** Which layout a piece gets, or null when there is no network to imitate (an article, a web page). */
export function previewKind(content) {
  const { platform, format } = content;
  if (format === 'story') return 'story';
  if (['reel', 'short'].includes(format) || (platform === 'instagram' && format === 'video')) return 'vertical';
  if (platform === 'instagram') return 'instagram';
  if (platform === 'facebook') return 'facebook';
  if (platform === 'linkedin') return format === 'article' ? null : 'linkedin';
  if (platform === 'youtube') return 'youtube';
  if (platform === 'x') return 'x';
  if (platform === 'google_business') return 'google';
  return null;
}

const attached = (content) => (content.media ?? []).filter((item) => item.url);

/** Text as a network shows it: line breaks kept, hashtags and links coloured, cut at `limit` with "… more". */
function PostText({ text, limit, more = '… more', tone = 'text-blue-700 dark:text-blue-400', lead = null, className }) {
  const [open, setOpen] = useState(false);
  const full = String(text ?? '').trim();
  if (!full && !lead) return null;
  const cut = !open && limit && full.length > limit ? `${full.slice(0, limit).replace(/\s+\S*$/, '')}` : full;
  const parts = cut.split(/(#[\p{L}\p{N}_]+|https?:\/\/\S+|@[\w.]+)/u);
  return (
    <p className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', className)}>
      {lead}
      {parts.map((part, index) => (/^(#|https?:\/\/|@)/.test(part) ? <span key={index} className={tone}>{part}</span> : <span key={index}>{part}</span>))}
      {cut !== full && (
        <button type="button" className="text-muted-foreground hover:underline" onClick={() => setOpen(true)}>
          {more}
        </button>
      )}
    </p>
  );
}

/** The brand's picture: its logo, else its initial on the brand colour. */
function Avatar({ identity, className, square = false }) {
  const initial = (identity.name || '?').trim()[0]?.toUpperCase();
  return identity.logo ? (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden border bg-white', square ? 'rounded-md' : 'rounded-full', className)}>
      <img src={identity.logo} alt="" className="size-[85%] object-contain" />
    </span>
  ) : (
    <span className={cn('flex shrink-0 items-center justify-center font-semibold text-white', square ? 'rounded-md' : 'rounded-full', className)} style={{ background: identity.colors?.primary ?? '#4f46e5' }}>
      {initial}
    </span>
  );
}

/** A handle for networks that show one: the brand kit's, else the domain's name. */
const handleOf = (identity) => (identity.handle || identity.domain?.replace(/^www\./, '').split('.')[0] || identity.name || 'yourbrand').replace(/^@/, '');

/** A box the shape the network gives the media, with a note while the picture is not made yet. */
function Missing({ ratio, what = 'picture' }) {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-1.5 bg-muted text-xs text-muted-foreground" style={{ aspectRatio: ratio }}>
      <ImageIcon className="size-6" />
      The {what} is not made yet
    </div>
  );
}

/** One picture or video, filling the width at its own shape (within the network's limits). */
function MediaItem({ item, minRatio = 0.8, maxRatio = 1.91, className }) {
  const raw = item.width && item.height ? item.width / item.height : 1;
  const ratio = Math.min(maxRatio, Math.max(minRatio, raw));
  if (item.kind === 'video') return <video src={item.url} controls preload="metadata" playsInline className={cn('w-full bg-black object-contain', className)} style={{ aspectRatio: ratio }} />;
  return <img src={item.url} alt={item.altText || ''} className={cn('w-full object-cover', className)} style={{ aspectRatio: ratio }} loading="lazy" />;
}

/** Swipe through several pictures: arrows, a counter and dots, as the apps do. */
function Carousel({ items, ratio, dots = 'below', counter = true }) {
  const [index, setIndex] = useState(0);
  const item = items[Math.min(index, items.length - 1)];
  const go = (step) => setIndex((current) => Math.min(items.length - 1, Math.max(0, current + step)));
  return (
    <div>
      <div className="relative bg-muted" style={{ aspectRatio: ratio }}>
        {item.kind === 'video' ? (
          <video src={item.url} controls preload="metadata" playsInline className="size-full bg-black object-contain" />
        ) : (
          <img src={item.url} alt={item.altText || ''} className="size-full object-cover" />
        )}
        {counter && items.length > 1 && <span className="absolute right-2.5 top-2.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">{index + 1}/{items.length}</span>}
        {index > 0 && (
          <button type="button" aria-label="Previous" onClick={() => go(-1)} className="absolute left-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow">
            <ChevronLeft className="size-4" />
          </button>
        )}
        {index < items.length - 1 && (
          <button type="button" aria-label="Next" onClick={() => go(1)} className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow">
            <ChevronRight className="size-4" />
          </button>
        )}
      </div>
      {dots === 'below' && items.length > 1 && (
        <div className="flex justify-center gap-1 pt-2">
          {items.map((_entry, i) => (
            <span key={i} className={cn('size-1.5 rounded-full', i === index ? 'bg-blue-500' : 'bg-muted-foreground/30')} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The media of a feed post: one item, a carousel, or the empty shape. */
function FeedMedia({ content, ratio, minRatio, maxRatio, dots }) {
  const items = attached(content);
  if (!items.length) return (content.media ?? []).length ? <Missing ratio={ratio} what={content.format === 'carousel' ? 'slides are' : content.format === 'video' ? 'video' : 'picture'} /> : null;
  if (items.length > 1) return <Carousel items={items} ratio={ratio} dots={dots} />;
  return <MediaItem item={items[0]} minRatio={minRatio} maxRatio={maxRatio} />;
}

function Instagram({ content, caption, identity }) {
  const handle = handleOf(identity);
  return (
    <div className="mx-auto w-full max-w-[270px] overflow-hidden rounded-lg border bg-background text-xs text-foreground shadow-sm">
      <div className="flex items-center gap-2 px-2.5 py-2">
        <span className="rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[2px]">
          <Avatar identity={identity} className="size-6 border-2 border-background text-[10px]" />
        </span>
        <span className="min-w-0 flex-1 truncate font-semibold">{handle}</span>
        <Ellipsis className="size-4" />
      </div>
      <FeedMedia content={content} ratio="4 / 5" minRatio={0.8} maxRatio={1.91} dots="below" />
      <div className="flex items-center gap-3 px-2.5 pb-0.5 pt-2">
        <Heart className="size-5" />
        <MessageCircle className="size-5 -scale-x-100" />
        <Send className="size-5" />
        <Bookmark className="ml-auto size-5" />
      </div>
      <div className="space-y-0.5 px-2.5 pb-2.5">
        <PostText text={caption} limit={125} more="… more" lead={<span className="mr-1 font-semibold">{handle}</span>} tone="text-blue-900 dark:text-blue-300" />
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Just now</p>
      </div>
    </div>
  );
}

function Facebook({ content, caption, identity }) {
  return (
    <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-lg border bg-background text-xs text-foreground shadow-sm">
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <Avatar identity={identity} className="size-8 text-xs" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{identity.name}</div>
          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            Just now · <Globe className="size-3" />
          </div>
        </div>
        <Ellipsis className="size-5 text-muted-foreground" />
      </div>
      <PostText text={caption} limit={480} more="… See more" className="px-3 py-2" tone="text-blue-600 dark:text-blue-400" />
      <FeedMedia content={content} ratio="1 / 1" minRatio={0.8} maxRatio={1.91} dots="none" />
      <div className="mx-3 flex justify-around border-t py-0.5 text-[11px] font-medium text-muted-foreground">
        {[
          [ThumbsUp, 'Like'],
          [MessageCircle, 'Comment'],
          [Share2, 'Share'],
        ].map(([Icon, label]) => (
          <span key={label} className="flex items-center gap-1.5 py-1">
            <Icon className="size-3.5" /> {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function LinkedIn({ content, caption, identity }) {
  const items = attached(content);
  const documentCarousel = content.format === 'carousel' && items.length > 1;
  return (
    <div className="mx-auto w-full max-w-[360px] overflow-hidden rounded-lg border bg-background text-xs text-foreground shadow-sm">
      <div className="flex items-start gap-2.5 px-3 pt-3">
        <Avatar identity={identity} square className="size-9 text-sm" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate font-semibold">{identity.name}</div>
          <div className="truncate text-[11px] text-muted-foreground">{identity.domain}</div>
          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            Now · <Globe className="size-3" />
          </div>
        </div>
        <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">+ Follow</span>
      </div>
      <PostText text={caption} limit={210} more="…more" className="px-3 py-2" tone="font-medium text-blue-700 dark:text-blue-400" />
      {documentCarousel ? (
        <div>
          <Carousel items={items} ratio="4 / 5" dots="none" counter={false} />
          <div className="flex items-center justify-between bg-zinc-900 px-3 py-2 text-xs text-white">
            <span className="truncate font-medium">{content.title}</span>
            <span className="shrink-0 text-white/70">{items.length} pages</span>
          </div>
        </div>
      ) : (
        <FeedMedia content={content} ratio="1.91 / 1" minRatio={0.8} maxRatio={1.91} dots="none" />
      )}
      <div className="mx-3 flex justify-around border-t py-0.5 text-[11px] font-semibold text-muted-foreground">
        {[
          [ThumbsUp, 'Like'],
          [MessageSquare, 'Comment'],
          [Repeat2, 'Repost'],
          [Send, 'Send'],
        ].map(([Icon, label]) => (
          <span key={label} className="flex items-center gap-1 py-1.5">
            <Icon className="size-3.5" /> <span className="hidden sm:inline">{label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function YouTube({ content, identity }) {
  const items = attached(content);
  const video = items.find((item) => item.kind === 'video');
  const thumbnail = items.find((item) => item.kind !== 'video');
  const title = content.body?.titles?.[0] || content.body?.title || content.title;
  const description = [content.body?.description, content.body?.cta].filter(Boolean).join('\n\n');
  return (
    <div className="mx-auto w-full max-w-[380px] space-y-2 text-xs text-foreground">
      {video ? (
        <video src={video.url} poster={thumbnail?.url} controls preload="metadata" playsInline className="aspect-video w-full rounded-xl bg-black object-contain" />
      ) : thumbnail ? (
        <div className="relative">
          <img src={thumbnail.url} alt="" className="aspect-video w-full rounded-xl object-cover" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-11 w-16 items-center justify-center rounded-xl bg-red-600 text-white">
              <Play className="size-5 fill-current" />
            </span>
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl">
          <Missing ratio="16 / 9" what="video" />
        </div>
      )}
      <h3 className="text-sm font-semibold leading-snug">{title}</h3>
      <div className="flex items-center gap-2.5">
        <Avatar identity={identity} className="size-7 text-xs" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{identity.name}</div>
        </div>
        <span className="rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background">Subscribe</span>
      </div>
      {description && (
        <div className="rounded-lg bg-muted p-2.5">
          <p className="mb-1 font-semibold">Just now</p>
          <PostText text={description} limit={160} more="…more" tone="text-blue-600 dark:text-blue-400" />
        </div>
      )}
    </div>
  );
}

function XPost({ content, caption, identity }) {
  const handle = handleOf(identity);
  const thread = content.body?.thread ?? [];
  return (
    <div className="mx-auto w-full max-w-[360px] rounded-lg border bg-background p-2.5 text-xs text-foreground shadow-sm">
      <div className="flex gap-2.5">
        <Avatar identity={identity} className="size-8 text-xs" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate font-bold">{identity.name}</span>
            <span className="truncate text-muted-foreground">@{handle} · now</span>
          </div>
          <PostText text={caption} tone="text-sky-600 dark:text-sky-400" />
          {attached(content).length > 0 && (
            <div className="overflow-hidden rounded-2xl border">
              <FeedMedia content={content} ratio="16 / 9" minRatio={0.75} maxRatio={1.78} dots="below" />
            </div>
          )}
          <div className="flex justify-between pr-6 text-muted-foreground">
            {[MessageCircle, Repeat2, Heart, ChartNoAxesColumn, Bookmark].map((Icon, index) => (
              <Icon key={index} className="size-3.5" />
            ))}
          </div>
          {thread.length > 0 && <p className="text-[13px] text-sky-600 dark:text-sky-400">Show this thread ({thread.length} more {thread.length === 1 ? 'post' : 'posts'})</p>}
        </div>
      </div>
    </div>
  );
}

function GoogleBusiness({ content, caption, identity }) {
  const button = content.body?.button;
  return (
    <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-xl border bg-background text-xs text-foreground shadow-sm">
      <div className="flex items-center gap-2.5 p-3">
        <Avatar identity={identity} className="size-7 text-xs" />
        <div className="min-w-0">
          <div className="truncate font-medium">{identity.name}</div>
          <div className="text-xs text-muted-foreground">Just now</div>
        </div>
      </div>
      <FeedMedia content={content} ratio="4 / 3" minRatio={1} maxRatio={1.78} dots="below" />
      <PostText text={caption} limit={300} more="… More" className="p-3" />
      {button && <div className="px-3 pb-3"><span className="inline-block rounded-full border px-4 py-1.5 text-sm font-medium text-blue-600">{button}</span></div>}
    </div>
  );
}

/** A Reel, Short or vertical video: the phone screen, the words over the bottom, the buttons down the side. */
function Vertical({ content, caption, identity }) {
  const video = attached(content).find((item) => item.kind === 'video');
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const youtube = content.platform === 'youtube';
  const toggle = () => {
    const element = ref.current;
    if (!element) return;
    if (element.paused) element.play();
    else element.pause();
  };
  const text = youtube ? content.body?.title || content.title : caption;
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[210px] overflow-hidden rounded-2xl bg-zinc-900 text-white shadow-sm">
      {video ? (
        <video ref={ref} src={video.url} playsInline loop preload="metadata" onClick={toggle} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} className="size-full cursor-pointer object-cover" />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 text-xs text-white/70">
          <ImageIcon className="size-6" /> The video is not made yet
        </div>
      )}
      {video && !playing && (
        <button type="button" aria-label="Play" onClick={toggle} className="absolute left-1/2 top-1/2 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/40">
          <Play className="size-5 fill-current" />
        </button>
      )}
      <div className="pointer-events-none absolute bottom-14 right-2 flex flex-col items-center gap-3 drop-shadow">
        {[Heart, MessageCircle, Send, Ellipsis].map((Icon, index) => (
          <Icon key={index} className="size-5" />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-1.5 bg-gradient-to-t from-black/70 to-transparent p-2.5 pr-10 text-[11px]">
        <div className="flex items-center gap-2">
          <Avatar identity={identity} className="size-7 text-xs" />
          <span className="truncate font-semibold">{youtube ? `@${handleOf(identity)}` : handleOf(identity)}</span>
          <span className="rounded-md border border-white/70 px-1.5 py-px text-[10px] font-semibold">{youtube ? 'Subscribe' : 'Follow'}</span>
        </div>
        <p className="line-clamp-2 whitespace-pre-wrap">{text}</p>
      </div>
    </div>
  );
}

/** A Story: the frames one after another, with the bars along the top; tap either side to move. */
function Story({ content, identity }) {
  const images = attached(content);
  const frames = content.body?.frames ?? [];
  const count = Math.max(images.length, frames.length, 1);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [content.id]);
  const image = images[index];
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[210px] overflow-hidden rounded-2xl text-white shadow-sm" style={{ background: identity.colors?.primary ?? '#18181b' }}>
      {image ? (
        image.kind === 'video' ? <video src={image.url} controls playsInline className="size-full object-cover" /> : <img src={image.url} alt={image.altText || ''} className="size-full object-cover" />
      ) : (
        <div className="flex size-full items-center justify-center p-5 text-center text-sm font-semibold">{frames[index]?.text || 'The frames are not drawn yet'}</div>
      )}
      <div className="absolute inset-x-2 top-2 flex gap-1">
        {Array.from({ length: count }, (_entry, i) => (
          <span key={i} className={cn('h-0.5 flex-1 rounded-full', i <= index ? 'bg-white' : 'bg-white/40')} />
        ))}
      </div>
      <div className="absolute inset-x-3 top-4 flex items-center gap-2 text-[11px]">
        <Avatar identity={identity} className="size-7 text-xs" />
        <span className="font-semibold">{handleOf(identity)}</span>
        <span className="text-white/70">now</span>
      </div>
      <button type="button" aria-label="Previous frame" className="absolute inset-y-0 left-0 w-1/3" onClick={() => setIndex((current) => Math.max(0, current - 1))} />
      <button type="button" aria-label="Next frame" className="absolute inset-y-0 right-0 w-1/3" onClick={() => setIndex((current) => Math.min(count - 1, current + 1))} />
    </div>
  );
}

const LAYOUTS = { instagram: Instagram, facebook: Facebook, linkedin: LinkedIn, youtube: YouTube, x: XPost, google: GoogleBusiness, vertical: Vertical, story: Story };

export function PlatformPreview({ content, caption, identity }) {
  const kind = previewKind(content);
  const Layout = LAYOUTS[kind];
  if (!Layout) return null;
  return (
    <div data-platform-preview className="w-0 min-w-full rounded-lg bg-muted/40 px-2 py-2.5">
      <Layout content={content} caption={caption ?? content.text ?? ''} identity={identity ?? { name: '' }} />
    </div>
  );
}
