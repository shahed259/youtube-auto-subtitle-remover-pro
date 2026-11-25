import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { VideoSchema } from '@/core/domain/models';
import { AppDatabase } from '@/data/db';
import { SettingsRepository } from '@/data/repositories';

describe('database upgrade from version 1', () => {
  it('keeps settings and videos and adds what version 2 needs', async () => {
    const name = 'migration-test';
    const old = new Dexie(name);
    old.version(1).stores({
      settings: 'key',
      channels: 'channelId, source',
      videos: '[channelId+videoId], channelId, source, publishedAt',
      logs: '++id, at, level',
    });
    const at = '2026-01-01T00:00:00.000Z';
    await old.table('settings').put({
      key: 'app',
      mode: 'audit',
      emergencyStop: true,
      logLevel: 'warn',
    });
    await old.table('videos').put({
      videoId: 'mock:video-000001',
      channelId: 'mock:channel-0001',
      title: 'Old',
      visibility: 'public',
      publishedAt: at,
      durationSeconds: 1,
      source: 'mock',
      captionAudit: 'not-inspected',
      discoveredAt: at,
    });
    old.close();

    const db = new AppDatabase(name);
    expect(await new SettingsRepository(db).get()).toMatchObject({
      emergencyStop: true,
      logLevel: 'warn',
    });
    const [video] = await db.videos.toArray();
    expect(VideoSchema.parse(video)).toMatchObject({
      captionAudit: 'not-inspected',
      trackCounts: { asr: 0, manual: 0, unknown: 0 },
      auditedAt: null,
    });
    expect(await db.jobs.count()).toBe(0);
  });
});
