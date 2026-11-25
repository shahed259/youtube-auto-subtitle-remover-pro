import type { Source } from '@/core/domain/models';
import { z } from '@/core/zod';
import { classifyVideo, RULES_VERSION } from './classify';
import { CaptionObservationSchema, type ReasonCode, type Verdict } from './evidence';

/** The answer about one video. `NO_CAPTIONS` describes a video; the others describe a track. */
export const CaptionStatusSchema = z.enum([
  'CONFIRMED_ASR',
  'CONFIRMED_MANUAL',
  'UNKNOWN',
  'NO_CAPTIONS',
]);
export type CaptionStatus = z.infer<typeof CaptionStatusSchema>;
export type TrackStatus = Exclude<CaptionStatus, 'NO_CAPTIONS'>;

/**
 * Where a reading came from. Only the official API documents what kind a track is. A Studio page or a
 * person's account of one can never confirm anything here, whatever it says.
 */
export const READING_ORIGINS = ['official-api', 'studio-page', 'person'] as const;
export type ReadingOrigin = (typeof READING_ORIGINS)[number];

export interface CaptionReading {
  origin: ReadingOrigin;
  source: Source;
  videoId: string;
  /** Whether every track of the video is known to be in the list. */
  complete: boolean;
  tracks: readonly unknown[];
}

/** Reasons beyond those of the rules themselves. */
export type StatusReason =
  | ReasonCode
  | 'origin-cannot-confirm'
  | 'list-incomplete'
  | 'source-mismatch'
  | 'empty-not-documented'
  | 'empty-documented';

export interface TrackAnswer {
  trackRef: string;
  status: TrackStatus;
  reasons: readonly StatusReason[];
}

export interface VideoAnswer {
  videoId: string;
  rulesVersion: number;
  tracks: readonly TrackAnswer[];
  /** Set only when no track was listed. An empty list is not proof unless it is documented to be. */
  whenEmpty: { status: 'NO_CAPTIONS' | 'UNKNOWN'; reason: StatusReason } | null;
}

const STATUS_OF: Record<Verdict, TrackStatus> = {
  ASR: 'CONFIRMED_ASR',
  MANUAL: 'CONFIRMED_MANUAL',
  UNKNOWN: 'UNKNOWN',
};

/** Thrown when a reading claims something its origin cannot know. */
export class ReadingError extends Error {}

/**
 * Turns one read-only reading into answers. Any doubt gives UNKNOWN. Language and order are never
 * looked at to decide what a track is, and nothing here is permission to remove anything.
 */
export function answerFor(reading: CaptionReading): VideoAnswer {
  const { origin, source, videoId, complete, tracks: reported } = reading;
  const documented = origin === 'official-api';
  if (!documented) {
    for (const raw of reported) {
      const { trackKind, isAutoSynced, status } = CaptionObservationSchema.parse(raw);
      if (trackKind !== null || isAutoSynced !== null || status !== null) {
        throw new ReadingError('Only the official API can report what kind a track is.');
      }
    }
  }

  const tracks = classifyVideo(videoId, reported).map(
    ({ observation, classification }): TrackAnswer => {
      const doubts: StatusReason[] = [];
      if (!documented) doubts.push('origin-cannot-confirm');
      if (!complete) doubts.push('list-incomplete');
      if (observation.source !== source) doubts.push('source-mismatch');
      const confirmed = STATUS_OF[classification.verdict];
      return {
        trackRef: observation.trackRef,
        status: doubts.length > 0 ? 'UNKNOWN' : confirmed,
        reasons: [...classification.reasons, ...doubts],
      };
    },
  );

  return { videoId, rulesVersion: RULES_VERSION, tracks, whenEmpty: emptyAnswer(reading) };
}

function emptyAnswer({ origin, complete, tracks }: CaptionReading): VideoAnswer['whenEmpty'] {
  if (tracks.length > 0) return null;
  if (!complete) return { status: 'UNKNOWN', reason: 'list-incomplete' };
  return origin === 'official-api'
    ? { status: 'NO_CAPTIONS', reason: 'empty-documented' }
    : { status: 'UNKNOWN', reason: 'empty-not-documented' };
}
