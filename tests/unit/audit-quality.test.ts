import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { MockStudioAdapter, REALISTIC_FAULTS } from '@/adapters/mock/mock-studio-adapter';
import { mulberry32 } from '@/adapters/mock/random';
import { createAuditHandler } from '@/background/queue/audit-handler';
import { AdapterError } from '@/core/domain/adapter-error';
import { GUIDANCE, ItemErrorSchema } from '@/core/domain/item-error';
import { VideoSchema } from '@/core/domain/models';
import { AppDatabase } from '@/data/db';
import { ProbeAdapter, rig } from './helpers/queue';

const channelId = 'mock:channel-0001';

type Rig = Awaited<ReturnType<typeof rig>>;

const faulty = () => new ProbeAdapter(10_000, { faults: REALISTIC_FAULTS });

/** The demo's own fault roll, recomputed here without using the adapter. */
const rolls = Array.from({ length: 2_500 }, (_, i) => mulberry32(i + 70_001)());
const designedFailures = rolls.flatMap((roll, i) => (roll < REALISTIC_FAULTS.permanent ? [i] : []));
const designedRetries = rolls.filter(
  (roll) =>
    roll >= REALISTIC_FAULTS.permanent &&
    roll < REALISTIC_FAULTS.permanent + REALISTIC_FAULTS.transient,
).length;

describe('the 2,500-video demo audit', () => {
  it('fails on exactly the 8 videos designed to fail, and on nothing else', async () => {
    expect(designedFailures).toEqual([13, 563, 888, 985, 1_389, 1_812, 1_969, 2_003]);
    const r = await rig({ size: 2_500, adapter: faulty(), handler: createAuditHandler() });
    const { jobId } = await r.start();
    await r.engine.idle();
    const job = await r.store.require(jobId);
    expect(job.counts).toMatchObject({ done: 2_492, failed: 8, pending: 0, 'retry-wait': 0 });
    const failed = await r.store.items(jobId, 'failed');
    const failedIndexes = failed.map((i) => Number(i.videoId.slice(-6)));
    expect(failedIndexes.sort((a, b) => a - b)).toEqual(designedFailures);
    expect(failed.every((i) => i.error?.code === 'PERMANENT' && i.attempts === 1)).toBe(true);

    const summary = await r.inventory.auditSummary(channelId);
    expect(summary).toEqual({
      videos: {
        'not-inspected': 8,
        none: 193,
        'asr-only': 1_367,
        'manual-only': 321,
        mixed: 419,
        review: 192,
      },
      failed: 8,
      failedUninspected: 8,
      pending: 0,
      tracks: { asr: 1_893, manual: 1_034, unknown: 192 },
    });
    expect(job.tally).toEqual(summary.tracks);
  });

  it('with faults switched off, the same videos succeed', async () => {
    const r = await rig({ size: 2_500, handler: createAuditHandler() });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts).toMatchObject({ done: 2_500, failed: 0 });
  });

  it('retries every temporary failure to success without losing one', async () => {
    const r = await rig({ size: 2_500, adapter: faulty(), handler: createAuditHandler() });
    const { jobId } = await r.start();
    await r.engine.idle();
    const items = await r.db.jobItems.where('jobId').equals(jobId).toArray();
    const retried = items.filter((i) => i.attempts === 2);
    expect(retried).toHaveLength(designedRetries);
    expect(retried.every((i) => i.state === 'done')).toBe(true);
  });
});

describe('failures belong to the video', () => {
  const VIDEO = 'mock:video-000002';
  const video = (r: Rig) => r.inventory.video(channelId, VIDEO);
  const breakVideo = (r: Rig, kind: 'transient' | 'permanent') => {
    r.adapter.hook = (id, next) =>
      id === VIDEO ? Promise.reject(new AdapterError(kind, 'No.')) : next(id);
  };

  it('keeps the reason and counts attempts over every retry', async () => {
    const r = await rig({ size: 5 });
    breakVideo(r, 'permanent');
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await video(r))?.auditError).toMatchObject({ code: 'PERMANENT', attempts: 1 });
    for (const attempts of [2, 3]) {
      await r.engine.retryFailed(jobId);
      await r.engine.idle();
      expect((await video(r))?.auditError).toMatchObject({ attempts });
    }
    expect(await r.inventory.auditSummary(channelId)).toMatchObject({ failed: 1, pending: 0 });
  });

  it('survives deleting the job, and clears after success', async () => {
    const r = await rig({ size: 5 });
    breakVideo(r, 'transient');
    const { jobId } = await r.start();
    await r.engine.idle();
    await r.engine.forget(jobId);
    expect((await video(r))?.auditError).toMatchObject({ code: 'TRANSIENT', attempts: 4 });
    r.adapter.hook = (id, next) => next(id);
    await r.start('not-inspected');
    await r.engine.idle();
    expect((await video(r))?.auditError).toBeNull();
    expect(await r.inventory.auditSummary(channelId)).toMatchObject({ failed: 0, pending: 0 });
  });

  it('a failed re-audit keeps the earlier result but marks it', async () => {
    const r = await rig({ size: 5 });
    await r.start();
    await r.engine.idle();
    const before = await video(r);
    breakVideo(r, 'permanent');
    await r.start();
    await r.engine.idle();
    const after = await video(r);
    expect(after?.captionAudit).toBe(before?.captionAudit);
    expect(after?.auditError?.code).toBe('PERMANENT');
    expect(await r.inventory.auditSummary(channelId)).toMatchObject({
      failed: 1,
      failedUninspected: 0,
    });
    expect(VideoSchema.safeParse(after).success).toBe(true);
  });
});

describe('review queue', () => {
  it('holds exactly the videos with an unidentified track, and a re-check keeps it that way', async () => {
    const r = await rig({ size: 800 });
    await r.start();
    await r.engine.idle();
    const queue = async () => {
      const unknown = await r.inventory.unknownTracks(channelId);
      return new Set(unknown.map((t) => t.videoId));
    };
    const reviewed = await r.db.videos.filter((v) => v.captionAudit === 'review').toArray();
    const before = await queue();
    expect(before).toEqual(new Set(reviewed.map((v) => v.videoId)));
    const recheck = await r.start('review');
    await r.engine.idle();
    expect(recheck.total).toBe(before.size);
    expect(await queue()).toEqual(before);
  });

  it('empties when the evidence becomes clear', async () => {
    const r = await rig({ size: 300 });
    await r.start();
    await r.engine.idle();
    r.adapter.hook = () => Promise.resolve([]);
    await r.start('review');
    await r.engine.idle();
    expect(await r.inventory.unknownTracks(channelId)).toEqual([]);
    expect((await r.inventory.auditSummary(channelId)).videos.review).toBe(0);
  });
});

describe('progress reporting', () => {
  it('counts saving time, so the estimate is not too optimistic', async () => {
    const r = await rig({ size: 40 });
    const commit = r.store.commit.bind(r.store);
    r.store.commit = async (...args) => {
      const saved = await commit(...args);
      r.clock.now += 1_000;
      return saved;
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    // Eight batches; the last save has nothing after it to be counted with.
    expect((await r.store.require(jobId)).activeMs).toBe(7_000);
  });

  it('does not count time spent waiting to retry', async () => {
    const r = await rig({ size: 5 });
    r.adapter.hook = () => Promise.reject(new AdapterError('transient', 'x'));
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await r.store.require(jobId)).activeMs).toBe(0);
  });
});

describe('guidance', () => {
  it('exists for every error and never promises that a refusal can be retried', () => {
    for (const code of ItemErrorSchema.shape.code.options) {
      expect(GUIDANCE[code].title.length).toBeGreaterThan(3);
      expect(GUIDANCE[code].action).toMatch(/\.$/);
    }
    expect(GUIDANCE.REFUSED.retry).toBe('never');
    expect(GUIDANCE.PERMANENT.retry).toBe('unlikely');
  });
});

describe('database upgrade from version 2', () => {
  it('carries an existing finished audit over, including its failures', async () => {
    const name = 'migration-v2';
    const at = '2026-11-24T00:00:00.000Z';
    const jobId = crypto.randomUUID();
    const old = new Dexie(name);
    old.version(2).stores({
      settings: 'key',
      channels: 'channelId, source',
      videos: '[channelId+videoId], channelId, source, publishedAt, [channelId+captionAudit]',
      logs: '++id, at, level',
      tracks: '[videoId+trackRef], [channelId+videoId], channelId, source',
      jobs: 'jobId, &requestId, state, channelId, source, createdAt',
      jobItems: '[jobId+seq], &[jobId+videoId], [jobId+state+seq], jobId',
      locks: 'channelId, jobId',
      checkpoints: '[jobId+batch], jobId',
    });
    const { videos } = await new MockStudioAdapter(2).listVideos(null, 2);
    await old
      .table('videos')
      .bulkPut(videos.map(({ auditError: _addedInVersion3, ...video }) => video));
    await old.table('jobs').put({
      jobId,
      requestId: crypto.randomUUID(),
      kind: 'audit',
      effect: 'read',
      channelId,
      channelTitle: 'Demo',
      source: 'mock',
      scope: 'all',
      state: 'completed',
      pauseReason: null,
      total: 2,
      counts: {
        pending: 0,
        'in-flight': 0,
        'retry-wait': 0,
        done: 1,
        failed: 1,
        uncertain: 0,
        cancelled: 0,
      },
      tally: { asr: 0, manual: 0, unknown: 0 },
      batches: 1,
      consecutiveFailures: 0,
      activeMs: 1,
      createdAt: at,
      updatedAt: at,
      finishedAt: at,
    });
    const item = {
      jobId,
      attemptId: null,
      nextAttemptAt: null,
      result: null,
      updatedAt: at,
      attempts: 1,
      error: null,
    };
    const error = { code: 'PERMANENT', message: 'Video is unavailable.' };
    await old.table('jobItems').bulkPut([
      { ...item, seq: 0, videoId: 'mock:video-000000', state: 'done' },
      { ...item, seq: 1, videoId: 'mock:video-000001', state: 'failed', error },
    ]);
    old.close();

    const r = await rig({ db: new AppDatabase(name) });
    expect(await r.inventory.failedVideos(channelId)).toMatchObject([
      { videoId: 'mock:video-000001', auditError: { code: 'PERMANENT', attempts: 1 } },
    ]);
    for (const video of await r.db.videos.toArray()) {
      expect(VideoSchema.safeParse(video).success).toBe(true);
    }
    // The old job still works with the new code, and its failure clears on success.
    await r.engine.retryFailed(jobId);
    await r.engine.idle();
    expect((await r.store.require(jobId)).state).toBe('completed');
    expect(await r.inventory.failedVideos(channelId)).toEqual([]);
  });
});
