import { AppError, toAppError, type ErrorCode } from '@/core/domain/errors';
import type { LogLevel } from '@/core/domain/models';
import {
  CommandSchema,
  type Command,
  type CommandResult,
  type CommandType,
  type Response,
} from '@/core/messaging/protocol';
import { pilotPassed, planSession } from '@/core/worklist/session';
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

  /** A note about one video while another is in front would be worse than no note. */
  async function assertOpen(videoId: string): Promise<void> {
    if ((await openVideo()).videoId !== videoId) {
      throw new AppError('INVALID_STATE', 'Another video is open in YouTube Studio.');
    }
  }

  /** The channel the list is tied to. Removals are refused without one. */
  async function boundChannel(): Promise<string> {
    const { worklistChannel } = await settings.get();
    if (!worklistChannel) {
      throw new AppError('CHANNEL_UNCONFIRMED', 'Tie the work list to your channel first.');
    }
    return worklistChannel;
  }

  const now = () => new Date().toISOString();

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
        await worklist.pauseActive(now()).catch(() => 0);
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
    'worklist.restore': async ({ items, sessions = [] }) => {
      const result = await worklist.restore(items, sessions);
      await logger.log('info', 'worklist.restored', { ...result });
      return result;
    },
    'worklist.review': async ({ type: _type, videoId, tracks, ...found }) => {
      await assertOpen(videoId);
      await worklist.review(videoId, {
        ...found,
        tracks: tracks.map((track) => ({ ...track, removal: null, recheck: null })),
        checkedAt: now(),
      });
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
    'worklist.bindChannel': async () => {
      const { address } = await services.readStudioConnection();
      if (!address?.channelId) {
        throw new AppError('STUDIO_UNAVAILABLE', 'Open a page of your channel in YouTube Studio.');
      }
      const open = (await worklist.sessions()).some(
        (s) => s.state === 'active' || s.state === 'paused',
      );
      if (open) throw new AppError('INVALID_STATE', 'Finish or cancel the open session first.');
      return settings.update({ worklistChannel: address.channelId });
    },
    'worklist.setBackup': async ({ videoId, n, backup }) => {
      await worklist.setBackup(videoId, n, backup);
      return { count: 1 };
    },
    'worklist.startSession': async ({ kind, filter, expected }) => {
      await assertNotStopped(settings);
      const channelId = await boundChannel();
      // The person shows which channel this is, by having its page in front, every time.
      const { address } = await services.readStudioConnection();
      if (address?.channelId !== channelId) {
        throw new AppError(
          'CHANNEL_UNCONFIRMED',
          'Open a page of the tied channel in Studio first.',
        );
      }
      const [items, sessions] = await Promise.all([worklist.list(), worklist.sessions()]);
      if (kind === 'pilot' && filter.only?.length !== 1) {
        throw new AppError('INVALID_STATE', 'A pilot covers exactly one track.');
      }
      if (kind === 'batch' && (filter.only !== null || !pilotPassed(sessions, items))) {
        throw new AppError('INVALID_STATE', 'Finish a pilot with one checked removal first.');
      }
      const plan = planSession(items, filter);
      if (plan.targets.length === 0) throw new AppError('INVALID_STATE', 'Nothing is in scope.');
      if (JSON.stringify(plan.scope) !== JSON.stringify(expected)) {
        throw new AppError('INVALID_STATE', 'The scope changed since you approved it. Look again.');
      }
      const at = now();
      const session = await worklist.startSession({
        sessionId: crypto.randomUUID(),
        kind,
        channelId,
        state: 'active',
        filter,
        scope: plan.scope,
        targets: plan.targets,
        createdAt: at,
        updatedAt: at,
      });
      await logger.log('warn', 'worklist.session-started', { kind, tracks: plan.scope.tracks });
      return session;
    },
    'worklist.pauseSession': ({ sessionId }) =>
      worklist.setSessionState(sessionId, ['active'], 'paused', now()),
    'worklist.resumeSession': async ({ sessionId }) => {
      await assertNotStopped(settings);
      const session = await worklist.session(sessionId);
      if (session.channelId !== (await boundChannel())) {
        throw new AppError('CHANNEL_UNCONFIRMED', 'The list is tied to another channel now.');
      }
      // A page of another channel in front is a sign of the wrong account or channel.
      const { address } = await services.readStudioConnection();
      if (address?.channelId && address.channelId !== session.channelId) {
        throw new AppError('CHANNEL_UNCONFIRMED', 'A page of another channel is open in Studio.');
      }
      return worklist.setSessionState(sessionId, ['paused'], 'active', now());
    },
    'worklist.cancelSession': ({ sessionId }) =>
      worklist.setSessionState(sessionId, ['active', 'paused'], 'cancelled', now()),
    'worklist.recordRemoval': async ({ type: _type, sessionId, videoId, n, ...seen }) => {
      await assertNotStopped(settings);
      const session = await worklist.session(sessionId);
      if (session.channelId !== (await boundChannel())) {
        throw new AppError('CHANNEL_UNCONFIRMED', 'The list is tied to another channel now.');
      }
      await assertOpen(videoId);
      const next = await worklist.recordRemoval(sessionId, videoId, n, { ...seen, at: now() });
      await logger.log('info', 'worklist.removal-recorded', { outcome: seen.outcome });
      return next;
    },
    'worklist.resolve': async ({ type: _type, videoId, n, ...seen }) => {
      await assertOpen(videoId);
      await worklist.resolve(videoId, n, { ...seen, at: now() });
      return { count: 1 };
    },
    'worklist.recheck': async ({ videoId, n, result }) => {
      await assertOpen(videoId);
      await worklist.recheck(videoId, n, result, now());
      await logger.log('info', 'worklist.later-look', { result });
      return { count: 1 };
    },
    'worklist.setAside': async ({ videoId, n, aside }) => {
      await assertOpen(videoId);
      await worklist.setAside(videoId, n, aside, now());
      return { count: 1 };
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
