import { SourceSchema } from '@/core/domain/models';
import { z } from '@/core/zod';

/**
 * What an adapter saw, with no judgement about what the track is. `null` always means "could not be
 * determined" and is never treated as a default.
 */
export const CaptionObservationSchema = z.strictObject({
  trackRef: z.string().min(1).max(200),
  videoId: z.string().min(1),
  source: SourceSchema,
  observedAt: z.iso.datetime(),
  languageTag: z.string().max(50).nullable(),
  label: z.string().max(300),
  /** Documented Data API field `snippet.trackKind`: "ASR", "forced" or "standard". */
  trackKind: z.string().max(50).nullable(),
  /** Documented Data API field: timing sync was requested when the track was *uploaded*. */
  isAutoSynced: z.boolean().nullable(),
  /** Documented Data API field: "failed", "serving" or "syncing". */
  status: z.string().max(50).nullable(),
  /**
   * What a Studio page showed about who made the track. No Studio page has been studied yet, so
   * this can only ever contradict other evidence, never establish a verdict by itself.
   */
  studioMarker: z.enum(['automatic', 'creator']).nullable(),
});
export type CaptionObservation = z.infer<typeof CaptionObservationSchema>;

export const VerdictSchema = z.enum(['ASR', 'MANUAL', 'UNKNOWN']);
export type Verdict = z.infer<typeof VerdictSchema>;

export const ReasonCodeSchema = z.enum([
  // Establish a verdict
  'kind-asr',
  'kind-standard',
  'kind-forced',
  // Force UNKNOWN
  'kind-missing',
  'kind-unrecognized',
  'studio-marker-conflict',
  'studio-marker-unvalidated',
  'auto-synced-upload',
  'label-claims-automatic',
  'status-not-serving',
  'video-mismatch',
  'duplicate-conflict',
  // Block eligibility without changing the verdict
  'language-unknown',
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const ClassificationSchema = z.strictObject({
  verdict: VerdictSchema,
  /** True only for a confirmed automatic track with a known language. Not permission to remove. */
  eligible: z.boolean(),
  reasons: z.array(ReasonCodeSchema).min(1),
  rulesVersion: z.int().positive(),
});
export type Classification = z.infer<typeof ClassificationSchema>;

export const REASON_TEXT: Record<ReasonCode, string> = {
  'kind-asr': 'YouTube reports this track as speech recognition.',
  'kind-standard': 'YouTube reports this as a regular track.',
  'kind-forced': 'YouTube reports this as a forced track.',
  'kind-missing': 'No track type was available.',
  'kind-unrecognized': 'The track type is not one this version knows.',
  'studio-marker-conflict': 'The Studio page disagrees with the track type.',
  'studio-marker-unvalidated': 'A Studio page marking alone is not accepted as proof.',
  'auto-synced-upload': 'Timing was synced on upload, so someone may have uploaded it.',
  'label-claims-automatic': 'The name says automatic but the track type does not.',
  'status-not-serving': 'YouTube is still processing the track or failed to.',
  'video-mismatch': 'The track was reported for a different video.',
  'duplicate-conflict': 'The same track was reported twice with different details.',
  'language-unknown': 'The language could not be identified.',
};
