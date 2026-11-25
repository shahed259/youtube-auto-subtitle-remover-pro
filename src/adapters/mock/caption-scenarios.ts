import type { CaptionObservation } from '@/core/classification/evidence';
import type { CaptionAudit } from '@/core/domain/models';
import { mulberry32 } from './random';

export type MockTrack = Omit<CaptionObservation, 'trackRef' | 'videoId' | 'source' | 'observedAt'>;

function track(label: string, languageTag: string | null, extra: Partial<MockTrack>): MockTrack {
  return {
    label,
    languageTag,
    trackKind: null,
    isAutoSynced: false,
    status: 'serving',
    studioMarker: null,
    ...extra,
  };
}

const asr = (label: string, language: string | null, extra: Partial<MockTrack> = {}) =>
  track(label, language, { trackKind: 'ASR', studioMarker: 'automatic', ...extra });
const manual = (label: string, language: string, extra: Partial<MockTrack> = {}) =>
  track(label, language, { trackKind: 'standard', studioMarker: 'creator', ...extra });

/** Each scenario is a list of tracks a real channel could plausibly show. */
export const SCENARIOS = {
  none: [],
  asrEnglish: [asr('English (auto-generated)', 'en')],
  asrBangla: [asr('Bangla (auto-generated)', 'bn')],
  asrTwoLanguages: [
    asr('English (auto-generated)', 'en'),
    asr('Bangla (auto-generated)', 'bn', { trackKind: 'asr' }),
  ],
  // The manual track comes first here and second below: order must not matter.
  manualThenAsrSameLanguage: [manual('English', 'en'), asr('English (auto-generated)', 'en')],
  asrThenManualsManyLanguages: [
    asr('Bangla (auto-generated)', 'bn'),
    manual('English', 'en'),
    manual('Hindi', 'hi'),
    manual('Spanish (Latin America)', 'es-419'),
  ],
  manualOnly: [manual('English', 'en')],
  manualForced: [manual('Bangla', 'bn', { trackKind: 'forced' })],
  manualAutoSynced: [manual('English', 'en', { isAutoSynced: true })],
  // Cases a person must look at.
  manualNamedAutomatic: [manual('English (auto-generated)', 'en')],
  kindMissing: [track('Untitled', null, {})],
  markerOnly: [track('English', 'en', { studioMarker: 'automatic' })],
  kindUnrecognized: [track('English', 'en', { trackKind: 'translated' })],
  asrContradictedByPage: [asr('English', 'en', { studioMarker: 'creator' })],
  asrStillProcessing: [asr('English (auto-generated)', 'en', { status: 'syncing' })],
  asrAndUnknown: [asr('English (auto-generated)', 'en'), track('Hindi', 'hi', {})],
  // Confirmed automatic, but not eligible.
  asrUnknownLanguage: [asr('Unknown language', 'und')],
} as const satisfies Record<string, readonly MockTrack[]>;

export type ScenarioName = keyof typeof SCENARIOS;

/** Ground truth, written by hand and kept apart from the classifier so tests can compare them. */
export const EXPECTED: Record<ScenarioName, CaptionAudit> = {
  none: 'none',
  asrEnglish: 'asr-only',
  asrBangla: 'asr-only',
  asrTwoLanguages: 'asr-only',
  manualThenAsrSameLanguage: 'mixed',
  asrThenManualsManyLanguages: 'mixed',
  manualOnly: 'manual-only',
  manualForced: 'manual-only',
  manualAutoSynced: 'manual-only',
  manualNamedAutomatic: 'review',
  kindMissing: 'review',
  markerOnly: 'review',
  kindUnrecognized: 'review',
  asrContradictedByPage: 'review',
  asrStillProcessing: 'review',
  asrAndUnknown: 'review',
  asrUnknownLanguage: 'asr-only',
};

/** Percentages; must add up to 100. */
const WEIGHTS: Record<ScenarioName, number> = {
  none: 7,
  asrEnglish: 28,
  asrBangla: 24,
  asrTwoLanguages: 3,
  manualThenAsrSameLanguage: 11,
  asrThenManualsManyLanguages: 6,
  manualOnly: 9,
  manualForced: 2,
  manualAutoSynced: 2,
  manualNamedAutomatic: 1,
  kindMissing: 1,
  markerOnly: 1,
  kindUnrecognized: 1,
  asrContradictedByPage: 1,
  asrStillProcessing: 1,
  asrAndUnknown: 1,
  asrUnknownLanguage: 1,
};

const NAMES = Object.keys(WEIGHTS) as ScenarioName[];

export function pickScenario(index: number): ScenarioName {
  let roll = mulberry32(index + 500_009)() * 100;
  for (const name of NAMES) {
    roll -= WEIGHTS[name];
    if (roll < 0) return name;
  }
  return 'none';
}
