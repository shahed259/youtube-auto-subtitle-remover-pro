import { describe, expect, it, vi } from 'vitest';
import { createAuditHandler } from '@/background/queue/audit-handler';
import type { JobHandler } from '@/background/queue/engine';
import { AdapterError } from '@/core/domain/adapter-error';
import { evaluateSafety } from '@/core/safety/gates';
import type { ReconcileAnswer } from '@/data/job-store';
import { manualTimeout, rig, until } from './helpers/queue';

/**
 * This stand-in only counts calls. It proves the rules every writing job must obey, separately from
 * the demo simulation that is the only writing job in the extension.
 */
function fakeWrite(behaviour: (videoId: string) => Promise<null> = () => Promise.resolve(null)) {
  const calls: string[] = [];
  let answer: ReconcileAnswer = 'unknown';
  const handler: JobHandler = {
    effect: 'write',
    batchSize: 1,
    concurrency: 1,
    run: async ({ item, beginWrite }) => {
      await beginWrite();
      calls.push(item.videoId);
      await behaviour(item.videoId);
      return { proof: { checked: true } };
    },
    reconcile: () => Promise.resolve(answer),
  };
  return { handler, calls, setAnswer: (next: ReconcileAnswer) => (answer = next) };
}

const allowed = { writesAllowed: () => Promise.resolve(true) };
const never = () => new Promise<null>(() => undefined);

describe('the shipped extension', () => {
  it('audits without writing', () => {
    expect(createAuditHandler()).toMatchObject({ effect: 'read' });
    expect(createAuditHandler()).not.toHaveProperty('reconcile');
  });

  it('cannot authorize writes, whatever is verified', async () => {
    const { removalAllowed } = evaluateSafety({
      emergencyStop: false,
      channelVerified: true,
      platformAuthorizationVerified: true,
      capabilityVerified: true,
    });
    const write = fakeWrite();
    const r = await rig({
      handler: write.handler,
      deps: { writesAllowed: () => Promise.resolve(removalAllowed) },
    });
    await expect(r.start()).rejects.toMatchObject({ code: 'WRITE_NOT_AUTHORIZED' });
    expect(write.calls).toEqual([]);
    expect(await r.db.jobs.count()).toBe(0);
  });
});

describe('write rules', () => {
  it.each([{ batchSize: 2 }, { concurrency: 2 }])('must run one at a time: %j', async (patch) => {
    const handler = { ...fakeWrite().handler, ...patch };
    await expect(rig({ handler })).rejects.toThrow('one at a time');
  });

  it('must be able to reconcile', async () => {
    const { reconcile: _omitted, ...handler } = fakeWrite().handler;
    await expect(rig({ handler })).rejects.toThrow('reconcile');
  });

  it('stops as soon as authorization is withdrawn', async () => {
    let checks = 0;
    const write = fakeWrite();
    const r = await rig({
      handler: write.handler,
      deps: { writesAllowed: () => Promise.resolve((checks += 1) <= 4) },
    });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(await r.store.require(jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'platform-refused',
      counts: { done: 3, pending: 17 },
    });
    expect(write.calls).toHaveLength(3);
  });

  it.each([
    new AdapterError('transient', 'x'),
    new AdapterError('refused', 'x'),
    new AdapterError('rate-limited', 'x'),
    new Error('bug'),
  ])('pauses on the first uncertain outcome and never repeats it: %s', async (error) => {
    const write = fakeWrite((id) =>
      id.endsWith('2') ? Promise.reject(error) : Promise.resolve(null),
    );
    const r = await rig({ handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts).toMatchObject({
      done: 2,
      uncertain: 1,
      pending: 17,
    });
    await expect(r.engine.resume(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(write.calls).toHaveLength(3);
  });

  it('treats a timeout as uncertain', async () => {
    const { timeoutMs, expire } = manualTimeout();
    const write = fakeWrite(never);
    const r = await rig({ handler: write.handler, deps: { ...allowed, timeoutMs } });
    const { jobId } = await r.start();
    await until(() => write.calls.length === 1);
    await expire();
    await r.engine.idle();
    const job = await r.store.require(jobId);
    expect(job).toMatchObject({ pauseReason: 'needs-reconciliation', counts: { uncertain: 1 } });
    expect(write.calls).toHaveLength(1);
  });

  it('does not write if time runs out while the start is being recorded, but is uncertain', async () => {
    const { timeoutMs, expire } = manualTimeout();
    const write = fakeWrite();
    const r = await rig({ handler: write.handler, deps: { ...allowed, timeoutMs } });
    const beginWrite = r.store.beginWrite.bind(r.store);
    let recorded = false;
    vi.spyOn(r.store, 'beginWrite').mockImplementation(async (...args) => {
      recorded = await beginWrite(...args);
      await expire();
      return recorded;
    });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect(recorded).toBe(true);
    expect(write.calls).toEqual([]);
    expect(await r.store.require(jobId)).toMatchObject({
      pauseReason: 'needs-reconciliation',
      counts: { uncertain: 1, done: 0, pending: 19 },
    });
  });

  it('treats a crash mid-write as uncertain and keeps the channel locked', async () => {
    const write = fakeWrite(never);
    const r = await rig({ handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await until(() => write.calls.length === 1);

    const after = fakeWrite();
    const restarted = await rig({ db: r.db, handler: after.handler, deps: allowed });
    await restarted.engine.ready();
    expect(await restarted.store.require(jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'needs-reconciliation',
      counts: { uncertain: 1, pending: 19 },
    });
    await expect(restarted.engine.resume(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(after.calls).toEqual([]);
    expect(await r.db.locks.count()).toBe(1);
  });

  it.each(['cancel', 'stop'] as const)('treats %s mid-write as uncertain', async (how) => {
    const write = fakeWrite(never);
    const r = await rig({ handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await until(() => write.calls.length === 1);
    if (how === 'cancel') await r.engine.cancel(jobId);
    else await r.emergencyStop();
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts).toMatchObject({ uncertain: 1, 'in-flight': 0 });
    expect(await r.db.locks.count()).toBe(1);
    await expect(r.engine.forget(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(write.calls).toHaveLength(1);
  });

  it('keeps a definite result even when paused while it was happening', async () => {
    let finish: () => void = () => undefined;
    const write = fakeWrite(() => new Promise((resolve) => (finish = () => resolve(null))));
    const r = await rig({ handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await until(() => write.calls.length === 1);
    await r.engine.pause(jobId);
    finish();
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts).toMatchObject({ done: 1, uncertain: 0 });
  });

  it('never retries failed writes', async () => {
    const write = fakeWrite(() => Promise.reject(new AdapterError('permanent', 'Refused.')));
    const r = await rig({ size: 2, handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await r.engine.idle();
    expect((await r.store.require(jobId)).counts.failed).toBe(2);
    await expect(r.engine.retryFailed(jobId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(write.calls).toHaveLength(2);
  });
});

describe('an attempt that was given up on', () => {
  it('cannot act, even if it asks at the very last moment', async () => {
    const { timeoutMs, expire } = manualTimeout();
    let acted = 0;
    let listening = false;
    const asked: Promise<void>[] = [];
    const handler: JobHandler = {
      ...fakeWrite().handler,
      run: ({ signal, beginWrite }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            asked.push(
              beginWrite().then(() => {
                acted += 1;
              }, reject),
            );
          });
          listening = true;
        }),
    };
    const r = await rig({ size: 1, handler, deps: { ...allowed, timeoutMs } });
    const { jobId } = await r.start();
    await until(() => listening);
    await expire();
    await r.engine.idle();
    expect(asked).toHaveLength(1);
    await Promise.all(asked);
    expect(acted).toBe(0);
    expect((await r.store.require(jobId)).counts.done).toBe(0);
  });
});

describe('reconciling uncertain writes', () => {
  async function withOneUncertain() {
    const write = fakeWrite((id) =>
      id.endsWith('0') ? Promise.reject(new Error('lost')) : Promise.resolve(null),
    );
    const r = await rig({ size: 3, handler: write.handler, deps: allowed });
    const { jobId } = await r.start();
    await r.engine.idle();
    return { r, jobId, write };
  }

  it.each([
    ['applied', { done: 1, failed: 0, uncertain: 0 }],
    ['not-applied', { done: 0, failed: 1, uncertain: 0 }],
    ['unknown', { done: 0, failed: 0, uncertain: 1 }],
  ] as const)('%s is recorded by looking, not by writing again', async (answer, counts) => {
    const { r, jobId, write } = await withOneUncertain();
    write.setAnswer(answer);
    expect((await r.engine.reconcile(jobId)).counts).toMatchObject(counts);
    expect(write.calls).toHaveLength(1);
  });

  it('stays uncertain when the check itself fails', async () => {
    const { r, jobId, write } = await withOneUncertain();
    write.handler.reconcile = () => Promise.reject(new Error('offline'));
    expect((await r.engine.reconcile(jobId)).counts.uncertain).toBe(1);
  });

  it('refuses to check the wrong channel', async () => {
    const { r, jobId, write } = await withOneUncertain();
    write.setAnswer('applied');
    vi.spyOn(r.adapter, 'getChannel').mockResolvedValue({
      ...(await r.adapter.getChannel()),
      channelId: 'mock:channel-0002',
    });
    await expect(r.engine.reconcile(jobId)).rejects.toMatchObject({ code: 'CHANNEL_UNCONFIRMED' });
    expect((await r.store.require(jobId)).counts.uncertain).toBe(1);
  });

  it('allows the job to continue once nothing is uncertain', async () => {
    const { r, jobId, write } = await withOneUncertain();
    write.setAnswer('applied');
    await r.engine.reconcile(jobId);
    await r.engine.resume(jobId);
    await r.engine.idle();
    expect(await r.store.require(jobId)).toMatchObject({ state: 'completed', counts: { done: 3 } });
    expect(new Set(write.calls).size).toBe(write.calls.length);
  });
});
