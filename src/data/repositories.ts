import type { CaptionTrack } from '@/core/queue/models';
import {
  CaptionAuditSchema,
  ChannelSchema,
  LogEntrySchema,
  SettingsSchema,
  VideoSchema,
  type CaptionAudit,
  type Channel,
  type LogEntry,
  type Settings,
  type Source,
  type Video,
} from '@/core/domain/models';
import { AppError } from '@/core/domain/errors';
import Dexie from 'dexie';
import type { Verdict } from '@/core/classification/evidence';
import type { VerdictCounts } from '@/core/domain/models';
import type { AppDatabase } from './db';

export const MAX_LOG_ENTRIES = 2_000;

export class SettingsRepository {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  async get(): Promise<Settings> {
    const row = await this.#db.settings.get('app');
    if (!row) return SettingsSchema.parse({});
    const { key: _key, ...stored } = row;
    const parsed = SettingsSchema.safeParse(stored);
    // Unreadable settings must fail safe: halted, not silently back to defaults.
    return parsed.success ? parsed.data : SettingsSchema.parse({ emergencyStop: true });
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    return this.#db.transaction('rw', this.#db.settings, async () => {
      const next = SettingsSchema.parse({ ...(await this.get()), ...patch });
      await this.#db.settings.put({ key: 'app', ...next });
      return next;
    });
  }
}

export class InventoryRepository {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  async putChannel(channel: Channel): Promise<void> {
    await this.#db.channels.put(ChannelSchema.parse(channel));
  }

  /** All-or-nothing per batch; safe to repeat because rows are keyed by channel and video. */
  async putVideos(videos: readonly Video[]): Promise<void> {
    const valid = videos.map((video) => VideoSchema.parse(video));
    await this.#db.transaction('rw', this.#db.videos, () => this.#db.videos.bulkPut(valid));
  }

  channels(): Promise<Channel[]> {
    return this.#db.channels.toArray();
  }

  /** One channel's videos, newest first. Channels are never mixed. */
  async videos(channelId: string): Promise<Video[]> {
    const videos = await this.#db.videos.where('channelId').equals(channelId).toArray();
    return videos.sort((a, b) =>
      a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0,
    );
  }

  video(channelId: string, videoId: string): Promise<Video | undefined> {
    return this.#db.videos.get([channelId, videoId]);
  }

  tracks(channelId: string, videoId: string): Promise<CaptionTrack[]> {
    return this.#db.tracks.where('[channelId+videoId]').equals([channelId, videoId]).toArray();
  }

  /** Videos whose latest inspection failed. */
  failedVideos(channelId: string): Promise<Video[]> {
    return this.#db.videos
      .where('[channelId+auditError.code]')
      .between([channelId, Dexie.minKey], [channelId, Dexie.maxKey])
      .toArray();
  }

  async trackCounts(channelId: string): Promise<VerdictCounts> {
    const count = (verdict: Verdict) =>
      this.#db.tracks.where('[channelId+verdict]').equals([channelId, verdict]).count();
    const [asr, manual, unknown] = await Promise.all([
      count('ASR'),
      count('MANUAL'),
      count('UNKNOWN'),
    ]);
    return { asr, manual, unknown };
  }

  unknownTracks(channelId: string): Promise<CaptionTrack[]> {
    return this.#db.tracks.where('[channelId+verdict]').equals([channelId, 'UNKNOWN']).toArray();
  }

  /** Everything needed to plan a simulation, read at one moment. */
  planInputs(channelId: string): Promise<{ videos: Video[]; tracks: CaptionTrack[] }> {
    return this.#db.transaction('r', this.#db.videos, this.#db.tracks, async () => ({
      videos: await this.#db.videos.where('channelId').equals(channelId).toArray(),
      tracks: await this.#db.tracks.where('channelId').equals(channelId).toArray(),
    }));
  }

  /** Videos per audit outcome and tracks per verdict, from indexes alone. */
  async auditSummary(channelId: string): Promise<AuditSummary> {
    const counts = await Promise.all(
      CaptionAuditSchema.options.map((audit) =>
        this.#db.videos.where('[channelId+captionAudit]').equals([channelId, audit]).count(),
      ),
    );
    const byAudit = Object.fromEntries(
      CaptionAuditSchema.options.map((audit, i) => [audit, counts[i] ?? 0]),
    ) as Record<CaptionAudit, number>;
    const failed = await this.failedVideos(channelId);
    const neverInspected = failed.filter((video) => video.captionAudit === 'not-inspected').length;
    return {
      videos: byAudit,
      failed: failed.length,
      failedUninspected: neverInspected,
      pending: byAudit['not-inspected'] - neverInspected,
      tracks: await this.trackCounts(channelId),
    };
  }

  /** Swaps the whole demo channel at once: either all of it is replaced or nothing changes. */
  async replaceDemo(channel: Channel, videos: readonly Video[]): Promise<void> {
    const validChannel = ChannelSchema.parse(channel);
    const valid = videos.map((video) => VideoSchema.parse(video));
    const foreign = valid.some(
      (v) => v.source !== 'mock' || v.channelId !== validChannel.channelId,
    );
    if (validChannel.source !== 'mock' || foreign) {
      throw new AppError('CHANNEL_UNCONFIRMED', 'The demo data is not consistent.');
    }
    const db = this.#db;
    await db.transaction('rw', [db.settings, ...this.#sourceTables()], async () => {
      if ((await new SettingsRepository(db).get()).emergencyStop) {
        throw new AppError('EMERGENCY_STOP', 'Emergency stop is engaged. Release it to continue.');
      }
      await this.clearSource('mock');
      await db.channels.put(validChannel);
      await db.videos.bulkPut(valid);
    });
  }

  #sourceTables() {
    const { videos, channels, tracks, jobs, jobItems, checkpoints, operations, simRemovals } =
      this.#db;
    return [videos, channels, tracks, jobs, jobItems, checkpoints, operations, simRemovals];
  }

  /** Removes everything stored for a source, including its job history. */
  async clearSource(source: Source): Promise<number> {
    const { videos, channels, tracks, jobs, jobItems, checkpoints, operations, simRemovals } =
      this.#db;
    return this.#db.transaction('rw', this.#sourceTables(), async () => {
      const jobIds = await jobs.where('source').equals(source).primaryKeys();
      await jobItems.where('jobId').anyOf(jobIds).delete();
      await checkpoints.where('jobId').anyOf(jobIds).delete();
      await operations.where('jobId').anyOf(jobIds).delete();
      if (source === 'mock') await simRemovals.clear();
      await jobs.bulkDelete(jobIds);
      await tracks.where('source').equals(source).delete();
      await channels.where('source').equals(source).delete();
      return videos.where('source').equals(source).delete();
    });
  }
}

export interface AuditSummary {
  videos: Record<CaptionAudit, number>;
  /** Latest inspection failed, whether or not an earlier one succeeded. */
  failed: number;
  failedUninspected: number;
  /** Neither inspected nor failed. */
  pending: number;
  tracks: VerdictCounts;
}

export class LogRepository {
  readonly #db: AppDatabase;
  readonly #max: number;
  constructor(db: AppDatabase, max = MAX_LOG_ENTRIES) {
    this.#db = db;
    this.#max = max;
  }

  async append(entry: LogEntry): Promise<void> {
    const valid = LogEntrySchema.parse(entry);
    await this.#db.transaction('rw', this.#db.logs, async () => {
      await this.#db.logs.add(valid);
      const excess = (await this.#db.logs.count()) - this.#max;
      if (excess > 0) await this.#db.logs.orderBy('id').limit(excess).delete();
    });
  }

  recent(limit: number): Promise<LogEntry[]> {
    return this.#db.logs.orderBy('id').reverse().limit(limit).toArray();
  }

  async clear(): Promise<number> {
    return this.#db.transaction('rw', this.#db.logs, async () => {
      const count = await this.#db.logs.count();
      await this.#db.logs.clear();
      return count;
    });
  }
}
