import { describe, expect, it } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import type { LogEntry } from '@/core/domain/models';
import { AppDatabase } from '@/data/db';
import { InventoryRepository, LogRepository, SettingsRepository } from '@/data/repositories';
import { testDb } from './helpers/services';

const entry = (event: string): LogEntry => ({
  at: '2026-01-01T00:00:00.000Z',
  level: 'info',
  event,
  detail: {},
});

describe('SettingsRepository', () => {
  it('persists across database connections', async () => {
    const db = testDb();
    await new SettingsRepository(db).update({ emergencyStop: true });
    db.close();
    const reopened = new SettingsRepository(new AppDatabase(db.name));
    expect((await reopened.get()).emergencyStop).toBe(true);
  });

  it('fails safe to stopped when stored settings are unreadable', async () => {
    const db = testDb();
    await db.settings.put({ key: 'app', mode: 'live', emergencyStop: false } as never);
    expect(await new SettingsRepository(db).get()).toMatchObject({
      mode: 'audit',
      emergencyStop: true,
    });
  });

  it('does not lose concurrent updates', async () => {
    const repo = new SettingsRepository(testDb());
    await Promise.all([repo.update({ emergencyStop: true }), repo.update({ logLevel: 'debug' })]);
    expect(await repo.get()).toMatchObject({ emergencyStop: true, logLevel: 'debug' });
  });
});

describe('InventoryRepository', () => {
  it('is idempotent and returns newest first', async () => {
    const repo = new InventoryRepository(testDb());
    const { videos } = await new MockStudioAdapter(50).listVideos(null, 50);
    await repo.putVideos(videos);
    await repo.putVideos(videos);
    const stored = await repo.videos('mock:channel-0001');
    expect(stored).toHaveLength(50);
    const dates = stored.map((v) => v.publishedAt);
    expect(dates).toEqual(dates.toSorted().reverse());
  });

  it('writes nothing when any record in a batch is invalid', async () => {
    const repo = new InventoryRepository(testDb());
    const { videos } = await new MockStudioAdapter(2).listVideos(null, 2);
    const bad = { ...videos[0], source: 'live' } as never;
    await expect(repo.putVideos([...videos, bad])).rejects.toThrow();
    expect(await repo.videos('mock:channel-0001')).toEqual([]);
  });

  it('clearing demo data leaves live records alone', async () => {
    const db = testDb();
    const repo = new InventoryRepository(db);
    const channelId = `UC${'x'.repeat(22)}`;
    const { videos } = await new MockStudioAdapter(3).listVideos(null, 3);
    const live = { ...videos[0], source: 'live', channelId, videoId: 'abcdefghijk' } as never;
    await repo.putChannel(await new MockStudioAdapter(3).getChannel());
    await repo.putVideos([...videos, live]);
    expect(await repo.clearSource('mock')).toBe(3);
    expect((await repo.videos(channelId)).map((v) => v.videoId)).toEqual(['abcdefghijk']);
    expect(await repo.channels()).toEqual([]);
  });
});

describe('replacing the demo channel', () => {
  it('refuses a real channel, or videos of another one', async () => {
    const repo = new InventoryRepository(testDb());
    const adapter = new MockStudioAdapter(3);
    const channel = await adapter.getChannel();
    const { videos } = await adapter.listVideos(null, 3);
    const other = { ...channel, channelId: 'mock:channel-0002' };
    const real = { ...channel, source: 'live', channelId: `UC${'x'.repeat(22)}` } as const;
    const code = { code: 'CHANNEL_UNCONFIRMED' };
    await expect(repo.replaceDemo(other, videos)).rejects.toMatchObject(code);
    await expect(repo.replaceDemo(real, [])).rejects.toMatchObject(code);
    expect(await repo.channels()).toEqual([]);
    await repo.replaceDemo(channel, videos);
    expect(await repo.videos(channel.channelId)).toHaveLength(3);
  });
});

describe('LogRepository', () => {
  it('keeps only the newest entries', async () => {
    const repo = new LogRepository(testDb(), 3);
    for (const event of ['a', 'b', 'c', 'd', 'e']) await repo.append(entry(event));
    expect((await repo.recent(10)).map((e) => e.event)).toEqual(['e', 'd', 'c']);
    expect(await repo.clear()).toBe(3);
    expect(await repo.recent(10)).toEqual([]);
  });
});
