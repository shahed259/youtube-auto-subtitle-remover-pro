import { describe, expect, it, vi } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { mulberry32 } from '@/adapters/mock/random';
import { createRouter } from '@/background/router';
import { createReport, REPORT_KINDS } from '@/core/reporting/reports';
import { buildPlan, exclusionOf } from '@/core/removal/plan';
import type { AppDatabase } from '@/data/db';
import { MaintenanceRepository } from '@/data/maintenance';
import { ReportRepository } from '@/data/report-repository';
import { ProbeAdapter, rig } from './helpers/queue';
import { testServices } from './helpers/services';

const A = 'mock:channel-0001';
const B = 'mock:channel-0002';
const id = () => crypto.randomUUID();

/** Two demo channels in one database, with different videos, each opened by its own adapter. */
async function twoChannels(size = 30) {
  let open = A;
  const env = testServices({
    getReadAdapter: (_source, simState) =>
      new MockStudioAdapter(10_000, { simState, channelId: open }),
  });
  const { services } = env;
  for (const [channelId, from] of [
    [A, 0],
    [B, 5_000],
  ] as const) {
    const adapter = new MockStudioAdapter(10_000, { channelId });
    await services.inventory.putChannel(await adapter.getChannel());
    const { videos } = await adapter.listVideos(String(from), size);
    await services.inventory.putVideos(videos);
  }
  const audit = async (channelId: string) => {
    open = channelId;
    const job = await services.queue.create({ requestId: id(), channelId });
    await services.queue.idle();
    return services.jobs.require(job.jobId);
  };
  const planFor = async (channelId: string) => {
    const { videos, tracks } = await services.inventory.planInputs(channelId);
    return buildPlan(videos, tracks, null);
  };
  const simulate = async (channelId: string, plan = planFor(channelId)) => {
    open = channelId;
    return services.queue.create({
      requestId: id(),
      channelId,
      kind: 'removal-simulation',
      plan: (await plan).approval,
    });
  };
  const openChannel = (channelId: string) => {
    open = channelId;
  };
  return { ...env, audit, planFor, simulate, openChannel };
}

/** Everything stored for one channel. */
async function stored(db: AppDatabase, channelId: string): Promise<string> {
  const jobs = await db.jobs.where('channelId').equals(channelId).toArray();
  const ids = jobs.map((job) => job.jobId);
  const videos = await db.videos.where('channelId').equals(channelId).toArray();
  const videoIds = videos.map((v) => v.videoId);
  return JSON.stringify({
    jobs,
    videos,
    tracks: await db.tracks.where('channelId').equals(channelId).toArray(),
    items: await db.jobItems.where('jobId').anyOf(ids).toArray(),
    operations: await db.operations.where('jobId').anyOf(ids).toArray(),
    removals: await db.simRemovals.where('videoId').anyOf(videoIds).toArray(),
    lock: await db.locks.get(channelId),
  });
}

describe('two channels side by side', () => {
  it('auditing and simulating one leaves every record of the other untouched', async () => {
    const env = await twoChannels();
    await env.audit(B);
    const before = await stored(env.db, B);
    await env.audit(A);
    const job = await env.simulate(A);
    await env.services.queue.idle();
    expect((await env.services.jobs.require(job.jobId)).counts.done).toBeGreaterThan(5);
    expect(await stored(env.db, B)).toBe(before);
    expect((await new MaintenanceRepository(env.db).check()).ok).toBe(true);
  });

  it('a plan made for one channel is refused on the other', async () => {
    const env = await twoChannels();
    await env.audit(A);
    await env.audit(B);
    const forA = env.planFor(A);
    await expect(env.simulate(B, forA)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(await env.db.locks.count()).toBe(0);
    const targets = (await forA).targets.map((t) => t.videoId);
    const own = new Set((await env.services.inventory.videos(A)).map((v) => v.videoId));
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((videoId) => own.has(videoId))).toBe(true);
  });

  it('resuming with the other channel open does nothing to either', async () => {
    const env = await twoChannels();
    await env.audit(A);
    const job = await env.simulate(A);
    await env.services.queue.pause(job.jobId);
    await env.services.queue.idle();
    const done = (await env.services.jobs.require(job.jobId)).counts.done;
    const removals = await env.db.simRemovals.count();
    env.openChannel(B);
    await env.services.queue.resume(job.jobId);
    await env.services.queue.idle();
    expect(await env.services.jobs.require(job.jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'channel-unconfirmed',
      counts: { done },
    });
    expect(await env.db.simRemovals.count()).toBe(removals);
  });

  it('locks are per channel: a paused job on one does not free or block the other', async () => {
    const env = await twoChannels();
    const job = await env.services.queue.create({ requestId: id(), channelId: A });
    await env.services.queue.pause(job.jobId);
    await env.services.queue.idle();
    await expect(
      env.services.queue.create({ requestId: id(), channelId: A }),
    ).rejects.toMatchObject({ code: 'CHANNEL_LOCKED' });
    expect((await env.audit(B)).state).toBe('completed');
    expect((await env.db.locks.toArray()).map((lock) => lock.channelId)).toEqual([A]);
    await env.services.queue.cancel(job.jobId);
    expect(await env.db.locks.count()).toBe(0);
  });

  it('lists, summaries and reports never mix channels', async () => {
    const env = await twoChannels(12);
    await env.audit(A);
    await env.audit(B);
    const summary = await env.services.inventory.auditSummary(A);
    expect(Object.values(summary.videos).reduce((a, b) => a + b, 0)).toBe(12);
    const ofB = (await env.services.inventory.videos(B)).map((v) => v.videoId);
    expect(ofB).toHaveLength(12);
    const data = await new ReportRepository(env.db).snapshot(A);
    if (!data) throw new Error('expected data');
    for (const kind of REPORT_KINDS) {
      const report = createReport(kind, data, { generatedAt: 'x', appVersion: 'x' });
      const text = JSON.stringify(report);
      for (const videoId of ofB) expect(text.includes(videoId), kind).toBe(false);
      expect(report.channel.id).toBe(A);
    }
  });
});

describe('identifiers that collide between channels', () => {
  /** The same video IDs recorded for both channels, which must never happen on YouTube. */
  async function colliding() {
    const r = await rig({ size: 6 });
    await r.start();
    await r.engine.idle();
    const other = new MockStudioAdapter(10_000, { channelId: B });
    await r.inventory.putChannel(await other.getChannel());
    await r.inventory.putVideos((await other.listVideos(null, 6)).videos);
    return r;
  }

  it('one channel cannot overwrite what is stored for the other', async () => {
    const r = await colliding();
    const before = await r.db.tracks.where('channelId').equals(A).toArray();
    expect(before.length).toBeGreaterThan(0);
    const adapter = new ProbeAdapter(10_000, { channelId: B });
    const b = await rig({ db: r.db, adapter });
    const { jobId } = await b.engine.create({ requestId: id(), channelId: B });
    await b.engine.idle();
    expect(await r.db.tracks.where('channelId').equals(A).toArray()).toEqual(before);
    const failed = await b.store.items(jobId, 'failed');
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((item) => item.error?.code === 'CHANNEL_UNCONFIRMED')).toBe(true);
  });

  it('a track is never planned through another channel’s video', async () => {
    const r = await colliding();
    const { videos, tracks } = await r.inventory.planInputs(A);
    const foreign = await r.inventory.videos(B);
    const audited = foreign.map((v) => ({
      ...v,
      auditedAt: v.discoveredAt,
      captionAudit: 'asr-only' as const,
    }));
    expect(buildPlan(videos, tracks, null).targets.length).toBeGreaterThan(0);
    expect(buildPlan(audited, tracks, null).targets).toEqual([]);
    // The rule itself, without the lookup that keeps channels apart.
    const own = buildPlan(videos, tracks, null).targets[0];
    const track = tracks.find((t) => t.trackRef === own?.trackRef);
    if (!track) throw new Error('expected a track');
    const ofVideo = (list: typeof videos) => list.find((v) => v.videoId === track.videoId);
    expect(exclusionOf(track, ofVideo(videos))).toBeNull();
    expect(exclusionOf(track, ofVideo(audited))).toBe('audit-failed');
    // Another channel's record neither blocks nor replaces the owner's.
    const foreignFailed = audited.map((v) => ({ ...v, auditedAt: null }));
    expect(buildPlan([...videos, ...foreignFailed], tracks, null).targets).toEqual(
      buildPlan(videos, tracks, null).targets,
    );
    // Nor when both are present: the owner's own record decides.
    const ownFailed = videos.map((v) => ({ ...v, auditedAt: null }));
    expect(buildPlan([...ownFailed, ...audited], tracks, null).targets).toEqual([]);
    const otherSource = videos.map((v) => ({ ...v, source: 'live' as const }));
    expect(buildPlan(otherSource, tracks, null).targets).toEqual([]);
  });
});

describe('a channel that changes while a batch is being read', () => {
  it('throws the results away instead of filing them under the wrong channel', async () => {
    const r = await rig({ size: 20 });
    const real = r.adapter.getChannel.bind(r.adapter);
    let switched = false;
    vi.spyOn(r.adapter, 'getChannel').mockImplementation(async () => {
      const channel = await real();
      return switched ? { ...channel, channelId: B } : channel;
    });
    r.adapter.hook = (videoId, next) => {
      if (r.adapter.totalCalls === 8) switched = true;
      return next(videoId);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await r.store.require(jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'channel-unconfirmed',
      counts: { done: 5, pending: 15 },
    });
    expect(await r.db.videos.filter((v) => v.auditedAt !== null).count()).toBe(5);
    switched = false;
    await r.engine.resume(jobId);
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts.done).toBe(20);
  });

  it('makes a change made meanwhile uncertain, never done', async () => {
    let switched = false;
    const { db, services } = testServices({
      getReadAdapter: (_source, simState) => {
        const adapter = new MockStudioAdapter(10_000, { simState });
        const real = adapter.getChannel.bind(adapter);
        adapter.getChannel = async () => {
          const channel = await real();
          return switched ? { ...channel, channelId: B } : channel;
        };
        return adapter;
      },
      getSimulatedRemover: (simState) => ({
        source: 'mock',
        removeTrack: async (videoId, ref) => {
          await simState.remove(videoId, ref);
          switched = true;
        },
      }),
    });
    await createRouter(services)({ type: 'demo.load', count: 10 }, true);
    await services.queue.create({ requestId: id(), channelId: A });
    await services.queue.idle();
    const { videos, tracks } = await services.inventory.planInputs(A);
    const job = await services.queue.create({
      requestId: id(),
      channelId: A,
      kind: 'removal-simulation',
      plan: buildPlan(videos, tracks, null).approval,
    });
    await services.queue.idle();
    expect(await services.jobs.require(job.jobId)).toMatchObject({
      state: 'paused',
      counts: { done: 0, uncertain: 1 },
    });
    expect(await db.simRemovals.count()).toBe(1);
    const [item] = await services.jobs.items(job.jobId, 'uncertain');
    expect(item?.error?.code).toBe('CHANNEL_UNCONFIRMED');
    await expect(services.queue.resume(job.jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(services.queue.reconcile(job.jobId)).rejects.toMatchObject({
      code: 'CHANNEL_UNCONFIRMED',
    });
    switched = false;
    expect((await services.queue.reconcile(job.jobId)).counts).toMatchObject({
      done: 1,
      uncertain: 0,
    });
  });
});

describe('any order of actions on two channels', () => {
  it('keeps every record with its own channel', async () => {
    const random = mulberry32(20_261_125);
    for (let round = 0; round < 12; round += 1) {
      const env = await twoChannels(10);
      const { services, db } = env;
      for (let step = 0; step < 14; step += 1) {
        const channelId = random() < 0.5 ? A : B;
        const jobs = await services.jobs.list();
        const job = jobs[Math.floor(random() * jobs.length)];
        const actions: (() => Promise<unknown>)[] = [
          () => env.audit(channelId),
          () => env.simulate(channelId),
          () => services.queue.create({ requestId: id(), channelId }),
          () => {
            env.openChannel(channelId);
            return Promise.resolve();
          },
          () => services.queue.idle(),
        ];
        if (job) {
          actions.push(
            () => services.queue.pause(job.jobId),
            () => services.queue.resume(job.jobId),
            () => services.queue.cancel(job.jobId),
            () => services.queue.reconcile(job.jobId),
          );
        }
        await actions[Math.floor(random() * actions.length)]?.().catch(() => undefined);
      }
      await services.queue.idle();
      expect(await new MaintenanceRepository(db).check(), `round ${round}`).toMatchObject({
        ok: true,
      });
      const owner = new Map((await db.videos.toArray()).map((v) => [v.videoId, v.channelId]));
      const jobChannel = new Map((await db.jobs.toArray()).map((j) => [j.jobId, j.channelId]));
      for (const track of await db.tracks.toArray()) {
        expect(track.channelId).toBe(owner.get(track.videoId));
      }
      for (const item of await db.jobItems.toArray()) {
        expect(jobChannel.get(item.jobId)).toBe(owner.get(item.videoId));
      }
    }
  });
});
