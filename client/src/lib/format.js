const numberFormat = new Intl.NumberFormat('en-US');

export const formatNumber = (value) => (value == null ? '—' : numberFormat.format(value));

export const formatMs = (ms) => {
  if (ms == null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
};

/** CTR and other 0–1 ratios. One decimal, because 0.4% and 0.8% are a 2× difference. */
export const formatPct = (ratio) => (ratio == null ? '—' : `${(ratio * 100).toFixed(1)}%`);

/** Average search position: one decimal, and "—" rather than 0 when there were no impressions. */
export const formatPosition = (position) => (position == null ? '—' : Number(position).toFixed(1));

export const formatBytes = (bytes) => {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};

export const hostnameOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

export const pathOf = (url) => {
  try {
    const { pathname, search } = new URL(url);
    return `${pathname}${search}`;
  } catch {
    return url;
  }
};

export function timeAgo(iso) {
  if (!iso) return '—';
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function duration(startIso, endIso) {
  if (!startIso) return '—';
  const ms = new Date(endIso || Date.now()).getTime() - new Date(startIso).getTime();
  return formatMs(Math.max(0, ms));
}
