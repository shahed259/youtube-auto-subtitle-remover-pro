import { create } from 'zustand';
import { AppError } from '@/core/domain/errors';
import type { StudioContext } from '@/core/domain/studio-context';
import { sendCommand } from '@/core/messaging/client';
import type { Command, CommandResult } from '@/core/messaging/protocol';
import type { StudioConnection } from '@/core/studio/connection';
import { storeStopDirectly } from '@/sidepanel/data';

export type View =
  'overview' | 'videos' | 'review' | 'jobs' | 'reports' | 'settings' | 'diagnostics';

export interface Notice {
  tone: 'ok' | 'error';
  text: string;
}

export type StudioState =
  | { kind: 'checking' }
  | { kind: 'connected'; context: StudioContext }
  | { kind: 'unavailable'; reason: string };

/** How long the background gets to confirm a stop before the panel stores it by itself. */
const STOP_TIMEOUT_MS = 1_500;

interface AppState {
  view: View;
  status: CommandResult<'system.status'> | null;
  studio: StudioState;
  /** Null until checked, or when the background did not answer. */
  connection: StudioConnection | null;
  notice: Notice | null;
  pending: Command['type'] | null;
  setView: (view: View) => void;
  dismissNotice: () => void;
  notify: (notice: Notice) => void;
  refreshStatus: () => Promise<void>;
  refreshStudio: () => Promise<void>;
  /** Must work even if the background does not. */
  engageStop: () => Promise<void>;
  /** Runs a user-initiated command, reports the outcome, and returns whether it succeeded. */
  run: (command: Command, success: string) => Promise<boolean>;
}

function describe(error: unknown): string {
  if (error instanceof AppError) return error.message;
  // Raw Chrome messaging failures mean the worker is gone, typically after an extension update.
  return 'The extension is not responding. Close and reopen this panel.';
}

const NOT_CONNECTED: Record<Exclude<StudioConnection['state'], 'page-detected'>, string> = {
  'no-studio-tab': 'The active tab is not YouTube Studio.',
  'no-answer': 'Reload the YouTube Studio tab to connect.',
  unreadable: 'YouTube Studio returned an unreadable answer.',
};

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export const useAppStore = create<AppState>((set, get) => ({
  view: 'overview',
  status: null,
  studio: { kind: 'checking' },
  connection: null,
  notice: null,
  pending: null,

  setView: (view) => set({ view }),
  dismissNotice: () => set({ notice: null }),
  notify: (notice) => set({ notice }),

  refreshStatus: async () => {
    try {
      set({ status: await sendCommand({ type: 'system.status' }) });
    } catch (error) {
      // Runs in the background, so it must not replace an error the user has not read yet.
      if (get().notice?.tone !== 'error') {
        set({ notice: { tone: 'error', text: describe(error) } });
      }
    }
  },

  refreshStudio: async () => {
    try {
      const connection = await sendCommand({ type: 'studio.connection' });
      set({
        connection,
        studio:
          connection.state === 'page-detected'
            ? { kind: 'connected', context: connection.context }
            : { kind: 'unavailable', reason: NOT_CONNECTED[connection.state] },
      });
    } catch (error) {
      set({ connection: null, studio: { kind: 'unavailable', reason: describe(error) } });
    }
  },

  engageStop: async () => {
    try {
      await withTimeout(sendCommand({ type: 'safety.engageStop' }), STOP_TIMEOUT_MS);
      set({ notice: { tone: 'ok', text: 'Emergency stop engaged.' } });
    } catch {
      // Work re-reads the stop from storage before every batch and every write, so this halts it.
      try {
        await storeStopDirectly();
        const { status } = get();
        set({
          status: status && {
            ...status,
            settings: { ...status.settings, emergencyStop: true },
          },
          notice: {
            tone: 'error',
            text: 'Stop saved, but the background did not answer. Close this panel and check Jobs.',
          },
        });
      } catch {
        set({
          notice: {
            tone: 'error',
            text: 'The stop could not be saved. Turn the extension off at chrome://extensions.',
          },
        });
      }
    }
    await get().refreshStatus();
  },

  run: async (command, success) => {
    set({ pending: command.type, notice: null });
    try {
      await sendCommand(command);
      set({ notice: { tone: 'ok', text: success } });
      return true;
    } catch (error) {
      set({ notice: { tone: 'error', text: describe(error) } });
      return false;
    } finally {
      // A stop can be pressed while another command runs; only clear our own marker.
      if (get().pending === command.type) set({ pending: null });
      await get().refreshStatus();
    }
  },
}));
