import type { FeatureFlags } from '@/core/flags';
import {
  CONNECTION_TEXT,
  connectionState,
  sentence,
  type ConnectionState,
  type StudioConnection,
} from './connection';
import type { Scenario } from './contract';
import type { IdentityVerdict } from './identity';
import {
  ADDRESS_KIND,
  addressKindOf,
  describePage,
  missingScenarios,
  routeOf,
  type StudioRegistry,
} from './registry';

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
    | 'host-permission'
    | 'script-registered'
    | 'script-connected'
    | 'page-address'
    | 'page-route'
    | 'page-type'
    | 'ui-evidence'
    | 'indicators'
    | 'channel-identity'
    | 'caption-actions'
    | 'caption-inspection'
    | 'authorization';
  /**
   * Reaching a tab, having evidence about pages, and being allowed to use a channel are three
   * different things. None of them implies another.
   */
  group: 'browser' | 'evidence' | 'access';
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

type Finding = Pick<ReadinessCheck, 'status' | 'detail'>;

const unavailable = (detail: string): Finding => ({ status: 'UNAVAILABLE', detail });
const ok = (detail: string): Finding => ({ status: 'OK', detail });

/** Facts about the browser only, each shown separately so a failure can be told apart. */
function browserChecks(connection: StudioConnection | null): ReadinessCheck[] {
  const check = (id: ReadinessCheck['id'], label: string, finding: Finding): ReadinessCheck => ({
    id,
    label,
    group: 'browser',
    ...finding,
  });
  const text = (state: ConnectionState) => sentence(CONNECTION_TEXT[state]);
  const unknown = unavailable('Not checked yet.');
  const waiting = unavailable('Needs a YouTube Studio tab in front.');
  const address = connection?.address ?? null;
  const route = address && routeOf(address);
  const inFront = connection?.tab === 'in-front';

  return [
    check(
      'studio-tab',
      'Studio tab detected',
      !connection
        ? unknown
        : inFront
          ? ok('A YouTube Studio tab is in front.')
          : connection.tab === 'not-checked'
            ? unavailable('Cannot be seen without host permission.')
            : unavailable(text(connection.tab === 'none' ? 'no-studio-tab' : 'in-background')),
    ),
    check(
      'host-permission',
      'Host permission granted',
      !connection
        ? unknown
        : connection.siteAccess
          ? ok('Chrome lets the extension see studio.youtube.com tabs.')
          : unavailable(text('no-site-access')),
    ),
    check(
      'script-registered',
      'Content script registered',
      !connection
        ? unknown
        : connection.registered
          ? ok('Chrome will add it to Studio pages loaded from now on.')
          : unavailable(text('not-registered')),
    ),
    check(
      'script-connected',
      'Content script connected',
      !connection
        ? unknown
        : !inFront
          ? waiting
          : connection.script === 'connected'
            ? ok('It answered, is this build, and names the address Chrome reports.')
            : unavailable(
                text(connection.script === 'not-checked' ? 'no-reply' : connection.script),
              ),
    ),
    check(
      'page-address',
      'Page address available',
      !connection
        ? unknown
        : address
          ? ok('Reported by Chrome. A hint only: it proves nothing about the account.')
          : inFront
            ? unavailable(text('address-changed'))
            : waiting,
    ),
    check(
      'page-route',
      'Page route detected',
      address && route
        ? ok(
            `${route}. ${ADDRESS_KIND[addressKindOf(address)]}. What the page shows is not verified.`,
          )
        : address
          ? unavailable('This address names no channel or video.')
          : unavailable('Needs a page address.'),
    ),
  ];
}

export function evaluateReadiness(input: ReadinessInput): Readiness {
  const { connection, identity, authorization, flags, registry } = input;
  // A reader would need the script in the page as well as the address.
  const connected = connection !== null && connectionState(connection) === 'connected';
  const context = connected ? connection.address : null;
  const page = context ? describePage(context, registry) : null;
  const missing = missingScenarios(registry.evidence, PAGE_SCENARIOS);
  const reviewed = new Set(registry.evidence.map((entry) => entry.digest));
  const indicated = registry.indicators.some(
    (i) =>
      i.marker === 'automatic' &&
      i.evidence.length > 0 &&
      i.evidence.every((digest) => reviewed.has(digest)),
  );

  const checks: ReadinessCheck[] = [
    ...browserChecks(connection),
    {
      id: 'page-type',
      group: 'evidence',
      label: 'Page type verified',
      status: page?.pageType ? 'OK' : 'NOT VERIFIED',
      detail: page?.pageType
        ? `Recognised as ${page.pageType}.`
        : page?.problem === 'ambiguous'
          ? 'More than one reader claims this page, so none is used.'
          : 'No verified reader exists for any Studio page.',
    },
    {
      id: 'ui-evidence',
      group: 'evidence',
      label: 'Studio page evidence',
      status: missing.length === 0 ? 'OK' : 'NOT VERIFIED',
      detail:
        missing.length === 0
          ? 'All required page captures are reviewed.'
          : `${PAGE_SCENARIOS.length - missing.length} of ${PAGE_SCENARIOS.length} required captures reviewed.`,
    },
    {
      id: 'indicators',
      group: 'evidence',
      label: 'Automatic-caption indicator',
      status: indicated ? 'OK' : 'NOT VERIFIED',
      detail: 'What marks a track as automatic must come from reviewed evidence.',
    },
    {
      id: 'channel-identity',
      group: 'access',
      label: 'Channel identity verified',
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
      id: 'caption-inspection',
      group: 'access',
      label: 'Caption inspection available',
      status: flags.liveStudioRead ? 'OK' : 'OFF',
      detail: flags.liveStudioRead
        ? 'Switched on in this build.'
        : 'Switched off in this build. No page content is read.',
    },
    {
      id: 'authorization',
      group: 'access',
      label: 'Automation authorization verified',
      status: authorization ? 'OK' : 'NOT VERIFIED',
      detail: authorization
        ? `Recorded ${authorization.recordedOn}.`
        : 'YouTube’s terms bar automated access without permission. None is recorded.',
    },
  ];
  return { liveReadAllowed: checks.every((check) => check.status === 'OK'), checks };
}
