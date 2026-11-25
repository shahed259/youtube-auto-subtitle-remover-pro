import { classifyVideo, countVerdicts, summarizeAudit } from '@/core/classification/classify';
import { AdapterError } from '@/core/domain/adapter-error';
import type { CaptionTrack } from '@/core/queue/models';
import type { JobHandler } from './engine';

/** Reads each video's captions and classifies them. Changes nothing outside local storage. */
export function createAuditHandler(now: () => Date = () => new Date()): JobHandler {
  return {
    effect: 'read',
    batchSize: 50,
    concurrency: 4,
    async run({ job, item, adapter, signal }) {
      const observations = await adapter.inspectCaptions(item.videoId, signal);
      const classified = classifyVideo(item.videoId, observations);
      if (classified.some(({ observation }) => observation.source !== job.source)) {
        throw new AdapterError('permanent', 'The result came from a different data source.');
      }
      const counts = countVerdicts(classified);
      const classifiedAt = now().toISOString();
      const audit = {
        counts,
        captionAudit: summarizeAudit(counts),
        tracks: classified.map(({ observation, classification }): CaptionTrack => ({
          ...classification,
          videoId: item.videoId,
          trackRef: observation.trackRef,
          channelId: job.channelId,
          source: job.source,
          evidence: observation,
          jobId: job.jobId,
          classifiedAt,
          simulatedRemovalAt: null,
        })),
      };
      return { audit };
    },
  };
}
