import { z } from '@/core/zod';
import { LIVE_CHANNEL_ID, LIVE_VIDEO_ID } from './ids';

/**
 * Facts derivable from the Studio address bar alone. A URL is a hint, not proof of identity or
 * access, so `evidence` is fixed to `url` and no safety gate accepts it as channel verification.
 */
export const StudioContextSchema = z.strictObject({
  evidence: z.literal('url'),
  channelId: z.string().regex(LIVE_CHANNEL_ID).nullable(),
  videoId: z.string().regex(LIVE_VIDEO_ID).nullable(),
  section: z.string().max(40).nullable(),
});
export type StudioContext = z.infer<typeof StudioContextSchema>;
