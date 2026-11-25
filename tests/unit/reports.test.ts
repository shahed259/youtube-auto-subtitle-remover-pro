import { beforeAll, describe, expect, it } from 'vitest';
import { EXPECTED, pickScenario, SCENARIOS } from '@/adapters/mock/caption-scenarios';
import { getReadAdapter } from '@/adapters/registry';
import { createRouter } from '@/background/router';
import { toCsv } from '@/core/reporting/csv';
import {
  createReport,
  REPORT_KINDS,
  reportFileName,
  serializeReport,
  type Report,
  type ReportData,
  type ReportKind,
} from '@/core/reporting/reports';
import { ItemStateSchema } from '@/core/queue/models';
import { buildPlan } from '@/core/removal/plan';
import { ReportRepository } from '@/data/report-repository';
import { testServices } from './helpers/services';

/** Deliberately independent of the writer. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      rows.push([...row, cell]);
      row = [];
      cell = '';
      i += 1;
    } else cell += c;
  }
  return rows;
}

describe('toCsv', () => {
  it('survives quotes, commas, newlines, spaces and other scripts', () => {
    const cells = ['a"b', 'a,b', 'line\nbreak', ' padded ', 'বাংলা টিউটোরিয়াল', ''];
    const rows = cells.map((c) => [c]);
    expect(parseCsv(toCsv(['c'], rows))).toEqual([['c'], ...rows]);
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '\nx', '  =HYPERLINK("x")', '\uFF1D1'])(
    'neutralizes the formula %j',
    (cell) => {
      expect(parseCsv(toCsv(['c'], [[cell]]))[1]).toEqual([`'${cell}`]);
    },
  );

  it('leaves numbers, booleans and ordinary text alone', () => {
    const csv = toCsv(['a', 'b', 'c', 'd'], [[-5, true, 'a-b = c', null]]);
    expect(parseCsv(csv)[1]).toEqual(['-5', 'true', 'a-b = c', '']);
  });

  it('starts with a byte-order mark and ends lines with CRLF', () => {
    expect(toCsv(['a'], [['b']])).toBe('\uFEFFa\r\nb\r\n');
  });
});

describe('reports on an audited, simulated demo channel', () => {
  const SIZE = 600;
  let data: ReportData;
  const meta = { generatedAt: '2026-11-25T10:20:30.123Z', appVersion: '9.9.9' };
  const report = (kind: ReportKind): Report => createReport(kind, data, meta);

  beforeAll(async () => {
    const channelId = 'mock:channel-0001';
    const { services, db } = testServices({
      getReadAdapter: (source, state) => getReadAdapter(source, state),
    });
    const dispatch = createRouter(services);
    await dispatch({ type: 'demo.load', count: SIZE }, true);
    const requestId = crypto.randomUUID();
    await dispatch({ type: 'jobs.create', requestId, channelId, scope: 'all' }, true);
    await services.queue.idle();
    const { videos, tracks } = await services.inventory.planInputs(channelId);
    const plan = buildPlan(videos, tracks, ['bn']).approval;
    const started = await dispatch(
      { type: 'simulation.create', requestId: crypto.randomUUID(), channelId, plan },
      true,
    );
    expect(started.ok).toBe(true);
    await services.queue.idle();
    const snapshot = await new ReportRepository(db).snapshot(channelId);
    if (!snapshot) throw new Error('no data');
    data = snapshot;
  }, 60_000);

  it.each(REPORT_KINDS)('%s: CSV and JSON carry the same rows', (kind) => {
    const r = report(kind);
    expect(r.rows.length).toBeGreaterThan(0);
    const csv = parseCsv(serializeReport(r, 'csv'));
    expect(csv[0]).toEqual(r.columns);
    expect(csv).toHaveLength(r.rows.length + 1);
    expect(csv.every((row) => row.length === r.columns.length)).toBe(true);
    const json = JSON.parse(serializeReport(r, 'json')) as Report & { schema: number };
    expect(json).toEqual({ schema: 1, ...r });
    for (const row of r.rows) expect(Object.keys(row)).toEqual(r.columns);
  });

  it.each(REPORT_KINDS)('%s: is unmistakably demo data', (kind) => {
    const r = report(kind);
    expect(r.notice).toContain('Demo data');
    expect(r.rows.every((row) => row['data_source'] === 'DEMO')).toBe(true);
    expect(reportFileName(r, 'csv')).toBe(`DEMO_${kind}_2026-11-25T10-20-30Z.csv`);
    expect(reportFileName(r, 'json')).not.toMatch(/[<>:"/\\|?*]/);
  });

  it('audit matches ground truth video by video', () => {
    const r = report('audit');
    expect(r.rows).toHaveLength(SIZE);
    for (const row of r.rows) {
      const name = pickScenario(Number(String(row['video_id']).slice(-6)));
      if (row['outcome'] === 'inspection-failed') {
        expect(row['inspected_at']).toBeNull();
        continue;
      }
      expect(row['outcome']).toBe(EXPECTED[name]);
      const total = ['automatic_tracks', 'manual_tracks', 'unknown_tracks']
        .map((column) => Number(row[column]))
        .reduce((a, b) => a + b);
      expect(total).toBe(SCENARIOS[name].length);
    }
  });

  it('summaries add up', () => {
    const total = (kind: ReportKind, prefix: string) =>
      Object.entries(report(kind).summary)
        .filter(([key]) => key.startsWith(prefix))
        .reduce((sum, [, n]) => sum + Number(n), 0);
    expect(total('audit', 'outcome_')).toBe(SIZE);
    expect(total('audit', 'tracks_')).toBe(report('tracks').rows.length);
    expect(total('tracks', 'verdict_')).toBe(report('tracks').rows.length);
    expect(total('failed', 'code_')).toBe(report('failed').rows.length);
    expect(total('simulation', 'result_')).toBe(report('simulation').rows.length);
    const audit = report('audit').summary;
    expect(audit['outcome_inspection-failed']).toBe(report('failed').rows.length);
    expect(audit['outcome_review']).toBe(report('review').summary['review_videos']);
  });

  it('failed report says what to do', () => {
    for (const row of report('failed').rows) {
      expect(row).toMatchObject({
        error_code: 'PERMANENT',
        attempts: 1,
        retry_outlook: 'unlikely',
      });
      expect(String(row['error'])).toMatch(/^Simulated failure/);
      expect(String(row['what_to_do']).length).toBeGreaterThan(10);
    }
  });

  it('simulation report calls nothing removed unless it was verified', () => {
    for (const row of report('simulation').rows) {
      expect(row['verified']).toBe(row['result'] === 'simulated-removal-verified');
      if (row['verified']) expect(row['write_started_at']).not.toBeNull();
    }
    for (const state of ItemStateSchema.options) {
      const items = data.items.map((item) => ({ ...item, state }));
      for (const row of createReport('simulation', { ...data, items }, meta).rows) {
        expect(row['verified']).toBe(state === 'done');
        expect(String(row['result']).includes('verified')).toBe(state === 'done');
      }
    }
    const acknowledged: ReportData = {
      ...data,
      items: data.items.map((item) => ({
        ...item,
        state: 'failed',
        error: { code: 'ACKNOWLEDGED', message: 'x' },
      })),
    };
    const rows = createReport('simulation', acknowledged, meta).rows;
    expect(rows.every((row) => row['result'] === 'outcome-unknown')).toBe(true);
  });

  it('a hostile title cannot become a formula', () => {
    const first = data.videos[0];
    if (!first) throw new Error('empty');
    const hostile = { ...data, videos: [{ ...first, title: '=HYPERLINK("http://x","y")' }] };
    const csv = serializeReport(createReport('audit', hostile, meta), 'csv');
    expect(parseCsv(csv)[1]?.[2]).toBe('\'=HYPERLINK("http://x","y")');
  });
});
