import { describe, expect, it } from 'vitest';
import { MOCK_CHANNEL, MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { classifyVideo, countVerdicts, summarizeAudit } from '@/core/classification/classify';
import { idsIn, MAX_IDS, remaining } from '@/core/evidence/private';
import { sanitize, textCandidates, type RawNode } from '@/core/evidence/sanitize';
import type { Video } from '@/core/domain/models';
import type { CaptionTrack } from '@/core/queue/models';
import { redactRecord } from '@/core/logging/redact';
import { buildPlan } from '@/core/removal/plan';
import { createReport, REPORT_KINDS, serializeReport } from '@/core/reporting/reports';
import { filterVideos } from '@/sidepanel/filter';

/**
 * Guards against work that grows faster than the data. Limits are several times what a normal
 * machine needs, so only a real change of behaviour trips them. The browser measures the rest:
 * tests/perf.
 */
const SMALL = 2_500;
const LARGE = 25_000;

async function channel(size: number): Promise<{ videos: Video[]; tracks: CaptionTrack[] }> {
  const adapter = new MockStudioAdapter(size);
  const { videos } = await adapter.listVideos(null, size);
  const tracks: CaptionTrack[] = [];
  const at = new Date().toISOString();
  for (const video of videos) {
    const classified = classifyVideo(video.videoId, await adapter.inspectCaptions(video.videoId));
    const counts = countVerdicts(classified);
    Object.assign(video, {
      captionAudit: summarizeAudit(counts),
      trackCounts: counts,
      auditedAt: at,
    });
    for (const { observation, classification } of classified) {
      tracks.push({
        ...classification,
        videoId: video.videoId,
        trackRef: observation.trackRef,
        channelId: MOCK_CHANNEL,
        source: 'mock',
        evidence: observation,
        jobId: '00000000-0000-4000-8000-000000000000',
        classifiedAt: at,
        simulatedRemovalAt: null,
      });
    }
  }
  return { videos, tracks };
}

function time(work: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now();
    work();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

const small = await channel(SMALL);
const large = await channel(LARGE);

function scales(name: string, limitMs: number, work: (data: typeof small) => unknown) {
  it(`${name}: 25,000 videos within ${limitMs} ms, and not out of proportion`, () => {
    const [few, many] = [time(() => work(small)), time(() => work(large))];
    expect(many).toBeLessThan(limitMs);
    // Ten times the data may take up to thirty times as long. Tiny times are too noisy to compare.
    if (few > 2) expect(many / few).toBeLessThan(30);
  });
}

describe('whole-channel work', () => {
  scales('planning a removal', 4_000, ({ videos, tracks }) => buildPlan(videos, tracks, null));
  scales('searching', 500, ({ videos }) => filterVideos(videos, 'excel #24', 'all'));
  for (const kind of REPORT_KINDS) {
    scales(`${kind} report`, 4_000, ({ videos, tracks }) => {
      const report = createReport(
        kind,
        {
          channel: {
            channelId: MOCK_CHANNEL,
            title: 'Demo',
            source: 'mock',
            verification: 'unverified',
            updatedAt: new Date().toISOString(),
          },
          videos,
          tracks,
          jobs: [],
          items: [],
          operations: [],
        },
        { generatedAt: 'x', appVersion: 'x' },
      );
      serializeReport(report, 'csv');
      serializeReport(report, 'json');
    });
  }
});

describe('activity entries', () => {
  it('redacting very long text stays quick', () => {
    expect(time(() => redactRecord({ text: 'a'.repeat(200_000) }))).toBeLessThan(1_000);
  });
});

describe('evidence pages', () => {
  const rows = (n: number): RawNode => ({
    tag: 'body',
    attrs: [],
    children: Array.from({ length: n }, (_, i): RawNode => ({
      tag: 'made-up-row',
      attrs: [
        ['class', 'row style-scope'],
        ['id', `row-${i}`],
      ],
      children: [`Title number ${i}`, { tag: 'span', attrs: [], children: ['Automatic'] }],
    })),
  });
  it('a page at the size limit is handled without freezing the panel for long', () => {
    const page = rows(29_000);
    expect(time(() => textCandidates(page))).toBeLessThan(3_000);
    expect(time(() => sanitize(page, new Set(['Automatic'])))).toBeLessThan(3_000);
  });

  it('stays quick with as many IDs and private words as are allowed', () => {
    const page = rows(29_000);
    const banned = Array.from({ length: MAX_IDS + 40 }, (_, i) => `banned-${i}-abcdefg`);
    expect(time(() => sanitize(page, new Set(), [...banned]))).toBeLessThan(6_000);
    const { root } = sanitize(page, new Set(), banned);
    expect(time(() => remaining(root, banned))).toBeLessThan(6_000);
    expect(time(() => idsIn(page))).toBeLessThan(3_000);
    const long: RawNode = {
      tag: 'body',
      attrs: [],
      children: ['/video/'.repeat(100_000), '?v='.repeat(200_000), 'UC'.repeat(300_000)],
    };
    expect(time(() => idsIn(long))).toBeLessThan(3_000);
    // As large as a saved page may be, with the pieces that start a match everywhere.
    const slash = `${String.fromCharCode(92)}u002F`;
    const piece = `"videoId":"x" ${slash}video${slash} ?v= UC &list= %2F ;v%3D`;
    const source = piece.repeat(Math.ceil(40e6 / piece.length));
    const start = performance.now();
    idsIn({ tag: 'body', attrs: [], children: [] }, source);
    expect(performance.now() - start).toBeLessThan(20_000);
  });

  it('a hostile string cannot make a check run away', () => {
    for (const text of [
      'a'.repeat(200_000),
      '@'.repeat(50_000),
      '+1 '.repeat(30_000),
      'a.'.repeat(50_000),
    ]) {
      const page: RawNode = { tag: 'body', attrs: [['id', text]], children: [text] };
      expect(time(() => sanitize(page, new Set()))).toBeLessThan(3_000);
    }
  });
});
