import { z } from '@/core/zod';
import { ErrorCodeSchema } from './errors';

/** Why one video or track could not be processed. */
export const ItemErrorSchema = z.strictObject({
  code: z.enum([
    ...ErrorCodeSchema.options,
    'TRANSIENT',
    'PERMANENT',
    'RATE_LIMITED',
    'REFUSED',
    'TIMEOUT',
    'RESULT_MISSING',
    'UNREADABLE',
    'INTERRUPTED',
    // Checks before a simulated removal: the track is left alone.
    'NOT_IDENTIFIED',
    'STILL_PROCESSING',
    // Recorded by 0.8.0 and earlier, when only automatic tracks could be targets.
    'NOT_CONFIRMED_ASR',
    'ALREADY_ABSENT',
    'EVIDENCE_CHANGED',
    'VIDEO_HAS_UNKNOWN',
    'AUDIT_OUTDATED',
    // Checks after a simulated removal.
    'STILL_PRESENT',
    'COLLATERAL_CHANGE',
    'VERIFY_FAILED',
    'ACKNOWLEDGED',
  ]),
  message: z.string().max(300),
});
export type ItemError = z.infer<typeof ItemErrorSchema>;
export type ItemErrorCode = ItemError['code'];

export interface Guidance {
  title: string;
  action: string;
  /** Whether trying again could reasonably give a different result. */
  retry: 'likely' | 'unlikely' | 'never';
}

/** What a person should understand and do. Every code has an entry, checked by the compiler. */
export const GUIDANCE: Record<ItemErrorCode, Guidance> = {
  TRANSIENT: {
    title: 'Did not finish loading',
    action: 'Usually temporary. Retry.',
    retry: 'likely',
  },
  TIMEOUT: { title: 'Took too long', action: 'Usually temporary. Retry.', retry: 'likely' },
  INTERRUPTED: { title: 'Stopped midway', action: 'Retry when ready.', retry: 'likely' },
  RATE_LIMITED: { title: 'Asked to slow down', action: 'Wait, then retry.', retry: 'likely' },
  BUSY: { title: 'Something else was running', action: 'Retry when it is done.', retry: 'likely' },
  STORAGE: {
    title: 'Could not save',
    action: 'Check free disk space, then retry.',
    retry: 'likely',
  },
  STORAGE_FULL: {
    title: 'Device is out of space',
    action: 'Free some space, then retry.',
    retry: 'likely',
  },
  DATA_DAMAGED: {
    title: 'Saved data is damaged',
    action: 'Open Diagnostics, Stored data, for what to do.',
    retry: 'never',
  },
  RESULT_MISSING: {
    title: 'Saved result was lost',
    action: 'Retry to inspect it again.',
    retry: 'likely',
  },
  PERMANENT: {
    title: 'Video is unavailable',
    action: 'It may be deleted, private or blocked. Open it yourself; retrying rarely helps.',
    retry: 'unlikely',
  },
  NOT_FOUND: {
    title: 'No longer in the video list',
    action: 'Reload the channel, then audit again.',
    retry: 'unlikely',
  },
  REFUSED: {
    title: 'Access was refused',
    action: 'Check your permissions. Do not keep retrying.',
    retry: 'never',
  },
  UNREADABLE: {
    title: 'Subtitle details were unreadable',
    action: 'The format is not supported. Report it; do not act on this video.',
    retry: 'unlikely',
  },
  NOT_IDENTIFIED: {
    title: 'Track not identified beyond doubt',
    action: 'Left alone. Audit the video again.',
    retry: 'never',
  },
  STILL_PROCESSING: {
    title: 'Still processing',
    action: 'Left alone. Audit again once YouTube has finished.',
    retry: 'never',
  },
  NOT_CONFIRMED_ASR: {
    title: 'Not confirmed automatic',
    action: 'Left alone. Audit the video again to see why.',
    retry: 'never',
  },
  ALREADY_ABSENT: {
    title: 'Already gone',
    action: 'Nothing to do. Audit again to refresh the results.',
    retry: 'never',
  },
  EVIDENCE_CHANGED: {
    title: 'Changed since the audit',
    action: 'Left alone. Audit the video again before deciding.',
    retry: 'never',
  },
  VIDEO_HAS_UNKNOWN: {
    title: 'Video had an unidentified track (older rule)',
    action: 'Left alone. Resolve the review first.',
    retry: 'never',
  },
  AUDIT_OUTDATED: {
    title: 'Audited with older rules',
    action: 'Left alone. Audit the video again.',
    retry: 'never',
  },
  STILL_PRESENT: {
    title: 'Track was still there afterwards',
    action: 'Use Check results. Do not assume it was removed.',
    retry: 'never',
  },
  COLLATERAL_CHANGE: {
    title: 'Another track changed',
    action: 'Stop and look at this video before doing anything else.',
    retry: 'never',
  },
  VERIFY_FAILED: {
    title: 'Result could not be checked',
    action: 'Use Check results. Do not assume it was removed.',
    retry: 'never',
  },
  ACKNOWLEDGED: {
    title: 'Outcome never confirmed',
    action: 'You accepted this as unresolved. Audit the video again.',
    retry: 'never',
  },
  INVALID_MESSAGE: { title: 'Internal error', action: 'See Activity.', retry: 'unlikely' },
  FORBIDDEN_SENDER: { title: 'Internal error', action: 'See Activity.', retry: 'unlikely' },
  EMERGENCY_STOP: {
    title: 'Emergency stop',
    action: 'Release the stop, then resume.',
    retry: 'likely',
  },
  STUDIO_UNAVAILABLE: {
    title: 'Studio was not available',
    action: 'Open YouTube Studio, then retry.',
    retry: 'likely',
  },
  INVALID_STATE: { title: 'Not possible right now', action: 'See Activity.', retry: 'unlikely' },
  CHANNEL_LOCKED: {
    title: 'Channel is in use',
    action: 'Finish or cancel the other job.',
    retry: 'likely',
  },
  CHANNEL_UNCONFIRMED: {
    title: 'Channel not confirmed',
    action: 'Open the right channel.',
    retry: 'unlikely',
  },
  FEATURE_DISABLED: { title: 'Switched off', action: 'Not available here.', retry: 'never' },
  WRITE_NOT_AUTHORIZED: { title: 'Not authorized', action: 'Not available here.', retry: 'never' },
  INTERNAL: { title: 'Unexpected error', action: 'See Activity, then retry.', retry: 'unlikely' },
};
