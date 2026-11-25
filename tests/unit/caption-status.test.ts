import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCaptionClassifier } from '@/adapters/caption-classifier';
import { SCENARIOS } from '@/adapters/mock/caption-scenarios';
import { MockStudioAdapter } from '@/adapters/mock/mock-studio-adapter';
import { MemorySimState } from '@/adapters/mock/sim-state';
import { getCaptionClassifier } from '@/adapters/registry';
import {
  answerFor,
  CaptionStatusSchema,
  ReadingError,
  type CaptionReading,
} from '@/core/classification/caption-status';
import type { CaptionObservation } from '@/core/classification/evidence';
import { AdapterError } from '@/core/domain/adapter-error';
import { answerFromPage } from '@/core/studio/page-answer';

const videoId = 'mock:video-000001';
const AT = '2026-11-25T00:00:00.000Z';

const track = (change: Partial<CaptionObservation> = {}): CaptionObservation => ({
  trackRef: 't1',
  videoId,
  source: 'mock',
  observedAt: AT,
  languageTag: 'en',
  label: 'English',
  trackKind: null,
  isAutoSynced: null,
  status: null,
  studioMarker: null,
  ...change,
});
const reading = (
  tracks: readonly unknown[],
  change: Partial<CaptionReading> = {},
): CaptionReading => ({
  origin: 'official-api',
  source: 'mock',
  videoId,
  complete: true,
  tracks,
  ...change,
});
const statuses = (r: CaptionReading) => answerFor(r).tracks.map((t) => t.status);

describe('caption status', () => {
  it('has exactly the four agreed answers', () => {
    expect(CaptionStatusSchema.options).toEqual([
      'CONFIRMED_ASR',
      'CONFIRMED_MANUAL',
      'UNKNOWN',
      'NO_CAPTIONS',
    ]);
  });

  it('confirms only from the documented kind, with nothing against it', () => {
    expect(statuses(reading([track({ trackKind: 'ASR' })]))).toEqual(['CONFIRMED_ASR']);
    expect(statuses(reading([track({ trackKind: 'standard' })]))).toEqual(['CONFIRMED_MANUAL']);
    expect(statuses(reading([track({ trackKind: 'forced' })]))).toEqual(['CONFIRMED_MANUAL']);
    for (const change of [
      {},
      { trackKind: 'translated' },
      { trackKind: 'ASR', studioMarker: 'creator' as const },
      { trackKind: 'ASR', status: 'syncing' },
      { trackKind: 'ASR', isAutoSynced: true },
      { trackKind: 'standard', label: 'English (auto-generated)' },
    ]) {
      expect(statuses(reading([track(change)]))).toEqual(['UNKNOWN']);
    }
  });

  it('never depends on language or order', () => {
    const tracks = SCENARIOS.asrThenManualsManyLanguages.map((t, i) =>
      track({ ...t, trackRef: `t${i}` }),
    );
    const byRef = (list: readonly CaptionObservation[]) =>
      Object.fromEntries(answerFor(reading(list)).tracks.map((t) => [t.trackRef, t.status]));
    expect(byRef([...tracks].reverse())).toEqual(byRef(tracks));
    for (const languageTag of ['en', 'bn', 'xx', null]) {
      expect(statuses(reading([track({ languageTag })]))).toEqual(['UNKNOWN']);
      expect(statuses(reading([track({ languageTag, trackKind: 'ASR' })]))).toEqual([
        'CONFIRMED_ASR',
      ]);
    }
  });

  it('is UNKNOWN for every track when the list may not be complete', () => {
    const answer = answerFor(reading([track({ trackKind: 'ASR' })], { complete: false }));
    expect(answer.tracks[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(answer.tracks[0]?.reasons).toContain('list-incomplete');
  });

  it('is UNKNOWN for demo data in a real reading, and the other way round', () => {
    for (const source of ['mock', 'live'] as const) {
      const other = source === 'mock' ? 'live' : 'mock';
      const list = [track({ source: other, trackKind: 'ASR' })];
      expect(statuses(reading(list, { source }))).toEqual(['UNKNOWN']);
    }
  });

  it('says NO_CAPTIONS only for a complete, documented, empty list', () => {
    expect(answerFor(reading([])).whenEmpty?.status).toBe('NO_CAPTIONS');
    expect(answerFor(reading([], { complete: false })).whenEmpty?.status).toBe('UNKNOWN');
    for (const origin of ['studio-page', 'person'] as const) {
      expect(answerFor(reading([], { origin })).whenEmpty?.status).toBe('UNKNOWN');
    }
    expect(answerFor(reading([track()])).whenEmpty).toBeNull();
  });

  it('refuses a list it cannot fully read, instead of answering', () => {
    expect(() => answerFor(reading([track({ trackKind: 'ASR' }), { nonsense: true }]))).toThrow();
  });
});

describe('pages and people', () => {
  it('can never confirm anything, whatever they show', () => {
    for (const origin of ['studio-page', 'person'] as const) {
      for (const studioMarker of ['automatic', 'creator', null] as const) {
        for (const label of ['English', 'English (auto-generated)', 'Automatic', '']) {
          for (const languageTag of ['en', 'bn', null]) {
            const list = [track({ studioMarker, label, languageTag })];
            expect(statuses(reading(list, { origin }))).toEqual(['UNKNOWN']);
          }
        }
      }
    }
  });

  it('are refused if they claim what only the official API can know', () => {
    for (const origin of ['studio-page', 'person'] as const) {
      for (const change of [{ trackKind: 'ASR' }, { isAutoSynced: false }, { status: 'serving' }]) {
        expect(() => answerFor(reading([track(change)], { origin }))).toThrow(ReadingError);
      }
    }
  });

  it('a page a reader does not support is unknown, not without captions', () => {
    const answer = answerFromPage('abcdefghijk', { kind: 'unsupported', reason: 'x' }, AT);
    expect(answer.whenEmpty?.status).toBe('UNKNOWN');
    const seen = { trackRef: 't', languageTag: 'en', label: '', marker: 'automatic' } as const;
    const page = answerFromPage('abcdefghijk', { kind: 'tracks', tracks: [seen] }, AT);
    expect(page.tracks.map((t) => t.status)).toEqual(['UNKNOWN']);
    expect(answerFromPage('abcdefghijk', { kind: 'tracks', tracks: [] }, AT).whenEmpty).toEqual({
      status: 'UNKNOWN',
      reason: 'list-incomplete',
    });
  });
});

describe('the classification adapter', () => {
  it('works on demo data and has nothing but a way to ask', async () => {
    const adapter = getCaptionClassifier('mock', new MemorySimState());
    expect(Object.keys(adapter).sort()).toEqual(['classify', 'id', 'source', 'version']);
    const seen = new Set<string>();
    const plain = createCaptionClassifier(new MockStudioAdapter(400), 'official-api');
    for (let i = 0; i < 400; i += 1) {
      const answer = await plain.classify(`mock:video-${String(i).padStart(6, '0')}`);
      for (const { status } of answer.tracks) seen.add(status);
      if (answer.whenEmpty) seen.add(answer.whenEmpty.status);
    }
    expect([...seen].sort()).toEqual([...CaptionStatusSchema.options].sort());
  });

  it('is refused for a real channel, with every combination of flags', () => {
    for (const liveStudioRead of [false, true]) {
      for (const youtubeApi of [false, true]) {
        const flags = { liveStudioRead, youtubeApi };
        expect(() => getCaptionClassifier('live', new MemorySimState(), flags)).toThrow();
      }
    }
  });

  it('passes a failed reading on as a failure, never as no captions', async () => {
    const reader = new MockStudioAdapter(10);
    reader.inspectCaptions = () => Promise.reject(new AdapterError('transient', 'lost'));
    const adapter = createCaptionClassifier(reader, 'official-api');
    await expect(adapter.classify(videoId)).rejects.toThrow('lost');
  });

  it('is not reachable from the page script, and names no page element', () => {
    const src = resolve(import.meta.dirname, '../../src');
    const content = readdirSync(resolve(src, 'content/studio')).map((name) =>
      readFileSync(resolve(src, 'content/studio', name), 'utf8'),
    );
    expect(content.join('')).not.toMatch(/caption|classif|evidence/i);
    for (const path of [
      'core/classification/caption-status.ts',
      'adapters/caption-classifier.ts',
      'core/studio/page-answer.ts',
    ]) {
      expect(readFileSync(resolve(src, path), 'utf8')).not.toMatch(
        /querySelector|getElement|document\.|innerHTML|\bchrome\./,
      );
    }
  });
});
