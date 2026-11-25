import { AdapterError, type AdapterErrorKind } from '@/core/domain/adapter-error';
import { AppError } from '@/core/domain/errors';
import type { ItemError, ItemErrorCode } from '@/core/domain/item-error';
import type { Job, PauseReason } from './models';

export const MAX_ATTEMPTS = 4;
export const BREAKER_LIMIT = 10;
export const ATTEMPT_TIMEOUT_MS = 30_000;
const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 60_000;

/** Exponential backoff with up to 25% jitter. `attempts` is how many have already been made. */
export function retryDelay(attempts: number, random: () => number): number {
  const exponential = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
  return Math.round(exponential * (1 + random() * 0.25));
}

export class AttemptTimeout extends Error {}
export class AttemptAborted extends Error {}
/** Permission to begin a write was withheld, so nothing happened. */
export class WriteNotStarted extends Error {}

/** A check made before acting says to leave this item alone. */
export class SkipItem extends Error {
  readonly code: ItemErrorCode;

  constructor(code: ItemErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A check made after acting did not confirm the intended result, and nothing else. */
export class VerificationFailed extends Error {
  readonly code: 'STILL_PRESENT' | 'COLLATERAL_CHANGE' | 'VERIFY_FAILED';

  constructor(code: VerificationFailed['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export type FailureDecision =
  { type: 'retry' | 'failed' | 'skipped' | 'uncertain'; error: ItemError } | { type: 'released' };

export interface FailureOutcome {
  decision: FailureDecision;
  /** Set when the whole job must stop, not just this item. */
  pause: PauseReason | null;
}

const ADAPTER_CODE: Record<AdapterErrorKind, ItemError['code']> = {
  transient: 'TRANSIENT',
  permanent: 'PERMANENT',
  'rate-limited': 'RATE_LIMITED',
  refused: 'REFUSED',
};

function describe(error: unknown): ItemError {
  if (error instanceof AttemptAborted) return { code: 'INTERRUPTED', message: 'Stopped midway.' };
  if (error instanceof AttemptTimeout) return { code: 'TIMEOUT', message: 'Took too long.' };
  if (error instanceof AdapterError) {
    return { code: ADAPTER_CODE[error.kind], message: error.message.slice(0, 300) };
  }
  if (error instanceof SkipItem || error instanceof VerificationFailed) {
    return { code: error.code, message: error.message.slice(0, 300) };
  }
  if (error instanceof AppError) return { code: error.code, message: error.message.slice(0, 300) };
  if (error instanceof Error && error.name.includes('ZodError')) {
    return { code: 'UNREADABLE', message: 'The subtitle details could not be read safely.' };
  }
  return { code: 'INTERNAL', message: 'Unexpected internal error.' };
}

/** Failures that stop the whole job. They are never worked around. */
export function jobPauseFor(error: unknown): PauseReason | null {
  if (!(error instanceof AdapterError)) return null;
  if (error.kind === 'refused') return 'platform-refused';
  return error.kind === 'rate-limited' ? 'rate-limited' : null;
}

/**
 * Decides what a failed attempt means.
 *
 * `phase` is what the attempt had begun doing, not what the job is for: a removal that fails during
 * its checks has written nothing.
 *
 * Reads are harmless to repeat. A write is different: once it has started, anything other than a
 * definite "this did not happen" leaves its effect unknown, so it becomes `uncertain` and stays
 * that way until checked.
 */
export function decideFailure(
  error: unknown,
  phase: Job['effect'],
  attempts: number,
): FailureOutcome {
  const detail = describe(error);
  const pause = jobPauseFor(error);
  const kind = error instanceof AdapterError ? error.kind : null;

  if (phase === 'write') {
    if (kind === 'permanent') return { decision: { type: 'failed', error: detail }, pause: null };
    return {
      decision: { type: 'uncertain', error: detail },
      pause:
        pause ??
        (error instanceof VerificationFailed && error.code === 'COLLATERAL_CHANGE'
          ? 'verification-failed'
          : 'needs-reconciliation'),
    };
  }
  if (error instanceof SkipItem)
    return { decision: { type: 'skipped', error: detail }, pause: null };
  if (error instanceof AttemptAborted || error instanceof WriteNotStarted || pause)
    return { decision: { type: 'released' }, pause };

  const retryable = kind === 'transient' || error instanceof AttemptTimeout;
  const type = retryable && attempts < MAX_ATTEMPTS ? 'retry' : 'failed';
  return { decision: { type, error: detail }, pause: null };
}

export interface Progress {
  /** Items that need no further work, whatever their outcome. */
  settled: number;
  fraction: number;
  perMinute: number | null;
  etaMs: number | null;
}

/** Too few results give a meaningless rate, so none is shown before this many. */
const MIN_SAMPLE = 20;

export function progressOf(job: Pick<Job, 'total' | 'counts' | 'activeMs' | 'state'>): Progress {
  const { counts, total } = job;
  const open = counts.pending + counts['in-flight'] + counts['retry-wait'];
  const measured = counts.done + counts.failed + counts.skipped;
  const perMs = measured >= MIN_SAMPLE && job.activeMs > 0 ? measured / job.activeMs : null;
  return {
    settled: total - open,
    fraction: total === 0 ? 1 : (total - open) / total,
    perMinute: perMs === null ? null : Math.round(perMs * 60_000),
    etaMs: perMs === null || job.state !== 'running' ? null : open / perMs,
  };
}
