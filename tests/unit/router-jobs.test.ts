import { describe, expect, it } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { getReadAdapter } from '@/adapters/registry';
import { createRouter } from '@/background/router';
import type { Command } from '@/core/messaging/protocol';
import { JobSchema } from '@/core/queue/models';
import { until } from './helpers/queue';
import { testServices } from './helpers/services';

const channelId = 'mock:channel-0001';
const create = (): Command => ({
  type: 'jobs.create',
  requestId: crypto.randomUUID(),
  channelId,
  scope: 'all',
});

function setup(overrides: Parameters<typeof testServices>[0] = {}) {
  const { services, db } = testServices(overrides);
  const dispatch = createRouter(services);
  const send = async (command: Command) => {
    const response = await dispatch(command, true);
    if (!response.ok) throw new Error(response.error.code);
    return response.data;
  };
  return { services, db, dispatch, send };
}

describe('job commands end to end', () => {
  it('loads the demo channel, audits it with realistic faults, and completes', async () => {
    const { services, send } = setup({
      getReadAdapter: (source, state) => getReadAdapter(source, state),
    });
    await send({ type: 'demo.load', count: 300 });
    const { jobId } = JobSchema.parse(await send(create()));
    await until(async () => (await services.jobs.require(jobId)).state === 'completed');
    const job = await services.jobs.require(jobId);
    expect(job.counts.done + job.counts.failed).toBe(300);
    const summary = await services.inventory.auditSummary(channelId);
    expect(Object.values(summary.videos).reduce((a, b) => a + b)).toBe(300);
    expect(summary).toMatchObject({ pending: 0, failed: job.counts.failed });
    expect(summary.tracks).toEqual(job.tally);
  }, 20_000);

  it('protects the stored channel while a job is unfinished', async () => {
    const { send, services } = setup();
    await send({ type: 'demo.load', count: 100 });
    const { jobId } = JobSchema.parse(await send(create()));
    await send({ type: 'jobs.pause', jobId });
    await expect(send({ type: 'demo.load', count: 5 })).rejects.toThrow('CHANNEL_LOCKED');
    await expect(send({ type: 'demo.clear' })).rejects.toThrow('CHANNEL_LOCKED');
    await send({ type: 'jobs.cancel', jobId });
    await send({ type: 'demo.clear' });
    expect(await services.jobs.list()).toEqual([]);
  });

  it('emergency stop halts a running job', async () => {
    const { send, services } = setup({
      getReadAdapter: () => new MockStudioAdapter(10_000, { latencyMs: 60_000 }),
    });
    await send({ type: 'demo.load', count: 500 });
    const { jobId } = JobSchema.parse(await send(create()));
    await until(async () => (await services.jobs.require(jobId)).counts['in-flight'] > 0);
    await send({ type: 'safety.engageStop' });
    await services.queue.idle();
    expect(await services.jobs.require(jobId)).toMatchObject({
      state: 'paused',
      pauseReason: 'emergency-stop',
      counts: { 'in-flight': 0 },
    });
    await send({ type: 'safety.releaseStop' });
    expect((await services.jobs.require(jobId)).state).toBe('paused');
  });

  it('demo reload discards earlier results and history', async () => {
    const { send, db, services } = setup();
    await send({ type: 'demo.load', count: 50 });
    await send(create());
    await services.queue.idle();
    await send({ type: 'demo.load', count: 10 });
    expect(await db.tracks.count()).toBe(0);
    expect(await db.jobs.count()).toBe(0);
    expect(await db.videos.count()).toBe(10);
  });

  it.each([
    { type: 'jobs.create', requestId: 'x', channelId, scope: 'all' },
    { type: 'jobs.create', requestId: crypto.randomUUID(), channelId, scope: 'everything' },
    {
      type: 'jobs.create',
      ...{ requestId: crypto.randomUUID(), channelId, scope: 'all' },
      effect: 'write',
    },
    {
      type: 'jobs.create',
      ...{ requestId: crypto.randomUUID(), channelId, scope: 'all' },
      kind: 'removal',
    },
    { type: 'jobs.resume', jobId: '../x' },
  ])('rejects malformed or over-reaching job commands: %j', async (message) => {
    const response = await setup().dispatch(message, true);
    expect(response).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it('refuses job commands from web pages', async () => {
    const response = await setup().dispatch(create(), false);
    expect(response).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
  });
});
