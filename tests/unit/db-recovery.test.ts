import Dexie, { type Table } from 'dexie';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@/background/router';
import { SettingsRepository } from '@/data/repositories';
import { AppDatabase } from '@/data/db';
import type { AuditResult, Outcome } from '@/data/job-store';
import { MaintenanceRepository } from '@/data/maintenance';
import { rig, until } from './helpers/queue';
import { testDb, testServices } from './helpers/services';

const channelId = 'mock:channel-0001';

async function dump(db: AppDatabase): Promise<string> {
  const tables: Record<string, unknown[]> = {};
  for (const table of db.tables) tables[table.name] = await table.toArray();
  return JSON.stringify(tables);
}

const check = (db: AppDatabase) => new MaintenanceRepository(db).check();

/** Makes the nth change to any record fail, the way a full disk or a dying browser would. */
function failOnChange(db: AppDatabase, n: number): { changes: () => number; stop: () => void } {
  let seen = 0;
  const hit = () => {
    seen += 1;
    if (seen === n) throw new Error('Simulated storage failure');
  };
  const watched = db.tables.filter((table) => table.name !== 'logs');
  for (const table of watched) {
    table.hook('creating', hit);
    table.hook('updating', hit);
    table.hook('deleting', hit);
  }
  return {
    changes: () => seen,
    stop: () => {
      for (const table of watched) {
        table.hook('creating').unsubscribe(hit);
        table.hook('updating').unsubscribe(hit);
        table.hook('deleting').unsubscribe(hit);
      }
    },
  };
}

/** Fails an operation at every single change it makes, and checks that nothing of it remains. The last run succeeds. */
async function failEverywhere(db: AppDatabase, operation: () => Promise<unknown>): Promise<number> {
  const before = await dump(db);
  for (let n = 1; n < 500; n += 1) {
    const fault = failOnChange(db, n);
    const failed = await operation().then(
      () => false,
      () => true,
    );
    const reached = fault.changes() >= n;
    fault.stop();
    if (!reached) return n - 1;
    expect(failed, `failure at change ${n} was swallowed`).toBe(true);
    expect(await dump(db), `partly applied at change ${n}`).toBe(before);
  }
  throw new Error('Too many changes');
}

describe('a storage failure at any point leaves nothing half done', () => {
  it('creating a job', async () => {
    const r = await rig({ size: 4 });
    const jobId = crypto.randomUUID();
    const points = await failEverywhere(r.db, () =>
      r.store.create({
        jobId,
        requestId: jobId,
        kind: 'audit',
        effect: 'read',
        channelId,
        scope: 'all',
        plan: null,
      }),
    );
    expect(points).toBeGreaterThanOrEqual(7);
  });

  it('recording a batch, cancelling, retrying and settling', async () => {
    const r = await rig({ size: 4 });
    const jobId = crypto.randomUUID();
    await r.store.create({
      jobId,
      requestId: jobId,
      kind: 'audit',
      effect: 'read',
      channelId,
      scope: 'all',
      plan: null,
    });
    const claim = (n: number) => () => r.store.claim(jobId, n, () => crypto.randomUUID());
    expect(await failEverywhere(r.db, claim(2))).toBeGreaterThanOrEqual(3);

    const audit: AuditResult = {
      tracks: [],
      counts: { asr: 0, manual: 0, unknown: 0 },
      captionAudit: 'none',
    };
    const items = await r.store.items(jobId, 'in-flight');
    const outcomes = items.map(({ seq, attemptId }): Outcome => ({
      seq,
      attemptId: attemptId ?? '',
      result:
        seq === 0
          ? { type: 'failed', error: { code: 'PERMANENT', message: 'x' } }
          : { type: 'done', proof: null, audit },
    }));
    const commit = () => r.store.commit(jobId, outcomes, 1);
    expect(await failEverywhere(r.db, commit)).toBeGreaterThanOrEqual(6);
    await claim(1)();
    expect(await failEverywhere(r.db, () => r.store.settleInFlight(jobId))).toBeGreaterThan(0);
    await r.store.pause(jobId, 'user');
    expect(await failEverywhere(r.db, () => r.store.retryFailed(jobId))).toBeGreaterThan(0);
    await r.store.pause(jobId, 'user');
    expect(await failEverywhere(r.db, () => r.store.resume(jobId))).toBeGreaterThan(0);
    expect(await failEverywhere(r.db, () => r.store.cancel(jobId))).toBeGreaterThan(0);
    expect((await check(r.db)).ok).toBe(true);
  });

  it('replacing the demo channel keeps the old one until the new one is complete', async () => {
    const { db, services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 3 }, true);
    const before = await dump(db);
    const points: number[] = [];
    for (let n = 1; n < 60; n += 1) {
      const fault = failOnChange(db, n);
      const response = await dispatch({ type: 'demo.load', count: 5 }, true);
      const reached = fault.changes() >= n;
      fault.stop();
      await db.logs.clear();
      if (!reached) break;
      points.push(n);
      expect(response.ok).toBe(false);
      const after = JSON.parse(await dump(db)) as Record<string, unknown>;
      expect({ ...after, logs: [] }).toEqual({ ...(JSON.parse(before) as object), logs: [] });
    }
    expect(points.length).toBeGreaterThanOrEqual(6);
    expect(await services.inventory.videos(channelId)).toHaveLength(5);
  });
});

describe('a running job survives storage failing at any moment', () => {
  it('pauses, loses nothing, and finishes after a resume', async () => {
    for (let n = 1; n < 60; n += 3) {
      const r = await rig({ size: 12 });
      const { jobId } = await r.start();
      await r.engine.pause(jobId);
      await r.engine.idle();
      const fault = failOnChange(r.db, n);
      await r.engine.resume(jobId).catch(() => undefined);
      await r.engine.idle();
      fault.stop();
      const job = await r.store.require(jobId);
      if (job.state !== 'completed') {
        // A failure can also hit the attempt to pause; a restart then recovers it.
        const again = await rig({ db: r.db, size: 12 });
        await again.engine.ready();
        expect((await again.store.require(jobId)).state, `change ${n}`).toBe('paused');
        await again.engine.resume(jobId);
        await again.engine.idle();
      }
      expect((await r.store.require(jobId)).counts, `change ${n}`).toMatchObject({ done: 12 });
      expect(await check(r.db), `change ${n}`).toMatchObject({ ok: true });
    }
  });
});

describe('damaged records', () => {
  async function withJobs() {
    const r = await rig({ size: 6 });
    const { jobId } = await r.start();
    await r.engine.idle();
    return { r, jobId };
  }
  const restart = (db: AppDatabase) => rig({ db, size: 6 });

  it('one damaged job does not stop the others from recovering', async () => {
    const { r, jobId } = await withJobs();
    const second = await r.start();
    await r.engine.idle();
    await r.db.jobs.update(second.jobId, { state: 'running' });
    await r.db.jobs.update(jobId, { counts: 'nonsense' as never });
    const again = await restart(r.db);
    await again.engine.ready();
    expect((await again.store.require(second.jobId)).state).toBe('paused');
    expect((await again.store.list()).map((j) => j.jobId)).toEqual([second.jobId]);
    await expect(again.store.require(jobId)).rejects.toMatchObject({ code: 'DATA_DAMAGED' });
    const logged = await again.logs.recent(10);
    expect(logged.some((entry) => entry.event === 'job.unreadable')).toBe(true);
  });

  it('a damaged running job blocks new work instead of being ignored', async () => {
    const { r, jobId } = await withJobs();
    await r.db.jobs.update(jobId, { state: 'running', total: -1 });
    const again = await restart(r.db);
    await expect(again.start()).rejects.toMatchObject({ code: 'DATA_DAMAGED' });
    const claim = again.store.claim(jobId, 5, () => crypto.randomUUID());
    await expect(claim).rejects.toMatchObject({ code: 'DATA_DAMAGED' });
    await again.emergencyStop();
    expect((await again.settings.get()).emergencyStop).toBe(true);
  });

  it('a job is never called complete while an item is missing or damaged', async () => {
    for (const damage of ['missing', 'state'] as const) {
      const r = await rig({ size: 6 });
      const { jobId } = await r.start();
      await r.engine.pause(jobId);
      await r.engine.idle();
      if (damage === 'missing') await r.db.jobItems.delete([jobId, 5]);
      else await r.db.jobItems.update([jobId, 5], { state: 'lost' as never });
      await r.engine.resume(jobId);
      await r.engine.idle();
      expect(await r.store.require(jobId), damage).toMatchObject({
        state: 'paused',
        pauseReason: 'internal-error',
      });
      expect((await check(r.db)).ok).toBe(false);
    }
  });

  it('a lock without its job is released at start, and one with a job is kept', async () => {
    const r = await rig({ size: 6 });
    await r.db.locks.add({
      channelId,
      jobId: crypto.randomUUID(),
      acquiredAt: new Date().toISOString(),
    });
    const { jobId } = await r.start();
    await r.engine.pause(jobId);
    await r.engine.idle();
    const again = await restart(r.db);
    await again.engine.ready();
    expect((await again.db.locks.toArray()).map((lock) => lock.jobId)).toEqual([jobId]);
  });

  it('unreadable settings mean stopped, and releasing repairs them', async () => {
    const db = testDb();
    await db.settings.put({ key: 'app', mode: 'live', emergencyStop: 0 } as never);
    const settings = new SettingsRepository(db);
    expect((await settings.get()).emergencyStop).toBe(true);
    expect((await check(db)).unreadable).toEqual({ settings: 1 });
    await settings.update({ emergencyStop: false });
    expect(await settings.get()).toMatchObject({ mode: 'audit', emergencyStop: false });
    expect((await check(db)).ok).toBe(true);
  });

  it('a damaged record never becomes a target', async () => {
    const { r } = await withJobs();
    const manual = await r.db.tracks
      .where('[channelId+verdict]')
      .equals([channelId, 'ASR'])
      .first();
    if (!manual) throw new Error('expected a track');
    const key: [string, string] = [manual.videoId, manual.trackRef];
    const { buildPlan } = await import('@/core/removal/plan');
    const planned = async () => {
      const { videos, tracks } = await r.inventory.planInputs(channelId);
      return buildPlan(videos, tracks, null).targets.some((t) => t.trackRef === manual.trackRef);
    };
    expect(await planned()).toBe(true);
    // Its kind does not matter any more; who it belongs to does.
    await r.db.tracks.update(key, { evidence: { ...manual.evidence, trackKind: 'standard' } });
    expect(await planned()).toBe(true);
    await r.db.tracks.update(key, { evidence: { ...manual.evidence, videoId: 'another' } });
    expect(await planned()).toBe(false);
    await r.db.tracks.update(key, { evidence: { ...manual.evidence, trackRef: 'another' } });
    expect(await planned()).toBe(false);
    await r.db.tracks.update(key, { evidence: 'gone' as never });
    expect(await planned()).toBe(false);
  });
});

describe('integrity check', () => {
  it('finds nothing wrong after audits, a simulation and a restart', async () => {
    const { db, services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 60 }, true);
    await services.queue.create({ requestId: crypto.randomUUID(), channelId });
    await services.queue.idle();
    const { videos, tracks } = await services.inventory.planInputs(channelId);
    const { buildPlan } = await import('@/core/removal/plan');
    const plan = buildPlan(videos, tracks, null).approval;
    await services.queue.create({
      requestId: crypto.randomUUID(),
      channelId,
      kind: 'removal-simulation',
      plan,
    });
    await services.queue.idle();
    const report = await check(db);
    expect(report).toMatchObject({ ok: true, unreadable: {}, conflicts: [] });
    expect(report.checked).toBeGreaterThan(200);
  });

  it('reports each kind of damage, and changes nothing', async () => {
    const r = await rig({ size: 4 });
    const { jobId } = await r.start();
    await r.engine.idle();
    const damage: [string, () => Promise<unknown>][] = [
      ['videos', () => r.db.videos.toCollection().modify({ title: 5 as never })],
      ['tracks', () => r.db.tracks.toCollection().modify({ verdict: 'MAYBE' as never })],
      ['operations', () => r.db.operations.toCollection().modify({ event: 'x' as never })],
      ['checkpoints', () => r.db.checkpoints.toCollection().modify({ at: 'x' })],
      ['jobItems', () => r.db.jobItems.toCollection().modify({ attempts: -1 })],
      ['jobs', () => r.db.jobs.update(jobId, { total: -1 })],
    ];
    for (const [table, hurt] of damage) {
      await hurt();
      const before = await dump(r.db);
      const report = await check(r.db);
      expect(report.ok).toBe(false);
      expect(report.unreadable[table], table).toBeGreaterThan(0);
      expect(await dump(r.db)).toBe(before);
    }
  });

  it('reports records that contradict each other', async () => {
    const r = await rig({ size: 4 });
    const { jobId } = await r.start();
    await r.engine.idle();
    await r.db.videos.toCollection().modify({ trackCounts: { asr: 9, manual: 9, unknown: 9 } });
    await r.db.channels.clear();
    await r.db.jobs.update(jobId, { total: 40 });
    await r.db.locks.add({
      channelId,
      jobId: crypto.randomUUID(),
      acquiredAt: new Date().toISOString(),
    });
    const { conflicts } = await check(r.db);
    for (const text of ['track counts', 'without its channel', 'missing work', 'lock without']) {
      expect(conflicts.join(';')).toContain(text);
    }
  });
});

describe('erasing local data', () => {
  it('is a way out of damage, and keeps settings and the stop', async () => {
    const { db, services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 5 }, true);
    await services.queue.create({ requestId: crypto.randomUUID(), channelId });
    await services.queue.idle();
    await db.jobs.toCollection().modify({ state: 'running', total: -1 });
    await dispatch({ type: 'safety.engageStop' }, true);
    expect(await dispatch({ type: 'demo.clear' }, true)).toMatchObject({ ok: true });
    await dispatch({ type: 'data.erase' }, true);
    expect((await check(db)).ok).toBe(true);
    expect((await services.settings.get()).emergencyStop).toBe(true);
    expect(await services.inventory.channels()).toEqual([]);
    await dispatch({ type: 'safety.releaseStop' }, true);
    expect(await dispatch({ type: 'demo.load', count: 5 }, true)).toMatchObject({ ok: true });
  });

  it('is refused while a job is working', async () => {
    const r = testServices();
    const dispatch = createRouter(r.services);
    await dispatch({ type: 'demo.load', count: 800 }, true);
    const job = await r.services.queue.create({ requestId: crypto.randomUUID(), channelId });
    expect(await dispatch({ type: 'data.erase' }, true)).toMatchObject({ error: { code: 'BUSY' } });
    await r.services.queue.cancel(job.jobId);
    expect(await dispatch({ type: 'data.erase' }, true)).toMatchObject({ ok: true });
  });

  it('is refused when anything might concern a real channel', async () => {
    const { db, services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 2 }, true);
    for (const source of ['live', undefined, 7]) {
      const table = db.jobs as unknown as Table<unknown>;
      await table.put({ jobId: 'x', source });
      expect(await dispatch({ type: 'data.erase' }, true)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_STATE' },
      });
      expect(await services.inventory.videos(channelId)).toHaveLength(2);
      await table.delete('x');
    }
  });
});

describe('opening the database', () => {
  it('refuses data from a newer version instead of writing over it', async () => {
    const name = 'from-the-future';
    const future = new Dexie(name);
    future.version(99).stores({ settings: 'key' });
    await future.table('settings').put({ key: 'app', mode: 'audit', emergencyStop: false });
    future.close();
    const db = new AppDatabase(name);
    await expect(db.settings.toArray()).rejects.toThrow('newer version');
    await expect(new SettingsRepository(db).update({ logLevel: 'debug' })).rejects.toThrow();
    db.close();
    future.version(99);
    await future.open();
    expect(await future.table('settings').toArray()).toHaveLength(1);
  });

  it('a second copy opening does not lose an update from the first', async () => {
    const name = 'two-copies';
    const [a, b] = [new AppDatabase(name), new AppDatabase(name)];
    const [first, second] = [new SettingsRepository(a), new SettingsRepository(b)];
    await Promise.all([
      first.update({ emergencyStop: true }),
      second.update({ logLevel: 'debug' }),
      first.update({ logLevel: 'debug' }),
    ]);
    expect(await second.get()).toMatchObject({ emergencyStop: true, logLevel: 'debug' });
    await until(async () => (await first.get()).emergencyStop);
  });
});
