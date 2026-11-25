import { answerFor, type VideoAnswer } from '@/core/classification/caption-status';
import type { CaptionObservation } from '@/core/classification/evidence';
import type { AdapterOutcome } from './contract';

/**
 * What a future page reader's result would amount to. A page documents neither what kind a track is nor
 * that a list is complete, so every answer is UNKNOWN until a reviewed rule change says otherwise. A
 * page the reader does not support is UNKNOWN too, never "no captions".
 */
export function answerFromPage(
  videoId: string,
  outcome: AdapterOutcome,
  observedAt: string,
): VideoAnswer {
  const tracks =
    outcome.kind === 'unsupported'
      ? []
      : outcome.tracks.map((track): CaptionObservation => ({
          trackRef: track.trackRef,
          videoId,
          source: 'live',
          observedAt,
          languageTag: track.languageTag,
          label: track.label,
          trackKind: null,
          isAutoSynced: null,
          status: null,
          studioMarker: track.marker,
        }));
  return answerFor({ origin: 'studio-page', source: 'live', videoId, complete: false, tracks });
}
