import { CAPABILITY_RECORDS } from '@/core/studio/capability-records';
import { describe, expect, it } from 'vitest';
import type { FeatureFlags } from '@/core/flags';
import { FEATURES } from '@/core/flags';
import { capabilities, chromePermissions } from '@/core/studio/capabilities';
import {
  CONNECTION_TEXT,
  connectionState,
  PROBLEM_TEXT,
  ScriptStateSchema,
  type StudioConnection,
} from '@/core/studio/connection';
import {
  manifestProblems,
  ScenarioSchema,
  type AdapterManifest,
  type StudioDomAdapter,
  type VerifiedEvidence,
} from '@/core/studio/contract';
import { diagnosticReport, chromeVersionOf } from '@/core/studio/diagnostic-report';
import { verifyIdentity, type IdentitySignal } from '@/core/studio/identity';
import {
  evaluateReadiness,
  READ_AUTHORIZATION,
  type ReadinessInput,
} from '@/core/studio/readiness';
import { describePage, markerFrom, routeOf, STUDIO_REGISTRY } from '@/core/studio/registry';
import { NO_STUDIO } from './helpers/services';

const CHANNEL = `UC${'a'.repeat(22)}`;
const OTHER = `UC${'b'.repeat(22)}`;
const hex = (n: number) => n.toString(16).padStart(64, '0');

/** Invented for these tests. Not evidence of anything on YouTube. */
const evidence: VerifiedEvidence[] = ScenarioSchema.options.map((scenario, i) => ({
  digest: hex(i + 1),
  scenario,
  uiLanguage: i % 2 === 0 ? 'en' : 'bn',
  capturedOn: '2026-01-01',
  reviewedOn: '2026-01-02',
}));
const manifest: AdapterManifest = {
  id: 'made-up-for-tests',
  version: 1,
  contract: 1,
  pageType: 'video-subtitles',
  section: 'made-up',
  subject: 'video',
  evidence: evidence.map((e) => e.digest),
  rules: [{ purpose: 'made up', rule: 'x-made-up', evidence: [hex(1)] }],
};
const adapter = (change: Partial<AdapterManifest> = {}): StudioDomAdapter => ({
  manifest: { ...manifest, ...change },
  parse: () => ({ kind: 'unsupported', reason: 'test' }),
});

const IN_FRONT: StudioConnection = {
  ...NO_STUDIO,
  tab: 'in-front',
  address: { evidence: 'url', channelId: CHANNEL, videoId: null, section: 'x' },
  script: 'connected',
};
const NOT_CONNECTED: StudioConnection[] = [
  { ...NO_STUDIO, siteAccess: false, tab: 'not-checked' },
  { ...NO_STUDIO, registered: false },
  NO_STUDIO,
  { ...NO_STUDIO, tab: 'in-background' },
  ...ScriptStateSchema.options
    .filter((script) => script !== 'connected')
    .map((script) => ({ ...IN_FRONT, script })),
];

describe('this build', () => {
  it('has no evidence, no readers, no indicators and no permission', () => {
    expect(STUDIO_REGISTRY).toEqual({ evidence: [], adapters: [], indicators: [] });
    expect(READ_AUTHORIZATION).toBeNull();
    expect(FEATURES).toEqual({ liveStudioRead: false, youtubeApi: false });
  });

  it('never allows live reading, whatever the open page looks like', () => {
    const connections: (StudioConnection | null)[] = [
      null,
      ...NOT_CONNECTED,
      ...[null, CHANNEL].flatMap((channelId) =>
        [null, 'abcdefghijk'].flatMap((videoId) =>
          [null, 'translations', 'videos'].map((section): StudioConnection => ({
            ...IN_FRONT,
            address: { evidence: 'url', channelId, videoId, section },
          })),
        ),
      ),
    ];
    for (const connection of connections) {
      const { liveReadAllowed, checks } = evaluateReadiness({
        connection,
        identity: verifyIdentity({ signals: [], confirmed: null, viewId: 'v' }),
        authorization: READ_AUTHORIZATION,
        flags: FEATURES,
        registry: STUDIO_REGISTRY,
      });
      expect(liveReadAllowed).toBe(false);
      const access = checks.filter((c) => c.group === 'access');
      // However much of a page is detected, nothing about access becomes OK.
      expect(access.some((c) => c.status === 'OK')).toBe(false);
      expect(checks.find((c) => c.id === 'page-type')?.status).toBe('NOT VERIFIED');
      expect(checks.find((c) => c.id === 'ui-evidence')?.status).toBe('NOT VERIFIED');
      expect(checks.find((c) => c.id === 'indicators')?.status).toBe('NOT VERIFIED');
    }
  });

  it('recognises no page type from an address', () => {
    for (const section of ['translations', 'videos', 'subtitles', null]) {
      const page = describePage({ channelId: CHANNEL, videoId: null, section });
      expect(page).toMatchObject({ addressKind: 'channel', pageType: null, problem: 'no-adapter' });
    }
  });

  it('reads no marker from anything', () => {
    for (const feature of ['wording "Automatic"', 'wording "(auto-generated)"', '']) {
      expect(markerFrom(new Set([feature]))).toBeNull();
    }
  });
});

describe('the browser connection', () => {
  const checksFor = (connection: StudioConnection | null) =>
    evaluateReadiness({
      connection,
      identity: verifyIdentity({ signals: [], confirmed: null, viewId: 'v' }),
      authorization: READ_AUTHORIZATION,
      flags: FEATURES,
      registry: STUDIO_REGISTRY,
    }).checks;
  const browser = (connection: StudioConnection | null) =>
    checksFor(connection)
      .filter((c) => c.group === 'browser')
      .map((c) => (c.status === 'OK' ? 'y' : 'n'))
      .join('');

  it('shows nine separate facts, by these names', () => {
    expect(checksFor(null).map((c) => c.label)).toEqual([
      'Studio tab detected',
      'Host permission granted',
      'Content script registered',
      'Content script connected',
      'Page address available',
      'Page route detected',
      'Page type verified',
      'Studio page evidence',
      'Automatic-caption indicator',
      'Channel identity verified',
      'Caption actions you have',
      'Caption inspection available',
      'Automation authorization verified',
    ]);
  });

  // Tab, permission, registered, connected, address, route.
  it.each<[string, StudioConnection | null, string]>([
    ['not checked', null, 'nnnnnn'],
    ['no host permission', { ...NO_STUDIO, siteAccess: false, tab: 'not-checked' }, 'nnynnn'],
    ['not registered', { ...NO_STUDIO, registered: false }, 'nynnnn'],
    ['no Studio tab', NO_STUDIO, 'nyynnn'],
    ['Studio behind', { ...NO_STUDIO, tab: 'in-background' }, 'nyynnn'],
    ['moved on', { ...IN_FRONT, address: null, script: 'address-changed' }, 'yyynnn'],
    ['no content script', { ...IN_FRONT, script: 'no-receiver' }, 'yyynyy'],
    ['frozen', { ...IN_FRONT, script: 'timed-out' }, 'yyynyy'],
    ['another build', { ...IN_FRONT, script: 'other-build' }, 'yyynyy'],
    ['connected', IN_FRONT, 'yyyyyy'],
    [
      'connected, no ID in the address',
      { ...IN_FRONT, address: { evidence: 'url', channelId: null, videoId: null, section: null } },
      'yyyyyn',
    ],
  ])('is shown fact by fact: %s', (_name, connection, expected) => {
    expect(browser(connection)).toBe(expected);
  });

  it('changes nothing about evidence or account access, however far it gets', () => {
    const rest = (connection: StudioConnection | null) =>
      checksFor(connection)
        .filter((c) => c.group !== 'browser')
        .map((c) => c.status);
    const expected = [...Array<string>(5).fill('NOT VERIFIED'), 'OFF', 'NOT VERIFIED'];
    for (const connection of [...NOT_CONNECTED, IN_FRONT, null]) {
      expect(rest(connection)).toEqual(expected);
    }
  });

  it('uses a reader only with the script connected, whatever the address says', () => {
    const registry = { evidence, adapters: [adapter()], indicators: [] };
    const pageType = (script: StudioConnection['script']) =>
      evaluateReadiness({
        connection: {
          ...IN_FRONT,
          script,
          address: { evidence: 'url', channelId: null, videoId: 'abcdefghijk', section: 'made-up' },
        },
        identity: verifyIdentity({ signals: [], confirmed: null, viewId: 'v' }),
        authorization: null,
        flags: FEATURES,
        registry,
      }).checks.find((c) => c.id === 'page-type')?.status;
    expect(pageType('connected')).toBe('OK');
    for (const script of ScriptStateSchema.options.filter((s) => s !== 'connected')) {
      expect(pageType(script), script).toBe('NOT VERIFIED');
    }
  });

  it('is connected only when nothing at all stands in the way', () => {
    expect(connectionState(IN_FRONT)).toBe('connected');
    for (const connection of NOT_CONNECTED) {
      expect(connectionState(connection)).not.toBe('connected');
    }
    expect(connectionState({ ...IN_FRONT, siteAccess: false })).toBe('no-site-access');
    expect(connectionState({ ...IN_FRONT, registered: false })).toBe('not-registered');
    expect(connectionState({ ...IN_FRONT, tab: 'in-background' })).toBe('in-background');
  });

  it('says what to do about every problem, and never that it proves anything', () => {
    for (const [state, { title, next }] of Object.entries({
      ...CONNECTION_TEXT,
      ...PROBLEM_TEXT,
    })) {
      expect(title).toMatch(/\.$/);
      if (state !== 'connected') expect(next, state).toMatch(/\.$/);
      expect(`${title} ${next ?? ''}`).not.toMatch(/verified|your channel|signed in as/i);
    }
  });

  it('shows a route without the ID', () => {
    const route = (channelId: string | null, videoId: string | null, section: string | null) =>
      routeOf({ channelId, videoId, section });
    expect(route(CHANNEL, null, 'videos')).toBe('/channel/…/videos');
    expect(route(null, 'abcdefghijk', 'edit')).toBe('/video/…/edit');
    expect(route(null, 'abcdefghijk', null)).toBe('/video/…');
    expect(route(null, null, null)).toBeNull();
  });
});

describe('permissions and capabilities', () => {
  const site = (connection: StudioConnection | null) =>
    chromePermissions(connection).find((p) => p.label === 'studio.youtube.com')?.status;

  it('reports Chrome site access only as far as it was checked', () => {
    expect(site(null)).toBe('Not checked');
    expect(site({ ...NO_STUDIO, siteAccess: false })).toBe('Blocked');
    for (const connection of [NO_STUDIO, IN_FRONT]) expect(site(connection)).toBe('Granted');
  });

  it('offers detection and work by hand only, and says why', () => {
    const all = capabilities(FEATURES);
    expect(all.filter((c) => c.status === 'Available').map((c) => c.label)).toEqual([
      'Detect a Studio page',
      'Work list for real videos',
      'Removal by hand, recorded track by track',
    ]);
    expect(all.find((c) => c.label === 'Remove real subtitles with a program')?.status).toBe(
      'Not built',
    );
    for (const { why } of all) expect(why.length).toBeGreaterThan(20);
  });

  it('keeps what Studio shows, what works and what is permitted as separate records', () => {
    expect(CAPABILITY_RECORDS.uiDeleteAutomatic.state).toBe('USER-REPORTED');
    expect(CAPABILITY_RECORDS.uiDeleteUploaded.state).toBe('USER-REPORTED');
    // One pilot on one automatic track, reported by the user. It proves nothing about uploaded
    // tracks, about whether the track stays gone, or about a program being allowed to do it.
    expect(CAPABILITY_RECORDS.removalWorksAutomatic.state).toBe('USER-REPORTED');
    expect(CAPABILITY_RECORDS.removalWorksAutomatic.finding).toContain(
      'One automatic Bangla (bn) track',
    );
    expect(CAPABILITY_RECORDS.removalWorksUploaded.state).toBe('NOT VERIFIED');
    expect(CAPABILITY_RECORDS.staysGone.state).toBe('NOT VERIFIED');
    expect(CAPABILITY_RECORDS.automationAuthorized.state).toBe('NOT VERIFIED');
    // Nothing is VERIFIED: every finding so far is what the user reported.
    expect(Object.values(CAPABILITY_RECORDS).map((r) => r.state)).not.toContain('VERIFIED');
    expect(READ_AUTHORIZATION).toBeNull();
    const shown = capabilities(FEATURES).filter((c) => c.status === 'User-reported');
    expect(shown.map((c) => c.label)).toEqual([
      CAPABILITY_RECORDS.uiDeleteAutomatic.question,
      CAPABILITY_RECORDS.uiDeleteUploaded.question,
      CAPABILITY_RECORDS.removalWorksAutomatic.question,
    ]);
  });

  it('never offers removal, even if every flag were on', () => {
    const all = capabilities({ liveStudioRead: true, youtubeApi: true });
    expect(all.find((c) => c.label === 'Remove real subtitles with a program')?.status).toBe(
      'Not built',
    );
  });
});

describe('live reading needs every check', () => {
  const ready: ReadinessInput = {
    connection: {
      ...IN_FRONT,
      address: { evidence: 'url', channelId: null, videoId: 'abcdefghijk', section: 'made-up' },
    },
    identity: { status: 'VERIFIED', channelId: CHANNEL },
    authorization: { basis: 'youtube-written-permission', recordedOn: '2026-01-01' },
    flags: { liveStudioRead: true, youtubeApi: false },
    registry: {
      evidence,
      adapters: [adapter()],
      indicators: [{ marker: 'automatic', feature: 'x', evidence: [hex(1)] }],
    },
  };
  const allowed = (change: Partial<ReadinessInput>) =>
    evaluateReadiness({ ...ready, ...change }).liveReadAllowed;

  it('and only then would it be possible', () => {
    expect(allowed({})).toBe(true);
  });

  const off: FeatureFlags = { liveStudioRead: false, youtubeApi: false };
  it.each<[string, Partial<ReadinessInput>]>([
    ['no connection', { connection: null }],
    ['a silent tab', { connection: { ...IN_FRONT, script: 'no-receiver' } }],
    ['an unverified channel', { identity: { status: 'NOT VERIFIED', reason: '' } }],
    ['no permission', { authorization: null }],
    ['the flag off', { flags: off }],
    ['no evidence', { registry: { ...ready.registry, evidence: [] } }],
    ['one capture missing', { registry: { ...ready.registry, evidence: evidence.slice(1) } }],
    ['no reader', { registry: { ...ready.registry, adapters: [] } }],
    ['no indicator', { registry: { ...ready.registry, indicators: [] } }],
    [
      'an indicator without reviewed evidence',
      {
        registry: {
          ...ready.registry,
          indicators: [{ marker: 'automatic', feature: 'x', evidence: [hex(999)] }],
        },
      },
    ],
    [
      'only creator indicators',
      {
        registry: {
          ...ready.registry,
          indicators: [{ marker: 'creator', feature: 'x', evidence: [hex(1)] }],
        },
      },
    ],
  ])('is refused with %s', (_name, change) => {
    expect(allowed(change)).toBe(false);
  });
});

describe('adapter contract', () => {
  it('accepts a manifest only when reviewed evidence backs all of it', () => {
    expect(manifestProblems(manifest, evidence)).toEqual([]);
    expect(manifestProblems(manifest, [])).not.toEqual([]);
  });

  it.each<[string, unknown]>([
    ['no rules', { ...manifest, rules: [] }],
    ['a rule without evidence', { ...manifest, rules: [{ ...manifest.rules[0], evidence: [] }] }],
    [
      'a rule citing evidence nobody reviewed',
      { ...manifest, rules: [{ ...manifest.rules[0], evidence: [hex(500)] }] },
    ],
    ['another contract version', { ...manifest, contract: 2 }],
    ['an unknown page type', { ...manifest, pageType: 'guess' }],
    ['extra fields', { ...manifest, click: true }],
    ['nothing', null],
  ])('refuses %s', (_name, raw) => {
    expect(manifestProblems(raw, evidence)).not.toEqual([]);
  });

  it('names each piece of evidence that nobody reviewed, even beside enough that was', () => {
    const extra = { ...manifest, evidence: [...manifest.evidence, hex(900)] };
    expect(manifestProblems(extra, evidence)).toEqual([
      `Cites evidence that is not verified: ${hex(900)}.`,
    ]);
  });

  it('needs every scenario and two interface languages', () => {
    for (const missing of evidence.filter((e) =>
      /only|both|several|no-sub|proc/.test(e.scenario),
    )) {
      const rest = manifest.evidence.filter((d) => d !== missing.digest);
      const rules = [{ purpose: 'made up', rule: 'x', evidence: [rest[0] ?? ''] }];
      expect(manifestProblems({ ...manifest, evidence: rest, rules }, evidence)).toContain(
        `No evidence of: ${missing.scenario}.`,
      );
    }
    const english = evidence.map((e) => ({ ...e, uiLanguage: 'en-GB' }));
    expect(manifestProblems(manifest, english)).toEqual([
      'Needs evidence in 2 interface languages.',
    ]);
  });

  it('uses the newest version, and none when two readers disagree', () => {
    const context = { channelId: null, videoId: 'abcdefghijk', section: 'made-up' };
    const pick = (...adapters: StudioDomAdapter[]) => describePage(context, { adapters, evidence });
    expect(pick(adapter(), adapter({ version: 3 }), adapter({ version: 2 }))).toMatchObject({
      pageType: 'video-subtitles',
      adapter: { manifest: { version: 3 } },
    });
    expect(pick(adapter(), adapter({ id: 'another-one' }))).toMatchObject({
      adapter: null,
      problem: 'ambiguous',
    });
    // An adapter whose evidence is not reviewed is ignored, not used as a fallback.
    expect(pick(adapter({ evidence: [hex(77)] })).problem).toBe('no-adapter');
    const elsewhere = { ...context, section: 'other' };
    expect(describePage(elsewhere, { adapters: [adapter()], evidence }).adapter).toBeNull();
  });
});

describe('verified indicators', () => {
  const indicators = [
    { marker: 'automatic', feature: 'A', evidence: [hex(1)] },
    { marker: 'creator', feature: 'C', evidence: [hex(2)] },
    { marker: 'automatic', feature: 'unreviewed', evidence: [hex(999)] },
    { marker: 'automatic', feature: 'uncited', evidence: [] },
  ] as const;
  const read = (...features: string[]) => markerFrom(new Set(features), { indicators, evidence });

  it('count only with reviewed evidence, and cancel out when they disagree', () => {
    expect(read('A', 'x')).toBe('automatic');
    expect(read('C')).toBe('creator');
    expect(read('A', 'C')).toBeNull();
    expect(read('unreviewed')).toBeNull();
    expect(read('uncited')).toBeNull();
    expect(read()).toBeNull();
  });
});

describe('channel identity', () => {
  const signal = (
    kind: IdentitySignal['kind'],
    channelId = CHANNEL,
    viewId = 'v1',
  ): IdentitySignal => ({ kind, channelId, viewId });
  const proof = [signal('page-identifier'), signal('account-menu')];
  const confirmed = { channelId: CHANNEL, viewId: 'v1' };
  const verify = (signals: IdentitySignal[], c: typeof confirmed | null = confirmed, v = 'v1') =>
    verifyIdentity({ signals, confirmed: c, viewId: v }).status;

  it('needs two independent signals from this view, agreeing, and confirmed by the user', () => {
    expect(verify(proof)).toBe('VERIFIED');
  });

  it.each<[string, IdentitySignal[], typeof confirmed | null, string]>([
    ['an address alone', [signal('address')], confirmed, 'v1'],
    ['an address and one signal', [signal('address'), signal('account-menu')], confirmed, 'v1'],
    ['the same signal twice', [signal('account-menu'), signal('account-menu')], confirmed, 'v1'],
    ['no confirmation', proof, null, 'v1'],
    ['another channel confirmed', proof, { ...confirmed, channelId: OTHER }, 'v1'],
    ['a confirmation from an earlier view', proof, { ...confirmed, viewId: 'v0' }, 'v1'],
    ['signals from an earlier view', proof, { ...confirmed, viewId: 'v2' }, 'v2'],
    ['signals that disagree', [...proof, signal('account-menu', OTHER)], confirmed, 'v1'],
    ['an address that disagrees', [...proof, signal('address', OTHER)], confirmed, 'v1'],
    [
      'an invalid channel ID',
      [signal('page-identifier', 'x'), signal('account-menu', 'x')],
      { channelId: 'x', viewId: 'v1' },
      'v1',
    ],
    ['nothing', [], confirmed, 'v1'],
  ])('is not verified by %s', (_name, signals, c, view) => {
    expect(verify(signals, c, view)).toBe('NOT VERIFIED');
  });
});

describe('diagnostic report', () => {
  it('contains no channel, video, or page details', () => {
    const connection: StudioConnection = {
      ...IN_FRONT,
      address: { evidence: 'url', channelId: CHANNEL, videoId: 'abcdefghijk', section: 'videos' },
    };
    const readiness = evaluateReadiness({
      connection,
      identity: { status: 'VERIFIED', channelId: CHANNEL },
      authorization: null,
      flags: FEATURES,
      registry: STUDIO_REGISTRY,
    });
    const text = JSON.stringify(
      diagnosticReport({
        generatedAt: '2026-01-01T00:00:00.000Z',
        appVersion: '1.0.0',
        chromeVersion: chromeVersionOf('Mozilla/5.0 (X) Chrome/140.0.1.2 Safari/537.36'),
        permissions: [],
        hosts: [],
        flags: FEATURES,
        connection,
        problem: null,
        panelBuild: 'testbuild',
        readiness,
        storage: null,
      }),
    );
    expect(text).not.toMatch(/UCa|abcdefghijk|Mozilla/);
    expect(JSON.parse(text)).toMatchObject({
      connection: { state: 'connected', script: 'connected', route: '/channel/…/videos' },
      chromeVersion: '140',
      liveReadAllowed: false,
    });
    expect(chromeVersionOf('something else')).toBeNull();
  });
});
