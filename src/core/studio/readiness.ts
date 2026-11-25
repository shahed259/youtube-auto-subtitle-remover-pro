import type { FeatureFlags } from '@/core/flags';
import type { StudioConnection } from './connection';
import type { Scenario } from './contract';
import type { IdentityVerdict } from './identity';
import { describePage, missingScenarios, type StudioRegistry } from './registry';

/** Evidence that reading Studio pages is permitted, recorded by code review. */
export interface ReadAuthorization {
  basis: 'youtube-written-permission' | 'channel-owner-api-consent';
  recordedOn: string;
}

/** None has been given. */
export const READ_AUTHORIZATION: ReadAuthorization | null = null;

export type CheckStatus = 'OK' | 'NOT VERIFIED' | 'OFF' | 'UNAVAILABLE';

export interface ReadinessCheck {
  id:
    | 'studio-tab'
    | 'page-address'
    | 'page-type'
    | 'ui-evidence'
    | 'indicators'
    | 'channel-identity'
    | 'caption-actions'
    | 'authorization'
    | 'feature-flag';
  /** Seeing a page and being allowed to use a channel are different things. */
  group: 'detection' | 'access';
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface ReadinessInput {
  connection: StudioConnection | null;
  identity: IdentityVerdict;
  authorization: ReadAuthorization | null;
  flags: FeatureFlags;
  registry: StudioRegistry;
}

export interface Readiness {
  /** True only if every check is OK. False in this build whatever happens on screen. */
  liveReadAllowed: boolean;
  checks: readonly ReadinessCheck[];
}

const PAGE_SCENARIOS: readonly Scenario[] = [
  'subtitles-list',
  'automatic-only',
  'manual-only',
  'both-same-language',
  'several-languages',
  'no-subtitles',
  'processing',
];

const TAB: Record<StudioConnection['state'], { status: CheckStatus; detail: string }> = {
  'no-studio-tab': { status: 'UNAVAILABLE', detail: 'The active tab is not YouTube Studio.' },
  'no-answer': { status: 'UNAVAILABLE', detail: 'Reload the YouTube Studio tab to connect.' },
  unreadable: { status: 'UNAVAILABLE', detail: 'The Studio tab gave an unreadable answer.' },
  'page-detected': {
    status: 'OK',
    detail: 'A Studio tab is open and the extension is loaded in it.',
  },
};

export function evaluateReadiness(input: ReadinessInput): Readiness {
  const { connection, identity, authorization, flags, registry } = input;
  const context = connection?.state === 'page-detected' ? connection.context : null;
  const page = context ? describePage(context, registry) : null;
  const missing = missingScenarios(registry.evidence, PAGE_SCENARIOS);
  const reviewed = new Set(registry.evidence.map((entry) => entry.digest));
  const indicated = registry.indicators.some(
    (i) =>
      i.marker === 'automatic' &&
      i.evidence.length > 0 &&
      i.evidence.every((digest) => reviewed.has(digest)),
  );
  const tab = connection
    ? TAB[connection.state]
    : ({ status: 'UNAVAILABLE', detail: 'Not checked yet.' } as const);

  const checks: ReadinessCheck[] = [
    { id: 'studio-tab', group: 'detection', label: 'Studio tab', ...tab },
    {
      id: 'page-address',
      group: 'detection',
      label: 'Page address',
      status: page ? 'OK' : 'UNAVAILABLE',
      detail: page
        ? `Address names a ${page.addressKind === 'other' ? 'page with no ID' : page.addressKind}${page.section ? `, section "${page.section}"` : ''}. A hint only.`
        : 'No Studio address to look at.',
    },
    {
      id: 'page-type',
      group: 'detection',
      label: 'Page type',
      status: page?.pageType ? 'OK' : 'NOT VERIFIED',
      detail: page?.pageType
        ? `Recognised as ${page.pageType}.`
        : page?.problem === 'ambiguous'
          ? 'More than one reader claims this page, so none is used.'
          : 'No verified reader exists for any Studio page.',
    },
    {
      id: 'ui-evidence',
      group: 'detection',
      label: 'Studio page evidence',
      status: missing.length === 0 ? 'OK' : 'NOT VERIFIED',
      detail:
        missing.length === 0
          ? 'All required page captures are reviewed.'
          : `${PAGE_SCENARIOS.length - missing.length} of ${PAGE_SCENARIOS.length} required captures reviewed.`,
    },
    {
      id: 'indicators',
      group: 'detection',
      label: 'Automatic-caption indicator',
      status: indicated ? 'OK' : 'NOT VERIFIED',
      detail: 'What marks a track as automatic must come from reviewed evidence.',
    },
    {
      id: 'channel-identity',
      group: 'access',
      label: 'Signed-in channel',
      status: identity.status === 'VERIFIED' ? 'OK' : 'NOT VERIFIED',
      detail: identity.status === 'VERIFIED' ? 'Confirmed.' : identity.reason,
    },
    {
      id: 'caption-actions',
      group: 'access',
      label: 'Caption actions you have',
      status: registry.evidence.some((e) => e.scenario === 'caption-actions')
        ? 'OK'
        : 'NOT VERIFIED',
      detail: 'An Editor role does not show which actions are available, nor give API access.',
    },
    {
      id: 'authorization',
      group: 'access',
      label: 'Permission to read pages',
      status: authorization ? 'OK' : 'NOT VERIFIED',
      detail: authorization
        ? `Recorded ${authorization.recordedOn}.`
        : 'YouTube’s terms bar automated access without permission. None is recorded.',
    },
    {
      id: 'feature-flag',
      group: 'access',
      label: 'Studio reading',
      status: flags.liveStudioRead ? 'OK' : 'OFF',
      detail: flags.liveStudioRead ? 'Switched on in this build.' : 'Switched off in this build.',
    },
  ];
  return { liveReadAllowed: checks.every((check) => check.status === 'OK'), checks };
}
