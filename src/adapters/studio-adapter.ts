import type { CaptionObservation } from '@/core/classification/evidence';
import type { Channel, Source, Video } from '@/core/domain/models';

export interface VideoPage {
  videos: Video[];
  nextCursor: string | null;
}

/**
 * Port for reading a channel. It has no write methods on purpose: an adapter that can be handed to
 * inventory or audit code is incapable of changing anything on YouTube.
 *
 * Failures must be reported as AdapterError so the queue can react safely.
 */
export interface StudioReadAdapter {
  readonly source: Source;
  getChannel(signal?: AbortSignal): Promise<Channel>;
  listVideos(cursor: string | null, pageSize: number): Promise<VideoPage>;
  inspectCaptions(videoId: string, signal?: AbortSignal): Promise<CaptionObservation[]>;
}
