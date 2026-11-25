import type { FeatureFlags } from '@/core/flags';
import type { StudioConnection } from './connection';
import type { Readiness } from './readiness';

export interface DiagnosticInput {
  generatedAt: string;
  appVersion: string;
  chromeVersion: string | null;
  permissions: readonly string[];
  hosts: readonly string[];
  flags: FeatureFlags;
  connection: StudioConnection | null;
  readiness: Readiness;
  storage: { checked: number; unreadable: Record<string, number>; conflicts: string[] } | null;
}

/** Safe to share: it holds states and counts, and no channel, video, title or account. */
export function diagnosticReport(input: DiagnosticInput) {
  const { connection, readiness, ...rest } = input;
  return {
    schema: 1,
    kind: 'diagnostic-report',
    ...rest,
    connection: connection?.state ?? 'not-checked',
    liveReadAllowed: readiness.liveReadAllowed,
    checks: readiness.checks.map(({ id, status }) => ({ id, status })),
  };
}

/** Only the number: the full browser string can identify a device. */
export const chromeVersionOf = (userAgent: string): string | null =>
  /Chrome\/(\d+)/.exec(userAgent)?.[1] ?? null;
