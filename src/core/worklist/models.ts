import { LIVE_VIDEO_ID } from '@/core/domain/ids';
import { BasisSchema } from '@/core/evidence/observation';
import { z } from '@/core/zod';

/**
 * Real videos that a person works through by hand. The list comes from the user, and what it says
 * about a video is what the user saw and did. The extension removes nothing: a person removes each
 * track in YouTube Studio, then records what they checked.
 */
export const MAX_WORK_ITEMS = 10_000;
export const MAX_LANGUAGES = 12;
export const MAX_TRACKS = 20;

export const FindingSchema = z.enum([
  'automatic-only',
  'manual-only',
  'both',
  'none',
  'processing',
  'unclear',
]);
export type Finding = z.infer<typeof FindingSchema>;

export const LanguageCodeSchema = z
  .string()
  .max(35)
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);

/** Findings that say the video has subtitles. Which kind is kept for reporting only. */
export const HAS_SUBTITLES: readonly Finding[] = ['automatic-only', 'manual-only', 'both'];

export const TrackKindSchema = z.enum(['automatic', 'uploaded', 'unknown']);
export type TrackKind = z.infer<typeof TrackKindSchema>;

/** Whether the person can get the track back if it is wanted later. */
export const BackupSchema = z.enum(['downloaded', 'own-copy', 'not-needed', 'none']);
export type Backup = z.infer<typeof BackupSchema>;

const isoDate = z.iso.datetime();

/** What the person saw after removing a track in Studio and reloading the page. */
export const RemovalSchema = z
  .strictObject({
    outcome: z.enum(['removed', 'not-removed', 'uncertain']),
    sessionId: z.uuid(),
    at: isoDate,
    /** After reloading, the track is no longer listed. */
    absent: z.boolean(),
    /** Every other track of the video is listed as before. */
    othersUnchanged: z.boolean(),
    /** Title, thumbnail and visibility look as before. */
    videoUnchanged: z.boolean(),
  })
  .refine(
    (r) => r.outcome !== 'removed' || (r.absent && r.othersUnchanged && r.videoUnchanged),
    'A removal counts only with every check made.',
  );
export type Removal = z.infer<typeof RemovalSchema>;

export const RecheckSchema = z.strictObject({
  at: isoDate,
  result: z.enum(['still-absent', 'reappeared']),
});

/**
 * One caption track as the person identified it. `n` only numbers the rows; it is never a sign of
 * what a track is. Language, kind and label together must tell it apart from the others.
 */
export const TrackNoteSchema = z.strictObject({
  n: z.int().min(1).max(MAX_TRACKS),
  language: LanguageCodeSchema,
  kind: TrackKindSchema,
  /** The track's name as Studio shows it, when needed to tell two tracks apart. */
  label: z.string().max(60),
  backup: BackupSchema.nullable(),
  removal: RemovalSchema.nullable(),
  /** A later look, because whether removed automatic captions come back is not documented. */
  recheck: RecheckSchema.nullable(),
});
export type TrackNote = z.infer<typeof TrackNoteSchema>;

const sameTrack = (a: TrackNote, b: TrackNote) =>
  a.language.toLowerCase() === b.language.toLowerCase() &&
  a.kind === b.kind &&
  a.label.trim().toLowerCase() === b.label.trim().toLowerCase();

export const WorkReviewSchema = z
  .strictObject({
    finding: FindingSchema,
    basis: BasisSchema,
    /** Languages of the subtitle tracks, as given in 0.8.0 and 0.9.0. */
    languages: z.array(LanguageCodeSchema).max(MAX_LANGUAGES),
    checkedAt: isoDate,
    /** Each track, exactly. Missing in notes made before 0.10.0. */
    tracks: z.array(TrackNoteSchema).max(MAX_TRACKS).optional(),
  })
  .refine(
    ({ finding, basis }) =>
      !(basis === 'never-uploaded' && finding !== 'automatic-only') &&
      !(basis === 'uploaded' && finding !== 'manual-only'),
    'How you know does not fit what you found.',
  )
  .refine(
    ({ finding, languages, tracks = [] }) =>
      (languages.length === 0 && tracks.length === 0) || HAS_SUBTITLES.includes(finding),
    'List tracks only for a video with subtitles.',
  )
  .refine(
    ({ tracks = [] }) =>
      new Set(tracks.map((t) => t.n)).size === tracks.length &&
      tracks.every((t, i) => tracks.findIndex((o) => sameTrack(o, t)) === i),
    'Two tracks look the same: add the name Studio shows for each.',
  );
export type WorkReview = z.infer<typeof WorkReviewSchema>;

export const WorkItemSchema = z.strictObject({
  videoId: z.string().regex(LIVE_VIDEO_ID),
  source: z.literal('live'),
  addedAt: isoDate,
  review: WorkReviewSchema.nullable(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const WORK_STATES = [
  'to-check',
  'pending',
  'removed',
  'failed',
  'review',
  'no-subtitles',
] as const;
export type WorkState = (typeof WORK_STATES)[number];

/** Whether a track still has to be removed, by any plan. */
export function trackOpen(track: TrackNote): boolean {
  return track.removal === null || track.removal.outcome === 'not-removed';
}

/**
 * Where a video stands. `removed` means a person removed every listed track and checked each one
 * after reloading. It is what they saw, not a verification by the extension.
 */
export function workStateOf({ review }: Pick<WorkItem, 'review'>): WorkState {
  if (!review) return 'to-check';
  if (review.finding === 'none') return 'no-subtitles';
  if (!HAS_SUBTITLES.includes(review.finding)) return 'review';
  const tracks = review.tracks ?? [];
  if (
    tracks.some((t) => t.removal?.outcome === 'uncertain' || t.recheck?.result === 'reappeared')
  ) {
    return 'review';
  }
  if (tracks.some((t) => t.removal?.outcome === 'not-removed')) return 'failed';
  if (tracks.length === 0 || tracks.some((t) => t.removal === null)) return 'pending';
  return 'removed';
}

export function countStates(items: readonly WorkItem[]): Record<WorkState, number> {
  const counts = Object.fromEntries(WORK_STATES.map((s) => [s, 0])) as Record<WorkState, number>;
  for (const item of items) counts[workStateOf(item)] += 1;
  return counts;
}

/** The next video to look at: after the given one if there is one, or else the first. */
export function nextToCheck(items: readonly WorkItem[], after: string | null): WorkItem | null {
  const start = items.findIndex((item) => item.videoId === after) + 1;
  const ahead = [...items.slice(start), ...items.slice(0, start)];
  return ahead.find((item) => item.review === null && item.videoId !== after) ?? null;
}
