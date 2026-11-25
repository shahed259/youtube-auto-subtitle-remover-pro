import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { REASON_TEXT } from '@/core/classification/evidence';
import { GUIDANCE } from '@/core/domain/item-error';
import type { Video } from '@/core/domain/models';
import type { CaptionTrack } from '@/core/queue/models';
import { reads } from '@/sidepanel/data';
import { formatTime, languageName, plural } from '@/sidepanel/format';
import { VERDICT_LABEL, videoLabel } from '@/sidepanel/labels';
import { Badge, Button } from './ui';

export function VideoDetail({ video, onBack }: { video: Video; onBack: () => void }) {
  const { channelId, videoId } = video;
  const tracks = useLiveQuery(
    () => reads.inventory.tracks(channelId, videoId),
    [channelId, videoId],
  );
  const heading = useRef<HTMLHeadingElement>(null);
  // Moves keyboard and screen-reader focus along with the view.
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <Button className="self-start" onClick={onBack}>
        <ChevronLeft aria-hidden size={14} /> All videos
      </Button>
      <div>
        <h2 ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
          {video.title}
        </h2>
        <p className="mt-0.5 font-mono text-xs break-all text-ink-mute">{videoId}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={videoLabel(video).tone}>{videoLabel(video).text}</Badge>
        {video.auditedAt && (
          <span className="text-xs text-ink-mute">Inspected {formatTime(video.auditedAt)}</span>
        )}
      </div>
      {video.auditError && (
        <div className="rounded-xl border border-danger/30 bg-danger/10 p-3">
          <p className="font-medium">{GUIDANCE[video.auditError.code].title}</p>
          <p className="mt-0.5 text-xs text-ink-soft">{video.auditError.message}</p>
          <p className="mt-1.5 text-xs text-ink-soft">{GUIDANCE[video.auditError.code].action}</p>
          <p className="mt-1.5 text-[11px] text-ink-mute">
            Tried {plural(video.auditError.attempts, 'time')}, last{' '}
            {formatTime(video.auditError.at)}
            {video.auditedAt && '. The tracks below are from an earlier inspection.'}
          </p>
        </div>
      )}
      {tracks && tracks.length > 0 && (
        <ul className="flex flex-col gap-2.5">
          {tracks.map((track) => (
            <TrackRow key={track.trackRef} track={track} />
          ))}
        </ul>
      )}
      {tracks?.length === 0 && !video.auditError && (
        <p className="text-ink-mute">
          {video.auditedAt
            ? 'This video has no subtitle tracks.'
            : 'This video has not been inspected yet. Start an audit from the Jobs tab.'}
        </p>
      )}
    </div>
  );
}

function TrackRow({ track }: { track: CaptionTrack }) {
  const verdict = VERDICT_LABEL[track.verdict];
  const { languageTag, label, trackKind } = track.evidence;

  return (
    <li className="rounded-xl border border-navy-700/70 bg-navy-850 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{languageName(languageTag)}</p>
          <p className="truncate text-xs text-ink-mute" title={label}>
            {label || 'No name'}, type {trackKind ?? 'not stated'}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={verdict.tone}>{verdict.text}</Badge>
          {track.simulatedRemovalAt && <Badge tone="warn">Removed in simulation</Badge>}
        </div>
      </div>
      <ul className="mt-2 flex flex-col gap-0.5 text-xs text-ink-soft">
        {track.reasons.map((reason) => (
          <li key={reason}>{REASON_TEXT[reason]}</li>
        ))}
      </ul>
    </li>
  );
}
