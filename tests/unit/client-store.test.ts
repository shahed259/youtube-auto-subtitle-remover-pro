import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendCommand } from '@/core/messaging/client';
import { AppDatabase } from '@/data/db';
import { SettingsRepository } from '@/data/repositories';
import type { StudioConnection } from '@/core/studio/connection';
import { useAppStore } from '@/sidepanel/store/app-store';
import { NO_STUDIO } from './helpers/services';

const sendMessage = vi.fn();
const settings = {
  mode: 'audit',
  emergencyStop: true,
  logLevel: 'info',
  videoSection: null,
  worklistChannel: null,
};
const released = {
  version: '1',
  settings: { ...settings, emergencyStop: false },
  safety: { removalAllowed: false, gates: [] },
};
const status = {
  ok: true,
  data: { version: '1', settings, safety: { removalAllowed: false, gates: [] } },
};

beforeEach(() => {
  sendMessage.mockReset();
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe('sendCommand', () => {
  it('returns validated data', async () => {
    sendMessage.mockResolvedValue({ ok: true, data: settings });
    expect(await sendCommand({ type: 'safety.engageStop' })).toEqual(settings);
  });

  it.each([undefined, { ok: true, data: { count: -1 } }, { ok: 'yes' }])(
    'rejects malformed response %j',
    async (response) => {
      sendMessage.mockResolvedValue(response);
      await expect(sendCommand({ type: 'demo.clear' })).rejects.toMatchObject({ code: 'INTERNAL' });
    },
  );

  it('rethrows typed errors', async () => {
    sendMessage.mockResolvedValue({ ok: false, error: { code: 'BUSY', message: 'Busy.' } });
    await expect(sendCommand({ type: 'demo.clear' })).rejects.toMatchObject({ code: 'BUSY' });
  });
});

describe('app store', () => {
  it('reports success only after the worker confirms, then refreshes status', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, data: settings }).mockResolvedValueOnce(status);
    const done = useAppStore.getState().run({ type: 'safety.engageStop' }, 'Stopped.');
    expect(useAppStore.getState()).toMatchObject({ notice: null, pending: 'safety.engageStop' });
    await done;
    expect(useAppStore.getState()).toMatchObject({
      pending: null,
      notice: { tone: 'ok', text: 'Stopped.' },
      status: { settings: { emergencyStop: true } },
    });
  });

  it('shows the failure reason and never a success message', async () => {
    sendMessage
      .mockResolvedValueOnce({ ok: false, error: { code: 'BUSY', message: 'Busy.' } })
      .mockResolvedValueOnce(status);
    await useAppStore.getState().run({ type: 'demo.clear' }, 'Cleared.');
    expect(useAppStore.getState().notice).toEqual({ tone: 'error', text: 'Busy.' });
  });

  describe('emergency stop', () => {
    const stored = async () =>
      (await new SettingsRepository(new AppDatabase()).get()).emergencyStop;
    const engage = () => useAppStore.getState().engageStop();
    const notice = () => useAppStore.getState().notice;

    beforeEach(async () => {
      await new SettingsRepository(new AppDatabase()).update({ emergencyStop: false });
    });

    it('goes through the worker when it answers', async () => {
      sendMessage.mockResolvedValueOnce({ ok: true, data: settings }).mockResolvedValueOnce(status);
      await engage();
      expect(notice()).toEqual({ tone: 'ok', text: 'Emergency stop engaged.' });
      expect(await stored()).toBe(false);
    });

    it.each<[string, () => Promise<unknown>]>([
      ['is gone', () => Promise.reject(new Error('Could not establish connection.'))],
      ['hangs', () => new Promise(() => undefined)],
      ['fails', () => Promise.resolve({ ok: false, error: { code: 'STORAGE', message: 'x' } })],
    ])('is stored by the panel itself when the worker %s', async (_name, answer) => {
      sendMessage.mockResolvedValueOnce({ ...status, data: released });
      await useAppStore.getState().refreshStatus();
      sendMessage.mockImplementationOnce(answer).mockRejectedValue(new Error('gone'));
      await engage();
      expect(await stored()).toBe(true);
      expect(notice()?.text).toContain('Stop saved');
      expect(useAppStore.getState().status?.settings.emergencyStop).toBe(true);
    });

    it('says what to do when nothing works, and never claims success', async () => {
      sendMessage.mockRejectedValue(new Error('gone'));
      vi.spyOn(SettingsRepository.prototype, 'update').mockRejectedValue(new Error('disk'));
      await engage();
      expect(notice()).toMatchObject({ tone: 'error' });
      expect(notice()?.text).toContain('chrome://extensions');
    });
  });

  it('explains a missing service worker', async () => {
    sendMessage.mockRejectedValue(new Error('Could not establish connection.'));
    await useAppStore.getState().refreshStudio();
    expect(useAppStore.getState()).toMatchObject({
      connection: null,
      connectionProblem: 'no-background',
    });
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('shows the newest check of the Studio tab, whichever answers last', async () => {
    const replies: ((tab: StudioConnection['tab']) => void)[] = [];
    sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          replies.push((tab) => resolve({ ok: true, data: { ...NO_STUDIO, tab } }));
        }),
    );
    const older = useAppStore.getState().refreshStudio();
    const newer = useAppStore.getState().refreshStudio();
    replies[1]?.('in-background');
    await newer;
    replies[0]?.('none');
    await older;
    expect(useAppStore.getState().connection?.tab).toBe('in-background');
  });

  it('tries again once when the background was asleep', async () => {
    sendMessage
      .mockRejectedValueOnce(new Error('Could not establish connection.'))
      .mockResolvedValue({ ok: true, data: NO_STUDIO });
    await useAppStore.getState().refreshStudio();
    expect(useAppStore.getState()).toMatchObject({
      connection: NO_STUDIO,
      connectionProblem: null,
    });
  });

  it.each([
    ['an older answer', { state: 'no-answer' }],
    ['an older answer that looks fine', { state: 'page-detected', context: {} }],
    ['another protocol', { ...NO_STUDIO, protocol: 1 }],
    ['another build', { ...NO_STUDIO, build: 'older' }],
    ['a newer shape', { ...NO_STUDIO, extra: true }],
  ])('reports no check at all when the background gives %s', async (_name, data) => {
    sendMessage.mockResolvedValue({ ok: true, data });
    await useAppStore.getState().refreshStudio();
    expect(useAppStore.getState()).toMatchObject({
      connection: null,
      connectionProblem: 'outdated-background',
    });
  });

  it('clears an old result when a later check cannot be made', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, data: NO_STUDIO });
    await useAppStore.getState().refreshStudio();
    sendMessage.mockResolvedValue({ ok: true, data: { ...NO_STUDIO, build: 'older' } });
    await useAppStore.getState().refreshStudio();
    expect(useAppStore.getState().connection).toBeNull();
  });
});
