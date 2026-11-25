import type { SimState } from '@/adapters/mock/sim-state';
import type { SimulatedRemover } from '@/adapters/simulated-remover';
import type { StudioReadAdapter } from '@/adapters/studio-adapter';
import { AppError } from '@/core/domain/errors';
import type { Source, Video } from '@/core/domain/models';
import type { StudioContext } from '@/core/domain/studio-context';
import { Logger } from '@/core/logging/logger';
import { evaluateSafety, simulationAllowed, type SafetyVerdict } from '@/core/safety/gates';
import type { StudioConnection } from '@/core/studio/connection';
import type { AppDatabase } from '@/data/db';
import { JobStore } from '@/data/job-store';
import { MaintenanceRepository } from '@/data/maintenance';
import { StoredSimState } from '@/data/sim-state';
import { WorklistRepository } from '@/data/worklist-repository';
import { InventoryRepository, LogRepository, SettingsRepository } from '@/data/repositories';
import { createAuditHandler } from './queue/audit-handler';
import { createSimulationHandler } from './queue/simulation-handler';
import { QueueEngine } from './queue/engine';

export const IMPORT_PAGE_SIZE = 200;

export interface ServiceDeps {
  version: string;
  /** Adapter for loading `size` demo videos. */
  createDemoAdapter: (size: number) => StudioReadAdapter;
  /** Adapter for running jobs. Refuses live sources while their feature flags are off. */
  getReadAdapter: (source: Source, simState: SimState) => StudioReadAdapter;
  /** Pretend removal. There is no other kind. */
  getSimulatedRemover: (simState: SimState) => SimulatedRemover;
  readStudioContext: () => Promise<StudioContext>;
  readStudioConnection: () => Promise<StudioConnection>;
  keepAwake: () => () => void;
}

export interface Services extends ServiceDeps {
  settings: SettingsRepository;
  inventory: InventoryRepository;
  logs: LogRepository;
  logger: Logger;
  jobs: JobStore;
  queue: QueueEngine;
  maintenance: MaintenanceRepository;
  worklist: WorklistRepository;
}

/** The current safety verdict. Nothing in this build can establish any of these facts, so they stay false. */
export async function currentSafety(settings: SettingsRepository): Promise<SafetyVerdict> {
  return evaluateSafety({
    emergencyStop: (await settings.get()).emergencyStop,
    channelVerified: false,
    platformAuthorizationVerified: false,
    capabilityVerified: false,
  });
}

export function createServices(db: AppDatabase, deps: ServiceDeps): Services {
  const settings = new SettingsRepository(db);
  const logs = new LogRepository(db);
  const logger = new Logger(logs, async () => (await settings.get()).logLevel);
  const jobs = new JobStore(db);
  const inventory = new InventoryRepository(db);
  const simState = new StoredSimState(db);
  const queue = new QueueEngine({
    store: jobs,
    handlers: {
      audit: createAuditHandler(),
      'removal-simulation': createSimulationHandler({
        remover: deps.getSimulatedRemover(simState),
        getVideo: (channelId, videoId) => inventory.video(channelId, videoId),
        getTracks: (channelId, videoId) => inventory.tracks(channelId, videoId),
      }),
    },
    logger,
    getAdapter: (source) => deps.getReadAdapter(source, simState),
    writesAllowed: async ({ kind, source }) => {
      const { emergencyStop } = await settings.get();
      if (simulationAllowed({ kind, source, emergencyStop })) return true;
      return (await currentSafety(settings)).removalAllowed;
    },
    keepAwake: deps.keepAwake,
  });
  const maintenance = new MaintenanceRepository(db);
  const worklist = new WorklistRepository(db);
  return { ...deps, settings, logs, logger, jobs, queue, inventory, maintenance, worklist };
}

export async function assertNotStopped(settings: SettingsRepository): Promise<void> {
  if ((await settings.get()).emergencyStop) {
    throw new AppError('EMERGENCY_STOP', 'Emergency stop is engaged. Release it to continue.');
  }
}

/**
 * Replaces the demo channel. Everything is prepared first and swapped in one transaction, so an
 * interruption leaves the previous data exactly as it was. Re-checks the stop throughout.
 */
export async function loadDemo(
  { settings, inventory }: Pick<Services, 'settings' | 'inventory'>,
  adapter: StudioReadAdapter,
): Promise<number> {
  if (adapter.source !== 'mock') {
    throw new AppError('FEATURE_DISABLED', 'Only demo data can be loaded.');
  }
  await assertNotStopped(settings);
  const channel = await adapter.getChannel();
  const videos: Video[] = [];
  let cursor: string | null = null;
  do {
    await assertNotStopped(settings);
    const page = await adapter.listVideos(cursor, IMPORT_PAGE_SIZE);
    videos.push(...page.videos);
    cursor = page.nextCursor;
  } while (cursor !== null);
  await inventory.replaceDemo(channel, videos);
  return videos.length;
}
