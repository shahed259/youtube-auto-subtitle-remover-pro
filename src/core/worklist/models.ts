import { LIVE_VIDEO_ID } from '@/core/domain/ids';
import { BasisSchema } from '@/core/evidence/observation';
import { z } from '@/core/zod';

/**
 * Real videos that a person looks at by hand. The list comes from the user, and what it says about a
 * video is what the user saw. It is a notebook: it removes nothing and permits nothing.
 */
export const MAX_WORK_ITEMS = 10_000;
export const MAX_LANGUAGES = 12;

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

export const WorkReviewSchema = z
  .strictObject({
    finding: FindingSchema,
    basis: BasisSchema,
    /** Languages of the subtitle tracks, as the person gave them. A language twice means two tracks. */
    languages: z.array(LanguageCodeSchema).max(MAX_LANGUAGES),
    checkedAt: z.iso.datetime(),
  })
  .refine(
    ({ finding, basis }) =>
      !(basis === 'never-uploaded' && finding !== 'automatic-only') &&
      !(basis === 'uploaded' && finding !== 'manual-only'),
    'How the person knows does not fit what was found.',
  )
  .refine(
    ({ finding, languages }) => languages.length === 0 || HAS_SUBTITLES.includes(finding),
    'Languages belong to subtitle tracks.',
  );
export type WorkReview = z.infer<typeof WorkReviewSchema>;

export const WorkItemSchema = z.strictObject({
  videoId: z.string().regex(LIVE_VIDEO_ID),
  source: z.literal('live'),
  addedAt: z.iso.datetime(),
  review: WorkReviewSchema.nullable(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const WORK_STATES = ['to-check', 'has-subtitles', 'no-subtitles', 'unclear'] as const;
export type WorkState = (typeof WORK_STATES)[number];

/**
 * Where a video stands for removing all subtitles. Whether a track is automatic or uploaded does not
 * matter here. `has-subtitles` is what a person saw; it is never permission to remove anything.
 */
export function workStateOf({ review }: Pick<WorkItem, 'review'>): WorkState {
  if (!review) return 'to-check';
  if (review.finding === 'none') return 'no-subtitles';
  return HAS_SUBTITLES.includes(review.finding) ? 'has-subtitles' : 'unclear';
}

export function countStates(items: readonly WorkItem[]): Record<WorkState, number> {
  const counts: Record<WorkState, number> = {
    'to-check': 0,
    'has-subtitles': 0,
    'no-subtitles': 0,
    unclear: 0,
  };
  for (const item of items) counts[workStateOf(item)] += 1;
  return counts;
}

/** The next video to look at: after the given one if there is one, or else the first. */
export function nextToCheck(items: readonly WorkItem[], after: string | null): WorkItem | null {
  const start = items.findIndex((item) => item.videoId === after) + 1;
  const ahead = [...items.slice(start), ...items.slice(0, start)];
  return ahead.find((item) => item.review === null && item.videoId !== after) ?? null;
}
