import { create } from 'zustand';
import { AppError } from '@/core/domain/errors';
import { sendCommand } from '@/core/messaging/client';
import type { Command, CommandResult } from '@/core/messaging/protocol';
import type { CheckProblem, StudioConnection } from '@/core/studio/connection';
import { storeStopDirectly } from '@/sidepanel/data';

export type View =
  'overview' | 'worklist' | 'videos' | 'review' | 'jobs' | 'reports' | 'settings' | 'diagnostics';

export interface Notice {
  tone: 'ok' | 'error';
  text: string;
}

/** How long the background gets to confirm a stop before the panel stores it by itself. */
const STOP_TIMEOUT_MS = 1_500;

interface AppState {
  view: View;
  status: CommandResult<'system.status'> | null;
  /** Null until checked, and whenever the last check could not be made. */
  connection: StudioConnection | null;
  connectionProblem: CheckProblem | null;
  notice: Notice | null;
  pending: Command['type'] | null;
  setView: (view: View) => void;
  dismissNotice: () => void;
  notify: (notice: Notice) => void;
  refreshStatus: () => Promise<void>;
  refreshStudio: () => Promise<void>;
  /** Must work even if the background does not. */
  engageStop: () => Promise<void>;
  /**
   * Runs a user-initiated command, reports the outcome, and returns whether it succeeded. The success
   * message may be worked out from the result.
   */
  run: <C extends Command>(
    command: C,
    success: string | ((result: CommandResult<C['type']>) => string),
  ) => Promise<boolean>;
}

function describe(error: unknown): string {
  if (error instanceof AppError) return error.message;
  // Raw Chrome messaging failures mean the worker is gone, typically after an extension update.
  return 'The extension is not responding. Close and reopen this panel.';
}

/** Checks can overlap when tabs change quickly; only the newest may be shown. */
let studioCheck = 0;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Asks again once if the background was asleep or restarting. Only a question, so this is safe. */
async function checkStudio(): Promise<Pick<AppState, 'connection' | 'connectionProblem'>> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const connection = await sendCommand({ type: 'studio.connection' });
      // A background of another build may not have made the checks this panel would report.
      return connection.build === __BUILD_ID__
        ? { connection, connectionProblem: null }
        : { connection: null, connectionProblem: 'outdated-background' };
    } catch (error) {
      // It answered, but not in a way this build understands.
      const understood = !(error instanceof AppError) || error.code !== 'INTERNAL';
      if (!understood) return { connection: null, connectionProblem: 'outdated-background' };
      if (attempt === 2) return { connection: null, connectionProblem: 'no-background' };
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  view: 'overview',
  status: null,
  connection: null,
  connectionProblem: null,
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
    studioCheck += 1;
    const mine = studioCheck;
    const result = await checkStudio();
    if (mine === studioCheck) set(result);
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
      const result = await sendCommand(command);
      set({
        notice: { tone: 'ok', text: typeof success === 'string' ? success : success(result) },
      });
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
