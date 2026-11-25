import {
  answerFor,
  type ReadingOrigin,
  type VideoAnswer,
} from '@/core/classification/caption-status';
import type { Source } from '@/core/domain/models';
import type { StudioReadAdapter } from './studio-adapter';

/** Answers what a video's tracks are. Has no way to change anything. */
export interface CaptionClassificationAdapter {
  readonly id: string;
  readonly version: number;
  readonly source: Source;
  classify(videoId: string, signal?: AbortSignal): Promise<VideoAnswer>;
}

/**
 * Wraps any read-only reader. `getReadAdapter` is the only way to obtain a reader, and it refuses real
 * channels while the flags are off, so this cannot reach one either. A failed reading is an error and
 * never becomes "no captions".
 */
export function createCaptionClassifier(
  reader: StudioReadAdapter,
  origin: ReadingOrigin,
): CaptionClassificationAdapter {
  return {
    id: `caption-status-${origin}`,
    version: 1,
    source: reader.source,
    async classify(videoId, signal) {
      const tracks = await reader.inspectCaptions(videoId, signal);
      return answerFor({ origin, source: reader.source, videoId, complete: true, tracks });
    },
  };
}
