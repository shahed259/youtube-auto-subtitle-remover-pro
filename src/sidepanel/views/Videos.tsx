import { useLiveQuery } from 'dexie-react-hooks';
import { Search } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { CaptionAuditSchema } from '@/core/domain/models';
import { z } from '@/core/zod';
import { LoadDemoButton } from '@/sidepanel/components/DemoButton';
import { EmptyState } from '@/sidepanel/components/ui';
import { VideoList } from '@/sidepanel/components/VideoList';
import { VideoDetail } from '@/sidepanel/components/VideoDetail';
import { reads } from '@/sidepanel/data';
import { filterVideos, type AuditFilter } from '@/sidepanel/filter';
import { formatCount } from '@/sidepanel/format';
import { AUDIT_LABEL } from '@/sidepanel/labels';

const FilterSchema = z.enum(['failed', ...CaptionAuditSchema.options]);

export function Videos() {
  const channels = useLiveQuery(() => reads.inventory.channels());
  const channelId = channels?.[0]?.channelId;
  const videos = useLiveQuery(
    async () => (channels ? (channelId ? await reads.inventory.videos(channelId) : []) : undefined),
    [channels, channelId],
  );
  const [query, setQuery] = useState('');
  const [audit, setAudit] = useState<AuditFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);
  const matches = useMemo(
    () => filterVideos(videos ?? [], deferredQuery, audit),
    [videos, deferredQuery, audit],
  );

  if (!videos) return <p className="p-3.5 text-ink-mute">Loading…</p>;
  if (videos.length === 0) {
    return (
      <EmptyState
        title="No videos yet"
        text="Load the offline demo channel to try search and filters."
        action={<LoadDemoButton />}
      />
    );
  }
  const open = videos.find((video) => video.videoId === openId);
  if (open) return <VideoDetail video={open} onBack={() => setOpenId(null)} />;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-2.5 border-b border-navy-700/70 p-3.5">
        <label className="relative block">
          <span className="sr-only">Search videos by title or ID</span>
          <Search
            aria-hidden
            size={15}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-mute"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title or video ID"
            className="h-9 w-full rounded-lg border border-navy-600 bg-navy-850 pr-3 pl-8 placeholder:text-ink-mute"
          />
        </label>
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-xs text-ink-mute tabular-nums">
            {formatCount(matches.length)} of {formatCount(videos.length)} videos
          </p>
          <label>
            <span className="sr-only">Filter by subtitles</span>
            <select
              value={audit}
              onChange={(event) =>
                setAudit(FilterSchema.safeParse(event.target.value).data ?? 'all')
              }
              className="h-8 rounded-lg border border-navy-600 bg-navy-800 px-2 text-xs"
            >
              <option value="all">All subtitles</option>
              <option value="failed">Inspection failed</option>
              {CaptionAuditSchema.options.map((value) => (
                <option key={value} value={value}>
                  {AUDIT_LABEL[value].text}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {matches.length === 0 ? (
        <EmptyState title="No matches" text="Try fewer words or a different filter." />
      ) : (
        <VideoList videos={matches} onOpen={setOpenId} />
      )}
    </div>
  );
}
