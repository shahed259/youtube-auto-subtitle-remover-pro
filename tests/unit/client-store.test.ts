import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendCommand } from '@/core/messaging/client';
import { AppDatabase } from '@/data/db';
import { SettingsRepository } from '@/data/repositories';
import { useAppStore } from '@/sidepanel/store/app-store';

const sendMessage = vi.fn();
const settings = { mode: 'audit', emergencyStop: true, logLevel: 'info' };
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
    expect(useAppStore.getState().studio).toEqual({
      kind: 'unavailable',
      reason: 'The extension is not responding. Close and reopen this panel.',
    });
  });
});
