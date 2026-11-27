import Dexie, { type Table } from 'dexie';
import { AppError } from '@/core/domain/errors';
import type { Channel, LogEntry, Settings, Video } from '@/core/domain/models';
import {
  EMPTY_COUNTS,
  type CaptionTrack,
  type ChannelLock,
  type Checkpoint,
  type Job,
  type JobItem,
  type Operation,
} from '@/core/queue/models';
import type { WorkItem } from '@/core/worklist/models';
import type { Session } from '@/core/worklist/session';

export type SettingsRow = Settings & { key: 'app' };

export interface SimRemoval {
  videoId: string;
  trackRef: string;
  at: string;
}

/** Schema changes must add a new `version(n)` and never edit a released one. */
export class AppDatabase extends Dexie {
  settings!: Table<SettingsRow, 'app'>;
  channels!: Table<Channel, string>;
  videos!: Table<Video, [string, string]>;
  logs!: Table<LogEntry, number>;
  tracks!: Table<CaptionTrack, [string, string]>;
  jobs!: Table<Job, string>;
  jobItems!: Table<JobItem, [string, number]>;
  locks!: Table<ChannelLock, string>;
  checkpoints!: Table<Checkpoint, [string, number]>;
  operations!: Table<Operation, number>;
  simRemovals!: Table<SimRemoval, [string, string]>;
  workItems!: Table<WorkItem, string>;
  workSessions!: Table<Session, string>;

  constructor(name = 'auto-subtitle-remover') {
    super(name);
    this.version(1).stores({
      settings: 'key',
      channels: 'channelId, source',
      videos: '[channelId+videoId], channelId, source, publishedAt',
      logs: '++id, at, level',
    });
    this.version(2)
      .stores({
        videos: '[channelId+videoId], channelId, source, publishedAt, [channelId+captionAudit]',
        tracks: '[videoId+trackRef], [channelId+videoId], channelId, source',
        // Unique indexes (&) make duplicate requests and duplicate work impossible to store.
        jobs: 'jobId, &requestId, state, channelId, source, createdAt',
        jobItems: '[jobId+seq], &[jobId+videoId], [jobId+state+seq], jobId',
        locks: 'channelId, jobId',
        checkpoints: '[jobId+batch], jobId',
      })
      .upgrade((tx) =>
        tx
          .table<Video>('videos')
          .toCollection()
          .modify({
            captionAudit: 'not-inspected',
            trackCounts: { asr: 0, manual: 0, unknown: 0 },
            auditedAt: null,
          }),
      );
    this.version(3)
      .stores({
        videos:
          '[channelId+videoId], channelId, source, publishedAt, [channelId+captionAudit], [channelId+auditError.code]',
        tracks: '[videoId+trackRef], [channelId+videoId], [channelId+verdict], channelId, source',
        jobItems: '[jobId+seq], &[jobId+videoId+targetRef], [jobId+state+seq], jobId',
        operations: '++id, jobId, [jobId+seq]',
        // State of the pretend platform used by simulations. Never describes real videos.
        simRemovals: '[videoId+trackRef], videoId',
      })
      .upgrade(async (tx) => {
        await tx.table<Video>('videos').toCollection().modify({ auditError: null });
        await tx.table<CaptionTrack>('tracks').toCollection().modify({ simulatedRemovalAt: null });
        await tx
          .table<Job>('jobs')
          .toCollection()
          .modify((job) => {
            job.plan = null;
            job.counts = { ...EMPTY_COUNTS, ...job.counts };
          });
        await tx
          .table<JobItem>('jobItems')
          .toCollection()
          .modify({ targetRef: '', writeStartedAt: null });
        // Earlier versions kept failures on the job only, so the video looked uninspected.
        const jobs = new Map((await tx.table<Job>('jobs').toArray()).map((j) => [j.jobId, j]));
        for (const item of await tx.table<JobItem>('jobItems').toArray()) {
          const job = jobs.get(item.jobId);
          if (item.state !== 'failed' || !item.error || !job) continue;
          const key = [job.channelId, item.videoId];
          const video = await tx.table<Video>('videos').get(key);
          if (video?.auditedAt !== null) continue;
          const auditError = {
            ...item.error,
            at: item.updatedAt,
            attempts: Math.max(1, item.attempts),
          };
          await tx.table<Video>('videos').update(key, { auditError });
        }
      });

    // Real videos a person looks at by hand. Nothing that runs jobs reads this.
    this.version(4).stores({ workItems: 'videoId, [addedAt+videoId]' });
    // Scopes the user approved for removing tracks by hand in Studio.
    this.version(5).stores({ workSessions: 'sessionId, state, createdAt' });

    // Dexie opens a newer database without complaint. Old rules must never write over newer data.
    this.on('ready', () => {
      const stored = Math.round(this.backendDB().version / 10);
      if (stored > this.verno) {
        throw new AppError('DATA_DAMAGED', 'The saved data is from a newer version. Update first.');
      }
    });
  }
}
