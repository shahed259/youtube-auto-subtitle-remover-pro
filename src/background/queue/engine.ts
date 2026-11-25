import type { StudioReadAdapter } from '@/adapters/studio-adapter';
import { AppError } from '@/core/domain/errors';
import type { Source } from '@/core/domain/models';
import type { Logger } from '@/core/logging/logger';
import type {
  ApprovedPlan,
  Job,
  JobItem,
  JobKind,
  JobScope,
  PauseReason,
} from '@/core/queue/models';
import {
  ATTEMPT_TIMEOUT_MS,
  AttemptAborted,
  AttemptTimeout,
  decideFailure,
  jobPauseFor,
  retryDelay,
  WriteNotStarted,
} from '@/core/queue/policy';
import type { AuditResult, JobStore, Outcome, ReconcileAnswer } from '@/data/job-store';

export interface AttemptContext {
  job: Job;
  item: JobItem;
  adapter: StudioReadAdapter;
  signal: AbortSignal;
  /**
   * Must be awaited immediately before a write. Throws unless the write may begin, and records that
   * it has. Anything that goes wrong afterwards is treated as uncertain.
   */
  beginWrite: () => Promise<void>;
}

export interface AttemptResult {
  audit?: AuditResult;
  /** How a write was verified. Without it, a write is never counted as done. */
  proof?: Record<string, unknown>;
}

/** What a kind of job does with one video. */
export interface JobHandler {
  readonly effect: Job['effect'];
  readonly batchSize: number;
  readonly concurrency: number;
  run: (context: AttemptContext) => Promise<AttemptResult>;
  /** Required for writes: looks at the real state to settle an uncertain item. Must only read. */
  reconcile?: (context: Omit<AttemptContext, 'signal' | 'beginWrite'>) => Promise<ReconcileAnswer>;
}

export interface EngineDeps {
  store: JobStore;
  handlers: Record<JobKind, JobHandler>;
  logger: Logger;
  getAdapter: (source: Source) => StudioReadAdapter;
  /** Writes need this to be true every time, not once. False for anything but a demo simulation. */
  writesAllowed: (job: Pick<Job, 'kind' | 'source'>) => Promise<boolean>;
  /** Keeps the service worker awake while a job runs; returns a function that stops doing so. */
  keepAwake: () => () => void;
  now?: () => number;
  random?: () => number;
  timeoutMs?: number;
  sleep?: (ms: number, wake: AbortSignal) => Promise<void>;
}

interface Batch {
  outcomes: Outcome[];
  pause: PauseReason | null;
}

interface ActivePump {
  jobId: string;
  /** Cuts work short. Used by cancel and emergency stop. */
  abort: AbortController;
  /** Ends a retry wait early. Used by pause, which lets the current batch finish. */
  wake: AbortController;
  done: Promise<void>;
}

/** Runs one job at a time. Holds no state of its own that matters: everything is in the store. */
export class QueueEngine {
  readonly #deps: Required<EngineDeps>;
  #active: ActivePump | null = null;
  #recovery: Promise<void> | null = null;

  constructor(deps: EngineDeps) {
    this.#deps = {
      now: () => Date.now(),
      random: () => Math.random(),
      timeoutMs: ATTEMPT_TIMEOUT_MS,
      sleep,
      ...deps,
    };
    for (const handler of Object.values(this.#deps.handlers)) {
      if (handler.effect === 'read') continue;
      if (handler.batchSize !== 1 || handler.concurrency !== 1) {
        throw new Error('Writes must run one at a time.');
      }
      if (!handler.reconcile) throw new Error('Writes must be able to reconcile.');
    }
  }

  /** Must finish before any job command. A failed recovery is tried again, never skipped. */
  ready(): Promise<void> {
    this.#recovery ??= this.#recover().catch((error: unknown) => {
      this.#recovery = null;
      throw error;
    });
    return this.#recovery;
  }

  async create(input: {
    requestId: string;
    channelId: string;
    scope?: JobScope;
    kind?: JobKind;
    plan?: ApprovedPlan | null;
  }): Promise<Job> {
    await this.ready();
    const { store, handlers, logger } = this.#deps;
    const { kind = 'audit', scope = 'all', plan = null, requestId, channelId } = input;
    const { effect } = handlers[kind];
    await this.#assertWritesAllowed({ kind, effect, source: await store.sourceOf(channelId) });
    await this.#settleActive();
    const jobId = crypto.randomUUID();
    const { job, created } = await store.create({
      jobId,
      requestId,
      kind,
      effect,
      channelId,
      scope,
      plan,
    });
    if (created) {
      await logger.log('info', 'job.created', { jobId, kind, items: job.total });
      this.#start(job.jobId);
    }
    return job;
  }

  /** Lets the current batch finish and be recorded. */
  async pause(jobId: string): Promise<Job> {
    await this.ready();
    const job = await this.#deps.store.pause(jobId, 'user');
    if (this.#active?.jobId === jobId) this.#active.wake.abort();
    await this.#deps.logger.log('info', 'job.paused', { jobId, reason: job.pauseReason });
    return job;
  }

  async resume(jobId: string): Promise<Job> {
    await this.ready();
    const { store, logger } = this.#deps;
    const before = await store.require(jobId);
    await this.#assertWritesAllowed(before);
    await this.#settleActive();
    // Nothing is working on this job now, so anything still in flight was abandoned.
    await store.settleInFlight(jobId);
    const corrected = await store.reconcileStored(jobId);
    const job = await store.resume(jobId);
    await logger.log('info', 'job.resumed', { jobId, corrected });
    this.#start(jobId);
    return job;
  }

  async cancel(jobId: string): Promise<Job> {
    await this.ready();
    const { store, logger } = this.#deps;
    await store.cancel(jobId);
    if (this.#active?.jobId === jobId) {
      this.#active.abort.abort();
      this.#active.wake.abort();
      await this.#active.done;
    }
    const job = await store.settleInFlight(jobId);
    await logger.log('warn', 'job.cancelled', { jobId, done: job.counts.done });
    return job;
  }

  async retryFailed(jobId: string): Promise<Job> {
    await this.ready();
    await this.#settleActive();
    const job = await this.#deps.store.retryFailed(jobId);
    await this.#deps.logger.log('info', 'job.retrying', { jobId, items: job.counts.pending });
    this.#start(jobId);
    return job;
  }

  /** Settles uncertain writes by looking, never by trying again. */
  async reconcile(jobId: string): Promise<Job> {
    await this.ready();
    const { store, handlers, logger } = this.#deps;
    let job = await store.require(jobId);
    const handler = handlers[job.kind];
    if (job.state === 'running') throw new AppError('INVALID_STATE', 'Pause the job first.');
    if (job.effect === 'read' || !handler.reconcile) {
      const corrected = await store.reconcileStored(jobId);
      await logger.log('info', 'job.reconciled', { jobId, corrected });
      return store.require(jobId);
    }
    const adapter = this.#deps.getAdapter(job.source);
    await this.#confirmChannel(job, adapter);
    for (const item of await store.items(jobId, 'uncertain', Infinity)) {
      const answer = await handler
        .reconcile({ job, item, adapter })
        .catch(() => 'unknown' as const);
      job = await store.resolveUncertain(jobId, item.seq, answer);
    }
    await logger.log('info', 'job.reconciled', { jobId, uncertain: job.counts.uncertain });
    return job;
  }

  /** Closes uncertain items a person has looked at but could not settle. */
  async acknowledge(jobId: string): Promise<Job> {
    await this.ready();
    await this.#settleActive();
    const job = await this.#deps.store.acknowledgeUncertain(jobId);
    await this.#deps.logger.log('warn', 'job.acknowledged', { jobId, failed: job.counts.failed });
    return job;
  }

  async forget(jobId: string): Promise<void> {
    await this.ready();
    await this.#deps.store.forget(jobId);
  }

  /** Whether work is in progress in this worker, whatever storage says. */
  get busy(): boolean {
    return this.#active !== null;
  }

  /** Halts everything now. Cuts work short first, so it helps even if storage is failing. */
  async emergencyStop(): Promise<void> {
    this.#active?.abort.abort();
    this.#active?.wake.abort();
    const halted = await this.#deps.store.pauseAllRunning('emergency-stop');
    if (halted.length > 0) await this.#deps.logger.log('warn', 'job.halted', { jobs: halted });
  }

  /** Resolves once no work is in progress. */
  async idle(): Promise<void> {
    await this.#active?.done;
  }

  async #recover(): Promise<void> {
    const { store, logger } = this.#deps;
    const { interrupted, damaged, orphanLocks } = await store.recover();
    if (interrupted.length > 0) await logger.log('warn', 'job.interrupted', { jobs: interrupted });
    if (damaged.length > 0) await logger.log('error', 'job.unreadable', { jobs: damaged });
    if (orphanLocks > 0) await logger.log('warn', 'lock.released', { orphans: orphanLocks });
  }

  async #assertWritesAllowed(job: Pick<Job, 'kind' | 'source' | 'effect'>): Promise<void> {
    if (job.effect === 'write' && !(await this.#deps.writesAllowed(job))) {
      throw new AppError('WRITE_NOT_AUTHORIZED', 'This kind of change is not authorized.');
    }
  }

  /** Waits for a paused or ended job's last batch, so two pumps never overlap. */
  async #settleActive(): Promise<void> {
    const active = this.#active;
    if (!active) return;
    const job = await this.#deps.store.require(active.jobId);
    if (job.state === 'running') throw new AppError('BUSY', 'Another job is running.');
    await active.done;
  }

  #start(jobId: string): void {
    const abort = new AbortController();
    const wake = new AbortController();
    const release = this.#deps.keepAwake();
    const active: ActivePump = { jobId, abort, wake, done: Promise.resolve() };
    active.done = this.#pump(jobId, abort.signal, wake.signal)
      .catch(async (error: unknown) => {
        await this.#deps.store.pause(jobId, 'internal-error').catch(() => undefined);
        await this.#deps.store.settleInFlight(jobId).catch(() => undefined);
        await this.#deps.logger.log('error', 'job.crashed', { jobId, cause: error });
      })
      .finally(() => {
        release();
        if (this.#active === active) this.#active = null;
      });
    this.#active = active;
  }

  async #pump(jobId: string, abort: AbortSignal, wake: AbortSignal): Promise<void> {
    const { store, handlers, logger, now } = this.#deps;
    const { source, kind } = await store.require(jobId);
    const handler = handlers[kind];
    const adapter = this.#deps.getAdapter(source);
    // Everything except waiting for a retry counts as working time, or the estimate is too rosy.
    let mark = now();

    while (!abort.aborted) {
      const job = await store.require(jobId);
      if (job.state !== 'running') return;

      if (job.effect === 'write' && !(await this.#deps.writesAllowed(job))) {
        await this.#pauseFor(jobId, 'platform-refused');
        return;
      }
      try {
        await this.#confirmChannel(job, adapter);
      } catch (error) {
        await this.#pauseFor(jobId, jobPauseFor(error) ?? 'channel-unconfirmed');
        return;
      }

      const claim = await store.claim(jobId, handler.batchSize, () => crypto.randomUUID());
      if (claim.kind === 'halted') return;
      if (claim.kind === 'wait') {
        await this.#deps.sleep(claim.until - now(), wake);
        mark = now();
        continue;
      }
      if (claim.kind === 'drained') {
        if ((await store.reconcileStored(jobId)) > 0) continue;
        const finished = await store.finish(jobId);
        if (finished) {
          const { done, failed } = finished.counts;
          await logger.log('info', 'job.completed', { jobId, done, failed });
          return;
        }
        continue;
      }

      const batch = await this.#runBatch(job, handler, claim.items, adapter, abort);
      const { outcomes, pause } = await this.#recheckChannel(job, adapter, batch);
      const committing = now();
      const saved = await store.commit(jobId, outcomes, Math.max(0, committing - mark));
      mark = committing;
      if (pause) await this.#pauseFor(jobId, pause);
      else if (saved.state === 'paused' && saved.pauseReason === 'too-many-failures') {
        await logger.log('warn', 'job.paused', { jobId, reason: saved.pauseReason });
      }
    }
  }

  async #runBatch(
    job: Job,
    handler: JobHandler,
    items: readonly JobItem[],
    adapter: StudioReadAdapter,
    abort: AbortSignal,
  ): Promise<Batch> {
    const outcomes: Outcome[] = [];
    const queue = [...items];
    let pause: PauseReason | null = null;

    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const attemptId = item.attemptId ?? '';
        // Not started yet, so even a write is safe to hand back.
        if (abort.aborted || pause) {
          outcomes.push({ seq: item.seq, attemptId, result: { type: 'released' } });
          continue;
        }
        const attempt = { writing: false, closed: false };
        const isOver = () => attempt.closed || isAborted(abort);
        const beginWrite = async () => {
          if (isOver()) throw new WriteNotStarted();
          // Assume the worst while asking: if the answer is lost, the write may be on record.
          attempt.writing = true;
          const { seq, jobId } = item;
          if (!(await this.#deps.store.beginWrite(jobId, seq, attemptId))) {
            attempt.writing = false;
            throw new WriteNotStarted();
          }
          // Given up on meanwhile: recorded as started, so it counts as uncertain, but do not act.
          if (isOver()) throw new AttemptAborted();
        };
        try {
          const done = await this.#attempt(handler, { job, item, adapter, beginWrite }, abort);
          const { audit = null, proof = null } = done;
          outcomes.push({ seq: item.seq, attemptId, result: { type: 'done', audit, proof } });
        } catch (error) {
          attempt.closed = true;
          const failure = decideFailure(error, attempt.writing ? 'write' : 'read', item.attempts);
          pause ??= failure.pause;
          const { decision } = failure;
          outcomes.push({
            seq: item.seq,
            attemptId,
            result:
              decision.type === 'retry'
                ? { ...decision, type: 'retry', at: this.#retryAt(item.attempts) }
                : decision.type === 'released'
                  ? decision
                  : { type: decision.type, error: decision.error },
          });
        }
      }
    };
    await Promise.all(Array.from({ length: handler.concurrency }, worker));
    return { outcomes, pause };
  }

  /** One attempt, bounded in time and cut short by abort even if the adapter ignores the signal. */
  async #attempt(
    handler: JobHandler,
    context: Omit<AttemptContext, 'signal'>,
    abort: AbortSignal,
  ): Promise<AttemptResult> {
    const local = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const cutShort = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new AttemptTimeout());
        local.abort();
      }, this.#deps.timeoutMs);
      onAbort = () => {
        reject(new AttemptAborted());
        local.abort();
      };
      abort.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const work = handler.run({ ...context, signal: local.signal });
      return await Promise.race([work, cutShort]);
    } finally {
      clearTimeout(timer);
      if (onAbort) abort.removeEventListener('abort', onAbort);
    }
  }

  /** The channel lock is only worth something if the adapter really is on that channel. */
  async #confirmChannel(job: Job, adapter: StudioReadAdapter): Promise<void> {
    const channel = await adapter.getChannel();
    if (adapter.source !== job.source || channel.source !== job.source) {
      throw new AppError('CHANNEL_UNCONFIRMED', 'The data source changed.');
    }
    if (channel.channelId !== job.channelId) {
      throw new AppError('CHANNEL_UNCONFIRMED', 'A different channel is open.');
    }
    if (channel.source === 'live' && channel.verification !== 'verified') {
      throw new AppError('CHANNEL_UNCONFIRMED', 'This channel has not been verified.');
    }
  }

  /**
   * The channel could change while a batch is being read. Results are only believed if it is still
   * the right one afterwards; otherwise reads are thrown away and changes are uncertain.
   */
  async #recheckChannel(job: Job, adapter: StudioReadAdapter, batch: Batch): Promise<Batch> {
    if (!batch.outcomes.some(({ result }) => result.type === 'done')) return batch;
    try {
      await this.#confirmChannel(job, adapter);
      return batch;
    } catch (error) {
      const outcomes = batch.outcomes.map((outcome): Outcome => {
        if (outcome.result.type !== 'done') return outcome;
        if (job.effect === 'read') return { ...outcome, result: { type: 'released' } };
        const reason = {
          code: 'CHANNEL_UNCONFIRMED',
          message: 'The channel could not be confirmed afterwards.',
        } as const;
        return { ...outcome, result: { type: 'uncertain', error: reason } };
      });
      return { outcomes, pause: jobPauseFor(error) ?? 'channel-unconfirmed' };
    }
  }

  async #pauseFor(jobId: string, reason: PauseReason): Promise<void> {
    await this.#deps.store.pause(jobId, reason);
    await this.#deps.logger.log('warn', 'job.paused', { jobId, reason });
  }

  #retryAt(attempts: number): number {
    return this.#deps.now() + retryDelay(attempts, this.#deps.random);
  }
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function sleep(ms: number, wake: AbortSignal): Promise<void> {
  if (ms <= 0 || wake.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      wake.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    wake.addEventListener('abort', finish);
  });
}
