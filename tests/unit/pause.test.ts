import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import type { JobHandler } from '@/background/queue/engine';
import type { JobItem } from '@/core/queue/models';
import { ProbeAdapter, rig } from './helpers/queue';

/**
 * What a pause promises: work already handed out may finish, and nothing new is handed out. Nothing
 * here waits for time to pass. A pause is placed at every point of a run in turn, and `idle()` returns
 * only once the loop that hands out work has ended.
 */
const SIZE = 12;
const BATCH = 5;
const USER_ACTS = ['pause and wait for it', 'pause while the run carries on'] as const;

type Act = (typeof USER_ACTS)[number];

async function inFlight(r: Awaited<ReturnType<typeof rig>>): Promise<JobItem[]> {
  return r.db.jobItems.filter((item) => item.state === 'in-flight').toArray();
}

/** Runs one job and pauses it at the nth point. Null once the run has fewer points than that. */
async function pausedAt(n: number, act: Act, writing = false) {
  const adapter = new ProbeAdapter(10_000);
  let point = 0;
  let jobId = '';
  const pause: { asked: Promise<void> | null; done: boolean } = { asked: null, done: false };
  const seen = { batches: 0, commits: 0, inspected: [] as string[], writes: [] as string[] };
  const held: { handedOut: JobItem[]; everything: JobItem[] } = { handedOut: [], everything: [] };

  const here = async (): Promise<void> => {
    point += 1;
    if (point !== n || pause.asked || !jobId) return;
    pause.asked = r.engine.pause(jobId).then(() => undefined);
    if (act === 'pause and wait for it') await pause.asked;
  };

  adapter.hook = async (id, next, signal) => {
    await here();
    if (pause.done) seen.inspected.push(id);
    const result = await next(id, signal);
    await here();
    return result;
  };
  const write: JobHandler = {
    effect: 'write',
    batchSize: 1,
    concurrency: 1,
    run: async ({ item, beginWrite }) => {
      await here();
      const wasPaused = pause.done;
      await beginWrite();
      if (wasPaused) seen.writes.push(item.videoId);
      await here();
      return { proof: { checked: true } };
    },
    reconcile: () => Promise.resolve('unknown'),
  };
  const r = await rig({
    size: SIZE,
    adapter,
    ...(writing ? { handler: write, deps: { writesAllowed: () => Promise.resolve(true) } } : {}),
  });

  const { store } = r;
  const require = store.require.bind(store);
  const storePause = store.pause.bind(store);
  const claim = store.claim.bind(store);
  const commit = store.commit.bind(store);
  // What was in progress is read in the pause's own transaction, so it is exact.
  vi.spyOn(store, 'pause').mockImplementation((...args) =>
    r.db.transaction('rw', r.db.tables, async () => {
      const job = await storePause(...args);
      held.handedOut = await inFlight(r);
      held.everything = await r.db.jobItems.toArray();
      pause.done = job.state === 'paused';
      return job;
    }),
  );
  vi.spyOn(store, 'require').mockImplementation(async (...args) => {
    // The store also calls this inside its own transactions, where nothing else can happen.
    if (!(Dexie.currentTransaction as unknown)) await here();
    return require(...args);
  });
  vi.spyOn(store, 'claim').mockImplementation(async (...args) => {
    jobId = args[0];
    await here();
    const wasPaused = pause.done;
    const answer = await claim(...args);
    if (wasPaused && answer.kind === 'items') seen.batches += 1;
    await here();
    return answer;
  });
  vi.spyOn(store, 'commit').mockImplementation(async (...args) => {
    await here();
    const wasPaused = pause.done;
    const job = await commit(...args);
    if (wasPaused) seen.commits += 1;
    await here();
    return job;
  });

  const started = await r.start();
  jobId = started.jobId;
  await r.engine.idle();
  await pause.asked;
  vi.restoreAllMocks();
  return pause.done ? { r, jobId, seen, held } : point < n ? null : 'ended';
}

describe.each([
  ['an audit', false, BATCH],
  ['a job that writes', true, 1],
] as const)('pausing %s at every point', (_name, writing, limit) => {
  it.each(USER_ACTS)(
    'finishes at most the batch in progress and starts nothing: %s',
    async (act) => {
      let pauses = 0;
      let midBatch = 0;
      for (let n = 1; ; n += 1) {
        const outcome = await pausedAt(n, act, writing);
        if (outcome === null) break;
        if (outcome === 'ended') continue; // This point came before the job or after its end.
        const { r, jobId, seen, held } = outcome;
        pauses += 1;
        if (held.handedOut.length > 0) midBatch += 1;
        const at = `point ${n}`;

        expect(seen.batches, at).toBe(0);
        expect(seen.writes, at).toEqual([]);
        expect(seen.commits, at).toBeLessThanOrEqual(1);
        expect(held.handedOut.length, at).toBeLessThanOrEqual(limit);
        const handedOut = new Set(held.handedOut.map((item) => item.videoId));
        for (const id of seen.inspected) expect(handedOut, at).toContain(id);

        // Nothing but the batch in progress changed in any way.
        const after = await r.db.jobItems.toArray();
        const rest = (items: JobItem[]) => items.filter((item) => !handedOut.has(item.videoId));
        expect(rest(after), at).toEqual(rest(held.everything));
        const job = await r.store.require(jobId);
        expect(job, at).toMatchObject({ state: 'paused', pauseReason: 'user' });
        expect(job.counts, at).toMatchObject({ 'in-flight': 0, uncertain: 0, failed: 0 });

        // Pausing loses nothing either.
        await r.engine.resume(jobId);
        await r.engine.idle();
        expect(await r.store.require(jobId), at).toMatchObject({
          state: 'completed',
          counts: { done: SIZE },
        });
      }
      // Otherwise the loop above might have proved nothing.
      expect(pauses).toBeGreaterThan(20);
      expect(midBatch).toBeGreaterThan(5);
    },
    120_000,
  );
});

describe('while paused', () => {
  it('no other command and no restart hands out work', async () => {
    const outcome = await pausedAt(12, 'pause and wait for it');
    if (!outcome || outcome === 'ended') throw new Error('The job was not paused.');
    const { r, jobId } = outcome;
    const before = await r.db.jobItems.toArray();
    const calls = r.adapter.totalCalls;
    expect(before.some((item) => item.state === 'pending')).toBe(true);

    const requestId = (await r.store.require(jobId)).requestId as ReturnType<
      typeof crypto.randomUUID
    >;
    await r.engine.pause(jobId);
    await r.engine.reconcile(jobId);
    expect((await r.start('all', requestId)).jobId).toBe(jobId); // The same request, sent twice.
    await expect(r.start()).rejects.toMatchObject({ code: 'CHANNEL_LOCKED' });
    await expect(r.engine.retryFailed(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const claim = await r.store.claim(jobId, BATCH, () => crypto.randomUUID());
    expect(claim).toEqual({ kind: 'halted' });
    await r.emergencyStop();
    await r.settings.update({ emergencyStop: false });
    await r.engine.idle();

    const restarted = await rig({ db: r.db, adapter: r.adapter });
    await restarted.engine.ready();
    await restarted.engine.idle();

    expect(await r.db.jobItems.toArray()).toEqual(before);
    expect(r.adapter.totalCalls).toBe(calls);
    expect((await r.store.require(jobId)).state).toBe('paused');
  });
});
