import type { StudioReadAdapter, VideoPage } from '@/adapters/studio-adapter';
import type { CaptionObservation } from '@/core/classification/evidence';
import { AdapterError } from '@/core/domain/adapter-error';
import { MOCK_VIDEO_ID } from '@/core/domain/ids';
import type { Channel, Video } from '@/core/domain/models';
import { SCENARIOS, pickScenario, type MockTrack } from './caption-scenarios';
import { mulberry32 } from './random';
import { MemorySimState, type SimState } from './sim-state';

export const MOCK_CHANNEL = 'mock:channel-0001';

const TOPICS = ['Excel', 'Word', 'PowerPoint', 'Photoshop', 'Premiere', 'Canva', 'Python', 'HTML'];
const FORMATS = ['Beginner Guide', 'Full Course', 'Quick Tip', 'Project Walkthrough', 'Q&A'];
const DAY_MS = 86_400_000;
const NEWEST = Date.UTC(2025, 0, 1);

function pick(items: readonly string[], roll: number): string {
  return items[Math.floor(roll * items.length)] ?? '';
}

/** Share of videos that misbehave, 0 to 1. Which ones is fixed, so runs are repeatable. */
export interface Faults {
  /** Fails the first time, works on the next attempt. */
  transient: number;
  /** Fails every time. */
  permanent: number;
}

export const NO_FAULTS: Faults = { transient: 0, permanent: 0 };
export const REALISTIC_FAULTS: Faults = { transient: 0.012, permanent: 0.003 };

interface Options {
  now?: () => Date;
  faults?: Faults;
  latencyMs?: number;
  /** Tracks removed in a simulation no longer appear. */
  simState?: SimState;
  /** For tests with more than one demo channel. */
  channelId?: string;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', aborted);
      resolve();
    }
    function aborted() {
      clearTimeout(timer);
      reject(new AdapterError('transient', 'Aborted.'));
    }
    if (signal?.aborted) aborted();
    else signal?.addEventListener('abort', aborted, { once: true });
  });
}

/** Offline stand-in for a channel. Touches neither the network nor the page. */
export class MockStudioAdapter implements StudioReadAdapter {
  readonly source = 'mock' as const;
  readonly #size: number;
  readonly #now: () => Date;
  readonly #faults: Faults;
  readonly #latencyMs: number;
  readonly #simState: SimState;
  readonly #channelId: string;
  readonly #failedOnce = new Set<number>();

  constructor(size: number, options: Options = {}) {
    this.#size = size;
    this.#now = options.now ?? (() => new Date());
    this.#faults = options.faults ?? NO_FAULTS;
    this.#simState = options.simState ?? new MemorySimState();
    this.#latencyMs = options.latencyMs ?? 0;
    this.#channelId = options.channelId ?? MOCK_CHANNEL;
  }

  getChannel(): Promise<Channel> {
    return Promise.resolve({
      channelId: this.#channelId,
      title: 'Demo Tutorial Channel',
      source: 'mock',
      verification: 'unverified',
      updatedAt: this.#now().toISOString(),
    });
  }

  listVideos(cursor: string | null, pageSize: number): Promise<VideoPage> {
    const start = cursor === null ? 0 : Number(cursor);
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(pageSize) || pageSize < 1) {
      return Promise.reject(new AdapterError('permanent', 'Invalid cursor or page size.'));
    }
    const end = Math.min(start + pageSize, this.#size);
    const videos: Video[] = [];
    for (let i = start; i < end; i += 1) videos.push(this.#video(i));
    return Promise.resolve({ videos, nextCursor: end < this.#size ? String(end) : null });
  }

  async inspectCaptions(videoId: string, signal?: AbortSignal): Promise<CaptionObservation[]> {
    const index = MOCK_VIDEO_ID.test(videoId) ? Number(videoId.slice(-6)) : -1;
    if (index < 0 || index >= this.#size) {
      throw new AdapterError('permanent', 'Video not found.');
    }
    const random = mulberry32(index + 70_001);
    const faultRoll = random();
    await delay(Math.round(this.#latencyMs * (0.5 + random())), signal);

    if (faultRoll < this.#faults.permanent) {
      throw new AdapterError('permanent', 'Simulated failure: video is unavailable.');
    }
    const flaky = faultRoll < this.#faults.permanent + this.#faults.transient;
    if (flaky && !this.#failedOnce.has(index)) {
      this.#failedOnce.add(index);
      throw new AdapterError('transient', 'Simulated failure: page did not finish loading.');
    }

    const observedAt = this.#now().toISOString();
    const removed = await this.#simState.removedRefs(videoId);
    const tracks = SCENARIOS[pickScenario(index)].map(
      (track: MockTrack, n): CaptionObservation => ({
        ...track,
        trackRef: `${videoId}/track-${n + 1}`,
        videoId,
        source: 'mock',
        observedAt,
      }),
    );
    return tracks.filter((track) => !removed.has(track.trackRef));
  }

  #video(index: number): Video {
    const random = mulberry32(index + 1);
    const roll = random();
    return {
      videoId: `mock:video-${String(index).padStart(6, '0')}`,
      channelId: this.#channelId,
      title: `${pick(TOPICS, random())} ${pick(FORMATS, random())} #${index + 1}`,
      visibility: roll < 0.85 ? 'public' : roll < 0.95 ? 'unlisted' : 'private',
      publishedAt: new Date(NEWEST - index * DAY_MS).toISOString(),
      durationSeconds: 45 + Math.floor(random() * 3_600),
      source: 'mock',
      captionAudit: 'not-inspected',
      trackCounts: { asr: 0, manual: 0, unknown: 0 },
      auditedAt: null,
      auditError: null,
      discoveredAt: this.#now().toISOString(),
    };
  }
}
