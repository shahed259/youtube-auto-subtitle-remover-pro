import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { createRouter } from '@/background/router';
import { BasisSchema } from '@/core/evidence/observation';
import type { StudioConnection } from '@/core/studio/connection';
import {
  countStates,
  FindingSchema,
  MAX_WORK_ITEMS,
  nextToCheck,
  WorkItemSchema,
  WorkReviewSchema,
  workStateOf,
  type WorkItem,
  type WorkReview,
} from '@/core/worklist/models';
import { inspectTable, parseTable, videoIdIn, videosInColumn } from '@/core/worklist/parse';
import { workPilot } from '@/core/worklist/pilot';
import { backupOf, readBackup, workCsv } from '@/core/worklist/report';
import { AppDatabase } from '@/data/db';
import { MaintenanceRepository } from '@/data/maintenance';
import { WorklistRepository } from '@/data/worklist-repository';
import { NO_STUDIO, testDb, testServices } from './helpers/services';

const AT = '2026-11-25T10:00:00.000Z';
const id = (n: number) => `made-up${String(n).padStart(4, '0')}`;
const review = (change: Partial<WorkReview> = {}): WorkReview => ({
  finding: 'automatic-only',
  basis: 'never-uploaded',
  languages: ['en'],
  checkedAt: AT,
  ...change,
});
const item = (n: number, r: WorkReview | null = null): WorkItem => ({
  videoId: id(n),
  source: 'live',
  addedAt: AT,
  review: r,
});

describe('reading a list', () => {
  it('finds IDs and links to videos, and guesses at nothing else', () => {
    for (const cell of [
      'dQw4w9WgXcQ',
      "'-Qw4w9WgXcQ",
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?list=PLx&v=dQw4w9WgXcQ&t=1',
      'https://youtu.be/dQw4w9WgXcQ?si=x',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://studio.youtube.com/video/dQw4w9WgXcQ/anything',
    ]) {
      expect(videoIdIn(cell), cell).toMatch(/^.Qw4w9WgXcQ$/);
    }
    for (const cell of [
      '',
      'Total',
      'a title with dQw4w9WgXcQ inside',
      'dQw4w9WgXcQx',
      'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://evil.example/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/playlist?list=dQw4w9WgXcQ',
      'javascript:dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQx',
      'https://youtu.be/dQw4w9WgXcQx',
      'https://www.youtube.com/shorts/dQw4w9WgXcQx',
      'https://studio.youtube.com/video/dQw4w9WgXcQx/y',
    ]) {
      expect(videoIdIn(cell), cell).toBeNull();
    }
  });

  it('reads tables with quotes, line breaks in cells, and other separators', () => {
    const bom = String.fromCharCode(0xfeff);
    expect(parseTable(`${bom}A,"B, ""x""\nline"\r\n1,2\n\n`)).toEqual([
      ['A', 'B, "x"\nline'],
      ['1', '2'],
    ]);
    expect(parseTable('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseTable('a\tb,c')).toEqual([['a', 'b,c']]);
    expect(parseTable('')).toEqual([]);
    expect(parseTable('"never closed')).toEqual([['never closed']]);
  });

  it('describes every column and chooses none, whatever the headings say', () => {
    const rows = parseTable(
      ['Name,Thing', 'programming,dQw4w9WgXcQ', 'Another,aaaaaaaaaaa', 'Total,'].join('\n'),
    );
    expect(inspectTable(rows)).toEqual({
      columns: [
        { index: 0, name: 'Name', videos: 1, other: 3 },
        { index: 1, name: 'Thing', videos: 2, other: 1 },
      ],
      uneven: 0,
    });
    // A heading proves nothing: one that says "Video ID" over something else holds no videos.
    const misleading = [
      ['Video ID', 'x'],
      ['Some title', '5'],
    ];
    expect(inspectTable(misleading).columns[0]).toMatchObject({ name: 'Video ID', videos: 0 });
    expect(inspectTable([['dQw4w9WgXcQ'], ['a', 'b']])).toMatchObject({
      columns: [{ name: 'Column 1', videos: 1 }, { videos: 0 }],
      uneven: 1,
    });
    expect(inspectTable([])).toEqual({ columns: [], uneven: 0 });
    expect(videosInColumn(rows, 1)).toEqual({
      ids: ['dQw4w9WgXcQ', 'aaaaaaaaaaa'],
      repeated: 0,
      ignored: 1,
      malformed: 0,
      rejects: [],
    });
    expect(videosInColumn([['aaaaaaaaaaa'], ['aaaaaaaaaaa']], 0)).toMatchObject({ repeated: 1 });
  });

  it('copes with a long list quickly', () => {
    const text = Array.from({ length: 10_000 }, (_, i) => `x,"t ${i}",${id(i)}`).join('\n');
    const start = performance.now();
    expect(videosInColumn(parseTable(text), 2).ids).toHaveLength(10_000);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('what a person saw', () => {
  it('says whether a video has subtitles to remove, whatever their kind and however it is known', () => {
    const expected = {
      'automatic-only': 'pending',
      'manual-only': 'pending',
      both: 'pending',
      none: 'no-subtitles',
      processing: 'review',
      unclear: 'review',
    } as const;
    for (const finding of FindingSchema.options) {
      for (const basis of BasisSchema.options) {
        const r = review({ finding, basis, languages: [] });
        if (!WorkReviewSchema.safeParse(r).success) continue;
        expect(workStateOf({ review: r }), `${finding} ${basis}`).toBe(expected[finding]);
      }
    }
    // Languages of uploaded tracks count too, and a language twice is two tracks.
    const both = review({ finding: 'both', basis: 'not-sure', languages: ['en', 'en', 'bn'] });
    expect(WorkReviewSchema.safeParse(both).success).toBe(true);
    const uploaded = review({ finding: 'manual-only', basis: 'uploaded', languages: ['hi'] });
    expect(WorkReviewSchema.safeParse(uploaded).success).toBe(true);
    expect(workStateOf({ review: null })).toBe('to-check');
  });

  it('has to make sense', () => {
    for (const bad of [
      { basis: 'uploaded' as const },
      { finding: 'manual-only' as const, basis: 'never-uploaded' as const, languages: [] },
      { finding: 'both' as const, basis: 'never-uploaded' as const },
      { finding: 'none' as const, basis: 'told' as const },
      { languages: ['My video'] },
    ]) {
      expect(WorkReviewSchema.safeParse(review(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('has no place for a title, a name, a permission or a removal', () => {
    for (const extra of ['title', 'eligible', 'approved', 'removedAt', 'channelId']) {
      expect(WorkItemSchema.safeParse({ ...item(1), [extra]: 'x' }).success).toBe(false);
    }
    expect(WorkItemSchema.safeParse({ ...item(1), source: 'mock' }).success).toBe(false);
    expect(WorkItemSchema.safeParse({ ...item(1), videoId: 'mock:video-000001' }).success).toBe(
      false,
    );
  });

  it('is gone through in order, coming back to what was skipped', () => {
    const items = [item(1), item(2, review()), item(3), item(4)];
    expect(nextToCheck(items, null)?.videoId).toBe(id(1));
    expect(nextToCheck(items, id(1))?.videoId).toBe(id(3));
    expect(nextToCheck(items, id(4))?.videoId).toBe(id(1));
    expect(nextToCheck([item(1)], id(1))).toBeNull();
    expect(nextToCheck([], null)).toBeNull();
    expect(countStates(items)).toMatchObject({ 'to-check': 3, pending: 1 });
  });
});

describe('the stored list', () => {
  it('keeps the order and never loses a note by adding again', async () => {
    const list = new WorklistRepository(testDb());
    expect(await list.add([id(1), id(2), id(1)], AT)).toEqual({ added: 2, already: 0 });
    await list.review(id(1), review());
    expect(await list.add([id(3), id(1)], '2026-11-26T10:00:00.000Z')).toEqual({
      added: 1,
      already: 1,
    });
    const items = await list.list();
    expect(items.map((i) => i.videoId)).toEqual([id(1), id(2), id(3)]);
    expect(items[0]?.review).toEqual(review());
    await list.review(id(1), null);
    expect((await list.list())[0]?.review).toBeNull();
    await expect(list.review(id(9), review())).rejects.toThrow('not in the work list');
  });

  it('is limited, all or nothing', async () => {
    const list = new WorklistRepository(testDb());
    const many = Array.from({ length: MAX_WORK_ITEMS }, (_, i) => id(i));
    await list.add(many, AT);
    await expect(list.add(['one-too-many'.slice(0, 11)], AT)).rejects.toThrow('at most');
    expect(await list.list()).toHaveLength(MAX_WORK_ITEMS);
  });

  it('comes back from a backup, and a newer note here wins', async () => {
    const from = [item(1, review()), item(2)];
    const backup = readBackup(backupOf(from, [], AT));
    expect(backup?.items).toEqual(from);
    const list = new WorklistRepository(testDb());
    await list.add([id(1)], AT);
    const newer = review({ finding: 'unclear', languages: [], basis: 'not-sure' });
    await list.review(id(1), { ...newer, checkedAt: '2026-12-01T00:00:00.000Z' });
    expect(await list.restore(from)).toEqual({ added: 1, already: 1, kept: 0, sessions: 0 });
    expect((await list.list())[0]?.review?.finding).toBe('unclear');
    await list.review(id(1), { ...newer, checkedAt: '2026-01-01T00:00:00.000Z' });
    await list.restore(from);
    expect((await list.list())[0]?.review?.finding).toBe('automatic-only');
  });

  it('accepts no damaged or foreign backup', () => {
    const good = backupOf([item(1)], [], AT);
    for (const text of [
      '',
      '[]',
      '<html>',
      good.replace('"live"', '"mock"'),
      good.replace('"schema": 2', '"schema": 3'),
      good.replace('"sessions": []', '"sessions": [{}]'),
      good.replace('Not verified', 'Verified'),
    ]) {
      expect(readBackup(text)).toBeNull();
    }
  });

  it('exports one row per video, counting what a person removed and checked', () => {
    const csv = workCsv([item(1, review()), item(2)]);
    const rows = csv.trim().split('\r\n');
    expect(rows[0]).toContain('removed_and_checked');
    expect(rows.slice(1)).toEqual([
      `${id(1)},pending,automatic-only,,0,0,0,0,${AT}`,
      `${id(2)},to-check,,,0,0,0,0,`,
    ]);
  });

  it('survives erasing demo data, and is part of the check', async () => {
    const { db, services } = testServices();
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: 5 }, true);
    await services.worklist.add([id(1)], AT);
    expect(await dispatch({ type: 'data.erase' }, true)).toMatchObject({ ok: true });
    expect(await services.worklist.list()).toHaveLength(1);
    expect((await new MaintenanceRepository(db).check()).ok).toBe(true);
    await db.workItems.update(id(1), { videoId: id(1), source: 'mock' } as never);
    expect((await new MaintenanceRepository(db).check()).unreadable).toEqual({ workItems: 1 });
    expect(await services.worklist.list()).toEqual([]);
  });

  it('is added to a database from version 3 without touching anything in it', async () => {
    const name = 'worklist-migration';
    const old = new Dexie(name);
    old.version(3).stores({ settings: 'key', logs: '++id, at, level' });
    await old.table('settings').put({
      key: 'app',
      mode: 'audit',
      emergencyStop: true,
      logLevel: 'info',
    });
    old.close();
    const db = new AppDatabase(name);
    expect(await new WorklistRepository(db).list()).toEqual([]);
    expect(await db.settings.get('app')).toMatchObject({ emergencyStop: true });
  });
});

describe('pilot numbers', () => {
  it('name no video, and count what was noted', () => {
    const later = '2026-11-25T10:12:30.000Z';
    const items = [
      item(1, review()),
      item(2, review({ finding: 'unclear', basis: 'not-sure', languages: [], checkedAt: later })),
      item(3),
    ];
    const build = { appVersion: '1', build: 'b' };
    const pilot = workPilot(items, build);
    expect(pilot).toMatchObject({
      listed: 3,
      noted: 2,
      minutes: 12.5,
      states: { pending: 1, review: 1, 'to-check': 1 },
      findings: { 'automatic-only': 1, unclear: 1, none: 0 },
      classifiedAs: 'UNKNOWN',
    });
    expect(JSON.stringify(pilot)).not.toContain('made-up');
    expect(workPilot([item(1, review())], build).minutes).toBeNull();
    expect(workPilot([], build).noted).toBe(0);
  });
});

describe('work list commands', () => {
  const at = (videoId: string | null, section: string | null = 'made-up') =>
    testServices({
      readStudioConnection: () =>
        Promise.resolve({
          ...NO_STUDIO,
          tab: 'in-front',
          script: 'connected',
          address: { evidence: 'url', channelId: null, videoId, section },
        } satisfies StudioConnection),
    });
  const note = (n: number) => ({
    type: 'worklist.review',
    videoId: id(n),
    finding: 'automatic-only',
    basis: 'never-uploaded',
    languages: ['en'],
    tracks: [],
  });

  it('take a note only about the video that is open in front', async () => {
    for (const { rig, ok } of [
      { rig: at(id(1)), ok: true },
      { rig: at(id(2)), ok: false },
      { rig: at(null), ok: false },
      { rig: testServices(), ok: false },
    ]) {
      await rig.services.worklist.add([id(1)], AT);
      expect((await createRouter(rig.services)(note(1), true)).ok).toBe(ok);
      expect((await rig.services.worklist.list())[0]?.review !== null).toBe(ok);
    }
  });

  it('add the open video, and remember its kind of page without assuming one', async () => {
    const { services } = at(id(7));
    const dispatch = createRouter(services);
    expect((await services.settings.get()).videoSection).toBeNull();
    await dispatch({ type: 'worklist.addOpenVideo' }, true);
    expect((await services.worklist.list())[0]?.videoId).toBe(id(7));
    await dispatch({ type: 'worklist.useOpenPage' }, true);
    expect((await services.settings.get()).videoSection).toBe('made-up');
    const none = at(id(7), null);
    const refused = await createRouter(none.services)({ type: 'worklist.useOpenPage' }, true);
    expect(refused.ok).toBe(false);
  });

  it('refuse other senders and anything malformed', async () => {
    const { services } = at(id(1));
    const dispatch = createRouter(services);
    expect((await dispatch({ type: 'worklist.add', videoIds: [id(1)] }, false)).ok).toBe(false);
    for (const message of [
      { type: 'worklist.add', videoIds: ['mock:video-000001'] },
      { type: 'worklist.add', videoIds: [] },
      { ...note(1), eligible: true },
      { ...note(1), finding: 'CONFIRMED_ASR' },
      { type: 'worklist.restore', items: [{ ...item(1), source: 'mock' }] },
      { type: 'worklist.useOpenPage', section: 'x' },
    ]) {
      expect((await dispatch(message, true)).ok, JSON.stringify(message)).toBe(false);
    }
    expect(await services.worklist.list()).toEqual([]);
  });

  it('keep IDs out of the activity log', async () => {
    const { services } = at(id(1));
    const dispatch = createRouter(services);
    await dispatch({ type: 'worklist.add', videoIds: [id(1)] }, true);
    await dispatch(note(1), true);
    await dispatch(note(2), true);
    expect(JSON.stringify(await services.logs.recent(50))).not.toContain(id(1));
  });
});

describe('the work list is only a notebook', () => {
  const src = resolve(import.meta.dirname, '../../src');
  const files = (folder: string): string[] =>
    readdirSync(join(src, folder), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => join(src, folder, name));

  it('is out of reach of jobs, removal, classification and the page script', () => {
    for (const file of [
      ...files('background/queue'),
      ...files('core/removal'),
      ...files('core/classification'),
      ...files('adapters'),
      ...files('content'),
      join(src, 'data/job-store.ts'),
    ]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/worklist|workItems/i);
    }
  });
});

describe('no owner login', () => {
  it('is asked for, needed or offered anywhere in what ships', () => {
    const src = resolve(import.meta.dirname, '../../src');
    for (const name of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(?:ts|tsx|css)$/.test(name)) continue;
      const text = readFileSync(join(src, name), 'utf8')
        // Records made by 0.7.0 stay readable, and job locks have holders.
        .replaceAll('ownerAgreed', '')
        .replaceAll(/\bowners\b/g, '');
      expect(text, name).not.toMatch(/\bowner|oauth|sign in as/i);
    }
  });
});
