import { describe, expect, it } from 'vitest';
import { EXPECTED, pickScenario, SCENARIOS } from '@/adapters/mock/caption-scenarios';
import {
  classifyTrack,
  classifyVideo,
  countVerdicts,
  isKnownLanguage,
  RULES_VERSION,
  summarizeAudit,
} from '@/core/classification/classify';
import {
  CaptionObservationSchema,
  ClassificationSchema,
  REASON_TEXT,
  ReasonCodeSchema,
  type CaptionObservation,
} from '@/core/classification/evidence';

const VIDEO = 'mock:video-000001';

function observe(patch: Partial<CaptionObservation> = {}): CaptionObservation {
  return {
    trackRef: 't1',
    videoId: VIDEO,
    source: 'mock',
    observedAt: '2026-01-01T00:00:00.000Z',
    languageTag: 'en',
    label: 'English',
    trackKind: 'ASR',
    isAutoSynced: false,
    status: 'serving',
    studioMarker: null,
    ...patch,
  };
}

const LABELS = ['English', 'English (auto-generated)', 'ASR', 'automatic captions', ''];
const LANGUAGES = ['en', 'bn', 'es-419', 'zh-Hant-TW', 'und', null, '???'];
const KINDS = ['ASR', 'asr', 'standard', 'forced', 'STANDARD', 'ASR ', 'asr-v2', '', null];
const SYNCED = [true, false, null];
const STATUSES = ['serving', 'syncing', 'failed', null];
const MARKERS = ['automatic', 'creator', null] as const;

function* everyObservation(): Generator<CaptionObservation> {
  for (const label of LABELS)
    for (const languageTag of LANGUAGES)
      for (const trackKind of KINDS)
        for (const isAutoSynced of SYNCED)
          for (const status of STATUSES)
            for (const studioMarker of MARKERS)
              yield observe({ label, languageTag, trackKind, isAutoSynced, status, studioMarker });
}

describe('classifyTrack over every combination of evidence', () => {
  const all = [...everyObservation()];

  it('covers thousands of combinations', () => {
    expect(all.length).toBe(5 * 7 * 9 * 3 * 4 * 3);
  });

  it('says ASR only for the documented kind with nothing contradicting it', () => {
    for (const o of all) {
      const expected =
        (o.trackKind === 'ASR' || o.trackKind === 'asr') &&
        o.studioMarker !== 'creator' &&
        o.isAutoSynced !== true &&
        (o.status === 'serving' || o.status === null);
      expect(classifyTrack(o).verdict === 'ASR', JSON.stringify(o)).toBe(expected);
    }
  });

  it('never makes a regular or forced track eligible', () => {
    for (const o of all) {
      if (!/^(?:standard|forced)$/i.test(o.trackKind ?? '')) continue;
      const { verdict, eligible } = classifyTrack(o);
      expect(verdict).not.toBe('ASR');
      expect(eligible).toBe(false);
    }
  });

  it('only ever makes ASR with a known language eligible', () => {
    for (const o of all) {
      const { verdict, eligible } = classifyTrack(o);
      if (eligible) {
        expect(verdict).toBe('ASR');
        expect(isKnownLanguage(o.languageTag)).toBe(true);
      }
    }
  });

  it('gives the same verdict whatever the language', () => {
    for (const o of all) {
      const verdicts = new Set(
        LANGUAGES.map((languageTag) => classifyTrack({ ...o, languageTag }).verdict),
      );
      expect(verdicts.size).toBe(1);
    }
  });

  it('never moves towards ASR because of a label', () => {
    for (const o of all) {
      const plain = classifyTrack({ ...o, label: 'English' }).verdict;
      if (plain !== 'ASR') {
        for (const label of LABELS) expect(classifyTrack({ ...o, label }).verdict).not.toBe('ASR');
      }
    }
  });

  it('always explains itself with valid, versioned output', () => {
    for (const o of all) {
      const result = classifyTrack(o);
      expect(ClassificationSchema.safeParse(result).success).toBe(true);
      expect(result.rulesVersion).toBe(RULES_VERSION);
    }
  });
});

describe('classifyTrack in particular', () => {
  it.each([
    ['plain ASR', {}, 'ASR', ['kind-asr']],
    ['ASR without a label', { label: '' }, 'ASR', ['kind-asr']],
    ['undetermined language', { languageTag: 'und' }, 'ASR', ['kind-asr', 'language-unknown']],
    [
      'ASR that Studio credits to the creator',
      { studioMarker: 'creator' },
      'UNKNOWN',
      ['kind-asr', 'studio-marker-conflict'],
    ],
    ['ASR still processing', { status: 'syncing' }, 'UNKNOWN', ['kind-asr', 'status-not-serving']],
    ['ASR with upload sync', { isAutoSynced: true }, 'UNKNOWN', ['kind-asr', 'auto-synced-upload']],
    ['manual', { trackKind: 'standard' }, 'MANUAL', ['kind-standard']],
    ['forced', { trackKind: 'forced' }, 'MANUAL', ['kind-forced']],
    [
      'manual named automatic',
      { trackKind: 'standard', label: 'English (auto-generated)' },
      'UNKNOWN',
      ['kind-standard', 'label-claims-automatic'],
    ],
    [
      'manual named automatic in Bangla',
      { trackKind: 'standard', label: 'বাংলা (স্বয়ংক্রিয়)' },
      'UNKNOWN',
      ['kind-standard', 'label-claims-automatic'],
    ],
    ['no kind', { trackKind: null }, 'UNKNOWN', ['kind-missing']],
    [
      'Studio marking alone',
      { trackKind: null, studioMarker: 'automatic' },
      'UNKNOWN',
      ['kind-missing', 'studio-marker-unvalidated'],
    ],
    ['new kind', { trackKind: 'translated' }, 'UNKNOWN', ['kind-unrecognized']],
  ] as const)('%s', (_name, patch, verdict, reasons) => {
    expect(classifyTrack(observe(patch))).toMatchObject({ verdict, reasons });
  });

  it('upload sync is not evidence of ASR', () => {
    expect(classifyTrack(observe({ trackKind: 'standard', isAutoSynced: true })).verdict).toBe(
      'MANUAL',
    );
  });

  it('does not mistake ordinary words for "automatic"', () => {
    const label = 'Autumn tutorial, autonomous cars, author notes';
    expect(classifyTrack(observe({ trackKind: 'standard', label })).verdict).toBe('MANUAL');
  });

  it('has text for every reason', () => {
    for (const code of ReasonCodeSchema.options) expect(REASON_TEXT[code]).toMatch(/\.$/);
  });
});

describe('isKnownLanguage', () => {
  it.each(['en', 'bn', 'pt-BR', 'es-419', 'zh-Hans'])('accepts %s', (tag) =>
    expect(isKnownLanguage(tag)).toBe(true),
  );
  it.each([null, '', 'und', 'zxx', 'mul', 'not a tag', '???'])('rejects %s', (tag) =>
    expect(isKnownLanguage(tag)).toBe(false),
  );
});

describe('classifyVideo', () => {
  const manual = observe({ trackRef: 'm', trackKind: 'standard' });
  const asr = observe({ trackRef: 'a' });

  it('keeps ASR and manual tracks of the same language apart, in any order', () => {
    for (const list of [
      [manual, asr],
      [asr, manual],
    ]) {
      const verdicts = Object.fromEntries(
        classifyVideo(VIDEO, list).map((t) => [t.observation.trackRef, t.classification.verdict]),
      );
      expect(verdicts).toEqual({ m: 'MANUAL', a: 'ASR' });
    }
  });

  it('classifies several languages independently', () => {
    const tracks = classifyVideo(
      VIDEO,
      ['en', 'bn', 'hi', 'es-419'].map((languageTag, i) =>
        observe({ trackRef: `t${i}`, languageTag, trackKind: i % 2 ? 'standard' : 'ASR' }),
      ),
    );
    expect(tracks.map((t) => t.classification.verdict)).toEqual(['ASR', 'MANUAL', 'ASR', 'MANUAL']);
  });

  it('refuses tracks reported for another video', () => {
    const [track] = classifyVideo(VIDEO, [observe({ videoId: 'mock:video-000002' })]);
    expect(track?.classification).toMatchObject({ verdict: 'UNKNOWN', eligible: false });
  });

  it('merges identical sightings but distrusts conflicting ones', () => {
    const later = { ...asr, observedAt: '2026-02-02T00:00:00.000Z' };
    expect(classifyVideo(VIDEO, [asr, later])).toMatchObject([
      { classification: { verdict: 'ASR' } },
    ]);
    const conflict = classifyVideo(VIDEO, [asr, { ...asr, trackKind: 'standard' }]);
    expect(conflict).toHaveLength(1);
    expect(conflict[0]?.classification).toMatchObject({ verdict: 'UNKNOWN', eligible: false });
  });

  it.each([null, {}, { ...observe(), trackRef: '' }, { ...observe(), extra: 1 }])(
    'rejects the whole inspection if any entry is malformed: %j',
    (bad) => {
      expect(() => classifyVideo(VIDEO, [asr, bad])).toThrow();
    },
  );

  it('handles a video without captions', () => {
    expect(classifyVideo(VIDEO, [])).toEqual([]);
  });
});

describe('summaries', () => {
  it.each([
    [0, 0, 0, 'none'],
    [2, 0, 0, 'asr-only'],
    [0, 3, 0, 'manual-only'],
    [1, 1, 0, 'mixed'],
    [5, 5, 1, 'review'],
  ] as const)('asr %i, manual %i, unknown %i -> %s', (asr, man, unknown, expected) => {
    expect(summarizeAudit({ asr, manual: man, unknown })).toBe(expected);
  });
});

describe('realistic demo scenarios match hand-written ground truth', () => {
  it.each(Object.entries(SCENARIOS))('%s', (name, tracks) => {
    const classified = classifyVideo(
      VIDEO,
      tracks.map((track, i) =>
        CaptionObservationSchema.parse({ ...observe(), ...track, trackRef: `t${i}` }),
      ),
    );
    expect(summarizeAudit(countVerdicts(classified))).toBe(EXPECTED[name as keyof typeof EXPECTED]);
  });

  it('every scenario occurs in a 2,500-video demo', () => {
    const seen = new Set(Array.from({ length: 2_500 }, (_, i) => pickScenario(i)));
    expect(seen).toEqual(new Set(Object.keys(SCENARIOS)));
  });
});
