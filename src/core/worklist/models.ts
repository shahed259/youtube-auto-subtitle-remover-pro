import { LIVE_VIDEO_ID } from '@/core/domain/ids';
import { BasisSchema, type Basis } from '@/core/evidence/observation';
import { z } from '@/core/zod';

/**
 * Real videos that a person looks at by hand. The list comes from the user, and what it says about a
 * video is what the user saw. It is a notebook: nothing in it makes a track eligible for anything.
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

/** Findings about automatic tracks need to say how the person knows. */
const ABOUT_KIND: readonly Finding[] = ['automatic-only', 'manual-only', 'both'];

export const WorkReviewSchema = z
  .strictObject({
    finding: FindingSchema,
    basis: BasisSchema,
    /** Languages of the automatic tracks, as the person gave them. */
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
    ({ finding, languages }) =>
      languages.length === 0 || finding === 'automatic-only' || finding === 'both',
    'Languages belong to automatic tracks.',
  );
export type WorkReview = z.infer<typeof WorkReviewSchema>;

export const WorkItemSchema = z.strictObject({
  videoId: z.string().regex(LIVE_VIDEO_ID),
  source: z.literal('live'),
  addedAt: z.iso.datetime(),
  review: WorkReviewSchema.nullable(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const WORK_STATES = ['to-check', 'candidate', 'mixed', 'protected', 'unclear'] as const;
export type WorkState = (typeof WORK_STATES)[number];

const KNOWN: readonly Basis[] = ['never-uploaded', 'uploaded', 'told'];

/**
 * Where a video stands. `candidate` means a person knows, from something other than Studio's own
 * wording, that every track is automatic. It is never permission to remove one.
 */
export function workStateOf({ review }: Pick<WorkItem, 'review'>): WorkState {
  if (!review) return 'to-check';
  const { finding, basis } = review;
  if (finding === 'none') return 'protected';
  if (!ABOUT_KIND.includes(finding) || !KNOWN.includes(basis)) return 'unclear';
  if (finding === 'manual-only') return 'protected';
  return finding === 'both' ? 'mixed' : 'candidate';
}

export function countStates(items: readonly WorkItem[]): Record<WorkState, number> {
  const counts: Record<WorkState, number> = {
    'to-check': 0,
    candidate: 0,
    mixed: 0,
    protected: 0,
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
