import { describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '@/core/domain/models';
import { Logger } from '@/core/logging/logger';
import { redactRecord } from '@/core/logging/redact';

describe('redactRecord', () => {
  it('removes secret-looking keys at any depth', () => {
    expect(
      redactRecord({ password: 'x', nested: { accessToken: 'y', list: [{ cookie: 'z' }] }, n: 1 }),
    ).toEqual({
      password: '[redacted]',
      nested: { accessToken: '[redacted]', list: [{ cookie: '[redacted]' }] },
      n: 1,
    });
  });

  it('removes emails and bearer tokens from text and errors', () => {
    const out = JSON.stringify(
      redactRecord({ a: 'mail me@example.com', b: new Error('Bearer abc.def'), c: 'ya29.A0tok' }),
    );
    expect(out).not.toMatch(/me@example|abc\.def|A0tok/);
  });

  it('bounds size and depth', () => {
    const deep = { a: { b: { c: { d: { e: { f: 1 } } } } } };
    expect(JSON.stringify(redactRecord(deep))).toContain('[truncated]');
    expect((redactRecord({ t: 'x'.repeat(2_000) })['t'] as string).length).toBeLessThan(600);
    expect(redactRecord({ list: Array.from({ length: 99 }, () => 1) })['list']).toHaveLength(50);
  });
});

describe('Logger', () => {
  it('honours the threshold and stamps entries', async () => {
    const entries: LogEntry[] = [];
    const sink = { append: (e: LogEntry) => Promise.resolve(void entries.push(e)) };
    const now = () => new Date('2026-01-01T00:00:00.000Z');
    const logger = new Logger(sink, () => Promise.resolve('warn'), now);
    await logger.log('info', 'ignored');
    await logger.log('error', 'kept', { token: 'x' });
    expect(entries).toEqual([
      {
        at: '2026-01-01T00:00:00.000Z',
        level: 'error',
        event: 'kept',
        detail: { token: '[redacted]' },
      },
    ]);
  });

  it('never throws when storage fails', async () => {
    const sink = { append: vi.fn().mockRejectedValue(new Error('disk full')) };
    const logger = new Logger(sink, () => Promise.resolve('info'));
    await expect(logger.log('error', 'x')).resolves.toBeUndefined();
    expect(sink.append).toHaveBeenCalledOnce();
  });
});
