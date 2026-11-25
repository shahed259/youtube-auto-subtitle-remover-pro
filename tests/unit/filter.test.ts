import { describe, expect, it } from 'vitest';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { filterVideos } from '@/sidepanel/filter';
import { formatDuration } from '@/sidepanel/format';

describe('filterVideos', async () => {
  const { videos } = await new MockStudioAdapter(2_500).listVideos(null, 2_500);

  it('matches words in any order, ignoring case', () => {
    const matches = filterVideos(videos, '  #42   EXCEL ', 'all');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((v) => /excel/i.test(v.title) && v.title.includes('#42'))).toBe(true);
  });

  it('finds by video id and combines with audit outcome', () => {
    expect(filterVideos(videos, 'mock:video-000123', 'all')).toHaveLength(1);
    const counts = (['not-inspected', 'review', 'asr-only'] as const).map(
      (v) => filterVideos(videos, '', v).length,
    );
    expect(counts).toEqual([2_500, 0, 0]);
  });

  it('treats the query as plain text', () => {
    expect(filterVideos(videos, '.*', 'all')).toEqual([]);
  });
});

describe('formatDuration', () => {
  it.each([
    [5, '0:05'],
    [65, '1:05'],
    [3_605, '1:00:05'],
  ])('%i -> %s', (seconds, text) => expect(formatDuration(seconds)).toBe(text));
});
