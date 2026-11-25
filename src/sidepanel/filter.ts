import type { CaptionAudit, Video } from '@/core/domain/models';

export type AuditFilter = 'all' | 'failed' | CaptionAudit;

/** Every word must match the title or the video id, in any order. */
export function filterVideos(videos: readonly Video[], query: string, audit: AuditFilter): Video[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return videos.filter((video) => {
    if (audit === 'failed' && !video.auditError) return false;
    if (audit !== 'all' && audit !== 'failed') {
      if (video.captionAudit !== audit) return false;
      // A failed video has its own filter; it is not merely waiting.
      if (audit === 'not-inspected' && video.auditError) return false;
    }
    const haystack = `${video.title} ${video.videoId}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
