import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef } from 'react';
import type { Video } from '@/core/domain/models';
import { formatDate, formatDuration } from '@/sidepanel/format';
import { videoLabel } from '@/sidepanel/labels';
import { Badge } from './ui';

const ROW_HEIGHT = 64;

/** Renders only the visible rows so thousands of videos stay smooth. */
export function VideoList({ videos, onOpen }: { videos: Video[]; onOpen: (id: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Virtual usage
  const virtual = useVirtualizer({
    count: videos.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  return (
    <div
      ref={scroller}
      tabIndex={0}
      role="region"
      aria-label="Video list"
      className="min-h-0 flex-1 overflow-y-auto focus-visible:-outline-offset-2"
    >
      <ul className="relative" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map(({ index, start }) => {
          const video = videos[index];
          if (!video) return null;
          const label = videoLabel(video);
          return (
            <li
              key={video.videoId}
              aria-setsize={videos.length}
              aria-posinset={index + 1}
              className="absolute inset-x-0 top-0 border-b border-navy-800"
              style={{ height: ROW_HEIGHT, transform: `translateY(${start}px)` }}
            >
              <button
                type="button"
                onClick={() => onOpen(video.videoId)}
                className="flex size-full flex-col justify-center gap-1 px-3.5 text-left transition-colors hover:bg-navy-850 focus-visible:-outline-offset-2"
              >
                <span className="flex w-full items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium" title={video.title}>
                    {video.title}
                  </span>
                  <Badge tone={label.tone}>{label.text}</Badge>
                </span>
                <span className="w-full truncate text-xs text-ink-mute tabular-nums">
                  {formatDate(video.publishedAt)}, {formatDuration(video.durationSeconds)},{' '}
                  {video.visibility}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
