import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { digestOf } from '@/core/evidence/digest';
import { CollectItemSchema, GUIDE, type CollectItem } from '@/core/evidence/guide';
import {
  BasisSchema,
  classificationOf,
  createObservation,
  draftProblems,
  isIndependent,
  MAX_RECORD_BYTES,
  observationFileName,
  progressOf,
  readObservation,
  type Observation,
  type ObservationDraft,
  type ReportedTrack,
} from '@/core/evidence/observation';
import { parsePrivateWords } from '@/core/evidence/private';
import {
  areaBetween,
  fileProblem,
  frameOf,
  sizeProblem,
  uncoveredShare,
} from '@/core/evidence/redaction';
import { sanitize } from '@/core/evidence/sanitize';
import { stringsIn } from '@/core/evidence/inspect';
import { ScenarioSchema } from '@/core/studio/contract';

const automatic: ReportedTrack = {
  language: 'en',
  kind: 'automatic',
  basis: 'never-uploaded',
  wording: 'Made-up badge',
};
const manual: ReportedTrack = { ...automatic, kind: 'manual', basis: 'uploaded', wording: '' };
const answers = { addressShowsId: 'yes', pageShowsSameId: 'no', menuShowsChannel: 'yes' } as const;

const ROWS: Record<CollectItem, ReportedTrack[]> = {
  'automatic-only': [automatic],
  'manual-only': [manual],
  'several-languages': [automatic, { ...manual, language: 'bn' }],
  'both-same-language': [automatic, manual],
  'no-subtitles': [],
  processing: [{ ...automatic, wording: 'Not ready' }],
  'channel-identity': [],
  'caption-actions': [{ ...automatic, wording: 'Made-up entry, Other entry' }],
};

const draft = (
  item: CollectItem = 'automatic-only',
  change: Partial<ObservationDraft> = {},
): ObservationDraft => ({
  item,
  sample: 1,
  uiLanguage: 'en',
  observedOn: '2026-11-25',
  role: 'editor',
  tracks: ROWS[item],
  pageWording: '',
  identity: item === 'channel-identity' ? answers : null,
  picture: null,
  confirmed: { permitted: true, publicOnly: true, nothingChanged: true },
  ...change,
});
const rows = (...tracks: ReportedTrack[]) => ({ tracks });

describe('the guide', () => {
  it('covers the eight things to identify, each with a place and something to look at', () => {
    expect(CollectItemSchema.options).toHaveLength(8);
    for (const item of CollectItemSchema.options) {
      expect(ScenarioSchema.options).toContain(item);
      expect(GUIDE[item].look.length).toBeGreaterThan(0);
      expect(GUIDE[item].needed).toBeGreaterThan(0);
    }
    // Chance differences can only be told apart with two of each kind.
    expect(GUIDE['automatic-only'].needed).toBe(2);
    expect(GUIDE['manual-only'].needed).toBe(2);
  });

  it('never tells anyone to save a page, use developer tools, or change anything', () => {
    const text = JSON.stringify(GUIDE);
    expect(text).not.toMatch(/ctrl\+s|save|devtools|console|network|f12|cookie|token|delete/i);
  });
});

describe('a record', () => {
  it('can be made for every item, and read back the same', async () => {
    for (const item of CollectItemSchema.options) {
      const record = await createObservation(draft(item));
      expect(record.status).toBe('USER-REPORTED, NOT VERIFIED');
      expect(await readObservation(JSON.stringify(record))).toEqual(record);
      expect(observationFileName(record)).toMatch(/^studio-record_[a-z-]+_1_en_[0-9a-f]{8}\.json$/);
    }
  });

  it('has to fit what it claims to show', () => {
    const bad: [CollectItem, Partial<ObservationDraft>][] = [
      ['automatic-only', rows()],
      ['automatic-only', rows(automatic, manual)],
      ['automatic-only', rows({ ...automatic, kind: 'unknown', basis: 'not-sure' })],
      ['manual-only', rows(automatic)],
      ['several-languages', rows(automatic, manual)],
      ['both-same-language', rows(automatic, { ...manual, language: 'bn' })],
      ['no-subtitles', rows(automatic)],
      ['processing', rows({ ...automatic, wording: '' })],
      ['caption-actions', rows({ ...manual, wording: 'Made-up entry' })],
      ['caption-actions', rows({ ...automatic, wording: '' })],
      ['channel-identity', { identity: null }],
      ['channel-identity', rows(automatic)],
      ['automatic-only', { identity: answers }],
      ['automatic-only', rows({ ...automatic, basis: 'uploaded' })],
      ['manual-only', rows({ ...manual, basis: 'never-uploaded' })],
      ['automatic-only', rows({ ...automatic, language: '' })],
      ['automatic-only', rows({ ...automatic, language: 'und' })],
      ['automatic-only', rows({ ...automatic, language: 'My private video' })],
      ['automatic-only', { uiLanguage: '' }],
      ['automatic-only', { observedOn: '' }],
    ];
    for (const [item, change] of bad) {
      expect(draftProblems(draft(item, change)), JSON.stringify([item, change])).not.toEqual([]);
    }
  });

  it('refuses anything that looks private, in every place words can go', async () => {
    const private_ = [
      'someone@example.com',
      '@MyChannelHandle',
      'https://studio.youtube.com/video/x',
      'dQw4w9WgXcQ',
      `UC${'Ab1_'.repeat(5)}xy`,
      '+880 1712 345678',
      'SAPISID=abc',
      'ya29.a0AfH6SMBxyz',
      'x '.repeat(40),
    ];
    for (const text of private_) {
      for (const change of [
        { pageWording: text.trim() },
        rows({ ...automatic, wording: text.trim() }),
      ]) {
        expect(draftProblems(draft('automatic-only', change)), text).not.toEqual([]);
        await expect(createObservation(draft('automatic-only', change))).rejects.toThrow();
      }
    }
  });

  it('refuses the private words the user named, whatever the case or spacing', async () => {
    const { words } = parsePrivateWords('Rahim Uddin\nbn-private');
    for (const change of [
      { pageWording: 'by RAHIM uddin' },
      rows({ ...automatic, wording: 'Rahim Uddin' }),
      rows({ ...automatic, language: 'bn-private' }),
    ]) {
      expect(draftProblems(draft('automatic-only', change), words)).not.toEqual([]);
    }
    await expect(
      createObservation(draft('automatic-only', { pageWording: 'Rahim Uddin' }), words),
    ).rejects.toThrow('private words');
  });

  it('has no place for an ID, a title, an address, a position or a page', async () => {
    const record = await createObservation(draft('several-languages'));
    expect(Object.keys(record).sort()).toEqual(
      [
        ...['confirmed', 'digest', 'identity', 'item', 'kind', 'observedOn', 'pageWording'],
        ...['picture', 'role', 'sample', 'schema', 'status', 'tracks', 'uiLanguage'],
      ].sort(),
    );
    expect(Object.keys(record.tracks[0] ?? {}).sort()).toEqual([
      'basis',
      'kind',
      'language',
      'wording',
    ]);
  });

  it('made by 0.7.0 can still be opened, and only if unchanged', async () => {
    const { digest: _digest, ...now } = await createObservation(draft());
    const first = {
      ...now,
      schema: 1,
      confirmed: { ownerAgreed: true, publicOnly: true, nothingChanged: true },
    };
    const record = { ...first, digest: await digestOf(first) };
    expect(await readObservation(JSON.stringify(record))).toEqual(record);
    for (const changed of [
      { ...record, schema: 2 },
      { ...record, sample: 2 },
      { ...record, confirmed: now.confirmed },
    ]) {
      await expect(readObservation(JSON.stringify(changed))).rejects.toThrow();
    }
    expect(now.schema).toBe(2);
  });

  it('is refused when changed, incomplete, private, or something else entirely', async () => {
    const record = await createObservation(draft());
    const changed: unknown[] = [
      { ...record, item: 'several-languages' },
      { ...record, sample: 2 },
      { ...record, status: 'VERIFIED' },
      { ...record, extra: 1 },
      { ...record, confirmed: { ...record.confirmed, permitted: false } },
      { ...record, pageWording: 'someone@example.com' },
      { log: { entries: [] } },
      [],
      null,
    ];
    for (const value of changed) {
      await expect(readObservation(JSON.stringify(value))).rejects.toThrow();
    }
    for (const text of [
      '',
      '<!doctype html>',
      'x'.repeat(MAX_RECORD_BYTES + 1),
      '[['.repeat(9_000),
    ])
      await expect(readObservation(text)).rejects.toThrow();
  });
});

describe('what a record is worth', () => {
  it('counts only with knowledge that does not come from the page itself', () => {
    for (const basis of BasisSchema.options) {
      expect(isIndependent(rows({ ...automatic, basis }))).toBe(
        ['never-uploaded', 'uploaded', 'told'].includes(basis),
      );
    }
    expect(isIndependent(rows({ ...automatic, kind: 'unknown', basis: 'told' }))).toBe(false);
  });

  it('counts different examples once each, and guesses not at all', async () => {
    const make = (change: Partial<ObservationDraft>): Promise<Observation> =>
      createObservation(draft('automatic-only', change));
    const records = await Promise.all([
      make({}),
      make({ role: 'editor-limited' }), // The same example again.
      make({ sample: 2, ...rows({ ...automatic, basis: 'studio-wording' }) }),
      make({ sample: 3, picture: 'a'.repeat(64) }),
    ]);
    expect(progressOf(records)[0]).toEqual({
      item: 'automatic-only',
      needed: 2,
      usable: 2,
      recorded: 3,
      withPicture: 1,
    });
    expect(progressOf([]).every((p) => p.usable === 0)).toBe(true);
  });

  it('never confirms a track, and never says a video has no captions', async () => {
    for (const item of CollectItemSchema.options) {
      const answer = classificationOf(await createObservation(draft(item)));
      if (item === 'channel-identity') {
        expect(answer).toBeNull();
        continue;
      }
      const all = [...(answer?.tracks ?? []).map((t) => t.status), answer?.whenEmpty?.status];
      expect(all.filter((s) => s !== undefined && s !== 'UNKNOWN')).toEqual([]);
      expect(all).toContain('UNKNOWN');
    }
  });

  it('is kept apart from the reviewed registry', () => {
    const src = resolve(import.meta.dirname, '../../src');
    for (const path of ['core/studio/registry.ts', 'core/classification/classify.ts']) {
      expect(readFileSync(resolve(src, path), 'utf8')).not.toContain('evidence/observation');
    }
  });
});

describe('cleaning a screenshot', () => {
  const size = { width: 800, height: 600 };
  it('takes two corners in any order, inside the picture only', () => {
    const area = { x: 10, y: 20, width: 100, height: 50 };
    expect(areaBetween({ x: 10, y: 20 }, { x: 110, y: 70 }, size)).toEqual(area);
    expect(areaBetween({ x: 110, y: 70 }, { x: 10, y: 20 }, size)).toEqual(area);
    expect(areaBetween({ x: -50, y: -50 }, { x: 9_000, y: 9_000 }, size)).toEqual({
      x: 0,
      y: 0,
      ...size,
    });
  });

  it('refuses slips and nonsense', () => {
    expect(areaBetween({ x: 5, y: 5 }, { x: 8, y: 300 }, size)).toBeNull();
    expect(areaBetween({ x: NaN, y: 5 }, { x: 80, y: 300 }, size)).toBeNull();
    expect(areaBetween({ x: 0, y: 0 }, { x: Infinity, y: 300 }, size)).toBeNull();
    expect(areaBetween({ x: 900, y: 0 }, { x: 999, y: 300 }, size)).toBeNull();
  });

  it('frames the uncovered parts and nothing around them', () => {
    expect(frameOf([])).toBeNull();
    const parts = [
      { x: 100, y: 50, width: 20, height: 10 },
      { x: 300, y: 200, width: 50, height: 40 },
    ];
    expect(frameOf(parts)).toEqual({ x: 100, y: 50, width: 250, height: 190 });
    expect(uncoveredShare(parts, size)).toBeCloseTo(2_200 / 480_000);
    expect(uncoveredShare([{ x: 0, y: 0, ...size }], size)).toBe(1);
  });

  it('accepts ordinary pictures only', () => {
    expect(fileProblem('image/png', 10)).toBeNull();
    for (const type of ['image/svg+xml', 'text/html', 'application/json', '']) {
      expect(fileProblem(type, 10)).toBe('type');
    }
    expect(fileProblem('image/png', 30_000_000)).toBe('too-large');
    expect(sizeProblem({ width: 9_000, height: 100 })).toBe('dimensions');
    expect(sizeProblem({ width: 2, height: 100 })).toBe('dimensions');
    expect(sizeProblem(size)).toBeNull();
  });
});

describe('review before saving', () => {
  it('lists every different string a sanitized page holds', () => {
    const { root } = sanitize(
      {
        tag: 'body',
        attrs: [],
        children: [
          {
            tag: 'made-up-row',
            attrs: [
              ['class', 'row style-scope'],
              ['aria-label', 'Kept label'],
            ],
            children: ['Kept label', 'Dropped'],
          },
        ],
      },
      new Set(['Kept label']),
    );
    const { wording, values, names } = stringsIn(root);
    expect(wording).toEqual(['Kept label']);
    expect(values).toEqual(['row', 'style-scope']);
    expect(names).toEqual(['aria-label', 'body', 'class', 'made-up-row']);
  });
});

describe('git', () => {
  it('ignores every kind of evidence file this makes, saved pages and pictures', () => {
    const ignored = readFileSync(resolve(import.meta.dirname, '../../.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    for (const pattern of [
      'evidence-inbox/',
      'studio-evidence_*',
      'studio-record_*',
      'studio-shot_*',
      'evidence-pilot*.json',
      '*_files/',
      'work-list_*',
      '*.[cC][sS][vV]',
      '*.[xX][lL][sS][xX]',
      '*.[hH][tT][mM][lL]',
      '*.[pP][nN][gG]',
      '*.[jJ][pP][gG]',
      '*.mhtml',
      '*.har',
    ]) {
      expect(ignored).toContain(pattern);
    }
    // The only exceptions: the panel's own page and the icons that ship.
    expect(ignored.filter((line) => line.startsWith('!'))).toEqual([
      '!.env.example',
      '!/sidepanel.html',
      '!/public/icons/*.png',
    ]);
  });
});
