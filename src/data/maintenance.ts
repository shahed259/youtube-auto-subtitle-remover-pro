import { AppError } from '@/core/domain/errors';
import { ChannelSchema, LogEntrySchema, SettingsSchema, VideoSchema } from '@/core/domain/models';
import {
  CaptionTrackSchema,
  ChannelLockSchema,
  CheckpointSchema,
  EMPTY_COUNTS,
  isTerminal,
  ItemStateSchema,
  JobItemSchema,
  JobSchema,
  OperationSchema,
  type Job,
} from '@/core/queue/models';
import { checkWorklist } from '@/core/worklist/dashboard';
import { WorkItemSchema } from '@/core/worklist/models';
import { SessionSchema } from '@/core/worklist/session';
import type { z } from '@/core/zod';
import type { AppDatabase } from './db';

export interface IntegrityReport {
  /** Records looked at. */
  checked: number;
  /** Records that do not follow their own format, by table. */
  unreadable: Record<string, number>;
  /** Records that contradict each other. */
  conflicts: string[];
  ok: boolean;
}

const VERDICT_KEY = { ASR: 'asr', MANUAL: 'manual', UNKNOWN: 'unknown' } as const;

/** Looks after stored data as a whole. */
export class MaintenanceRepository {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  /** Reads every record and checks that they make sense together. Changes nothing. */
  check(): Promise<IntegrityReport> {
    const db = this.#db;
    return db.transaction('r', db.tables, async () => {
      const unreadable: Record<string, number> = {};
      let checked = 0;
      const read = async <T>(name: string, rows: Promise<unknown[]>, schema: z.ZodType<T>) => {
        const valid: T[] = [];
        for (const row of await rows) {
          checked += 1;
          const parsed = schema.safeParse(row);
          if (parsed.success) valid.push(parsed.data);
          else unreadable[name] = (unreadable[name] ?? 0) + 1;
        }
        return valid;
      };
      const settings = db.settings.toArray().then((rows) => rows.map(({ key: _key, ...s }) => s));
      const [saved] = await read('settings', settings, SettingsSchema);
      await read('logs', db.logs.toArray(), LogEntrySchema);
      await read('checkpoints', db.checkpoints.toArray(), CheckpointSchema);
      await read('operations', db.operations.toArray(), OperationSchema);
      const workItems = await read('workItems', db.workItems.toArray(), WorkItemSchema);
      const workSessions = await read('workSessions', db.workSessions.toArray(), SessionSchema);
      const channels = await read('channels', db.channels.toArray(), ChannelSchema);
      const videos = await read('videos', db.videos.toArray(), VideoSchema);
      const tracks = await read('tracks', db.tracks.toArray(), CaptionTrackSchema);
      const jobs = await read('jobs', db.jobs.toArray(), JobSchema);
      const items = await read('jobItems', db.jobItems.toArray(), JobItemSchema);
      const locks = await read('locks', db.locks.toArray(), ChannelLockSchema);

      const tally: Record<string, number> = {};
      const conflict = (what: string) => (tally[what] = (tally[what] ?? 0) + 1);

      const channelById = new Map(channels.map((c) => [c.channelId, c]));
      const key = (r: { channelId: string; videoId: string }) => `${r.channelId}\n${r.videoId}`;
      const found = new Map(videos.map((v) => [key(v), { asr: 0, manual: 0, unknown: 0 }]));
      for (const track of tracks) {
        const counts = found.get(key(track));
        if (counts) counts[VERDICT_KEY[track.verdict]] += 1;
        else conflict('subtitle track without its video');
      }
      for (const video of videos) {
        if (channelById.get(video.channelId)?.source !== video.source) {
          conflict('video without its channel');
        }
        const counts = found.get(key(video));
        if (counts && JSON.stringify(counts) !== JSON.stringify(video.trackCounts)) {
          conflict('video whose track counts are wrong');
        }
      }
      const perJob = new Map<string, Job['counts']>();
      const jobById = new Map(jobs.map((job) => [job.jobId, job]));
      for (const item of items) {
        if (!jobById.has(item.jobId)) conflict('work item without its job');
        const counts = perJob.get(item.jobId) ?? zeroStates();
        counts[item.state] += 1;
        perJob.set(item.jobId, counts);
      }
      const lockByChannel = new Map(locks.map((lock) => [lock.channelId, lock]));
      for (const job of jobs) {
        const counts = perJob.get(job.jobId) ?? zeroStates();
        const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
        if (total !== job.total) conflict('job with missing work items');
        if (ItemStateSchema.options.some((state) => counts[state] !== job.counts[state])) {
          conflict('job whose progress is wrong');
        }
        if (!isTerminal(job.state) && lockByChannel.get(job.channelId)?.jobId !== job.jobId) {
          conflict('unfinished job without its channel lock');
        }
      }
      for (const lock of locks)
        if (!jobById.has(lock.jobId)) conflict('channel lock without its job');

      const conflicts = [
        ...Object.entries(tally).map(([what, n]) => `${n} × ${what}`),
        ...checkWorklist(workItems, workSessions, saved?.worklistChannel ?? null),
      ];
      const ok = conflicts.length === 0 && Object.keys(unreadable).length === 0;
      return { checked, unreadable, conflicts, ok };
    });
  }

  /**
   * Deletes everything except settings, so an engaged emergency stop stays engaged, and except the
   * work list, which is the user's own notes and has its own button. Refused if anything might concern a real channel: its history would be the only record of what happened.
   */
  eraseAll(): Promise<number> {
    const db = this.#db;
    return db.transaction('rw', db.tables, async () => {
      const tables = [db.channels, db.videos, db.tracks, db.jobs, db.operations];
      for (const table of tables) {
        // Read as plain objects: a damaged record may have any shape, and unclear means real.
        const other = await (table as typeof db.channels)
          .filter((row) => (row as { source?: unknown }).source !== 'mock')
          .count();
        if (other > 0) {
          throw new AppError(
            'INVALID_STATE',
            'Some records are not demo data, so nothing was erased.',
          );
        }
      }
      let removed = 0;
      for (const table of db.tables) {
        if (['settings', 'workItems', 'workSessions'].includes(table.name)) continue;
        removed += await table.count();
        await table.clear();
      }
      return removed;
    });
  }
}

const zeroStates = (): Job['counts'] => ({ ...EMPTY_COUNTS });
