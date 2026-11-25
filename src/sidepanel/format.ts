const number = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const time = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'medium' });
const languages = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });

export const formatCount = (n: number) => number.format(n);
export const formatDate = (iso: string) => date.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Rounded up and coarse on purpose: an estimate should not look like a countdown. */
export function formatEta(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `about ${seconds} s left`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `about ${minutes} min left` : `about ${Math.ceil(minutes / 60)} h left`;
}

/** Rounds down, so 100% always means finished. */
export const formatPercent = (fraction: number) => `${Math.floor(fraction * 100)}%`;

export function languageName(tag: string | null): string {
  if (!tag) return 'Language not stated';
  try {
    return languages.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
