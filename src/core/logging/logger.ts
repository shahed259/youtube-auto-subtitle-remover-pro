import type { LogEntry, LogLevel } from '@/core/domain/models';
import { redactRecord } from './redact';

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface LogSink {
  append(entry: LogEntry): Promise<void>;
}

export class Logger {
  readonly #sink: LogSink;
  readonly #threshold: () => Promise<LogLevel>;
  readonly #now: () => Date;

  constructor(
    sink: LogSink,
    threshold: () => Promise<LogLevel>,
    now: () => Date = () => new Date(),
  ) {
    this.#sink = sink;
    this.#threshold = threshold;
    this.#now = now;
  }

  /** Logging must never break the operation being logged, so failures are swallowed here only. */
  async log(level: LogLevel, event: string, detail: Record<string, unknown> = {}): Promise<void> {
    try {
      if (RANK[level] < RANK[await this.#threshold()]) return;
      await this.#sink.append({
        at: this.#now().toISOString(),
        level,
        event,
        detail: redactRecord(detail),
      });
    } catch {
      // Intentionally ignored: see above.
    }
  }
}
