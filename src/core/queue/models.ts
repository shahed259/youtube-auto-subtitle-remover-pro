import {
  CaptionObservationSchema,
  ReasonCodeSchema,
  VerdictSchema,
} from '@/core/classification/evidence';
import { ItemErrorSchema } from '@/core/domain/item-error';
import { SourceSchema, VerdictCountsSchema } from '@/core/domain/models';
import { z } from '@/core/zod';

const isoDate = z.iso.datetime();
const count = z.int().nonnegative();

export const JobScopeSchema = z.enum(['all', 'not-inspected', 'review']);
export type JobScope = z.infer<typeof JobScopeSchema>;

export const JobStateSchema = z.enum(['running', 'paused', 'completed', 'cancelled']);
export type JobState = z.infer<typeof JobStateSchema>;

export const PauseReasonSchema = z.enum([
  'user',
  'emergency-stop',
  'interrupted',
  'channel-unconfirmed',
  'platform-refused',
  'rate-limited',
  'too-many-failures',
  'needs-reconciliation',
  'verification-failed',
  'internal-error',
]);
export type PauseReason = z.infer<typeof PauseReasonSchema>;

export const ItemStateSchema = z.enum([
  'pending',
  'in-flight',
  'retry-wait',
  'done',
  'failed',
  /** A check before acting said to leave this alone. */
  'skipped',
  /** A write whose effect is not known. Never retried automatically. */
  'uncertain',
  'cancelled',
]);
export type ItemState = z.infer<typeof ItemStateSchema>;

export const ItemCountsSchema = z.strictObject({
  pending: count,
  'in-flight': count,
  'retry-wait': count,
  done: count,
  failed: count,
  skipped: count,
  uncertain: count,
  cancelled: count,
});
export type ItemCounts = z.infer<typeof ItemCountsSchema>;

export const EMPTY_COUNTS: ItemCounts = {
  pending: 0,
  'in-flight': 0,
  'retry-wait': 0,
  done: 0,
  failed: 0,
  skipped: 0,
  uncertain: 0,
  cancelled: 0,
};

export const JobKindSchema = z.enum(['audit', 'removal-simulation']);
export type JobKind = z.infer<typeof JobKindSchema>;

/** Exactly what the user approved. Recomputed and compared when the job is created. */
export const ApprovedPlanSchema = z.strictObject({
  languages: z.array(z.string().min(1).max(50)).min(1).max(200),
  videos: z.int().positive(),
  tracks: z.int().positive(),
  /** How many of each kind the person approved. Plans from 0.8.0 and earlier have none. */
  kinds: VerdictCountsSchema.optional(),
  digest: z.string().regex(/^[0-9a-f]{14}$/),
});
export type ApprovedPlan = z.infer<typeof ApprovedPlanSchema>;

const JobShape = z.strictObject({
  jobId: z.uuid(),
  /** Supplied by the caller: repeating a create request returns the same job. */
  requestId: z.uuid(),
  kind: JobKindSchema,
  effect: z.enum(['read', 'write']),
  channelId: z.string(),
  channelTitle: z.string(),
  source: SourceSchema,
  scope: JobScopeSchema,
  plan: ApprovedPlanSchema.nullable(),
  state: JobStateSchema,
  pauseReason: PauseReasonSchema.nullable(),
  total: count,
  counts: ItemCountsSchema,
  /** Tracks found by finished items. */
  tally: VerdictCountsSchema,
  batches: count,
  consecutiveFailures: count,
  /** Time spent actually working, for rate and ETA. */
  activeMs: z.number().nonnegative(),
  createdAt: isoDate,
  updatedAt: isoDate,
  finishedAt: isoDate.nullable(),
});

/** A job that writes can only be a simulation on demo data. Anything else cannot be stored. */
export const JobSchema = JobShape.refine(
  (job) =>
    job.kind === 'audit'
      ? job.effect === 'read' && job.plan === null
      : job.effect === 'write' && job.source === 'mock' && job.plan !== null,
  'only simulations on demo data may write',
);
export type Job = z.infer<typeof JobSchema>;

export const JobItemSchema = z.strictObject({
  jobId: z.uuid(),
  seq: count,
  videoId: z.string(),
  /** The track for a removal; empty for an audit, which covers the whole video. */
  targetRef: z.string(),
  state: ItemStateSchema,
  attempts: count,
  /** Identifies one attempt; a result carrying any other id is discarded. */
  attemptId: z.uuid().nullable(),
  nextAttemptAt: z.number().nullable(),
  /** Set in its own transaction before a write begins. Null means nothing can have happened. */
  writeStartedAt: isoDate.nullable(),
  error: ItemErrorSchema.nullable(),
  result: VerdictCountsSchema.nullable(),
  updatedAt: isoDate,
});
export type JobItem = z.infer<typeof JobItemSchema>;

/** One row per channel with an unfinished job. */
export const ChannelLockSchema = z.strictObject({
  channelId: z.string(),
  jobId: z.uuid(),
  acquiredAt: isoDate,
});
export type ChannelLock = z.infer<typeof ChannelLockSchema>;

/** Written in the same transaction as each batch, so it can never disagree with the items. */
export const CheckpointSchema = z.strictObject({
  jobId: z.uuid(),
  batch: count,
  at: isoDate,
  counts: ItemCountsSchema,
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

/** A classified track as stored. Keeps the raw evidence so a verdict can always be explained. */
export const CaptionTrackSchema = z.strictObject({
  videoId: z.string(),
  trackRef: z.string(),
  channelId: z.string(),
  source: SourceSchema,
  verdict: VerdictSchema,
  eligible: z.boolean(),
  reasons: z.array(ReasonCodeSchema).min(1),
  rulesVersion: z.int().positive(),
  evidence: CaptionObservationSchema,
  jobId: z.uuid(),
  classifiedAt: isoDate,
  simulatedRemovalAt: isoDate.nullable(),
});
export type CaptionTrack = z.infer<typeof CaptionTrackSchema>;

/** Append-only. Written in the same transaction as the change it describes. */
export const OperationEventSchema = z.enum([
  'job-created',
  'job-paused',
  'job-resumed',
  'job-cancelled',
  'job-completed',
  'job-retrying',
  'failed',
  'skipped',
  'write-started',
  'removed-verified',
  'uncertain',
  'reconciled',
  'acknowledged',
]);
export type OperationEvent = z.infer<typeof OperationEventSchema>;

export const OperationSchema = z.strictObject({
  id: z.int().optional(),
  jobId: z.uuid(),
  seq: count.nullable(),
  videoId: z.string().nullable(),
  trackRef: z.string().nullable(),
  source: SourceSchema,
  event: OperationEventSchema,
  at: isoDate,
  detail: z.record(z.string(), z.unknown()),
});
export type Operation = z.infer<typeof OperationSchema>;

export const isTerminal = (state: JobState): boolean =>
  state === 'completed' || state === 'cancelled';
