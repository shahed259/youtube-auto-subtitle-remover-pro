import { describe, expect, it } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { createRouter } from '@/background/router';
import { isExtensionPage } from '@/background/sender';
import { CommandSchema, ResultSchemas } from '@/core/messaging/protocol';
import { testServices } from './helpers/services';

describe('router', () => {
  it('refuses untrusted senders without acting', async () => {
    const { services } = testServices();
    const response = await createRouter(services)({ type: 'safety.engageStop' }, false);
    expect(response).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect((await services.settings.get()).emergencyStop).toBe(false);
  });

  it.each([
    null,
    'x',
    {},
    { type: 'captions.delete', videoId: 'x' },
    { type: 'demo.load', count: 0 },
    { type: 'demo.load', count: 1e9 },
    { type: 'demo.clear', extra: 1 },
    { type: 'settings.update', patch: { mode: 'live' } },
    { type: 'settings.update', patch: { logLevel: 'info', emergencyStop: false } },
    { type: '__proto__' },
  ])('rejects invalid message %j', async (message) => {
    const { services } = testServices();
    const response = await createRouter(services)(message, true);
    expect(response).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it('offers only the approved commands', () => {
    const types = CommandSchema.options.map((o) => o.shape.type.value);
    expect(types).toEqual([
      'system.status',
      'settings.update',
      'safety.engageStop',
      'safety.releaseStop',
      'demo.load',
      'demo.clear',
      'logs.clear',
      'studio.context',
      'studio.connection',
      'data.erase',
      'panel.reportError',
      'jobs.create',
      'simulation.create',
      'jobs.pause',
      'jobs.resume',
      'jobs.cancel',
      'jobs.retryFailed',
      'jobs.reconcile',
      'jobs.acknowledge',
      'jobs.forget',
      'worklist.add',
      'worklist.addOpenVideo',
      'worklist.restore',
      'worklist.review',
      'worklist.undo',
      'worklist.remove',
      'worklist.clear',
      'worklist.useOpenPage',
      'worklist.bindChannel',
      'worklist.setBackup',
      'worklist.startSession',
      'worklist.pauseSession',
      'worklist.resumeSession',
      'worklist.cancelSession',
      'worklist.recordRemoval',
      'worklist.resolve',
      'worklist.recheck',
      'worklist.setAside',
    ]);
  });

  it('reports status with removal locked', async () => {
    const response = await createRouter(testServices().services)({ type: 'system.status' }, true);
    if (!response.ok) throw new Error('expected ok');
    const status = ResultSchemas['system.status'].parse(response.data);
    expect(status).toMatchObject({ version: '9.9.9', safety: { removalAllowed: false } });
  });

  it('loads, replaces and clears demo data', async () => {
    const { services } = testServices();
    const dispatch = createRouter(services);
    expect(await dispatch({ type: 'demo.load', count: 2_500 }, true)).toEqual({
      ok: true,
      data: { count: 2_500 },
    });
    await dispatch({ type: 'demo.load', count: 10 }, true);
    expect(await services.inventory.videos('mock:channel-0001')).toHaveLength(10);
    await dispatch({ type: 'demo.clear' }, true);
    expect(await services.inventory.videos('mock:channel-0001')).toEqual([]);
  });

  it('halts an import in progress when the stop is engaged, keeping the previous data', async () => {
    const { services } = testServices({
      createDemoAdapter: (size) => {
        const adapter = new MockStudioAdapter(size);
        if (size < 100) return adapter;
        const list = adapter.listVideos.bind(adapter);
        let calls = 0;
        adapter.listVideos = async (cursor, pageSize) => {
          calls += 1;
          if (calls === 2) await services.settings.update({ emergencyStop: true });
          return list(cursor, pageSize);
        };
        return adapter;
      },
    });
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 7 }, true);
    const response = await dispatch({ type: 'demo.load', count: 2_000 }, true);
    expect(response).toMatchObject({ ok: false, error: { code: 'EMERGENCY_STOP' } });
    expect(await services.inventory.videos('mock:channel-0001')).toHaveLength(7);
  });

  it('does not swap the data if the stop is engaged at the last moment', async () => {
    const { services } = testServices({
      createDemoAdapter: (size) => {
        const adapter = new MockStudioAdapter(size);
        const list = adapter.listVideos.bind(adapter);
        adapter.listVideos = async (cursor, pageSize) => {
          const page = await list(cursor, pageSize);
          if (size > 100 && page.nextCursor === null) {
            await services.settings.update({ emergencyStop: true });
          }
          return page;
        };
        return adapter;
      },
    });
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 7 }, true);
    expect(await dispatch({ type: 'demo.load', count: 500 }, true)).toMatchObject({
      error: { code: 'EMERGENCY_STOP' },
    });
    expect(await services.inventory.videos('mock:channel-0001')).toHaveLength(7);
  });

  it('loads nothing but demo data', async () => {
    const { services } = testServices({
      createDemoAdapter: (size) =>
        Object.assign(new MockStudioAdapter(size), { source: 'live' as never }),
    });
    const response = await createRouter(services)({ type: 'demo.load', count: 5 }, true);
    expect(response).toMatchObject({ error: { code: 'FEATURE_DISABLED' } });
    expect(await services.inventory.channels()).toEqual([]);
  });

  it('keeps the stop latched until released', async () => {
    const { services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'safety.engageStop' }, true);
    const load = { type: 'demo.load', count: 5 };
    expect(await dispatch(load, true)).toMatchObject({ error: { code: 'EMERGENCY_STOP' } });
    await dispatch({ type: 'settings.update', patch: { logLevel: 'debug' } }, true);
    expect(await dispatch(load, true)).toMatchObject({ error: { code: 'EMERGENCY_STOP' } });
    await dispatch({ type: 'safety.releaseStop' }, true);
    expect(await dispatch(load, true)).toMatchObject({ ok: true });
  });

  it('refuses overlapping demo operations', async () => {
    const dispatch = createRouter(testServices().services);
    const [first, second] = await Promise.all([
      dispatch({ type: 'demo.load', count: 500 }, true),
      dispatch({ type: 'demo.clear' }, true),
    ]);
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, error: { code: 'BUSY' } });
  });

  it('does not fill the activity log with Studio polling', async () => {
    const { services } = testServices();
    const dispatch = createRouter(services);
    expect(await dispatch({ type: 'studio.context' }, true)).toMatchObject({
      error: { code: 'STUDIO_UNAVAILABLE' },
    });
    expect(await services.logs.recent(10)).toEqual([]);
  });

  it('hides internal error details from the caller', async () => {
    const { services } = testServices({
      readStudioContext: () => Promise.reject(new Error('secret path C:/x')),
    });
    const response = await createRouter(services)({ type: 'studio.context' }, true);
    expect(response).toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: 'Unexpected internal error.' },
    });
  });
});

describe('isExtensionPage', () => {
  const origin = 'chrome-extension://abc/';
  const check = (sender: Partial<chrome.runtime.MessageSender>) =>
    isExtensionPage(sender, 'abc', origin);

  it('accepts own pages only', () => {
    expect(check({ id: 'abc', url: `${origin}sidepanel.html` })).toBe(true);
    expect(check({ id: 'abc', url: 'https://studio.youtube.com/' })).toBe(false);
    expect(check({ id: 'other', url: `${origin}sidepanel.html` })).toBe(false);
    expect(check({ id: 'abc' })).toBe(false);
  });
});
