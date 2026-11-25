import { AppError, toAppError, type ErrorCode } from '@/core/domain/errors';
import type { LogLevel } from '@/core/domain/models';
import {
  CommandSchema,
  type Command,
  type CommandResult,
  type CommandType,
  type Response,
} from '@/core/messaging/protocol';
import { assertNotStopped, currentSafety, loadDemo, type Services } from './services';

type Handlers = {
  [T in CommandType]: (command: Extract<Command, { type: T }>) => Promise<CommandResult<T>>;
};

/** Expected outcomes are not faults; polling results must not crowd out real activity. */
function failureLevel(code: ErrorCode): LogLevel {
  if (code === 'STUDIO_UNAVAILABLE') return 'debug';
  return code === 'INTERNAL' || code === 'STORAGE' ? 'error' : 'info';
}

function createHandlers(services: Services): Handlers {
  const { settings, inventory, logs, logger, jobs, queue, worklist } = services;
  let busy = false;

  /** These replace or depend on the stored channel, so only one may run at a time. */
  async function exclusive<T>(run: () => Promise<T>): Promise<T> {
    if (busy) throw new AppError('BUSY', 'Another operation is still running.');
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  }

  async function assertNoUnfinishedJob(): Promise<void> {
    await queue.ready();
    if (await jobs.hasLocks()) {
      throw new AppError('CHANNEL_LOCKED', 'Finish or cancel the current job first.');
    }
  }

  /** The video page in front, from Chrome's address alone. Anything else is a refusal. */
  async function openVideo(): Promise<{ videoId: string; section: string | null }> {
    const { address } = await services.readStudioConnection();
    if (!address?.videoId) {
      throw new AppError('STUDIO_UNAVAILABLE', 'Open the video in YouTube Studio first.');
    }
    return { videoId: address.videoId, section: address.section };
  }

  return {
    'system.status': async () => {
      const current = await settings.get();
      return {
        version: services.version,
        settings: current,
        safety: await currentSafety(settings),
      };
    },
    'settings.update': async ({ patch }) => {
      const next = await settings.update(patch);
      await logger.log('info', 'settings.updated', { ...patch });
      return next;
    },
    'safety.engageStop': async () => {
      try {
        return await settings.update({ emergencyStop: true });
      } finally {
        // Even if the stop could not be saved, work that is running must be cut short.
        await queue.emergencyStop();
        await logger.log('warn', 'safety.stop-engaged');
      }
    },
    'safety.releaseStop': async () => {
      const next = await settings.update({ emergencyStop: false });
      await logger.log('warn', 'safety.stop-released');
      return next;
    },
    'demo.load': ({ count }) =>
      exclusive(async () => {
        await assertNotStopped(settings);
        await assertNoUnfinishedJob();
        const imported = await loadDemo(services, services.createDemoAdapter(count));
        await logger.log('info', 'demo.loaded', { videos: imported });
        return { count: imported };
      }),
    'demo.clear': () =>
      exclusive(async () => {
        await assertNoUnfinishedJob();
        const removed = await inventory.clearSource('mock');
        await logger.log('info', 'demo.cleared', { videos: removed });
        return { count: removed };
      }),
    'jobs.create': ({ requestId, channelId, scope }) =>
      exclusive(() => queue.create({ requestId, channelId, scope })),
    'simulation.create': ({ requestId, channelId, plan }) =>
      exclusive(() => queue.create({ requestId, channelId, plan, kind: 'removal-simulation' })),
    'jobs.pause': ({ jobId }) => queue.pause(jobId),
    'jobs.resume': ({ jobId }) => exclusive(() => queue.resume(jobId)),
    'jobs.cancel': ({ jobId }) => queue.cancel(jobId),
    'jobs.retryFailed': ({ jobId }) => exclusive(() => queue.retryFailed(jobId)),
    'jobs.reconcile': ({ jobId }) => exclusive(() => queue.reconcile(jobId)),
    'jobs.acknowledge': ({ jobId }) => exclusive(() => queue.acknowledge(jobId)),
    'jobs.forget': async ({ jobId }) => {
      await queue.forget(jobId);
      return { count: 1 };
    },
    'worklist.add': async ({ videoIds }) => {
      const result = await worklist.add(videoIds, new Date().toISOString());
      await logger.log('info', 'worklist.added', { ...result });
      return result;
    },
    'worklist.addOpenVideo': async () =>
      worklist.add([(await openVideo()).videoId], new Date().toISOString()),
    'worklist.restore': async ({ items }) => {
      const result = await worklist.restore(items);
      await logger.log('info', 'worklist.restored', { ...result });
      return result;
    },
    'worklist.review': async ({ type: _type, videoId, ...found }) => {
      // A note about one video while another is in front would be worse than no note.
      if ((await openVideo()).videoId !== videoId) {
        throw new AppError('INVALID_STATE', 'Another video is open in YouTube Studio.');
      }
      await worklist.review(videoId, { ...found, checkedAt: new Date().toISOString() });
      return { count: 1 };
    },
    'worklist.undo': async ({ videoId }) => {
      await worklist.review(videoId, null);
      return { count: 1 };
    },
    'worklist.remove': async ({ videoId }) => ({ count: await worklist.remove(videoId) }),
    'worklist.clear': async () => {
      const count = await worklist.clear();
      await logger.log('warn', 'worklist.cleared', { videos: count });
      return { count };
    },
    'worklist.useOpenPage': async () => {
      const { section } = await openVideo();
      if (!section) {
        throw new AppError('STUDIO_UNAVAILABLE', 'Open the Subtitles page of the video first.');
      }
      return settings.update({ videoSection: section });
    },
    'data.erase': () =>
      exclusive(async () => {
        // Not `assertNoUnfinishedJob`: this is the way out when a job's record is damaged.
        if (queue.busy) throw new AppError('BUSY', 'Pause or cancel the current job first.');
        const removed = await services.maintenance.eraseAll();
        await logger.log('warn', 'data.erased', { records: removed });
        return { count: removed };
      }),
    'panel.reportError': async ({ where, name, message }) => {
      await logger.log('error', 'panel.error', { where, name, message });
      return { count: 1 };
    },
    'studio.connection': () => services.readStudioConnection(),
    'logs.clear': async () => ({ count: await logs.clear() }),
    'studio.context': () => services.readStudioContext(),
  };
}

export type Dispatch = (raw: unknown, senderTrusted: boolean) => Promise<Response>;

export function createRouter(services: Services): Dispatch {
  const handlers = createHandlers(services);

  return async (raw, senderTrusted) => {
    if (!senderTrusted) {
      await services.logger.log('warn', 'message.rejected', { reason: 'untrusted sender' });
      return { ok: false, error: { code: 'FORBIDDEN_SENDER', message: 'Sender not allowed.' } };
    }
    const parsed = CommandSchema.safeParse(raw);
    if (!parsed.success) {
      await services.logger.log('warn', 'message.rejected', { reason: 'invalid message' });
      return { ok: false, error: { code: 'INVALID_MESSAGE', message: 'Message not understood.' } };
    }
    try {
      const handle = handlers[parsed.data.type] as (command: Command) => Promise<unknown>;
      return { ok: true, data: await handle(parsed.data) };
    } catch (error) {
      const { code, message, cause } = toAppError(error);
      await services.logger.log(failureLevel(code), 'command.failed', {
        command: parsed.data.type,
        code,
        cause: cause ?? null,
      });
      return { ok: false, error: { code, message } };
    }
  };
}
