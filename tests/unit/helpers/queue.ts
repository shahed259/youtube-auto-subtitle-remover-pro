import { vi } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { createAuditHandler } from '@/background/queue/audit-handler';
import { QueueEngine, type EngineDeps, type JobHandler } from '@/background/queue/engine';
import { classifyTrack } from '@/core/classification/classify';
import type { CaptionObservation } from '@/core/classification/evidence';
import { Logger } from '@/core/logging/logger';
import type { Job } from '@/core/queue/models';
import { buildPlan } from '@/core/removal/plan';
import type { AppDatabase } from '@/data/db';
import { JobStore } from '@/data/job-store';
import { InventoryRepository, LogRepository, SettingsRepository } from '@/data/repositories';
import { testDb } from './services';

type Inspect = (videoId: string, signal?: AbortSignal) => Promise<CaptionObservation[]>;

/** A mock channel whose inspections can be intercepted and are counted per video. */
export class ProbeAdapter extends MockStudioAdapter {
  readonly calls = new Map<string, number>();
  hook: (videoId: string, next: Inspect, signal?: AbortSignal) => ReturnType<Inspect> = (
    id,
    next,
    signal,
  ) => next(id, signal);

  override async inspectCaptions(videoId: string, signal?: AbortSignal) {
    this.calls.set(videoId, (this.calls.get(videoId) ?? 0) + 1);
    return this.hook(videoId, (id, s) => super.inspectCaptions(id, s), signal);
  }

  get totalCalls(): number {
    return [...this.calls.values()].reduce((a, b) => a + b, 0);
  }
}

export interface RigOptions {
  size?: number;
  db?: AppDatabase;
  adapter?: ProbeAdapter;
  handler?: JobHandler;
  deps?: Partial<EngineDeps>;
}

const NO_WRITES: JobHandler = {
  effect: 'write',
  batchSize: 1,
  concurrency: 1,
  run: () => Promise.reject(new Error('This rig does not write.')),
  reconcile: () => Promise.resolve('unknown'),
};

/** Pretends every video was audited and has exactly one confirmed automatic track. */
async function seedConfirmedTracks(db: AppDatabase): Promise<void> {
  const at = new Date().toISOString();
  await db.videos.toCollection().modify({
    captionAudit: 'asr-only',
    auditedAt: at,
    trackCounts: { asr: 1, manual: 0, unknown: 0 },
  });
  for (const { videoId, channelId } of await db.videos.toArray()) {
    const trackRef = `${videoId}/track-1`;
    const evidence: CaptionObservation = {
      trackRef,
      videoId,
      source: 'mock',
      observedAt: at,
      languageTag: 'en',
      label: 'English',
      trackKind: 'ASR',
      isAutoSynced: false,
      status: 'serving',
      studioMarker: null,
    };
    await db.tracks.add({
      ...classifyTrack(evidence),
      videoId,
      trackRef,
      channelId,
      source: 'mock',
      evidence,
      jobId: crypto.randomUUID(),
      classifiedAt: at,
      simulatedRemovalAt: null,
    });
  }
}

/** A queue over a private database. Pass `db` of another rig to simulate a worker restart. */
export async function rig(options: RigOptions = {}) {
  const size = options.size ?? 20;
  const db = options.db ?? testDb();
  const adapter = options.adapter ?? new ProbeAdapter(10_000);
  const inventory = new InventoryRepository(db);
  const writes = options.handler?.effect === 'write';
  if (!options.db) {
    await inventory.putChannel(await adapter.getChannel());
    await inventory.putVideos((await adapter.listVideos(null, size)).videos);
    if (writes) await seedConfirmedTracks(db);
  }
  // Virtual clock: waiting for a retry moves time forward instead of taking any.
  const clock = { now: Date.now() };
  const store = new JobStore(db, () => clock.now);
  const settings = new SettingsRepository(db);
  const logs = new LogRepository(db);
  const engine = new QueueEngine({
    store,
    handlers: {
      audit:
        options.handler?.effect === 'read'
          ? options.handler
          : { ...createAuditHandler(), batchSize: 5, concurrency: 2 },
      'removal-simulation': options.handler?.effect === 'write' ? options.handler : NO_WRITES,
    },
    logger: new Logger(logs, () => Promise.resolve('debug')),
    getAdapter: () => adapter,
    writesAllowed: () => Promise.resolve(false),
    keepAwake: () => () => undefined,
    now: () => clock.now,
    random: () => 0,
    sleep: (ms) => {
      clock.now += ms;
      return Promise.resolve();
    },
    ...options.deps,
  });
  /** Starts an audit, or an approved simulation when the rig has a write handler. */
  const start = async (scope: Job['scope'] = 'all', requestId = crypto.randomUUID()) => {
    const channelId = 'mock:channel-0001';
    if (!writes) return engine.create({ requestId, channelId, scope });
    const { videos, tracks } = await inventory.planInputs(channelId);
    const plan = buildPlan(videos, tracks, null).approval;
    return engine.create({ requestId, channelId, kind: 'removal-simulation', plan });
  };
  /** Emergency stop exactly as the router does it: store first, then halt. */
  const emergencyStop = async () => {
    await settings.update({ emergencyStop: true });
    await engine.emergencyStop();
  };
  return { db, adapter, inventory, store, settings, logs, engine, clock, start, emergencyStop };
}

/** A promise the test resolves by hand. */
export function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

/** An attempt time limit that runs out when the test says so, not when the computer is slow. */
export function manualTimeout() {
  const timeoutMs = 86_400_123; // Recognizable, and never reached by itself.
  const real = globalThis.setTimeout;
  const due: (() => void)[] = [];
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
    if (ms !== timeoutMs) return real(run, ms);
    due.push(run);
    return undefined;
  }) as typeof setTimeout);
  /** Runs out now, and returns once everything that follows from it at once has happened. */
  const expire = async () => {
    if (due.length === 0) throw new Error('No attempt is being timed.');
    for (const run of due.splice(0)) run();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { timeoutMs, expire };
}

export async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 2_000; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error('Condition was never met');
}
