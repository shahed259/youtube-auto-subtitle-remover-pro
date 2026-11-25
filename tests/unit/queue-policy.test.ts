import { describe, expect, it } from 'vitest';
import { AdapterError } from '@/core/domain/adapter-error';
import { GUIDANCE, ItemErrorSchema } from '@/core/domain/item-error';
import { guidanceFor } from '@/core/queue/guidance';
import { EMPTY_COUNTS } from '@/core/queue/models';
import {
  AttemptAborted,
  AttemptTimeout,
  decideFailure,
  MAX_ATTEMPTS,
  progressOf,
  retryDelay,
} from '@/core/queue/policy';

describe('retryDelay', () => {
  it('doubles, is capped, and adds bounded jitter', () => {
    expect([1, 2, 3, 4].map((n) => retryDelay(n, () => 0))).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(retryDelay(50, () => 0)).toBe(60_000);
    expect(retryDelay(1, () => 1)).toBe(1_250);
  });
});

describe('decideFailure for reads', () => {
  const read = (error: unknown, attempts = 1) => decideFailure(error, 'read', attempts);

  it.each([new AdapterError('transient', 'x'), new AttemptTimeout()])('retries %s', (error) => {
    expect(read(error).decision.type).toBe('retry');
    expect(read(error, MAX_ATTEMPTS).decision.type).toBe('failed');
  });

  it.each([new AdapterError('permanent', 'x'), new Error('bug'), 'text', null])(
    'fails without retrying %s',
    (error) => expect(read(error)).toMatchObject({ decision: { type: 'failed' }, pause: null }),
  );

  it.each([
    ['refused', 'platform-refused'],
    ['rate-limited', 'rate-limited'],
  ] as const)('%s pauses the job and costs the item nothing', (kind, pause) => {
    expect(read(new AdapterError(kind, 'x'))).toEqual({ decision: { type: 'released' }, pause });
  });

  it('puts back work that was stopped midway', () => {
    expect(read(new AttemptAborted())).toEqual({ decision: { type: 'released' }, pause: null });
  });
});

describe('decideFailure for writes', () => {
  it.each([
    new AdapterError('transient', 'x'),
    new AdapterError('refused', 'x'),
    new AdapterError('rate-limited', 'x'),
    new AttemptTimeout(),
    new AttemptAborted(),
    new Error('bug'),
    undefined,
  ])('is uncertain and pauses after %s, whatever the attempt', (error) => {
    for (const attempts of [1, 2, 99]) {
      const { decision, pause } = decideFailure(error, 'write', attempts);
      expect(decision.type).toBe('uncertain');
      expect(pause).not.toBeNull();
    }
  });

  it('fails only when it definitely did not happen', () => {
    expect(decideFailure(new AdapterError('permanent', 'x'), 'write', 1).decision.type).toBe(
      'failed',
    );
  });

  it('never retries', () => {
    for (const kind of ['transient', 'permanent', 'rate-limited', 'refused'] as const) {
      const { decision } = decideFailure(new AdapterError(kind, 'x'), 'write', 1);
      expect(['failed', 'uncertain']).toContain(decision.type);
    }
  });
});

describe('guidanceFor removals', () => {
  it('never suggests repeating a change, whatever went wrong', () => {
    for (const code of ItemErrorSchema.shape.code.options) {
      for (const state of ['uncertain', 'failed', 'skipped'] as const) {
        const advice = guidanceFor('removal-simulation', { state, error: { code, message: 'x' } });
        if (state === 'skipped' && GUIDANCE[code].retry !== 'never') continue;
        expect(advice?.retry, `${state} ${code}`).toBe('never');
        expect(advice?.action).not.toMatch(/bretryb/i);
      }
    }
  });

  it('tells a person to check an uncertain outcome', () => {
    const error = { code: 'TRANSIENT', message: 'x' } as const;
    expect(guidanceFor('removal-simulation', { state: 'uncertain', error })?.action).toContain(
      'Check results',
    );
    expect(guidanceFor('audit', { state: 'failed', error })).toBe(GUIDANCE.TRANSIENT);
  });
});

describe('progressOf', () => {
  const job = (patch: object, activeMs = 10_000) =>
    progressOf({ total: 100, counts: { ...EMPTY_COUNTS, ...patch }, activeMs, state: 'running' });

  it('counts every settled outcome', () => {
    const p = job({ done: 40, failed: 5, uncertain: 1, cancelled: 4, pending: 50 });
    expect(p).toMatchObject({ settled: 50, fraction: 0.5, perMinute: 270 });
    expect(p.etaMs).toBeCloseTo(50 / (45 / 10_000));
  });

  it('makes no estimate from too little data', () => {
    expect(job({ done: 3, pending: 97 })).toMatchObject({ perMinute: null, etaMs: null });
    expect(job({ done: 50, pending: 50 }, 0)).toMatchObject({ perMinute: null, etaMs: null });
  });
});
