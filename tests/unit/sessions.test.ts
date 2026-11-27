import { describe, expect, it } from 'vitest';
import { createRouter } from '@/background/router';
import type { Command } from '@/core/messaging/protocol';
import type { StudioConnection } from '@/core/studio/connection';
import { RemovalSchema, workStateOf, type TrackNote, type WorkItem } from '@/core/worklist/models';
import { tracksCsv } from '@/core/worklist/report';
import {
  openTargets,
  pilotPassed,
  planSession,
  type Session,
  type SessionFilter,
} from '@/core/worklist/session';
import { NO_STUDIO, testServices } from './helpers/services';

const AT = '2026-11-27T10:00:00.000Z';
const CHANNEL = `UC${'m'.repeat(22)}`;
const OTHER = `UC${'o'.repeat(22)}`;
const id = (n: number) => `made-up${String(n).padStart(4, '0')}`;
const ALL: SessionFilter = { languages: null, kinds: null, backedUpOnly: false, only: null };

const track = (n: number, change: Partial<TrackNote> = {}): TrackNote => ({
  n,
  language: 'en',
  kind: 'automatic',
  label: '',
  backup: null,
  removal: null,
  recheck: null,
  ...change,
});
const item = (n: number, tracks: TrackNote[]): WorkItem => ({
  videoId: id(n),
  source: 'live',
  addedAt: AT,
  review: {
    finding: 'both',
    basis: 'not-sure',
    languages: tracks.map((t) => t.language),
    checkedAt: AT,
    tracks,
  },
});
const removal = (
  outcome: 'removed' | 'not-removed' | 'uncertain',
  sessionId: string = crypto.randomUUID(),
) =>
  RemovalSchema.parse({
    outcome,
    sessionId,
    at: AT,
    absent: outcome === 'removed',
    othersUnchanged: outcome === 'removed',
    videoUnchanged: outcome === 'removed',
  });

describe('planning a session', () => {
  const items = [
    item(1, [track(1), track(2, { kind: 'uploaded', language: 'bn', backup: 'downloaded' })]),
    item(2, [
      track(1, { kind: 'unknown', language: 'hi' }),
      track(2, { removal: removal('removed') }),
      track(3, { removal: removal('uncertain') }),
      track(4, { removal: removal('not-removed') }),
    ]),
  ];

  it('includes every kind alike, and counts each for the approval', () => {
    const plan = planSession(items, ALL);
    expect(plan.targets).toEqual([
      { videoId: id(1), n: 1 },
      { videoId: id(1), n: 2 },
      { videoId: id(2), n: 1 },
      { videoId: id(2), n: 4 },
    ]);
    expect(plan.scope).toMatchObject({
      videos: 2,
      tracks: 4,
      kinds: { automatic: 2, uploaded: 1, unknown: 1 },
      withoutBackup: 3,
    });
    // Removed once already, or not settled yet: not planned again.
    expect(plan.left).toMatchObject({ removed: 1, uncertain: 1 });
  });

  it('narrows only as asked, and a different scope has a different digest', () => {
    const uploaded = planSession(items, { ...ALL, kinds: ['uploaded'] });
    expect(uploaded.targets).toEqual([{ videoId: id(1), n: 2 }]);
    expect(planSession(items, { ...ALL, languages: ['hi'] }).scope.tracks).toBe(1);
    expect(planSession(items, { ...ALL, backedUpOnly: true }).scope.tracks).toBe(1);
    expect(planSession(items, { ...ALL, only: [{ videoId: id(2), n: 1 }] }).scope.tracks).toBe(1);
    expect(uploaded.scope.digest).not.toBe(planSession(items, ALL).scope.digest);
  });

  it('counts tracks listed only by language in older notes as not plannable', () => {
    const base = item(3, []);
    if (!base.review) throw new Error('no review');
    const old: WorkItem = { ...base, review: { ...base.review, languages: ['en', 'bn'] } };
    expect(planSession([old], ALL).left.unlisted).toBe(2);
  });
});

describe('what a person recorded', () => {
  it('counts as removed only with every check made', () => {
    expect(() => RemovalSchema.parse({ ...removal('removed'), videoUnchanged: false })).toThrow();
    expect(() => RemovalSchema.parse({ ...removal('removed'), absent: false })).toThrow();
    expect(() => RemovalSchema.parse({ ...removal('uncertain'), absent: true })).not.toThrow();
  });

  it('gives each video a state, with doubt winning over progress', () => {
    const state = (tracks: TrackNote[]) => workStateOf(item(1, tracks));
    expect(state([track(1)])).toBe('pending');
    expect(state([track(1, { removal: removal('removed') })])).toBe('removed');
    expect(state([track(1, { removal: removal('removed') }), track(2)])).toBe('pending');
    expect(state([track(1, { removal: removal('not-removed') })])).toBe('failed');
    expect(
      state([
        track(1, { removal: removal('not-removed') }),
        track(2, { removal: removal('uncertain') }),
      ]),
    ).toBe('review');
    expect(state([track(1, { recheck: { at: AT, result: 'reappeared' } })])).toBe('review');
  });

  it('exports every check, and who made it', () => {
    const csv = tracksCsv([item(1, [track(1, { removal: removal('removed') }), track(2)])]);
    const [head, first, second] = csv.trim().split('\r\n');
    expect(head).toContain('gone_after_reload');
    expect(first).toMatch(/,removed,true,true,true,.*,person$/);
    expect(second).toMatch(/,,,,,,,,,false,0,$/);
  });
});

describe('a pilot', () => {
  const session = (state: Session['state'], targets = [{ videoId: id(1), n: 1 }]): Session => ({
    sessionId: crypto.randomUUID(),
    kind: 'pilot',
    channelId: CHANNEL,
    state,
    filter: { ...ALL, only: targets },
    scope: planSession([], ALL).scope,
    targets,
    createdAt: AT,
    updatedAt: AT,
  });

  it('passes only when finished with its track removed and checked in that session', () => {
    const s = session('finished');
    const done = item(1, [track(1, { removal: removal('removed', s.sessionId) })]);
    expect(pilotPassed([s], [done])).toBe(true);
    expect(pilotPassed([{ ...s, state: 'cancelled' }], [done])).toBe(false);
    const elsewhere = item(1, [track(1, { removal: removal('removed') })]);
    expect(pilotPassed([s], [elsewhere])).toBe(false);
    const notSure = item(1, [track(1, { removal: removal('uncertain', s.sessionId) })]);
    expect(pilotPassed([s], [notSure])).toBe(false);
    expect(pilotPassed([{ ...s, kind: 'batch' }], [done])).toBe(false);
    expect(openTargets(s, [done])).toEqual([]);
    expect(openTargets(s, [item(1, [track(1)])])).toHaveLength(1);
  });
});

describe('session commands', () => {
  /** A Studio tab whose address can be changed, as if the user opened another page. */
  function setup() {
    let address: StudioConnection['address'] = null;
    const made = testServices({
      readStudioConnection: () =>
        Promise.resolve({
          ...NO_STUDIO,
          tab: address ? 'in-front' : 'none',
          script: address ? 'connected' : 'not-checked',
          address,
        } satisfies StudioConnection),
    });
    const dispatch = createRouter(made.services);
    const send = async (command: Command) => {
      const response = await dispatch(command, true);
      if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.data;
    };
    const atVideo = (n: number) => {
      address = { evidence: 'url', channelId: null, videoId: id(n), section: 'made-up' };
    };
    const atChannel = (channelId = CHANNEL) => {
      address = { evidence: 'url', channelId, videoId: null, section: 'made-up' };
    };
    return { ...made, send, atVideo, atChannel };
  }

  async function noted(env: ReturnType<typeof setup>) {
    await env.services.worklist.add([id(1), id(2)], AT);
    for (const n of [1, 2]) {
      env.atVideo(n);
      await env.send({
        type: 'worklist.review',
        videoId: id(n),
        finding: 'both',
        basis: 'not-sure',
        languages: ['en', 'en'],
        tracks: [
          { n: 1, language: 'en', kind: 'automatic', label: '', backup: null },
          { n: 2, language: 'en', kind: 'uploaded', label: '', backup: 'downloaded' },
        ],
      });
    }
  }
  const scopeOf = async (env: ReturnType<typeof setup>, filter: SessionFilter) =>
    planSession(await env.services.worklist.list(), filter).scope;
  const pilotFilter: SessionFilter = { ...ALL, only: [{ videoId: id(1), n: 1 }] };
  const checks = { absent: true, othersUnchanged: true, videoUnchanged: true };

  async function pilot(env: ReturnType<typeof setup>) {
    env.atChannel();
    await env.send({ type: 'worklist.bindChannel' });
    const expected = await scopeOf(env, pilotFilter);
    const session = (await env.send({
      type: 'worklist.startSession',
      kind: 'pilot',
      filter: pilotFilter,
      expected,
    })) as Session;
    env.atVideo(1);
    await env.send({
      type: 'worklist.recordRemoval',
      sessionId: session.sessionId,
      videoId: id(1),
      n: 1,
      outcome: 'removed',
      ...checks,
    });
    return session;
  }

  it('need a tied channel, its page in front, and the exact scope that was shown', async () => {
    const env = setup();
    await noted(env);
    const expected = await scopeOf(env, pilotFilter);
    const start = {
      type: 'worklist.startSession',
      kind: 'pilot',
      filter: pilotFilter,
      expected,
    } as const;
    env.atChannel();
    await expect(env.send(start)).rejects.toThrow('CHANNEL_UNCONFIRMED');
    await env.send({ type: 'worklist.bindChannel' });
    env.atVideo(1);
    await expect(env.send(start)).rejects.toThrow('CHANNEL_UNCONFIRMED');
    env.atChannel(OTHER);
    await expect(env.send(start)).rejects.toThrow('CHANNEL_UNCONFIRMED');
    env.atChannel();
    await expect(env.send({ ...start, expected: { ...expected, tracks: 2 } })).rejects.toThrow(
      'scope changed',
    );
    await expect(env.send({ ...start, filter: { ...pilotFilter, only: null } })).rejects.toThrow(
      'exactly one track',
    );
    await env.services.settings.update({ emergencyStop: true });
    await expect(env.send(start)).rejects.toThrow('EMERGENCY_STOP');
    await env.services.settings.update({ emergencyStop: false });
    await expect(env.send(start)).resolves.toMatchObject({ kind: 'pilot', state: 'active' });
    // Only one session at a time.
    await expect(env.send(start)).rejects.toThrow('open session');
  });

  it('refuse a batch before a pilot has passed, then allow one covering every kind', async () => {
    const env = setup();
    await noted(env);
    env.atChannel();
    await env.send({ type: 'worklist.bindChannel' });
    const batch = async () =>
      env.send({
        type: 'worklist.startSession',
        kind: 'batch',
        filter: ALL,
        expected: await scopeOf(env, ALL),
      });
    await expect(batch()).rejects.toThrow('pilot');
    await pilot(env);
    env.atChannel();
    const session = (await batch()) as Session;
    expect(session.scope).toMatchObject({ tracks: 3, kinds: { automatic: 1, uploaded: 2 } });
  });

  it('record only what is in scope, once, for the video in front, never while stopped', async () => {
    const env = setup();
    await noted(env);
    const session = await pilot(env);
    const record = (n: number, videoId = id(1)) =>
      env.send({
        type: 'worklist.recordRemoval',
        sessionId: session.sessionId,
        videoId,
        n,
        outcome: 'removed',
        ...checks,
      });
    // The pilot finished itself with its one track.
    expect((await env.services.worklist.session(session.sessionId)).state).toBe('finished');
    await expect(record(1)).rejects.toThrow('INVALID_STATE');

    env.atChannel();
    const expected = await scopeOf(env, ALL);
    const batch = (await env.send({
      type: 'worklist.startSession',
      kind: 'batch',
      filter: ALL,
      expected,
    })) as Session;
    const recordIn = (n: number, videoId: string, change = {}) =>
      env.send({
        type: 'worklist.recordRemoval',
        sessionId: batch.sessionId,
        videoId,
        n,
        outcome: 'removed',
        ...checks,
        ...change,
      });
    env.atVideo(2);
    await expect(recordIn(1, id(1))).rejects.toThrow('Another video');
    await expect(recordIn(2, id(2), { videoUnchanged: false })).rejects.toThrow();
    await env.send({ type: 'safety.engageStop' });
    await expect(recordIn(2, id(2))).rejects.toThrow('EMERGENCY_STOP');
    expect((await env.services.worklist.session(batch.sessionId)).state).toBe('paused');
    await env.send({ type: 'safety.releaseStop' });
    // Releasing resumes nothing.
    await expect(recordIn(2, id(2))).rejects.toThrow('paused');
    await env.send({ type: 'worklist.resumeSession', sessionId: batch.sessionId });
    await recordIn(2, id(2));
    await expect(recordIn(2, id(2))).rejects.toThrow('already recorded');
    // A track that is not in scope cannot be recorded, even if the video is open.
    await expect(recordIn(3, id(2))).rejects.toThrow();
    expect(JSON.stringify(await env.services.logs.recent(100))).not.toContain(id(2));
  });

  it('refuse a listed track outside the approved scope, and any record while stopped', async () => {
    const env = setup();
    await noted(env);
    await pilot(env);
    env.atChannel();
    const filter: SessionFilter = { ...ALL, kinds: ['uploaded'] };
    const batch = (await env.send({
      type: 'worklist.startSession',
      kind: 'batch',
      filter,
      expected: await scopeOf(env, filter),
    })) as Session;
    env.atVideo(2);
    const record = (n: number) =>
      env.send({
        type: 'worklist.recordRemoval',
        sessionId: batch.sessionId,
        videoId: id(2),
        n,
        outcome: 'removed',
        ...checks,
      });
    // Track 1 is automatic: listed and open, but not what was approved.
    await expect(record(1)).rejects.toThrow('not in the approved scope');
    // A stop that reached storage only, with the session still active, blocks the record too.
    await env.services.settings.update({ emergencyStop: true });
    expect((await env.services.worklist.session(batch.sessionId)).state).toBe('active');
    await expect(record(2)).rejects.toThrow('EMERGENCY_STOP');
    await env.send({ type: 'worklist.pauseSession', sessionId: batch.sessionId });
    await expect(
      env.send({ type: 'worklist.resumeSession', sessionId: batch.sessionId }),
    ).rejects.toThrow('EMERGENCY_STOP');
    await env.services.settings.update({ emergencyStop: false });
    await env.send({ type: 'worklist.resumeSession', sessionId: batch.sessionId });
    await record(2);
  });

  it('settle "not sure" only by looking again, and reopen a track that came back', async () => {
    const env = setup();
    await noted(env);
    const session = await pilot(env);
    env.atChannel();
    const batch = (await env.send({
      type: 'worklist.startSession',
      kind: 'batch',
      filter: ALL,
      expected: await scopeOf(env, ALL),
    })) as Session;
    env.atVideo(2);
    await env.send({
      type: 'worklist.recordRemoval',
      sessionId: batch.sessionId,
      videoId: id(2),
      n: 1,
      outcome: 'uncertain',
      absent: true,
      othersUnchanged: false,
      videoUnchanged: true,
    });
    const tracks = async (n: number) =>
      (await env.services.worklist.list()).find((i) => i.videoId === id(n))?.review?.tracks ?? [];
    expect(planSession(await env.services.worklist.list(), ALL).left.uncertain).toBe(1);
    await env.send({ type: 'worklist.resolve', videoId: id(2), n: 1, ...checks });
    expect((await tracks(2))[0]?.removal?.outcome).toBe('removed');
    await expect(
      env.send({ type: 'worklist.resolve', videoId: id(2), n: 1, ...checks }),
    ).rejects.toThrow('Only an uncertain');

    env.atVideo(1);
    await env.send({ type: 'worklist.recheck', videoId: id(1), n: 1, result: 'reappeared' });
    expect((await tracks(1))[0]).toMatchObject({
      removal: null,
      recheck: { result: 'reappeared' },
    });
    expect(planSession(await env.services.worklist.list(), ALL).targets).toContainEqual({
      videoId: id(1),
      n: 1,
    });
    expect(session.kind).toBe('pilot');
  });

  it('keep the record: a note with a removal cannot be rewritten, removed or emptied away', async () => {
    const env = setup();
    await noted(env);
    await pilot(env);
    env.atVideo(1);
    await expect(env.send({ type: 'worklist.undo', videoId: id(1) })).rejects.toThrow('stays');
    await expect(env.send({ type: 'worklist.remove', videoId: id(1) })).rejects.toThrow('stays');
    env.atChannel();
    await env.send({
      type: 'worklist.startSession',
      kind: 'batch',
      filter: ALL,
      expected: await scopeOf(env, ALL),
    });
    await expect(env.send({ type: 'worklist.clear' })).rejects.toThrow('open session');
    await expect(env.send({ type: 'worklist.bindChannel' })).rejects.toThrow('open session');
  });

  it('change nothing about removal by a program: it stays locked', async () => {
    const env = setup();
    await noted(env);
    await pilot(env);
    const status = (await env.send({ type: 'system.status' })) as {
      safety: { removalAllowed: boolean };
    };
    expect(status.safety.removalAllowed).toBe(false);
  });
});
