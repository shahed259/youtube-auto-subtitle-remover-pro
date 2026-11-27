import { AppDatabase } from '@/data/db';
import { JobStore } from '@/data/job-store';
import { MaintenanceRepository } from '@/data/maintenance';
import { ReportRepository } from '@/data/report-repository';
import { InventoryRepository, LogRepository, SettingsRepository } from '@/data/repositories';
import { WorklistRepository } from '@/data/worklist-repository';

/** The panel reads storage directly for live updates. All writes go through the service worker. */
const db = new AppDatabase();

/**
 * The one exception to "writes go through the service worker": a stop must be possible when the
 * worker is not. It can only engage the stop; releasing always goes through the worker.
 */
export async function storeStopDirectly(): Promise<void> {
  await new SettingsRepository(db).update({ emergencyStop: true });
}

export const reads: {
  settings: Pick<SettingsRepository, 'get'>;
  inventory: Pick<
    InventoryRepository,
    | 'channels'
    | 'videos'
    | 'tracks'
    | 'auditSummary'
    | 'failedVideos'
    | 'unknownTracks'
    | 'planInputs'
  >;
  logs: Pick<LogRepository, 'recent'>;
  jobs: Pick<JobStore, 'list' | 'items'>;
  reports: Pick<ReportRepository, 'snapshot'>;
  maintenance: Pick<MaintenanceRepository, 'check'>;
  worklist: Pick<WorklistRepository, 'list' | 'sessions'>;
} = {
  settings: new SettingsRepository(db),
  inventory: new InventoryRepository(db),
  logs: new LogRepository(db),
  jobs: new JobStore(db),
  reports: new ReportRepository(db),
  maintenance: new MaintenanceRepository(db),
  worklist: new WorklistRepository(db),
};
