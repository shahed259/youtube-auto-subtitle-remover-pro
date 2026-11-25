import type { CaptionAudit, VerdictCounts } from '@/core/domain/models';
import {
  CaptionObservationSchema,
  type CaptionObservation,
  type Classification,
  type ReasonCode,
  type Verdict,
} from './evidence';

/** Bump whenever a rule changes so stored verdicts can be told apart and re-run. */
export const RULES_VERSION = 1;

/**
 * Words that claim a track is automatic, in the languages this channel is likely to use. They are
 * only ever used to *doubt* a manual verdict. A label can be typed by anyone.
 */
const AUTOMATIC_WORDING =
  /\bauto(?:matic(?:ally)?)?\b|\bauto[-\s]?generated\b|স্বয়ংক্রিয়|स्वचालित|automático|automatique|automatisch/iu;

function result(verdict: Verdict, reasons: ReasonCode[], eligible = false): Classification {
  return { verdict, eligible, reasons, rulesVersion: RULES_VERSION };
}

export function isKnownLanguage(tag: string | null): boolean {
  if (!tag) return false;
  try {
    const [canonical] = Intl.getCanonicalLocales(tag);
    // "und" is the standard tag for "undetermined"; "zxx" means "no linguistic content".
    return canonical !== undefined && !/^(?:und|zxx|mul|mis)\b/i.test(canonical);
  } catch {
    return false;
  }
}

function contradictionsOfAsr(o: CaptionObservation): ReasonCode[] {
  const reasons: ReasonCode[] = [];
  if (o.studioMarker === 'creator') reasons.push('studio-marker-conflict');
  if (o.isAutoSynced === true) reasons.push('auto-synced-upload');
  if (o.status !== null && o.status.toLowerCase() !== 'serving') reasons.push('status-not-serving');
  return reasons;
}

function contradictionsOfManual(o: CaptionObservation): ReasonCode[] {
  const reasons: ReasonCode[] = [];
  if (o.studioMarker === 'automatic') reasons.push('studio-marker-conflict');
  if (AUTOMATIC_WORDING.test(o.label)) reasons.push('label-claims-automatic');
  return reasons;
}

/**
 * Classifies one track on its own evidence. The only fact that can establish ASR is the documented
 * track kind; language, label, and position in the list never can. Any contradiction gives UNKNOWN.
 */
export function classifyTrack(observation: CaptionObservation): Classification {
  const kind = observation.trackKind?.toLowerCase();
  switch (kind) {
    case 'asr': {
      const doubts = contradictionsOfAsr(observation);
      if (doubts.length > 0) return result('UNKNOWN', ['kind-asr', ...doubts]);
      return isKnownLanguage(observation.languageTag)
        ? result('ASR', ['kind-asr'], true)
        : result('ASR', ['kind-asr', 'language-unknown']);
    }
    case 'standard':
    case 'forced': {
      const doubts = contradictionsOfManual(observation);
      return doubts.length > 0
        ? result('UNKNOWN', [`kind-${kind}`, ...doubts])
        : result('MANUAL', [`kind-${kind}`]);
    }
    case undefined:
      return result(
        'UNKNOWN',
        observation.studioMarker === null
          ? ['kind-missing']
          : ['kind-missing', 'studio-marker-unvalidated'],
      );
    default:
      return result('UNKNOWN', ['kind-unrecognized']);
  }
}

export interface ClassifiedTrack {
  observation: CaptionObservation;
  classification: Classification;
}

/** Same facts, ignoring when they were observed. */
export function sameEvidence(a: CaptionObservation, b: CaptionObservation): boolean {
  const key = (o: CaptionObservation) =>
    JSON.stringify([
      o.videoId,
      o.source,
      o.languageTag,
      o.label,
      o.trackKind,
      o.isAutoSynced,
      o.status,
      o.studioMarker,
    ]);
  return key(a) === key(b);
}

/**
 * Classifies everything reported for a video, adding the checks that need the whole list.
 * Returns one entry per distinct track. A malformed entry rejects the whole inspection, because a
 * list that is partly unreadable cannot be trusted to be complete.
 */
export function classifyVideo(videoId: string, reported: readonly unknown[]): ClassifiedTrack[] {
  const byRef = new Map<string, CaptionObservation[]>();
  for (const raw of reported) {
    const observation = CaptionObservationSchema.parse(raw);
    byRef.set(observation.trackRef, [...(byRef.get(observation.trackRef) ?? []), observation]);
  }

  return [...byRef.values()].flatMap((sightings) => {
    const [observation, ...rest] = sightings;
    if (!observation) return [];
    const own = classifyTrack(observation);
    const blockers: ReasonCode[] = [];
    if (sightings.some((o) => o.videoId !== videoId)) blockers.push('video-mismatch');
    if (rest.some((o) => !sameEvidence(observation, o))) blockers.push('duplicate-conflict');
    const classification =
      blockers.length > 0 ? result('UNKNOWN', [...own.reasons, ...blockers]) : own;
    return [{ observation, classification }];
  });
}

export function countVerdicts(tracks: readonly ClassifiedTrack[]): VerdictCounts {
  const counts: VerdictCounts = { asr: 0, manual: 0, unknown: 0 };
  for (const { classification } of tracks) {
    if (classification.verdict === 'ASR') counts.asr += 1;
    else if (classification.verdict === 'MANUAL') counts.manual += 1;
    else counts.unknown += 1;
  }
  return counts;
}

export function summarizeAudit({ asr, manual, unknown }: VerdictCounts): CaptionAudit {
  if (unknown > 0) return 'review';
  if (asr > 0) return manual > 0 ? 'mixed' : 'asr-only';
  return manual > 0 ? 'manual-only' : 'none';
}
