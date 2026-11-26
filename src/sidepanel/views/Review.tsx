import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { REASON_TEXT, type ReasonCode } from '@/core/classification/evidence';
import type { Video } from '@/core/domain/models';
import { isTerminal, type CaptionTrack } from '@/core/queue/models';
import { reviewReasons } from '@/core/reporting/reports';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { useStartAudit } from '@/sidepanel/components/StartAudit';
import { Badge, Button, EmptyState } from '@/sidepanel/components/ui';
import { VideoDetail } from '@/sidepanel/components/VideoDetail';
import { VideoList } from '@/sidepanel/components/VideoList';
import { reads } from '@/sidepanel/data';
import { formatCount, plural } from '@/sidepanel/format';
import { REVIEW_ACTION } from '@/sidepanel/labels';

interface ReviewGroup {
  reason: ReasonCode;
  videoIds: Set<string>;
}

/** A video appears under every reason that applies to it, so groups can overlap. */
function groupByReason(tracks: readonly CaptionTrack[]): ReviewGroup[] {
  const groups = new Map<ReasonCode, Set<string>>();
  for (const track of tracks) {
    for (const reason of reviewReasons(track.reasons)) {
      groups.set(reason, (groups.get(reason) ?? new Set()).add(track.videoId));
    }
  }
  return [...groups]
    .map(([reason, videoIds]) => ({ reason, videoIds }))
    .sort((a, b) => b.videoIds.size - a.videoIds.size);
}

export function Review() {
  const channels = useLiveQuery(() => reads.inventory.channels());
  const channelId = channels?.[0]?.channelId;
  const tracks = useLiveQuery(
    () => (channelId ? reads.inventory.unknownTracks(channelId) : []),
    [channelId],
  );
  const videos = useLiveQuery(
    () => (channelId ? reads.inventory.videos(channelId) : []),
    [channelId],
  );
  const [reason, setReason] = useState<ReasonCode | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (!channels || !tracks || !videos) return <p className="p-3.5 text-ink-mute">Loading…</p>;
  if (!channelId) {
    return (
      <EmptyState
        title="Nothing to review"
        text="Load the offline demo channel and run an audit."
        action={<LoadDemoButton />}
      />
    );
  }
  if (tracks.length === 0) {
    const audited = videos.some((video) => video.auditedAt !== null);
    return (
      <EmptyState
        title="The review queue is empty"
        text={
          audited
            ? 'Every track that was found could be identified.'
            : 'Videos with tracks that cannot be identified appear here after an audit.'
        }
      />
    );
  }

  const open = videos.find((video) => video.videoId === openId);
  if (open) return <VideoDetail video={open} onBack={() => setOpenId(null)} />;

  const groups = groupByReason(tracks);
  const group = groups.find((g) => g.reason === reason);
  if (group) {
    return (
      <GroupVideos
        group={group}
        videos={videos.filter((video) => group.videoIds.has(video.videoId))}
        onBack={() => setReason(null)}
        onOpen={setOpenId}
      />
    );
  }
  return <Groups channelId={channelId} groups={groups} tracks={tracks} onPick={setReason} />;
}

function Groups({
  channelId,
  groups,
  tracks,
  onPick,
}: {
  channelId: string;
  groups: ReviewGroup[];
  tracks: CaptionTrack[];
  onPick: (reason: ReasonCode) => void;
}) {
  const { start, disabled } = useStartAudit(channelId);
  const jobs = useLiveQuery(() => reads.jobs.list());
  const jobOpen = jobs?.some((job) => !isTerminal(job.state)) ?? true;
  const videoCount = new Set(tracks.map((track) => track.videoId)).size;
  const listed = groups.reduce((sum, g) => sum + g.videoIds.size, 0);

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <div>
        <h2 className="text-base font-semibold">{plural(videoCount, 'video')} to review</h2>
        <p className="mt-1 text-ink-mute">
          {plural(tracks.length, 'track')} could not be told automatic or manual. That matters for
          reports only: removal planning covers every kind alike.
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {groups.map(({ reason, videoIds }) => (
          <li key={reason}>
            <button
              type="button"
              onClick={() => onPick(reason)}
              className="flex w-full items-center gap-3 rounded-xl border border-navy-700/70 bg-navy-850 p-3 text-left transition-colors hover:bg-navy-800"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{REASON_TEXT[reason]}</span>
                <span className="mt-0.5 block text-xs text-ink-mute">
                  {REVIEW_ACTION[reason] ?? 'Look at the video before deciding anything.'}
                </span>
              </span>
              <Badge tone="warn">{formatCount(videoIds.size)}</Badge>
              <ChevronRight aria-hidden size={15} className="shrink-0 text-ink-mute" />
            </button>
          </li>
        ))}
      </ul>
      {listed > videoCount && (
        <p className="text-xs text-ink-mute">A video can appear under more than one reason.</p>
      )}
      <div className="flex flex-col items-start gap-1.5">
        <Button disabled={disabled || jobOpen} onClick={() => void start('review')}>
          Re-check {plural(videoCount, 'video')}
        </Button>
        <p className="text-xs text-ink-mute">
          A re-check reads them again. They leave the queue only if the evidence has become clear.
        </p>
      </div>
    </div>
  );
}

function GroupVideos({
  group,
  videos,
  onBack,
  onOpen,
}: {
  group: ReviewGroup;
  videos: Video[];
  onBack: () => void;
  onOpen: (videoId: string) => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col items-start gap-2 border-b border-navy-700/70 p-3.5">
        <Button onClick={onBack}>
          <ChevronLeft aria-hidden size={14} /> All reasons
        </Button>
        <h2 className="text-[13px] font-semibold">{REASON_TEXT[group.reason]}</h2>
        <p className="text-xs text-ink-mute">{plural(videos.length, 'video')}</p>
      </div>
      <VideoList videos={videos} onOpen={onOpen} />
    </div>
  );
}
