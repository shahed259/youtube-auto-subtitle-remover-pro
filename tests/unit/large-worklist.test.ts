import { describe, expect, it } from 'vitest';
import { createRouter } from '@/background/router';
import type { Command } from '@/core/messaging/protocol';
import type { StudioConnection } from '@/core/studio/connection';
import { checkWorklist, sessionHistory, summarize } from '@/core/worklist/dashboard';
import {
  dueCheckpoint,
  hasRecords,
  RemovalSchema,
  workStateOf,
  type TrackKind,
  type TrackNote,
  type WorkItem,
} from '@/core/worklist/models';
import { looksMalformed, parseTable, videosInColumn } from '@/core/worklist/parse';
import { backupOf, readBackup, reportJson } from '@/core/worklist/report';
import {
  BATCH_SIZES,
  openTargets,
  pilotPassed,
  planSession,
  type Session,
  type SessionFilter,
} from '@/core/worklist/session';
import { MaintenanceRepository } from '@/data/maintenance';
import { WorklistRepository } from '@/data/worklist-repository';
import { NO_STUDIO, testDb, testServices } from './helpers/services';

/**
 * The work list at the size of a real channel and beyond. Everything here is records only: nothing
 * touches YouTube, and every "removal" is a person's record made up for the test.
 */

const AT = '2026-11-27T10:00:00.000Z';
const DAY = 86_400_000;
const later = (days: number) => new Date(Date.parse(AT) + days * DAY).toISOString();
const CHANNEL = `UC${'m'.repeat(22)}`;
const OTHER = `UC${'o'.repeat(22)}`;
const id = (n: number) => `made-up${String(n).padStart(4, '0')}`;
const ALL: SessionFilter = { languages: null, kinds: null, backedUpOnly: false, only: null };
const checks = { absent: true, othersUnchanged: true, videoUnchanged: true };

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
const removal = (outcome: 'removed' | 'not-removed' | 'uncertain', at = AT) =>
  RemovalSchema.parse({
    outcome,
    sessionId: crypto.randomUUID(),
    at,
    absent: outcome === 'removed',
    othersUnchanged: outcome === 'removed',
    videoUnchanged: outcome === 'removed',
  });

const LANGS = ['en', 'bn', 'hi', 'ar', 'es'] as const;
/**
 * A made-up channel: a tenth without subtitles, some still processing, the rest with one to four
 * tracks of mixed kinds and languages, some languages twice with different names.
 */
function dataset(size: number): WorkItem[] {
  return Array.from({ length: size }, (_, i): WorkItem => {
    const videoId = id(i);
    if (i % 10 === 0) {
      return {
        videoId,
        source: 'live',
        addedAt: AT,
        review: { finding: 'none', basis: 'not-sure', languages: [], checkedAt: AT, tracks: [] },
      };
    }
    if (i % 37 === 0) return { videoId, source: 'live', addedAt: AT, review: null };
    const count = 1 + (i % 4);
    const kinds: TrackKind[] = ['automatic', 'uploaded', 'unknown'];
    const tracks = Array.from({ length: count }, (_, k) =>
      track(k + 1, {
        language: LANGS[(i + k) % LANGS.length] ?? 'en',
        kind: kinds[(i + k) % 3] ?? 'automatic',
        label: `name ${k + 1}`,
        backup: k % 2 === 0 ? 'downloaded' : null,
      }),
    );
    return {
      videoId,
      source: 'live',
      addedAt: AT,
      review: {
        finding: 'both',
        basis: 'not-sure',
        languages: tracks.map((t) => t.language),
        checkedAt: AT,
        tracks,
      },
    };
  });
}

/** Records every target of a plan as removed by a person, as a session would. */
function recordAll(items: WorkItem[], targets: { videoId: string; n: number }[]): WorkItem[] {
  const wanted = new Set(targets.map((t) => `${t.videoId}#${t.n}`));
  return items.map((item) =>
    item.review?.tracks
      ? {
          ...item,
          review: {
            ...item.review,
            tracks: item.review.tracks.map((t) =>
              wanted.has(`${item.videoId}#${t.n}`) ? { ...t, removal: removal('removed') } : t,
            ),
          },
        }
      : item,
  );
}

describe('later looks after a removal', () => {
  const removed = (history: TrackNote['history'] = []) =>
    track(1, { removal: removal('removed'), history });

  it('fall due after a day, a week and a month, and a later look covers the earlier ones', () => {
    expect(dueCheckpoint(removed(), later(0.5))).toBeNull();
    expect(dueCheckpoint(removed(), later(1))?.id).toBe('day');
    expect(dueCheckpoint(removed(), later(8))?.id).toBe('week');
    expect(dueCheckpoint(removed(), later(31))?.id).toBe('month');
    const lookedAtDay = removed([
      { at: later(1), what: 'still-absent', sessionId: null, checkpoint: 'day' },
    ]);
    expect(dueCheckpoint(lookedAtDay, later(2))).toBeNull();
    expect(dueCheckpoint(lookedAtDay, later(7))?.id).toBe('week');
    const lookedAtWeek = removed([
      { at: later(9), what: 'still-absent', sessionId: null, checkpoint: 'week' },
    ]);
    expect(dueCheckpoint(lookedAtWeek, later(10))).toBeNull();
    expect(dueCheckpoint(lookedAtWeek, later(30))?.id).toBe('month');
  });

  it('count a look at a later point for the earlier ones too, in restored histories', () => {
    const weekFirst = removed([
      { at: later(2), what: 'still-absent', sessionId: null, checkpoint: 'week' },
    ]);
    expect(dueCheckpoint(weekFirst, later(3))).toBeNull();
  });

  it('are planned only for a removed track, and a look from before the removal does not count', () => {
    expect(dueCheckpoint(track(1), later(40))).toBeNull();
    expect(dueCheckpoint(track(1, { removal: removal('uncertain') }), later(40))).toBeNull();
    const old = removed([
      { at: later(-5), what: 'still-absent', sessionId: null, checkpoint: 'month' },
    ]);
    expect(dueCheckpoint(old, later(1))?.id).toBe('day');
  });

  it('are recorded with their checkpoint, as still gone, came back, not sure or needs review', async () => {
    const list = new WorklistRepository(testDb());
    await list.add([id(1)], AT);
    await list.review(id(1), {
      finding: 'automatic-only',
      basis: 'not-sure',
      languages: ['bn'],
      checkedAt: AT,
      tracks: [track(1, { language: 'bn' })],
    });
    const session: Session = {
      sessionId: crypto.randomUUID(),
      kind: 'pilot',
      channelId: CHANNEL,
      state: 'active',
      filter: { ...ALL, only: [{ videoId: id(1), n: 1 }] },
      scope: planSession([], ALL).scope,
      targets: [{ videoId: id(1), n: 1 }],
      createdAt: AT,
      updatedAt: AT,
    };
    await list.startSession(session);
    await list.recordRemoval(session.sessionId, id(1), 1, {
      outcome: 'removed',
      at: AT,
      ...checks,
    });
    const first = async () => (await list.list())[0];
    const t = async () => (await first())?.review?.tracks?.[0];

    await list.recheck(id(1), 1, 'still-absent', later(1));
    expect((await t())?.recheck).toEqual({
      at: later(1),
      result: 'still-absent',
      checkpoint: 'day',
    });
    await list.recheck(id(1), 1, 'uncertain', later(8));
    expect(workStateOf((await first()) as WorkItem)).toBe('review');
    await list.recheck(id(1), 1, 'needs-review', later(8.5));
    expect((await t())?.recheck?.checkpoint).toBe('other');
    expect(workStateOf((await first()) as WorkItem)).toBe('review');
    await list.recheck(id(1), 1, 'still-absent', later(31));
    expect(workStateOf((await first()) as WorkItem)).toBe('removed');
    expect((await t())?.history?.map((e) => [e.what, e.checkpoint])).toEqual([
      ['removed', null],
      ['still-absent', 'day'],
      ['look-uncertain', 'week'],
      ['needs-review', 'other'],
      ['still-absent', 'month'],
    ]);
  });
});

describe('history and doubt, through the commands', () => {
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

  async function prepared() {
    const env = setup();
    const { worklist } = env.services;
    await worklist.add([id(1), id(2)], AT);
    for (const n of [1, 2]) {
      env.atVideo(n);
      await env.send({
        type: 'worklist.review',
        videoId: id(n),
        finding: 'both',
        basis: 'not-sure',
        languages: ['bn', 'en'],
        tracks: [
          { n: 1, language: 'bn', kind: 'automatic', label: '', backup: 'not-needed' },
          { n: 2, language: 'en', kind: 'uploaded', label: '', backup: 'downloaded' },
        ],
      });
    }
    env.atChannel();
    await env.send({ type: 'worklist.bindChannel' });
    const start = async (kind: 'pilot' | 'batch', filter: SessionFilter) => {
      env.atChannel();
      return (await env.send({
        type: 'worklist.startSession',
        kind,
        filter,
        expected: planSession(await worklist.list(), filter).scope,
      })) as Session;
    };
    const record = async (session: Session, video: number, n: number) => {
      env.atVideo(video);
      return env.send({
        type: 'worklist.recordRemoval',
        sessionId: session.sessionId,
        videoId: id(video),
        n,
        outcome: 'removed',
        ...checks,
      });
    };
    const pilot = await start('pilot', { ...ALL, only: [{ videoId: id(1), n: 1 }] });
    await record(pilot, 1, 1);
    const trackOf = async (video: number, n: number) =>
      (await worklist.list())
        .find((i) => i.videoId === id(video))
        ?.review?.tracks?.find((t) => t.n === n);
    const itemOf = async (video: number) =>
      (await worklist.list()).find((i) => i.videoId === id(video)) as WorkItem;
    return { ...env, start, record, trackOf, itemOf, pilot };
  }

  it('keep a removal on file after it came back, and a new removal settles the video again', async () => {
    const env = await prepared();
    env.atVideo(1);
    await env.send({ type: 'worklist.recheck', videoId: id(1), n: 1, result: 'reappeared' });
    expect(await env.trackOf(1, 1)).toMatchObject({ removal: null });
    expect((await env.trackOf(1, 1))?.history?.map((e) => e.what)).toEqual([
      'removed',
      'reappeared',
    ]);
    expect(workStateOf(await env.itemOf(1))).toBe('review');

    const batch = await env.start('batch', { ...ALL, videoLimit: 10 });
    expect(batch.targets).toContainEqual({ videoId: id(1), n: 1 });
    await env.record(batch, 1, 1);
    await env.record(batch, 1, 2);
    const t = await env.trackOf(1, 1);
    expect(t?.recheck).toBeNull();
    expect(t?.history?.map((e) => e.what)).toEqual(['removed', 'reappeared', 'removed']);
    expect(workStateOf(await env.itemOf(1))).toBe('removed');
    // Both removals count for the session that recorded them.
    const history = sessionHistory(
      await env.services.worklist.sessions(),
      await env.services.worklist.list(),
    );
    expect(history.find((h) => h.sessionId === env.pilot.sessionId)?.removed).toBe(1);
    expect(history.find((h) => h.sessionId === batch.sessionId)).toMatchObject({ removed: 2 });
  });

  it('set a track aside: never planned, never recorded, and the video needs a look', async () => {
    const env = await prepared();
    env.atVideo(2);
    await env.send({ type: 'worklist.setAside', videoId: id(2), n: 2, aside: true });
    await expect(
      env.send({ type: 'worklist.setAside', videoId: id(2), n: 2, aside: true }),
    ).rejects.toThrow('already');
    expect(workStateOf(await env.itemOf(2))).toBe('review');
    const plan = planSession(await env.services.worklist.list(), ALL);
    expect(plan.left.aside).toBe(1);
    expect(plan.targets).not.toContainEqual({ videoId: id(2), n: 2 });

    // Set aside after approval: it leaves the session's open work, and cannot be recorded.
    await env.send({ type: 'worklist.setAside', videoId: id(2), n: 2, aside: false });
    const batch = await env.start('batch', ALL);
    expect(batch.targets).toContainEqual({ videoId: id(2), n: 2 });
    env.atVideo(2);
    await env.send({ type: 'worklist.setAside', videoId: id(2), n: 2, aside: true });
    await expect(env.record(batch, 2, 2)).rejects.toThrow('set aside');
    expect(openTargets(batch, await env.services.worklist.list())).not.toContainEqual({
      videoId: id(2),
      n: 2,
    });
    // Setting aside is a remark, not a record: the note can still be corrected.
    expect((await env.trackOf(2, 2))?.history?.map((e) => e.what)).toEqual([
      'set-aside',
      'back-in-plan',
      'set-aside',
    ]);
  });

  it('need the video in front for a later look or setting aside', async () => {
    const env = await prepared();
    env.atVideo(2);
    await expect(
      env.send({ type: 'worklist.recheck', videoId: id(1), n: 1, result: 'still-absent' }),
    ).rejects.toThrow('Another video');
    await expect(
      env.send({ type: 'worklist.setAside', videoId: id(1), n: 2, aside: true }),
    ).rejects.toThrow('Another video');
  });

  it('never resume after a restart by themselves: the restart pause leaves sessions paused', async () => {
    const env = await prepared();
    const batch = await env.start('batch', ALL);
    expect(await env.services.worklist.pauseActive(later(1))).toBe(1);
    expect((await env.services.worklist.session(batch.sessionId)).state).toBe('paused');
    await expect(env.record(batch, 2, 1)).rejects.toThrow('paused');
    env.atChannel(OTHER);
    await expect(
      env.send({ type: 'worklist.resumeSession', sessionId: batch.sessionId }),
    ).rejects.toThrow('another channel');
    env.atChannel();
    await expect(
      env.send({ type: 'worklist.resumeSession', sessionId: batch.sessionId }),
    ).resolves.toMatchObject({ state: 'active' });
  });
});

describe.each([10, 50, 100, 2_500, 10_000])('a channel of %i videos', (size) => {
  const items = dataset(size);
  const everything = planSession(items, ALL);

  it.each(BATCH_SIZES)('plans batches of at most %i videos, never splitting a video', (limit) => {
    const plan = planSession(items, { ...ALL, videoLimit: limit });
    const videos = new Set(everything.targets.map((t) => t.videoId));
    expect(plan.scope.videos).toBe(Math.min(limit, videos.size));
    expect(plan.targets.length + plan.left.later).toBe(everything.targets.length);
    // Every fitting track of a video in the batch is in it.
    for (const videoId of new Set(plan.targets.map((t) => t.videoId))) {
      const all = everything.targets.filter((t) => t.videoId === videoId);
      expect(plan.targets.filter((t) => t.videoId === videoId)).toEqual(all);
    }
  });

  it(
    'covers every track of every kind exactly once over successive batches',
    { timeout: 60_000 },
    () => {
      let work = items;
      const seen = new Set<string>();
      for (let round = 0; round < 1_000; round += 1) {
        const plan = planSession(work, { ...ALL, videoLimit: 100 });
        if (plan.targets.length === 0) break;
        for (const t of plan.targets) {
          const key = `${t.videoId}#${t.n}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
        work = recordAll(work, plan.targets);
      }
      expect(seen.size).toBe(everything.targets.length);
      const s = summarize(work, AT);
      expect(s.pendingTracks).toBe(0);
      expect(s.removedChecked).toBe(s.tracks);
      expect(s.videosCompleted + s.notInspected).toBe(size);
      expect(everything.scope.kinds.automatic).toBeGreaterThan(0);
      expect(everything.scope.kinds.uploaded).toBeGreaterThan(0);
      expect(everything.scope.kinds.unknown).toBeGreaterThan(0);
    },
  );

  it('summarizes and checks the list quickly', () => {
    const started = performance.now();
    const s = summarize(items, AT);
    const problems = checkWorklist(items, [], CHANNEL);
    const elapsed = performance.now() - started;
    expect(problems).toEqual([]);
    expect(s.videos).toBe(size);
    expect(s.tracks).toBe(everything.targets.length);
    expect(s.pendingTracks).toBe(s.tracks);
    expect(s.withSubtitles + s.noSubtitles + s.notInspected).toBe(size);
    expect(elapsed).toBeLessThan(2_000);
  });
});

describe('the dashboard', () => {
  it('counts each kind of record, from the person’s records only', () => {
    const items: WorkItem[] = [
      ...dataset(1),
      {
        videoId: id(1),
        source: 'live',
        addedAt: AT,
        review: null,
      },
      {
        videoId: id(2),
        source: 'live',
        addedAt: AT,
        review: {
          finding: 'both',
          basis: 'not-sure',
          languages: ['en', 'bn', 'hi', 'ar', 'es', 'fr'],
          checkedAt: AT,
          tracks: [
            track(1, { removal: removal('removed') }),
            track(2, { language: 'bn', removal: removal('not-removed') }),
            track(3, { language: 'hi', removal: removal('uncertain') }),
            track(4, { language: 'ar', recheck: { at: AT, result: 'reappeared' } }),
            track(5, { language: 'es', aside: true }),
            track(6, {
              language: 'fr',
              removal: removal('removed'),
              recheck: { at: later(1), result: 'still-absent', checkpoint: 'day' },
            }),
          ],
        },
      },
      {
        videoId: id(3),
        source: 'live',
        addedAt: AT,
        review: {
          finding: 'manual-only',
          basis: 'uploaded',
          languages: ['en'],
          checkedAt: AT,
          tracks: [track(1, { kind: 'uploaded', removal: removal('removed') })],
        },
      },
    ];
    expect(summarize(items, later(2))).toEqual({
      videos: 4,
      notInspected: 1,
      withSubtitles: 2,
      noSubtitles: 1,
      tracks: 7,
      removedChecked: 3,
      pendingTracks: 2,
      failed: 1,
      uncertain: 1,
      reappeared: 1,
      needsReview: 1,
      looksDue: 3,
      stillGoneLater: 1,
      videosCompleted: 2,
      videosNeedingReview: 1,
      remainingVideos: 2,
      percentCompleted: 50,
    });
  });

  it('exports a report that says what it is: real records by a person, verified by nobody', () => {
    const report = JSON.parse(
      reportJson(dataset(20), [], { savedAt: AT, appVersion: '0.11.0' }),
    ) as {
      source: string;
      recordedBy: string;
      verifiedByExtension: boolean;
      simulated: boolean;
      summary: { videos: number };
      videos: unknown[];
    };
    expect(report).toMatchObject({
      source: 'live',
      recordedBy: 'person',
      verifiedByExtension: false,
      simulated: false,
      summary: { videos: 20 },
    });
    expect(report.videos).toHaveLength(20);
  });
});

describe('the consistency check', () => {
  const session = (change: Partial<Session> = {}): Session => ({
    sessionId: crypto.randomUUID(),
    kind: 'batch',
    channelId: CHANNEL,
    state: 'paused',
    filter: ALL,
    scope: planSession([], ALL).scope,
    targets: [{ videoId: id(1), n: 1 }],
    createdAt: AT,
    updatedAt: AT,
    ...change,
  });

  it('finds records that contradict each other, and changes nothing', () => {
    const items = dataset(3);
    const frozen = JSON.stringify(items);
    expect(checkWorklist(items, [session()], CHANNEL)).toEqual([]);
    expect(
      checkWorklist(
        items,
        [
          session(),
          session({
            channelId: OTHER,
            targets: [
              { videoId: id(9), n: 1 },
              { videoId: id(9), n: 1 },
            ],
          }),
        ],
        CHANNEL,
      ),
    ).toEqual([
      '1 × more than one open session',
      '1 × open session for a channel the list is not tied to',
      '2 × session track that is not in the list',
      '1 × session that lists a track twice',
    ]);
    const odd = dataset(2);
    const t = odd[1]?.review?.tracks?.[0];
    if (!t) throw new Error('no track');
    t.removal = removal('removed');
    t.recheck = { at: AT, result: 'reappeared' };
    t.history = [
      { at: later(1), what: 'removed', sessionId: null, checkpoint: null },
      { at: AT, what: 'reappeared', sessionId: null, checkpoint: null },
    ];
    expect(checkWorklist(odd, [session()], null)).toEqual([
      '1 × removal recorded in a session that is not in this browser',
      '1 × track recorded as removed and as come back',
      '1 × track history out of order',
    ]);
    expect(JSON.stringify(items)).toBe(frozen);
  });

  it('is part of the check of saved data', async () => {
    const db = testDb();
    const list = new WorklistRepository(db);
    await list.add([id(1)], AT);
    await db.workSessions.add(session({ targets: [{ videoId: id(1), n: 1 }] }));
    const report = await new MaintenanceRepository(db).check();
    expect(report.ok).toBe(false);
    expect(report.conflicts).toContain('1 × session track that is not in the list');
  });
});

describe('importing a large list', () => {
  it('reports broken IDs and links with their rows, and adds none of them', () => {
    for (const cell of [
      'dQw4w9WgXc',
      'dQw4w9WgXcQQ',
      'https://www.youtube.com/watch?v=dQw4w9',
      'https://youtu.be/',
      "'dQw4w9WgX1",
    ]) {
      expect(looksMalformed(cell), cell).toBe(true);
    }
    for (const cell of ['dQw4w9WgXcQ', 'Total', 'Video title', '12345', '2026-11-27']) {
      expect(looksMalformed(cell), cell).toBe(false);
    }
    const rows = parseTable(
      'Video\ndQw4w9WgXcQ\nbroken1234\nTotal\ndQw4w9WgXcQ\nhttps://youtu.be/x\n',
    );
    const found = videosInColumn(rows, 0);
    expect(found).toEqual({
      ids: ['dQw4w9WgXcQ'],
      repeated: 1,
      ignored: 4,
      malformed: 2,
      rejects: [
        { row: 3, value: 'broken1234' },
        { row: 6, value: 'https://youtu.be/x' },
      ],
    });
  });

  it('reads 10,000 rows with repeats and broken cells quickly, showing only the first errors', () => {
    const lines = ['Video ID,Views'];
    for (let i = 0; i < 10_000; i += 1) lines.push(`https://youtu.be/${id(i)},${i}`);
    for (let i = 0; i < 500; i += 1) lines.push(`${id(i)},0`);
    for (let i = 0; i < 30; i += 1) lines.push(`bad${String(i).padStart(4, '0')}x,0`);
    const started = performance.now();
    const found = videosInColumn(parseTable(lines.join('\r\n')), 0);
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(found.ids).toHaveLength(10_000);
    expect(found.repeated).toBe(500);
    expect(found.malformed).toBe(30);
    expect(found.rejects).toHaveLength(20);
    expect(found.rejects[0]).toEqual({ row: 10_502, value: 'bad0000x' });
  });
});

describe('backup and restore', () => {
  const session = (state: Session['state']): Session => ({
    sessionId: crypto.randomUUID(),
    kind: 'batch',
    channelId: CHANNEL,
    state,
    filter: { ...ALL, videoLimit: 50 },
    scope: planSession([], ALL).scope,
    targets: [],
    createdAt: AT,
    updatedAt: AT,
  });

  it('carries the sessions, and still reads backups from before 0.11.0', () => {
    const items = dataset(5);
    const sessions = [session('finished')];
    const backup = readBackup(backupOf(items, sessions, AT));
    expect(backup).toMatchObject({ schema: 2, items, sessions });
    const v1 = JSON.stringify({
      schema: 1,
      kind: 'work-list',
      note: 'What a person saw. Not verified, and not permission to remove anything.',
      savedAt: AT,
      items,
    });
    expect(readBackup(v1)).toMatchObject({ schema: 1, items });
    expect(readBackup(v1.replace('"schema":1', '"schema":3'))).toBeNull();
  });

  it('never lets a file replace a note that has records, however new the file is', async () => {
    const list = new WorklistRepository(testDb());
    await list.add([id(1)], AT);
    const withRecord: WorkItem = {
      videoId: id(1),
      source: 'live',
      addedAt: AT,
      review: {
        finding: 'automatic-only',
        basis: 'not-sure',
        languages: ['bn'],
        checkedAt: AT,
        tracks: [track(1, { language: 'bn' })],
      },
    };
    const s = session('active');
    await list.review(id(1), withRecord.review);
    await list.startSession({ ...s, targets: [{ videoId: id(1), n: 1 }] });
    await list.recordRemoval(s.sessionId, id(1), 1, { outcome: 'removed', at: AT, ...checks });
    const before = await list.list();

    const newer: WorkItem = {
      ...withRecord,
      review: { ...withRecord.review, checkedAt: later(5) } as WorkItem['review'],
    };
    const result = await list.restore([newer], [session('active'), session('paused')]);
    expect(result).toEqual({ added: 0, already: 1, kept: 1, sessions: 2 });
    expect(await list.list()).toEqual(before);
    // No session is open here: one from the file comes back paused, and the other cancelled.
    const states = (await list.sessions()).map((x) => x.state).sort();
    expect(states).toEqual(['cancelled', 'finished', 'paused']);
    // With one open now, an open one from another file comes back cancelled.
    await list.restore([], [session('active')]);
    expect((await list.sessions()).filter((x) => x.state === 'paused')).toHaveLength(1);
  });

  it('brings back one open session paused, never active, when none is open here', async () => {
    const list = new WorklistRepository(testDb());
    const a = { ...session('active'), updatedAt: later(2) };
    const b = session('paused');
    expect(await list.restore([], [a, b, a])).toMatchObject({ sessions: 2 });
    const restored = await list.sessions();
    expect(restored.find((x) => x.sessionId === a.sessionId)?.state).toBe('paused');
    expect(restored.find((x) => x.sessionId === b.sessionId)?.state).toBe('cancelled');
  });
});

describe('history as a record', () => {
  const note = (history: TrackNote['history']): WorkItem => ({
    videoId: id(1),
    source: 'live',
    addedAt: AT,
    review: {
      finding: 'automatic-only',
      basis: 'not-sure',
      languages: ['bn'],
      checkedAt: AT,
      tracks: [track(1, { language: 'bn', history })],
    },
  });

  it('protects a note by its history alone, but not by a set-aside remark', () => {
    const removedOnce = [{ at: AT, what: 'removed' as const, sessionId: null, checkpoint: null }];
    expect(hasRecords(note(removedOnce))).toBe(true);
    expect(
      hasRecords(note([{ at: AT, what: 'set-aside', sessionId: null, checkpoint: null }])),
    ).toBe(false);
    expect(hasRecords(note([]))).toBe(false);
  });

  it('lets a pilot pass only by a removal recorded in that pilot', () => {
    const pilot: Session = {
      sessionId: crypto.randomUUID(),
      kind: 'pilot',
      channelId: CHANNEL,
      state: 'finished',
      filter: { ...ALL, only: [{ videoId: id(1), n: 1 }] },
      scope: planSession([], ALL).scope,
      targets: [{ videoId: id(1), n: 1 }],
      createdAt: AT,
      updatedAt: AT,
    };
    const by = (sessionId: string) =>
      note([{ at: AT, what: 'removed', sessionId, checkpoint: null }]);
    expect(pilotPassed([pilot], [by(pilot.sessionId)])).toBe(true);
    expect(pilotPassed([pilot], [by(crypto.randomUUID())])).toBe(false);
  });
});
