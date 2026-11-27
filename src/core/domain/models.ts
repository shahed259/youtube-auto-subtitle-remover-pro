import { z } from '@/core/zod';
import { ItemErrorSchema } from './item-error';
import { LIVE_CHANNEL_ID, LIVE_VIDEO_ID, MOCK_CHANNEL_ID, MOCK_VIDEO_ID } from './ids';

/**
 * Every stored record says where it came from, and mock identifiers contain a colon so they can
 * never satisfy the live patterns. Demo data therefore cannot be mistaken for a real channel.
 */
export const SourceSchema = z.enum(['mock', 'live']);
export type Source = z.infer<typeof SourceSchema>;

const isoDate = z.iso.datetime();

export const ChannelSchema = z
  .strictObject({
    channelId: z.string(),
    title: z.string().min(1).max(200),
    source: SourceSchema,
    /** Verification is a Phase 2 capability; nothing in Phase 1 can produce `verified`. */
    verification: z.enum(['unverified', 'verified']),
    updatedAt: isoDate,
  })
  .refine(
    (c) => (c.source === 'mock' ? MOCK_CHANNEL_ID : LIVE_CHANNEL_ID).test(c.channelId),
    'channelId does not match its source',
  );
export type Channel = z.infer<typeof ChannelSchema>;

export const VisibilitySchema = z.enum(['public', 'unlisted', 'private']);

/**
 * Outcome of inspecting one video's captions. `review` wins over everything else: a single track
 * that could not be identified is enough to flag the whole video for a person.
 */
export const CaptionAuditSchema = z.enum([
  'not-inspected',
  'none',
  'asr-only',
  'manual-only',
  'mixed',
  'review',
]);
export type CaptionAudit = z.infer<typeof CaptionAuditSchema>;

export const VerdictCountsSchema = z.strictObject({
  asr: z.int().nonnegative(),
  manual: z.int().nonnegative(),
  unknown: z.int().nonnegative(),
});
export type VerdictCounts = z.infer<typeof VerdictCountsSchema>;

/** Why the latest inspection of a video failed. Cleared by the next successful one. */
export const AuditErrorSchema = z.strictObject({
  ...ItemErrorSchema.shape,
  at: isoDate,
  /** Attempts over the video's whole history, so retrying does not erase them. */
  attempts: z.int().positive(),
});
export type AuditError = z.infer<typeof AuditErrorSchema>;

export const VideoSchema = z
  .strictObject({
    videoId: z.string(),
    channelId: z.string(),
    title: z.string().max(200),
    visibility: VisibilitySchema,
    publishedAt: isoDate,
    durationSeconds: z.int().nonnegative(),
    source: SourceSchema,
    captionAudit: CaptionAuditSchema,
    trackCounts: VerdictCountsSchema,
    auditedAt: isoDate.nullable(),
    auditError: AuditErrorSchema.nullable(),
    discoveredAt: isoDate,
  })
  .refine(
    (v) =>
      v.source === 'mock'
        ? MOCK_VIDEO_ID.test(v.videoId) && MOCK_CHANNEL_ID.test(v.channelId)
        : LIVE_VIDEO_ID.test(v.videoId) && LIVE_CHANNEL_ID.test(v.channelId),
    'video identifiers do not match their source',
  );
export type Video = z.infer<typeof VideoSchema>;

export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const SettingsSchema = z.strictObject({
  /** `audit` is the only mode this build can represent. */
  mode: z.literal('audit').default('audit'),
  /** Latched: survives restarts until a person releases it. */
  emergencyStop: z.boolean().default(false),
  logLevel: LogLevelSchema.default('info'),
  /** Section of a Studio video address, taken from a page the user had open. Never assumed. */
  videoSection: z
    .string()
    .regex(/^[a-z-]{1,40}$/)
    .nullable()
    .default(null),
  /** The channel the work list belongs to, taken from a channel page the user had open. A hint only. */
  worklistChannel: z.string().regex(LIVE_CHANNEL_ID).nullable().default(null),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** User-editable subset. Mode and emergency stop are deliberately not reachable from here. */
export const SettingsPatchSchema = z.strictObject({ logLevel: LogLevelSchema });

export const LogEntrySchema = z.strictObject({
  id: z.int().optional(),
  at: isoDate,
  level: LogLevelSchema,
  event: z.string().min(1),
  detail: z.record(z.string(), z.unknown()),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;
