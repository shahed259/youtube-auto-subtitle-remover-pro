import type { FeatureFlags } from '@/core/flags';
import { connectionState, type CheckProblem, type StudioConnection } from './connection';
import { routeOf } from './registry';
import type { Readiness } from './readiness';

export interface DiagnosticInput {
  generatedAt: string;
  appVersion: string;
  chromeVersion: string | null;
  permissions: readonly string[];
  hosts: readonly string[];
  flags: FeatureFlags;
  connection: StudioConnection | null;
  problem: CheckProblem | null;
  panelBuild: string;
  readiness: Readiness;
  storage: { checked: number; unreadable: Record<string, number>; conflicts: string[] } | null;
}

/** Safe to share: states, counts and an address without its ID; no channel, video or account. */
export function diagnosticReport(input: DiagnosticInput) {
  const { connection, readiness, ...rest } = input;
  return {
    schema: 2,
    kind: 'diagnostic-report',
    ...rest,
    connection: connection && {
      state: connectionState(connection),
      backgroundBuild: connection.build,
      siteAccess: connection.siteAccess,
      registered: connection.registered,
      tab: connection.tab,
      script: connection.script,
      route: connection.address && routeOf(connection.address),
    },
    liveReadAllowed: readiness.liveReadAllowed,
    checks: readiness.checks.map(({ id, status }) => ({ id, status })),
  };
}

/** Only the number: the full browser string can identify a device. */
export const chromeVersionOf = (userAgent: string): string | null =>
  /Chrome\/(\d+)/.exec(userAgent)?.[1] ?? null;
