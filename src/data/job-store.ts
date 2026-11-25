import Dexie from 'dexie';
import { AppError } from '@/core/domain/errors';
import type { ItemError } from '@/core/domain/item-error';
import type { Source, VerdictCounts, Video } from '@/core/domain/models';
import {
  CaptionTrackSchema,
  EMPTY_COUNTS,
  isTerminal,
  ItemStateSchema,
  JobItemSchema,
  JobSchema,
  type CaptionTrack,
  type Checkpoint,
  type ItemCounts,
  type ItemState,
  type Job,
  type JobKind,
  type Operation,
  type OperationEvent,
  type ApprovedPlan,
  type JobItem,
  type JobScope,
  type PauseReason,
} from '@/core/queue/models';
import { buildPlan } from '@/core/removal/plan';
import { BREAKER_LIMIT, MAX_ATTEMPTS } from '@/core/queue/policy';
import type { AppDatabase } from './db';
import { SettingsRepository } from './repositories';

export const MAX_FINISHED_JOBS = 20;

export interface CreateJobInput {
  jobId: string;
  requestId: string;
  kind: JobKind;
  effect: Job['effect'];
  channelId: string;
  scope: JobScope;
  /** Required for a simulation: what the user was shown and approved. */
  plan: ApprovedPlan | null;
}

export interface AuditResult {
  tracks: CaptionTrack[];
  counts: VerdictCounts;
  captionAudit: Video['captionAudit'];
}

export interface Outcome {
  seq: number;
  attemptId: string;
  result:
    | { type: 'done'; audit: AuditResult | null; proof: Record<string, unknown> | null }
    | { type: 'retry'; error: ItemError; at: number }
    | { type: 'failed'; error: ItemError }
    | { type: 'skipped'; error: ItemError }
    | { type: 'uncertain'; error: ItemError }
    | { type: 'released' };
}

export type Claim =
  | { kind: 'items'; items: JobItem[] }
  | { kind: 'wait'; until: number }
  | { kind: 'drained' }
  | { kind: 'halted' };

export interface Recovery {
  /** Jobs that were running and are now paused. */
  interrupted: string[];
  /** Jobs whose record cannot be read. Left untouched. */
  damaged: string[];
  orphanLocks: number;
}

export type ReconcileAnswer = 'applied' | 'not-applied' | 'unknown';

const VERDICT_KEY = { ASR: 'asr', MANUAL: 'manual', UNKNOWN: 'unknown' } as const;

function damaged(): AppError {
  return new AppError('DATA_DAMAGED', 'Saved job data is damaged. See Diagnostics.');
}

function zeroCounts(): VerdictCounts {
  return { asr: 0, manual: 0, unknown: 0 };
}

function sameCounts(a: VerdictCounts, b: VerdictCounts): boolean {
  return a.asr === b.asr && a.manual === b.manual && a.unknown === b.unknown;
}

function addCounts(target: VerdictCounts, delta: VerdictCounts, sign: 1 | -1): void {
  target.asr += sign * delta.asr;
  target.manual += sign * delta.manual;
  target.unknown += sign * delta.unknown;
}

/**
 * Every queue transition, each as one transaction. The queue's guarantees live here:
 *
 * - The emergency stop is read inside the same transaction that hands out work.
 * - A channel lock is taken with the job and released with it.
 * - A result counts once: only for the attempt that is still in flight.
 * - Counts are recomputed from items, so they cannot drift.
 */
export class JobStore {
  readonly #db: AppDatabase;
  readonly #settings: SettingsRepository;
  readonly #now: () => number;

  constructor(db: AppDatabase, now: () => number = () => Date.now()) {
    this.#db = db;
    this.#settings = new SettingsRepository(db);
    this.#now = now;
  }

  // ---- Reads

  async require(jobId: string): Promise<Job> {
    const job = await this.#db.jobs.get(jobId);
    if (!job) throw new AppError('NOT_FOUND', 'That job no longer exists.');
    const parsed = JobSchema.safeParse(job);
    if (!parsed.success) throw damaged();
    return parsed.data;
  }

  async sourceOf(channelId: string): Promise<Source> {
    const channel = await this.#db.channels.get(channelId);
    if (!channel) throw new AppError('NOT_FOUND', 'That channel is not loaded.');
    return channel.source;
  }

  /** Newest first. Leaves out records that cannot be read; `checkIntegrity` reports those. */
  async list(): Promise<Job[]> {
    const jobs = await this.#db.jobs.orderBy('createdAt').reverse().toArray();
    return jobs.filter((job) => JobSchema.safeParse(job).success);
  }

  items(jobId: string, state: ItemState, limit = 100): Promise<JobItem[]> {
    return this.#itemsIn(jobId, state).limit(limit).toArray();
  }

  checkpoints(jobId: string): Promise<Checkpoint[]> {
    return this.#db.checkpoints.where('jobId').equals(jobId).toArray();
  }

  operations(jobId: string): Promise<Operation[]> {
    return this.#db.operations.where('jobId').equals(jobId).toArray();
  }

  /** Whether any unfinished job holds a channel. */
  async hasLocks(): Promise<boolean> {
    return (await this.#db.locks.count()) > 0;
  }

  // ---- Lifecycle

  /** Creates a running job, or returns the one already created for this request. */
  create(input: CreateJobInput): Promise<{ job: Job; created: boolean }> {
    return this.#tx(async () => {
      const existing = await this.#db.jobs.where('requestId').equals(input.requestId).first();
      if (existing) return { job: existing, created: false };
      await this.#assertNotStopped();
      await this.#assertNothingRunning();
      if (await this.#db.locks.get(input.channelId)) {
        throw new AppError('CHANNEL_LOCKED', 'Another unfinished job is using this channel.');
      }
      const channel = await this.#db.channels.get(input.channelId);
      if (!channel) throw new AppError('NOT_FOUND', 'That channel is not loaded.');
      if (channel.source === 'live' && channel.verification !== 'verified') {
        throw new AppError('CHANNEL_UNCONFIRMED', 'This channel has not been verified.');
      }
      const targets = await this.#targetsFor(input, channel.source);

      const at = this.#iso();
      const job = JobSchema.parse({
        ...input,
        channelTitle: channel.title,
        source: channel.source,
        state: 'running',
        pauseReason: null,
        total: targets.length,
        counts: { ...EMPTY_COUNTS, pending: targets.length },
        tally: zeroCounts(),
        batches: 0,
        consecutiveFailures: 0,
        activeMs: 0,
        createdAt: at,
        updatedAt: at,
        finishedAt: null,
      } satisfies Job);
      await this.#db.jobs.add(job);
      await this.#db.locks.add({ channelId: job.channelId, jobId: job.jobId, acquiredAt: at });
      await this.#db.jobItems.bulkAdd(
        targets.map(({ videoId, trackRef }, seq) =>
          JobItemSchema.parse({
            jobId: job.jobId,
            seq,
            videoId,
            targetRef: trackRef,
            state: 'pending',
            attempts: 0,
            attemptId: null,
            nextAttemptAt: null,
            writeStartedAt: null,
            error: null,
            result: null,
            updatedAt: at,
          } satisfies JobItem),
        ),
      );
      await this.#record(job, null, 'job-created', {
        kind: job.kind,
        items: job.total,
        ...(job.plan ? { approved: job.plan } : {}),
      });
      await this.#pruneFinished();
      return { job, created: true };
    });
  }

  /** Hands out the next batch, marking it in flight before any work starts. */
  claim(jobId: string, limit: number, newAttemptId: () => string): Promise<Claim> {
    return this.#tx(async (): Promise<Claim> => {
      const stored = await this.#db.jobs.get(jobId);
      if (stored?.state !== 'running') return { kind: 'halted' };
      const job = await this.require(jobId);
      if ((await this.#settings.get()).emergencyStop) {
        await this.#pauseNow(job, 'emergency-stop');
        return { kind: 'halted' };
      }
      await this.#assertOwnsLock(job);

      const now = this.#now();
      const waiting = await this.#itemsIn(jobId, 'retry-wait').toArray();
      const due = waiting.filter((item) => (item.nextAttemptAt ?? 0) <= now).slice(0, limit);
      const fresh =
        due.length < limit
          ? await this.#itemsIn(jobId, 'pending')
              .limit(limit - due.length)
              .toArray()
          : [];
      const chosen = [...due, ...fresh];
      if (chosen.length === 0) {
        if (waiting.length === 0) return { kind: 'drained' };
        return { kind: 'wait', until: Math.min(...waiting.map((i) => i.nextAttemptAt ?? now)) };
      }
      const items = chosen.map((item): JobItem => ({
        ...item,
        state: 'in-flight',
        attempts: item.attempts + 1,
        attemptId: newAttemptId(),
        nextAttemptAt: null,
        updatedAt: this.#iso(),
      }));
      await this.#db.jobItems.bulkPut(items);
      await this.#save(job, {});
      return { kind: 'items', items };
    });
  }

  /**
   * Records a batch: results, item states, counts and checkpoint together. Results are accepted
   * even if the job was paused meanwhile (they are facts), but only from the live attempt.
   */
  commit(jobId: string, outcomes: readonly Outcome[], activeMs: number): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      const tally = { ...job.tally };
      let streak = job.consecutiveFailures;
      const changed: JobItem[] = [];

      for (const { seq, attemptId, result } of [...outcomes].sort((a, b) => a.seq - b.seq)) {
        const item = await this.#db.jobItems.get([jobId, seq]);
        if (item?.state !== 'in-flight' || item.attemptId !== attemptId) continue;
        const checked = this.#checkOutcome(job, item, result);
        let next = this.#settle(item, checked, job.state === 'cancelled');
        if (checked.type === 'done' && checked.audit) {
          const error = await this.#storeAudit(job, item.videoId, checked.audit);
          if (error) {
            next = this.#settle(item, { type: 'failed', error }, false);
          } else {
            next = { ...next, result: checked.audit.counts };
            addCounts(tally, checked.audit.counts, 1);
          }
        }
        if (next.state === 'done') streak = 0;
        else if (next.state === 'failed' || next.state === 'retry-wait') streak += 1;
        await this.#applyOutcome(job, next, checked);
        changed.push(next);
      }
      await this.#db.jobItems.bulkPut(changed);

      const batches = job.batches + (changed.length > 0 ? 1 : 0);
      const tripped = job.state === 'running' && streak >= BREAKER_LIMIT;
      let saved = await this.#save(job, {
        tally,
        batches,
        consecutiveFailures: streak,
        activeMs: job.activeMs + activeMs,
      });
      if (tripped) saved = await this.#pauseNow(saved, 'too-many-failures');
      if (changed.length > 0) {
        const { updatedAt: at, counts } = saved;
        await this.#db.checkpoints.put({ jobId, batch: batches, at, counts });
      }
      return saved;
    });
  }

  /** Does nothing unless the job is running. */
  pause(jobId: string, pauseReason: PauseReason): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      return job.state === 'running' ? this.#pauseNow(job, pauseReason) : job;
    });
  }

  pauseAllRunning(pauseReason: PauseReason): Promise<string[]> {
    return this.#tx(async () => {
      const running = await this.#db.jobs.where('state').equals('running').toArray();
      const paused: string[] = [];
      for (const job of running) {
        // A damaged record cannot be worked on anyway: claiming from it is refused.
        if (!JobSchema.safeParse(job).success) continue;
        await this.#pauseNow(job, pauseReason);
        paused.push(job.jobId);
      }
      return paused;
    });
  }

  resume(jobId: string): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (job.state !== 'paused') throw new AppError('INVALID_STATE', 'This job is not paused.');
      if (job.counts.uncertain > 0) {
        throw new AppError('INVALID_STATE', 'Check the uncertain items before resuming.');
      }
      await this.#assertNotStopped();
      await this.#assertNothingRunning();
      await this.#assertOwnsLock(job);
      await this.#record(job, null, 'job-resumed');
      return this.#save(job, { state: 'running', pauseReason: null, consecutiveFailures: 0 });
    });
  }

  /** Stops handing out work. Items already in flight are settled by `settleInFlight`. */
  cancel(jobId: string): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (isTerminal(job.state)) throw new AppError('INVALID_STATE', 'This job has ended.');
      for (const state of ['pending', 'retry-wait'] as const) {
        const items = await this.#itemsIn(jobId, state).toArray();
        await this.#db.jobItems.bulkPut(
          items.map((item): JobItem => ({
            ...item,
            state: 'cancelled',
            nextAttemptAt: null,
            updatedAt: this.#iso(),
          })),
        );
      }
      await this.#record(job, null, 'job-cancelled');
      return this.#save(job, { state: 'cancelled', pauseReason: null, finishedAt: this.#iso() });
    });
  }

  /**
   * Deals with items left in flight by work that no longer exists. Items go back
   * in line unless a write had begun, which makes them uncertain. Releases the lock of an ended job.
   */
  settleInFlight(jobId: string): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      const orphans = await this.#itemsIn(jobId, 'in-flight').toArray();
      for (const item of orphans) {
        // Whether a write had begun was stored before it could begin, so null means it had not.
        const result: Outcome['result'] =
          item.writeStartedAt === null
            ? { type: 'released' }
            : { type: 'uncertain', error: { code: 'INTERRUPTED', message: 'Stopped midway.' } };
        const next = this.#settle(item, result, job.state === 'cancelled');
        await this.#applyOutcome(job, next, result);
        await this.#db.jobItems.put(next);
      }
      return this.#saveAndUnlock(job);
    });
  }

  /** Completes a drained job. Returns null when there turned out to be more to do. */
  finish(jobId: string): Promise<Job | null> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (job.state !== 'running') return null;
      const counts = await this.#countItems(jobId);
      if (counts.pending + counts['in-flight'] + counts['retry-wait'] > 0) return null;
      // An item that is in no known state was lost or damaged; the job is not complete without it.
      const accounted = Object.values(counts).reduce((sum, n) => sum + n, 0);
      if (accounted !== job.total) throw damaged();
      if (counts.uncertain > 0) {
        await this.#pauseNow(job, 'needs-reconciliation');
        return null;
      }
      await this.#record(job, null, 'job-completed', { ...counts });
      return this.#saveAndUnlock(job, { state: 'completed', finishedAt: this.#iso() });
    });
  }

  /** Puts failed reads back in line, reopening the job if it had finished. */
  retryFailed(jobId: string): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (job.effect === 'write') {
        throw new AppError('INVALID_STATE', 'Failed changes are never retried automatically.');
      }
      if (job.state === 'running' || job.state === 'cancelled') {
        throw new AppError('INVALID_STATE', 'Retry is available once the job has stopped.');
      }
      const failed = await this.#itemsIn(jobId, 'failed').toArray();
      if (failed.length === 0) throw new AppError('INVALID_STATE', 'Nothing failed.');
      await this.#assertNotStopped();
      await this.#assertNothingRunning();
      const lock = await this.#db.locks.get(job.channelId);
      if (lock && lock.jobId !== jobId) {
        throw new AppError('CHANNEL_LOCKED', 'Another unfinished job is using this channel.');
      }
      await this.#db.locks.put({ channelId: job.channelId, jobId, acquiredAt: this.#iso() });
      await this.#db.jobItems.bulkPut(
        failed.map((item): JobItem => ({
          ...item,
          state: 'pending',
          attempts: 0,
          error: null,
          updatedAt: this.#iso(),
        })),
      );
      await this.#record(job, null, 'job-retrying', { items: failed.length });
      return this.#save(job, {
        state: 'running',
        pauseReason: null,
        consecutiveFailures: 0,
        finishedAt: null,
      });
    });
  }

  /** Records what a check found about one uncertain write. `unknown` changes nothing. */
  resolveUncertain(jobId: string, seq: number, answer: ReconcileAnswer): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      const item = await this.#db.jobItems.get([jobId, seq]);
      if (item?.state === 'uncertain') {
        await this.#record(job, item, 'reconciled', { answer });
        if (answer !== 'unknown') {
          await this.#db.jobItems.put({
            ...item,
            state: answer === 'applied' ? 'done' : 'failed',
            error: answer === 'applied' ? null : item.error,
            updatedAt: this.#iso(),
          });
          if (answer === 'applied') await this.#markRemoved(job, item);
        }
      }
      return this.#saveAndUnlock(job);
    });
  }

  /**
   * Lets a person close uncertain items that could not be settled by looking. They are recorded as
   * failed with an unknown outcome, never as done.
   */
  acknowledgeUncertain(jobId: string): Promise<Job> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      const items = await this.#itemsIn(jobId, 'uncertain').toArray();
      if (job.state === 'running' || items.length === 0) {
        throw new AppError('INVALID_STATE', 'There is nothing uncertain to accept.');
      }
      for (const item of items) {
        await this.#record(job, item, 'acknowledged', { previous: item.error });
        await this.#db.jobItems.put({
          ...item,
          state: 'failed',
          error: { code: 'ACKNOWLEDGED', message: 'Outcome unknown; accepted as unresolved.' },
          updatedAt: this.#iso(),
        });
      }
      return this.#saveAndUnlock(
        job,
        job.state === 'paused' && job.pauseReason !== 'emergency-stop'
          ? { pauseReason: 'user' }
          : {},
      );
    });
  }

  /**
   * The last gate before a write. In one transaction it re-checks the emergency stop, the job, the
   * lock and the attempt, and stores that a write is beginning. Returns whether it may.
   */
  beginWrite(jobId: string, seq: number, attemptId: string): Promise<boolean> {
    return this.#tx(async () => {
      const stored = await this.#db.jobs.get(jobId);
      const item = await this.#db.jobItems.get([jobId, seq]);
      const job = stored && JobSchema.safeParse(stored).success ? stored : undefined;
      if (job?.state !== 'running' || job.effect !== 'write' || job.source !== 'mock') return false;
      if (item?.state !== 'in-flight' || item.attemptId !== attemptId) return false;
      if (item.writeStartedAt !== null) return false;
      if ((await this.#settings.get()).emergencyStop) return false;
      if ((await this.#db.locks.get(job.channelId))?.jobId !== jobId) return false;
      await this.#db.jobItems.put({ ...item, writeStartedAt: this.#iso() });
      await this.#record(job, item, 'write-started');
      return true;
    });
  }

  /**
   * Compares finished items with what is actually stored. Anything missing or inconsistent is
   * queued again, or failed once its attempts are used up. Returns how many were corrected.
   */
  reconcileStored(jobId: string): Promise<number> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (job.kind !== 'audit' || isTerminal(job.state)) return 0;
      const done = await this.#itemsIn(jobId, 'done').toArray();
      const videos = await this.#db.videos.bulkGet(
        done.map((item): [string, string] => [job.channelId, item.videoId]),
      );
      const stored = new Map<string, VerdictCounts>();
      await this.#db.tracks
        .where('channelId')
        .equals(job.channelId)
        .each((track) => {
          const counts = stored.get(track.videoId) ?? zeroCounts();
          counts[VERDICT_KEY[track.verdict]] += 1;
          stored.set(track.videoId, counts);
        });

      const broken = done.filter((item, i) => {
        const video = videos[i];
        return (
          !item.result ||
          !video ||
          video.auditedAt === null ||
          !sameCounts(item.result, video.trackCounts) ||
          !sameCounts(item.result, stored.get(item.videoId) ?? zeroCounts())
        );
      });
      if (broken.length === 0) return 0;

      const tally = { ...job.tally };
      for (const { result } of broken) if (result) addCounts(tally, result, -1);
      await this.#db.jobItems.bulkPut(
        broken.map((item): JobItem => {
          const exhausted = item.attempts >= MAX_ATTEMPTS;
          return {
            ...item,
            state: exhausted ? 'failed' : 'pending',
            result: null,
            error: exhausted
              ? { code: 'RESULT_MISSING', message: 'The stored result was lost.' }
              : null,
            updatedAt: this.#iso(),
          };
        }),
      );
      for (const { seq } of broken) {
        const item = await this.#db.jobItems.get([jobId, seq]);
        if (item?.state === 'failed') await this.#applyOutcome(job, item, { type: 'released' });
      }
      await this.#save(job, { tally });
      return broken.length;
    });
  }

  /**
   * Run when the service worker starts. Nothing can still be working, so every job marked running
   * was interrupted. Nothing resumes by itself: a person decides.
   */
  async recover(): Promise<Recovery> {
    const jobs = await this.#db.jobs.toArray();
    const readable = jobs.filter((job) => JobSchema.safeParse(job).success);
    // One damaged record must not keep the others from recovering. It is left exactly as it is, with
    // its lock, so nothing can run on that channel until a person deals with it.
    const damagedIds = jobs.filter((job) => !readable.includes(job)).map((job) => job.jobId);

    const interrupted: string[] = [];
    for (const { jobId, state } of readable) {
      if (state !== 'running') continue;
      await this.pause(jobId, 'interrupted');
      interrupted.push(jobId);
    }
    const locked = new Set((await this.#db.locks.toArray()).map((lock) => lock.jobId));
    for (const { jobId, state, counts } of readable) {
      if (isTerminal(state) && counts['in-flight'] === 0 && !locked.has(jobId)) continue;
      const job = await this.settleInFlight(jobId);
      if (job.state === 'paused' && job.counts.uncertain > 0) {
        await this.#tx(() => this.#save(job, { pauseReason: 'needs-reconciliation' }));
      }
    }
    const orphanLocks = await this.#dropOrphanLocks();
    return { interrupted, damaged: damagedIds, orphanLocks };
  }

  /** Deletes the local record of an ended job. Audit results are kept. */
  forget(jobId: string): Promise<void> {
    return this.#tx(async () => {
      const job = await this.require(jobId);
      if (!isTerminal(job.state) || job.counts.uncertain > 0) {
        throw new AppError('INVALID_STATE', 'Only ended jobs can be removed from history.');
      }
      await this.#deleteJob(jobId);
    });
  }

  // ---- Internals

  /** A lock whose job is gone protects nothing and could never be released by anyone. */
  #dropOrphanLocks(): Promise<number> {
    return this.#tx(async () => {
      const locks = await this.#db.locks.toArray();
      const owners = await this.#db.jobs.bulkGet(locks.map((lock) => lock.jobId));
      const orphans = locks.filter((_lock, i) => !owners[i]);
      await this.#db.locks.bulkDelete(orphans.map((lock) => lock.channelId));
      return orphans.length;
    });
  }

  #tx<T>(run: () => Promise<T>): Promise<T> {
    const db = this.#db;
    return db.transaction(
      'rw',
      [
        db.settings,
        db.channels,
        db.videos,
        db.tracks,
        db.jobs,
        db.jobItems,
        db.locks,
        db.checkpoints,
        db.operations,
      ],
      run,
    );
  }

  #iso(): string {
    return new Date(this.#now()).toISOString();
  }

  #itemsIn(jobId: string, state: ItemState) {
    return this.#db.jobItems
      .where('[jobId+state+seq]')
      .between([jobId, state, Dexie.minKey], [jobId, state, Dexie.maxKey]);
  }

  async #countItems(jobId: string): Promise<ItemCounts> {
    const counts = { ...EMPTY_COUNTS };
    for (const state of ItemStateSchema.options) {
      counts[state] = await this.#itemsIn(jobId, state).count();
    }
    return counts;
  }

  async #save(job: Job, patch: Partial<Job> = {}): Promise<Job> {
    const next = JobSchema.parse({
      ...job,
      ...patch,
      counts: await this.#countItems(job.jobId),
      updatedAt: this.#iso(),
    });
    await this.#db.jobs.put(next);
    return next;
  }

  /** A write that may have happened keeps the channel locked until someone has checked it. */
  async #saveAndUnlock(job: Job, patch: Partial<Job> = {}): Promise<Job> {
    const saved = await this.#save(job, patch);
    if (isTerminal(saved.state) && saved.counts.uncertain === 0) {
      await this.#db.locks.where('jobId').equals(saved.jobId).delete();
    }
    return saved;
  }

  #settle(item: JobItem, result: Outcome['result'], jobCancelled: boolean): JobItem {
    const base = { ...item, attemptId: null, nextAttemptAt: null, updatedAt: this.#iso() };
    switch (result.type) {
      case 'done':
        return { ...base, state: 'done', error: null };
      case 'failed':
      case 'skipped':
      case 'uncertain':
        return { ...base, state: result.type, error: result.error };
      case 'retry':
        return jobCancelled
          ? { ...base, state: 'cancelled', error: result.error }
          : { ...base, state: 'retry-wait', error: result.error, nextAttemptAt: result.at };
      case 'released':
        // The attempt was cut short through no fault of the item, so it is not counted.
        return {
          ...base,
          state: jobCancelled ? 'cancelled' : 'pending',
          attempts: Math.max(0, item.attempts - 1),
        };
    }
  }

  /** Refuses outcomes that would hide what may have happened. */
  #checkOutcome(job: Job, item: JobItem, result: Outcome['result']): Outcome['result'] {
    if (job.effect !== 'write') return result;
    if (result.type === 'done' && (!result.proof || item.writeStartedAt === null)) {
      const error: ItemError = {
        code: 'VERIFY_FAILED',
        message: 'There is no proof of the result.',
      };
      return { type: 'uncertain', error };
    }
    const claimsNothingHappened =
      result.type === 'released' || result.type === 'retry' || result.type === 'skipped';
    if (claimsNothingHappened && item.writeStartedAt !== null) {
      return { type: 'uncertain', error: { code: 'INTERRUPTED', message: 'Stopped midway.' } };
    }
    return result;
  }

  /** Everything an item's outcome changes besides the item itself. */
  async #applyOutcome(job: Job, next: JobItem, result: Outcome['result']): Promise<void> {
    switch (next.state) {
      case 'done':
        if (job.effect === 'write' && result.type === 'done') {
          await this.#markRemoved(job, next);
          await this.#record(job, next, 'removed-verified', result.proof ?? {});
        }
        break;
      case 'failed':
        await this.#record(job, next, 'failed', { ...next.error });
        if (job.kind === 'audit') await this.#markAuditFailed(job, next);
        break;
      case 'skipped':
      case 'uncertain':
        await this.#record(job, next, next.state, { ...next.error });
        break;
      case 'pending':
      case 'in-flight':
      case 'retry-wait':
      case 'cancelled':
        break;
    }
  }

  async #markRemoved(job: Job, item: JobItem): Promise<void> {
    if (job.kind !== 'removal-simulation') return;
    const key: [string, string] = [item.videoId, item.targetRef];
    if ((await this.#db.tracks.get(key))?.channelId !== job.channelId) return;
    await this.#db.tracks.update(key, { simulatedRemovalAt: this.#iso() });
  }

  async #markAuditFailed(job: Job, item: JobItem): Promise<void> {
    const key: [string, string] = [job.channelId, item.videoId];
    const video = await this.#db.videos.get(key);
    if (!video || !item.error) return;
    await this.#db.videos.update(key, {
      auditError: {
        ...item.error,
        at: this.#iso(),
        attempts: (video.auditError?.attempts ?? 0) + Math.max(1, item.attempts),
      },
    });
  }

  async #pauseNow(job: Job, pauseReason: PauseReason): Promise<Job> {
    await this.#record(job, null, 'job-paused', { reason: pauseReason });
    return this.#save(job, { state: 'paused', pauseReason });
  }

  async #record(
    job: Job,
    item: JobItem | null,
    event: OperationEvent,
    detail: Record<string, unknown> = {},
  ): Promise<void> {
    await this.#db.operations.add({
      jobId: job.jobId,
      seq: item?.seq ?? null,
      videoId: item?.videoId ?? null,
      trackRef: item?.targetRef ? item.targetRef : null,
      source: job.source,
      event,
      at: this.#iso(),
      detail,
    });
  }

  /** What a new job will work on. A simulation's plan is recomputed, never taken on trust. */
  async #targetsFor(
    input: CreateJobInput,
    source: Job['source'],
  ): Promise<{ videoId: string; trackRef: string }[]> {
    if (input.kind === 'audit') {
      const videos = await this.#videosInScope(input.channelId, input.scope);
      if (videos.length === 0) throw new AppError('INVALID_STATE', 'There are no videos to audit.');
      return videos.map(({ videoId }) => ({ videoId, trackRef: '' }));
    }
    if (source !== 'mock') {
      throw new AppError('WRITE_NOT_AUTHORIZED', 'Simulations run on demo data only.');
    }
    const [videos, tracks] = await Promise.all([
      this.#db.videos.where('channelId').equals(input.channelId).toArray(),
      this.#db.tracks.where('channelId').equals(input.channelId).toArray(),
    ]);
    const plan = buildPlan(videos, tracks, input.plan?.languages ?? []);
    if (!input.plan || JSON.stringify(plan.approval) !== JSON.stringify(input.plan)) {
      throw new AppError(
        'INVALID_STATE',
        'The plan changed since you approved it. Review it again.',
      );
    }
    return plan.targets;
  }

  /** Returns why nothing was stored, or null once everything is. */
  async #storeAudit(job: Job, videoId: string, audit: AuditResult): Promise<ItemError | null> {
    const key: [string, string] = [job.channelId, videoId];
    if (!(await this.#db.videos.get(key))) {
      return { code: 'NOT_FOUND', message: 'Video was not found.' };
    }
    // Tracks are keyed by video, so another channel's records must be ruled out explicitly.
    const existing = await this.#db.tracks.where('videoId').equals(videoId).toArray();
    const foreign =
      existing.some((track) => track.channelId !== job.channelId) ||
      audit.tracks.some((t) => t.channelId !== job.channelId || t.videoId !== videoId);
    if (foreign) {
      return { code: 'CHANNEL_UNCONFIRMED', message: 'The result belongs to another channel.' };
    }
    await this.#db.tracks.where('[channelId+videoId]').equals(key).delete();
    await this.#db.tracks.bulkPut(audit.tracks.map((track) => CaptionTrackSchema.parse(track)));
    await this.#db.videos.update(key, {
      captionAudit: audit.captionAudit,
      trackCounts: audit.counts,
      auditedAt: this.#iso(),
      auditError: null,
    });
    return null;
  }

  async #videosInScope(channelId: string, scope: JobScope): Promise<Video[]> {
    const videos =
      scope === 'all'
        ? await this.#db.videos.where('channelId').equals(channelId).toArray()
        : await this.#db.videos
            .where('[channelId+captionAudit]')
            .equals([channelId, scope])
            .toArray();
    return videos.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }

  async #assertNotStopped(): Promise<void> {
    if ((await this.#settings.get()).emergencyStop) {
      throw new AppError('EMERGENCY_STOP', 'Emergency stop is engaged. Release it to continue.');
    }
  }

  async #assertNothingRunning(): Promise<void> {
    const running = await this.#db.jobs.where('state').equals('running').toArray();
    if (running.some((job) => !JobSchema.safeParse(job).success)) throw damaged();
    if (running.length > 0) throw new AppError('BUSY', 'Another job is running.');
  }

  async #assertOwnsLock(job: Job): Promise<void> {
    if ((await this.#db.locks.get(job.channelId))?.jobId !== job.jobId) {
      throw new AppError('CHANNEL_LOCKED', 'This job no longer holds the channel.');
    }
  }

  async #deleteJob(jobId: string): Promise<void> {
    await this.#db.jobItems.where('jobId').equals(jobId).delete();
    await this.#db.checkpoints.where('jobId').equals(jobId).delete();
    await this.#db.operations.where('jobId').equals(jobId).delete();
    await this.#db.jobs.delete(jobId);
  }

  async #pruneFinished(): Promise<void> {
    const finished = (await this.list()).filter(
      (job) => isTerminal(job.state) && job.counts.uncertain === 0,
    );
    for (const { jobId } of finished.slice(MAX_FINISHED_JOBS)) await this.#deleteJob(jobId);
  }
}
