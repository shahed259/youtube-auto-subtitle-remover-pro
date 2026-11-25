import { describe, expect, it } from 'vitest';
import { MockStudioAdapter, REALISTIC_FAULTS } from '@/adapters/mock/mock-studio-adapter';
import { MemorySimState } from '@/adapters/mock/sim-state';
import { getReadAdapter } from '@/adapters/registry';
import { CaptionObservationSchema } from '@/core/classification/evidence';
import { AdapterError } from '@/core/domain/adapter-error';
import { ChannelSchema, VideoSchema } from '@/core/domain/models';
import { FEATURES } from '@/core/flags';

const now = () => new Date('2026-01-01T00:00:00.000Z');
const videoId = (i: number) => `mock:video-${String(i).padStart(6, '0')}`;

async function collect(adapter: MockStudioAdapter, pageSize: number) {
  const videos = [];
  let cursor: string | null = null;
  do {
    const page = await adapter.listVideos(cursor, pageSize);
    videos.push(...page.videos);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return videos;
}

describe('MockStudioAdapter', () => {
  it('pages through 2,500 unique, valid videos', async () => {
    const videos = await collect(new MockStudioAdapter(2_500, { now }), 200);
    expect(new Set(videos.map((v) => v.videoId)).size).toBe(2_500);
    expect(videos.every((v) => VideoSchema.safeParse(v).success)).toBe(true);
  });

  it('is deterministic and independent of page size', async () => {
    const a = await collect(new MockStudioAdapter(120, { now }), 7);
    const b = await collect(new MockStudioAdapter(120, { now }), 50);
    expect(a).toEqual(b);
  });

  it('never claims to be verified', async () => {
    const channel = await new MockStudioAdapter(1, { now }).getChannel();
    expect(ChannelSchema.parse(channel).verification).toBe('unverified');
  });

  it('returns valid observations with unique track references', async () => {
    const adapter = new MockStudioAdapter(300, { now });
    for (let i = 0; i < 300; i += 1) {
      const tracks = await adapter.inspectCaptions(videoId(i));
      expect(tracks.every((t) => CaptionObservationSchema.safeParse(t).success)).toBe(true);
      expect(new Set(tracks.map((t) => t.trackRef)).size).toBe(tracks.length);
    }
  });

  it('injects repeatable transient and permanent failures', async () => {
    const adapter = new MockStudioAdapter(2_500, { faults: REALISTIC_FAULTS });
    const first: string[] = [];
    const second: string[] = [];
    for (let i = 0; i < 2_500; i += 1) {
      for (const bucket of [first, second]) {
        await adapter.inspectCaptions(videoId(i)).catch((e: unknown) => {
          if (e instanceof AdapterError) bucket.push(e.kind);
        });
      }
    }
    const permanent = first.filter((k) => k === 'permanent').length;
    expect(permanent).toBeGreaterThan(0);
    expect(first.length).toBeGreaterThan(permanent);
    expect(second).toEqual(Array.from({ length: permanent }, () => 'permanent'));
  });

  it('stops waiting when aborted', async () => {
    const abort = new AbortController();
    const pending = new MockStudioAdapter(1, { latencyMs: 60_000 }).inspectCaptions(
      videoId(0),
      abort.signal,
    );
    abort.abort();
    await expect(pending).rejects.toBeInstanceOf(AdapterError);
  });

  it('rejects bad cursors and unknown videos', async () => {
    const adapter = new MockStudioAdapter(1, { now });
    await expect(adapter.listVideos('abc', 10)).rejects.toThrow(AdapterError);
    await expect(adapter.listVideos(null, 0)).rejects.toThrow(AdapterError);
    await expect(adapter.inspectCaptions(videoId(1))).rejects.toThrow(AdapterError);
    await expect(adapter.inspectCaptions('abcdefghijk')).rejects.toThrow(AdapterError);
  });

  it('exposes no write methods', () => {
    const methods = Object.getOwnPropertyNames(MockStudioAdapter.prototype).sort();
    expect(methods).toEqual(['constructor', 'getChannel', 'inspectCaptions', 'listVideos']);
  });
});

describe('adapter registry', () => {
  const state = new MemorySimState();

  it('ships with every live feature off', () => {
    expect(FEATURES).toEqual({ liveStudioRead: false, youtubeApi: false });
  });

  it('serves demo data only', () => {
    expect(getReadAdapter('mock', state).source).toBe('mock');
    expect(() => getReadAdapter('live', state)).toThrow('switched off');
  });

  it('has no live reader even if a flag were flipped', () => {
    expect(() => getReadAdapter('live', state, { liveStudioRead: true, youtubeApi: true })).toThrow(
      'No live channel reader',
    );
  });
});
