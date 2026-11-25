import type { ReportData } from '@/core/reporting/reports';
import type { AppDatabase } from './db';

export class ReportRepository {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  /** One read transaction, so a report never mixes two moments. Null when nothing is loaded. */
  snapshot(channelId: string): Promise<ReportData | null> {
    const { channels, videos, tracks, jobs, jobItems, operations } = this.#db;
    return this.#db.transaction(
      'r',
      [channels, videos, tracks, jobs, jobItems, operations],
      async () => {
        const channel = await channels.get(channelId);
        if (!channel) return null;
        const channelJobs = await jobs.where('channelId').equals(channelId).toArray();
        const jobIds = channelJobs.map((job) => job.jobId);
        return {
          channel,
          videos: await videos.where('channelId').equals(channelId).toArray(),
          tracks: await tracks.where('channelId').equals(channelId).toArray(),
          jobs: channelJobs,
          items: await jobItems.where('jobId').anyOf(jobIds).toArray(),
          operations: await operations.where('jobId').anyOf(jobIds).toArray(),
        };
      },
    );
  }
}
