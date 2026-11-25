import { describe, expect, it, vi } from 'vitest';
import { EXPECTED, pickScenario } from '@/adapters/mock/caption-scenarios';
import { createAuditHandler } from '@/background/queue/audit-handler';
import { AdapterError } from '@/core/domain/adapter-error';
import { MAX_ATTEMPTS } from '@/core/queue/policy';
import { MAX_FINISHED_JOBS } from '@/data/job-store';
import { gate, ProbeAdapter, rig, until } from './helpers/queue';

type Rig = Awaited<ReturnType<typeof rig>>;

const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

/** Holds at every moment, whatever happened before. */
async function assertConsistent({ db, store }: Rig, jobId: string) {
  const job = await store.require(jobId);
  const items = await db.jobItems.where('jobId').equals(jobId).toArray();
  expect(items).toHaveLength(job.total);
  expect(sum(job.counts)).toBe(job.total);
  for (const [state, count] of Object.entries(job.counts)) {
    expect(items.filter((i) => i.state === state)).toHaveLength(count);
  }
  expect(new Set(items.map((i) => i.videoId)).size).toBe(job.total);
  const tracks = await db.tracks.toArray();
  const doneIds = new Set(items.filter((i) => i.state === 'done').map((i) => i.videoId));
  const found = tracks.filter((t) => t.jobId === jobId && doneIds.has(t.videoId));
  expect(sum(job.tally)).toBe(found.length);
  return job;
}

async function assertFinished(r: Rig, jobId: string) {
  const job = await assertConsistent(r, jobId);
  expect(job).toMatchObject({ state: 'completed', counts: { done: job.total } });
  expect(await r.db.locks.count()).toBe(0);
  for (const video of await r.db.videos.toArray()) {
    expect(video.captionAudit).toBe(EXPECTED[pickScenario(Number(video.videoId.slice(-6)))]);
  }
  return job;
}

describe('running a job', () => {
  it('audits 2,500 videos, each once, and matches the ground truth', async () => {
    const r = await rig({ size: 2_500, handler: createAuditHandler() });
    const { jobId } = await r.start();
    await r.engine.idle();
    const job = await assertFinished(r, jobId);
    expect([...r.adapter.calls.values()].every((n) => n === 1)).toBe(true);
    const points = await r.store.checkpoints(jobId);
    expect(points).toHaveLength(job.batches);
    expect(points.at(-1)?.counts).toEqual(job.counts);
    expect(points.every((p) => sum(p.counts) === 2_500)).toBe(true);
  });

  it('never stores an eligible track that is not confirmed ASR', async () => {
    const r = await rig({ size: 1_000, handler: createAuditHandler() });
    await r.start();
    await r.engine.idle();
    const tracks = await r.db.tracks.toArray();
    const eligible = tracks.filter((t) => t.eligible);
    expect(eligible.length).toBeGreaterThan(0);
    for (const t of eligible) {
      expect(t.verdict).toBe('ASR');
      expect(t.evidence.trackKind?.toLowerCase()).toBe('asr');
    }
    expect(tracks.some((t) => t.verdict === 'MANUAL')).toBe(true);
    expect(tracks.some((t) => t.verdict === 'UNKNOWN')).toBe(true);
  });

  it('audits only what the scope asks for', async () => {
    const r = await rig({ size: 300 });
    await r.start();
    await r.engine.idle();
    await expect(r.start('not-inspected')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const review = await r.start('review');
    await r.engine.idle();
    expect(review.total).toBe(await r.db.videos.filter((v) => v.captionAudit === 'review').count());
  });

  it('replaces old tracks when a video is audited again', async () => {
    const r = await rig({ size: 30 });
    await r.start();
    await r.engine.idle();
    const before = await r.db.tracks.count();
    r.adapter.hook = () => Promise.resolve([]);
    await r.start();
    await r.engine.idle();
    expect(before).toBeGreaterThan(0);
    expect(await r.db.tracks.count()).toBe(0);
    expect(await r.db.videos.filter((v) => v.captionAudit === 'none').count()).toBe(30);
  });
});

describe('failures and retries', () => {
  it('retries a transient failure after a delay', async () => {
    const r = await rig({ size: 5 });
    let failed = false;
    r.adapter.hook = (id, next) => {
      if (id.endsWith('3') && !failed) {
        failed = true;
        throw new AdapterError('transient', 'Not loaded.');
      }
      return next(id);
    };
    const before = r.clock.now;
    const { jobId } = await r.start();
    await r.engine.idle();
    await assertFinished(r, jobId);
    expect(r.adapter.calls.get('mock:video-000003')).toBe(2);
    expect(r.clock.now - before).toBeGreaterThanOrEqual(1_000);
  });

  it('gives up after the attempt limit, finishes the rest, and can retry later', async () => {
    const r = await rig({ size: 6 });
    let broken = true;
    r.adapter.hook = (id, next) => {
      if (broken && id.endsWith('2')) throw new AdapterError('transient', 'Not loaded.');
      return next(id);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({
      state: 'completed',
      counts: { done: 5, failed: 1 },
    });
    expect(r.adapter.calls.get('mock:video-000002')).toBe(MAX_ATTEMPTS);

    broken = false;
    await r.engine.retryFailed(jobId);
    await r.engine.idle();
    await assertFinished(r, jobId);
    expect(r.adapter.calls.get('mock:video-000001')).toBe(1);
  });

  it.each([
    [
      'permanent failure',
      () => Promise.reject(new AdapterError('permanent', 'Gone.')),
      'PERMANENT',
    ],
    ['unreadable data', () => Promise.resolve([{ nonsense: true }]), 'UNREADABLE'],
    ['programming error', () => Promise.reject(new TypeError('x')), 'INTERNAL'],
  ])('fails once on %s without touching earlier results', async (_name, respond, code) => {
    const r = await rig({ size: 3 });
    r.adapter.hook = (id, next) => (id.endsWith('1') ? (respond() as never) : next(id));
    const { jobId } = await r.start();
    await r.engine.idle();
    await assertConsistent(r, jobId);
    const [item] = await r.store.items(jobId, 'failed');
    expect(item).toMatchObject({ videoId: 'mock:video-000001', attempts: 1, error: { code } });
    const video = await r.db.videos.get(['mock:channel-0001', 'mock:video-000001']);
    expect(video?.captionAudit).toBe('not-inspected');
  });

  it('rejects results that came from another data source', async () => {
    const r = await rig({ size: 60 });
    r.adapter.hook = async (id, next) =>
      (await next(id)).map((o) => ({ ...o, source: 'live' as const }));
    const { jobId } = await r.start();
    await r.engine.idle();
    const job = await assertConsistent(r, jobId);
    expect(job.counts.failed).toBeGreaterThan(0);
    expect(await r.db.tracks.count()).toBe(0);
  });

  it('times out an adapter that never answers and ignores the signal', async () => {
    const r = await rig({ size: 1, deps: { timeoutMs: 5 } });
    r.adapter.hook = () => new Promise(() => undefined);
    const { jobId } = await r.start();
    await r.engine.idle();
    const [item] = await r.store.items(jobId, 'failed');
    expect(item).toMatchObject({ attempts: MAX_ATTEMPTS, error: { code: 'TIMEOUT' } });
  });

  it('stops itself after ten failures in a row', async () => {
    const r = await rig({ size: 100 });
    r.adapter.hook = () => Promise.reject(new AdapterError('permanent', 'Page changed.'));
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'too-many-failures',
      counts: { failed: 10, pending: 90 },
    });
  });

  it.each([
    ['refused', 'platform-refused'],
    ['rate-limited', 'rate-limited'],
  ] as const)('pauses at once when %s, without using up attempts', async (kind, pauseReason) => {
    const r = await rig({ size: 40 });
    r.adapter.hook = (id, next) => {
      if (id.endsWith('07')) throw new AdapterError(kind, 'No.');
      return next(id);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    const job = await assertConsistent(r, jobId);
    expect(job).toMatchObject({ state: 'paused', pauseReason });
    expect(job.counts).toMatchObject({ 'in-flight': 0, failed: 0, 'retry-wait': 0 });
    expect((await r.store.items(jobId, 'pending')).every((i) => i.attempts === 0)).toBe(true);
    expect(r.adapter.totalCalls).toBeLessThan(12);
  });

  it('pauses safely when storage fails, leaving nothing in flight, and can resume', async () => {
    const r = await rig({ size: 20 });
    const commit = vi.spyOn(r.store, 'commit');
    commit.mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'internal-error',
      counts: { 'in-flight': 0, pending: 20 },
    });
    await r.engine.resume(jobId);
    await r.engine.idle();
    await assertFinished(r, jobId);
  });
});

describe('pause, resume and cancel', () => {
  it('pause records the current batch; resume finishes without repeating work', async () => {
    const r = await rig({ size: 30 });
    const g = gate();
    r.adapter.hook = async (id, next) => {
      if (id.endsWith('07')) await g.opened;
      return next(id);
    };
    const { jobId } = await r.start();
    await until(() => r.adapter.calls.has('mock:video-000007'));
    expect(await r.engine.pause(jobId)).toMatchObject({ state: 'paused', pauseReason: 'user' });
    g.open();
    await r.engine.idle();
    expect((await assertConsistent(r, jobId)).counts).toMatchObject({ done: 10, pending: 20 });

    await r.engine.resume(jobId);
    await r.engine.idle();
    await assertFinished(r, jobId);
    expect(r.adapter.totalCalls).toBe(30);
  });

  it('pause interrupts a long retry wait', async () => {
    const r = await rig({
      size: 1,
      deps: {
        sleep: (_ms, wake) =>
          new Promise((resolve) => wake.addEventListener('abort', () => resolve())),
      },
    });
    r.adapter.hook = () => Promise.reject(new AdapterError('transient', 'x'));
    const { jobId } = await r.start();
    await until(async () => (await r.store.require(jobId)).counts['retry-wait'] === 1);
    await r.engine.pause(jobId);
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({ state: 'paused' });
  });

  it('cancel stops midway, keeps finished results, and frees the channel', async () => {
    const r = await rig({ size: 30 });
    r.adapter.hook = (id, next) => (id.endsWith('07') ? new Promise(() => undefined) : next(id));
    const { jobId } = await r.start();
    await until(() => r.adapter.calls.has('mock:video-000007'));
    await r.engine.cancel(jobId);
    const job = await assertConsistent(r, jobId);
    expect(job.state).toBe('cancelled');
    expect(job.counts).toMatchObject({ pending: 0, 'in-flight': 0, 'retry-wait': 0 });
    expect(job.counts.done).toBeGreaterThanOrEqual(5);
    expect(await r.db.locks.count()).toBe(0);

    r.adapter.hook = (id, next) => next(id);
    const second = await r.start();
    await r.engine.idle();
    await assertFinished(r, second.jobId);
  });

  it('refuses transitions that make no sense', async () => {
    const r = await rig({ size: 5 });
    const { jobId } = await r.start();
    await r.engine.idle();
    const invalid = { code: 'INVALID_STATE' };
    await expect(r.engine.resume(jobId)).rejects.toMatchObject(invalid);
    await expect(r.engine.cancel(jobId)).rejects.toMatchObject(invalid);
    await expect(r.engine.retryFailed(jobId)).rejects.toMatchObject(invalid);
    expect((await r.engine.pause(jobId)).state).toBe('completed');
    const missing = crypto.randomUUID();
    await expect(r.engine.resume(missing)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('emergency stop', () => {
  it('cuts work short, loses nothing, and needs release plus resume', async () => {
    const r = await rig({ size: 30 });
    r.adapter.hook = (id, next) => (id.endsWith('07') ? new Promise(() => undefined) : next(id));
    const { jobId } = await r.start();
    await until(() => r.adapter.calls.has('mock:video-000007'));
    await r.emergencyStop();
    await r.engine.idle();
    const job = await assertConsistent(r, jobId);
    expect(job).toMatchObject({ state: 'paused', pauseReason: 'emergency-stop' });
    expect(job.counts).toMatchObject({ 'in-flight': 0, failed: 0 });

    const calls = r.adapter.totalCalls;
    await expect(r.engine.resume(jobId)).rejects.toMatchObject({ code: 'EMERGENCY_STOP' });
    await expect(r.start()).rejects.toMatchObject({ code: 'EMERGENCY_STOP' });
    await r.settings.update({ emergencyStop: false });
    await r.engine.idle();
    expect(r.adapter.totalCalls).toBe(calls);

    r.adapter.hook = (id, next) => next(id);
    await r.engine.resume(jobId);
    await r.engine.idle();
    await assertFinished(r, jobId);
  });

  it('is enforced by storage even if the engine is never told', async () => {
    const r = await rig({ size: 50 });
    let stopped = false;
    r.adapter.hook = async (id, next) => {
      if (!stopped) {
        stopped = true;
        await r.settings.update({ emergencyStop: true });
      }
      return next(id);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({
      pauseReason: 'emergency-stop',
      counts: { done: 5, pending: 45 },
    });
  });
});

describe('restart recovery', () => {
  it('pauses interrupted jobs, returns items to the queue, and discards late results', async () => {
    const r = await rig({ size: 20 });
    const g = gate();
    r.adapter.hook = async (id, next) => {
      await g.opened;
      return next(id);
    };
    const { jobId } = await r.start();
    await until(async () => (await r.store.require(jobId)).counts['in-flight'] === 5);

    const restarted = await rig({ db: r.db });
    await restarted.engine.ready();
    expect(await assertConsistent(restarted, jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'interrupted',
      counts: { pending: 20, 'in-flight': 0 },
    });

    g.open();
    await r.engine.idle();
    expect((await assertConsistent(restarted, jobId)).counts.done).toBe(0);
    expect(await r.db.tracks.count()).toBe(0);

    await restarted.engine.resume(jobId);
    await restarted.engine.idle();
    await assertFinished(restarted, jobId);
  });

  it('survives a crash after any number of inspections, over and over', async () => {
    const r = await rig({ size: 60 });
    let current = r;
    // Each life of the worker dies at a different point of a batch.
    let left = 3;
    const dies = (adapter: ProbeAdapter) => {
      adapter.hook = (id, next) => {
        left -= 1;
        return left < 0 ? new Promise(() => undefined) : next(id);
      };
    };
    dies(current.adapter);
    const { jobId } = await current.start();
    for (let life = 1; life <= 20; life += 1) {
      await until(() => left < 0);
      left = 3 + ((life * 7) % 13);
      const adapter = new ProbeAdapter(10_000);
      dies(adapter);
      current = await rig({ db: r.db, adapter });
      await current.engine.ready();
      expect(await assertConsistent(current, jobId)).toMatchObject({
        state: 'paused',
        counts: { 'in-flight': 0, failed: 0 },
      });
      await current.engine.resume(jobId);
      await until(
        async () => left < 0 || (await current.store.require(jobId)).state === 'completed',
      );
      if ((await current.store.require(jobId)).state === 'completed') break;
    }
    await assertFinished(current, jobId);
  });

  it('resumes nothing by itself', async () => {
    const r = await rig({ size: 20 });
    r.adapter.hook = () => new Promise(() => undefined);
    await r.start();
    await until(() => r.adapter.totalCalls > 0);
    const restarted = await rig({ db: r.db });
    await restarted.engine.ready();
    await restarted.engine.idle();
    expect(restarted.adapter.totalCalls).toBe(0);
  });

  it('finishes a cancel that was interrupted', async () => {
    const r = await rig({ size: 20 });
    r.adapter.hook = () => new Promise(() => undefined);
    const { jobId } = await r.start();
    await until(async () => (await r.store.require(jobId)).counts['in-flight'] === 5);
    await r.store.cancel(jobId); // The worker dies before settling what is in flight.
    const restarted = await rig({ db: r.db });
    await restarted.engine.ready();
    expect((await assertConsistent(restarted, jobId)).counts.cancelled).toBe(20);
    expect(await r.db.locks.count()).toBe(0);
  });

  it('retries a failed recovery instead of skipping it', async () => {
    const r = await rig();
    const recover = vi.spyOn(r.store, 'recover');
    recover.mockRejectedValueOnce(new Error('storage busy'));
    await expect(r.start()).rejects.toThrow('storage busy');
    await r.start();
    expect(recover).toHaveBeenCalledTimes(2);
    await r.engine.idle();
  });
});

describe('duplicate prevention', () => {
  it('returns the same job for a repeated request', async () => {
    const r = await rig();
    const requestId = crypto.randomUUID();
    const first = await r.start('all', requestId);
    await r.engine.idle();
    const second = await r.start('all', requestId);
    expect(second.jobId).toBe(first.jobId);
    expect(await r.db.jobs.count()).toBe(1);
    expect(r.adapter.totalCalls).toBe(20);
  });

  it('lets only one of two simultaneous requests through', async () => {
    const r = await rig();
    const results = await Promise.allSettled([r.start(), r.start()]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await r.engine.idle();
    expect(await r.db.jobs.count()).toBe(1);
    expect(r.adapter.totalCalls).toBe(20);
  });

  it('keeps the channel locked while a job is paused', async () => {
    const r = await rig({ size: 40 });
    const { jobId } = await r.start();
    await r.engine.pause(jobId);
    await expect(r.start()).rejects.toMatchObject({ code: 'CHANNEL_LOCKED' });
  });

  it('cannot store the same video twice in a job', async () => {
    const r = await rig({ size: 3 });
    const { jobId } = await r.start();
    await r.engine.idle();
    const [item] = await r.store.items(jobId, 'done');
    await expect(r.db.jobItems.add({ ...item, seq: 99 } as never)).rejects.toThrow();
  });

  it('counts a result once even if it is committed twice', async () => {
    const r = await rig({ size: 5 });
    const commit = r.store.commit.bind(r.store);
    vi.spyOn(r.store, 'commit').mockImplementation(async (...args) => {
      await commit(...args);
      return commit(...args);
    });
    const { jobId } = await r.start();
    await r.engine.idle();
    await assertFinished(r, jobId);
  });
});

describe('channel identity lock', () => {
  it('pauses when a different channel is open, before doing any work on it', async () => {
    const r = await rig({ size: 30 });
    const real = r.adapter.getChannel.bind(r.adapter);
    let batches = 0;
    vi.spyOn(r.adapter, 'getChannel').mockImplementation(async () => {
      batches += 1;
      const channel = await real();
      // Asked twice per batch: before it and after it.
      return batches > 4 ? { ...channel, channelId: 'mock:channel-0002' } : channel;
    });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await assertConsistent(r, jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'channel-unconfirmed',
      counts: { done: 10, pending: 20 },
    });
    expect(r.adapter.totalCalls).toBe(10);
  });

  it('pauses when the channel cannot be read at all', async () => {
    const r = await rig();
    vi.spyOn(r.adapter, 'getChannel').mockRejectedValue(new AdapterError('transient', 'x'));
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await r.store.require(jobId)).toMatchObject({ pauseReason: 'channel-unconfirmed' });
    expect(r.adapter.totalCalls).toBe(0);
  });

  it('refuses an unverified live channel', async () => {
    const r = await rig();
    const channelId = `UC${'x'.repeat(22)}`;
    await r.inventory.putChannel({
      channelId,
      title: 'Real',
      source: 'live',
      verification: 'unverified',
      updatedAt: new Date().toISOString(),
    });
    await expect(
      r.engine.create({ requestId: crypto.randomUUID(), channelId, scope: 'all' }),
    ).rejects.toMatchObject({ code: 'CHANNEL_UNCONFIRMED' });
  });

  it('stops if the job loses its lock', async () => {
    const r = await rig({ size: 30 });
    r.adapter.hook = async (id, next) => {
      await r.db.locks.clear();
      return next(id);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await assertConsistent(r, jobId)).state).toBe('paused');
    expect(r.adapter.totalCalls).toBe(5);
    await expect(r.engine.resume(jobId)).rejects.toMatchObject({ code: 'CHANNEL_LOCKED' });
  });
});

describe('reconciliation of stored results', () => {
  async function pausedHalfway() {
    const r = await rig({ size: 60 });
    const { jobId } = await r.start();
    await until(async () => (await r.store.require(jobId)).counts.done >= 20);
    await r.engine.pause(jobId);
    await r.engine.idle();
    return { r, jobId };
  }

  it('finds lost results, queues them again, and does not double-count', async () => {
    const { r, jobId } = await pausedHalfway();
    const done = await r.store.items(jobId, 'done');
    const withTracks = done.filter((i) => i.result && sum(i.result) > 0).slice(0, 3);
    for (const { videoId } of withTracks)
      await r.db.tracks
        .where('[channelId+videoId]')
        .equals(['mock:channel-0001', videoId])
        .delete();
    const job = await r.engine.reconcile(jobId);
    expect(job.counts.done).toBe(done.length - 3);
    await assertConsistent(r, jobId);
    await r.engine.resume(jobId);
    await r.engine.idle();
    await assertFinished(r, jobId);
  });

  it('checks again before declaring a job complete', async () => {
    const r = await rig({ size: 60 });
    let sabotaged = false;
    r.adapter.hook = async (id, next) => {
      if (id.endsWith('59') && !sabotaged) {
        sabotaged = true;
        await r.db.tracks.clear();
      }
      return next(id);
    };
    const { jobId } = await r.start();
    await r.engine.idle();
    await assertFinished(r, jobId);
    expect(r.adapter.totalCalls).toBeGreaterThan(60);
  });

  it('gives up on a result that keeps vanishing', async () => {
    const r = await rig({ size: 60 });
    const reconcile = r.store.reconcileStored.bind(r.store);
    vi.spyOn(r.store, 'reconcileStored').mockImplementation(async (id) => {
      await r.db.tracks.clear();
      return reconcile(id);
    });
    const { jobId } = await r.start();
    await r.engine.idle();
    const job = await r.store.require(jobId);
    expect(job.state).toBe('completed');
    const failed = await r.store.items(jobId, 'failed');
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((i) => i.error?.code === 'RESULT_MISSING')).toBe(true);
  });

  it('leaves a healthy job alone', async () => {
    const { r, jobId } = await pausedHalfway();
    const before = await r.store.require(jobId);
    expect((await r.engine.reconcile(jobId)).counts).toEqual(before.counts);
  });
});

describe('history', () => {
  it('keeps a bounded number of finished jobs', async () => {
    const r = await rig({ size: 1 });
    for (let i = 0; i < MAX_FINISHED_JOBS + 5; i += 1) {
      r.clock.now += 1_000;
      await r.start();
      await r.engine.idle();
    }
    expect(await r.db.jobs.count()).toBeLessThanOrEqual(MAX_FINISHED_JOBS + 1);
    expect(await r.db.jobItems.count()).toBe(await r.db.jobs.count());
  });

  it('removes ended jobs only, and keeps the audit results', async () => {
    const r = await rig({ size: 30 });
    const { jobId } = await r.start();
    await r.engine.pause(jobId);
    await expect(r.engine.forget(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await r.engine.resume(jobId);
    await r.engine.idle();
    const tracks = await r.db.tracks.count();
    await r.engine.forget(jobId);
    expect(await r.db.jobs.count()).toBe(0);
    expect(await r.db.jobItems.count()).toBe(0);
    expect(await r.db.checkpoints.count()).toBe(0);
    expect(await r.db.tracks.count()).toBe(tracks);
  });
});
