import type { AuditSummary } from '@/data/repositories';
import { formatCount, formatPercent, plural } from '@/sidepanel/format';

/** By kind, for information: removal planning covers every kind alike. */
const PARTS = [
  { key: 'asr', label: 'Automatic, possibly with manual', mark: 'bg-mark-asr' },
  { key: 'manual', label: 'Manual only', mark: 'bg-mark-manual' },
  { key: 'review', label: 'With an unidentified track', mark: 'bg-mark-review' },
  { key: 'none', label: 'No subtitles', mark: 'bg-navy-600' },
] as const;

/** Videos by outcome. The list beside the bar carries every number, so colour is never alone. */
export function AuditBreakdown({ summary }: { summary: AuditSummary }) {
  const { videos, failed, failedUninspected, pending, tracks } = summary;
  const values = {
    asr: videos['asr-only'] + videos.mixed,
    manual: videos['manual-only'],
    review: videos.review,
    none: videos.none,
  };
  const inspected = values.asr + values.manual + values.review + values.none;
  const withSubtitles = inspected - values.none;
  const total = inspected + failedUninspected + pending;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-soft tabular-nums">{status(inspected, total, pending)}</p>
      <div>
        <p className="text-3xl leading-none font-semibold">{formatCount(withSubtitles)}</p>
        <p className="mt-1 text-ink-mute">
          {withSubtitles === 1 ? 'video has' : 'videos have'} subtitles of some kind.
        </p>
      </div>
      {inspected > 0 && (
        <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
          {PARTS.map(
            ({ key, label, mark }) =>
              values[key] > 0 && (
                <div
                  key={key}
                  title={`${label}: ${formatCount(values[key])} (${formatPercent(values[key] / inspected)})`}
                  className={mark}
                  style={{ flex: `${values[key]} 0 0px` }}
                />
              ),
          )}
        </div>
      )}
      <dl aria-label="Videos by outcome" className="flex flex-col gap-1.5 text-xs">
        {PARTS.map(({ key, label, mark }) => (
          <div key={key} className="flex items-center gap-2">
            <span aria-hidden className={`size-2 shrink-0 rounded-sm ${mark}`} />
            <dt className="min-w-0 flex-1 text-ink-soft">{label}</dt>
            <dd className="font-semibold tabular-nums">{formatCount(values[key])}</dd>
          </div>
        ))}
        {failed > 0 && (
          <div className="flex items-center gap-2">
            <span aria-hidden className="size-2 shrink-0 rounded-sm border border-danger" />
            <dt className="min-w-0 flex-1 text-ink-soft">Could not be inspected</dt>
            <dd className="font-semibold tabular-nums">{formatCount(failed)}</dd>
          </div>
        )}
      </dl>
      <p className="-mb-1.5 text-xs font-medium text-ink-soft">Subtitle tracks found</p>
      <dl aria-label="Tracks by type" className="grid grid-cols-3 gap-2">
        <TrackStat label="Automatic" value={tracks.asr} />
        <TrackStat label="Manual" value={tracks.manual} />
        <TrackStat label="Unknown" value={tracks.unknown} />
      </dl>
    </div>
  );
}

function status(inspected: number, total: number, pending: number): string {
  if (inspected === 0 && pending === total) return `${plural(total, 'video')}, none inspected yet`;
  const progress = `${formatCount(inspected)} of ${plural(total, 'video')} inspected`;
  return pending > 0
    ? `${progress}, ${formatCount(pending)} to go`
    : `${progress}. Audit finished.`;
}

function TrackStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-navy-800 px-2.5 py-2">
      <dt className="text-[11px] text-ink-mute">{label}</dt>
      <dd className="text-base leading-tight font-semibold">{formatCount(value)}</dd>
    </div>
  );
}
