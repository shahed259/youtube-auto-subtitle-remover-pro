import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '@/background/router';
import { toAppError } from '@/core/domain/errors';
import { ItemErrorSchema } from '@/core/domain/item-error';
import { JobSchema } from '@/core/queue/models';
import { z } from '@/core/zod';
import { testServices } from './helpers/services';

const named = (name: string, inner?: unknown) => Object.assign(new Error('x'), { name, inner });

describe('turning failures into something a person can act on', () => {
  it.each([
    [named('QuotaExceededError'), 'STORAGE_FULL'],
    [named('AbortError', named('QuotaExceededError')), 'STORAGE_FULL'],
    [named('DexieError', { name: 'QuotaExceededError' }), 'STORAGE_FULL'],
    [named('AbortError'), 'STORAGE'],
    [named('DatabaseClosedError'), 'STORAGE'],
    [named('TypeError'), 'INTERNAL'],
    ['text', 'INTERNAL'],
    [null, 'INTERNAL'],
  ])('%s', (error, code) => {
    expect(toAppError(error).code).toBe(code);
  });

  it('recognises damaged data', () => {
    const { error } = JobSchema.safeParse({});
    expect(toAppError(error).code).toBe('DATA_DAMAGED');
    expect(toAppError(z.string().safeParse(1).error).message).toContain('Diagnostics');
  });

  it('never shows the internal message', () => {
    for (const error of [
      named('QuotaExceededError'),
      named('AbortError'),
      new Error('C:/secret'),
    ]) {
      expect(toAppError(error).message).not.toMatch(/secret|^x$/);
    }
  });

  it('covers the new codes for items too', () => {
    for (const code of ['STORAGE_FULL', 'DATA_DAMAGED']) {
      expect(ItemErrorSchema.safeParse({ code, message: '' }).success).toBe(true);
    }
  });
});

describe('emergency stop when storage is failing', () => {
  it('still cuts running work short, and reports that it could not be saved', async () => {
    const { services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 300 }, true);
    const job = await services.queue.create({
      requestId: crypto.randomUUID(),
      channelId: 'mock:channel-0001',
    });
    const halt = vi.spyOn(services.queue, 'emergencyStop');
    vi.spyOn(services.settings, 'update').mockRejectedValue(named('QuotaExceededError'));
    const response = await dispatch({ type: 'safety.engageStop' }, true);
    expect(response).toMatchObject({ ok: false, error: { code: 'STORAGE_FULL' } });
    expect(halt).toHaveBeenCalledOnce();
    await services.queue.idle();
    expect(await services.jobs.require(job.jobId)).toMatchObject({ state: 'paused' });
  });
});

describe('failures reported by the panel', () => {
  it('reach Activity, redacted and bounded', async () => {
    const { services } = testServices();
    const dispatch = createRouter(services);
    const report = {
      type: 'panel.reportError',
      where: 'jobs',
      name: 'TypeError',
      message: 'failed for someone@example.com with Bearer abc.def',
    };
    expect(await dispatch(report, true)).toMatchObject({ ok: true });
    const [entry] = await services.logs.recent(1);
    expect(entry).toMatchObject({ level: 'error', event: 'panel.error' });
    expect(JSON.stringify(entry)).not.toMatch(/example\.com|abc\.def/);
    expect(await dispatch({ ...report, message: 'x'.repeat(301) }, true)).toMatchObject({
      error: { code: 'INVALID_MESSAGE' },
    });
    expect(await dispatch(report, false)).toMatchObject({ error: { code: 'FORBIDDEN_SENDER' } });
  });
});

describe('Studio connection', () => {
  it('is reported without failing, so polling cannot fill Activity', async () => {
    const { services } = testServices();
    expect(await createRouter(services)({ type: 'studio.connection' }, true)).toEqual({
      ok: true,
      data: { state: 'no-studio-tab' },
    });
    expect(await services.logs.recent(5)).toEqual([]);
  });
});
