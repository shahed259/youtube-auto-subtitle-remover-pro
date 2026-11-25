import type { ReasonCode, Verdict } from '@/core/classification/evidence';
import type { CaptionAudit, Video } from '@/core/domain/models';
import type { Job, JobKind, JobScope, PauseReason } from '@/core/queue/models';
import type { Exclusion } from '@/core/removal/plan';
import { formatCount, plural } from './format';
import type { Tone } from './components/ui';

export const AUDIT_LABEL: Record<CaptionAudit, { text: string; tone: Tone }> = {
  'not-inspected': { text: 'Not inspected', tone: 'neutral' },
  none: { text: 'No subtitles', tone: 'neutral' },
  'asr-only': { text: 'Automatic', tone: 'violet' },
  'manual-only': { text: 'Manual', tone: 'info' },
  mixed: { text: 'Automatic + manual', tone: 'violet' },
  review: { text: 'Needs review', tone: 'warn' },
};

export const VERDICT_LABEL: Record<Verdict, { text: string; tone: Tone }> = {
  ASR: { text: 'Automatic', tone: 'violet' },
  MANUAL: { text: 'Manual, protected', tone: 'info' },
  UNKNOWN: { text: 'Unknown, protected', tone: 'warn' },
};

/** What the job covered when it started. Worded so it stays true after the job ends. */
export const SCOPE_LABEL: Record<JobScope, string> = {
  all: 'Covers all videos',
  'not-inspected': 'Covers videos that had no result when it started',
  review: 'Covers videos that needed review when it started',
};

export function jobTitle(job: Job): string {
  const name = job.kind === 'audit' ? 'Audit' : 'Removal simulation';
  switch (job.state) {
    case 'running':
      return `${name} running`;
    case 'paused':
      return `${name} paused`;
    case 'cancelled':
      return `${name} cancelled`;
    case 'completed':
      return `${name} complete`;
  }
}

/** The name of each final count, which differs between reading and simulating. */
export function countLabels(kind: JobKind): Record<'done' | 'skipped' | 'failed', string> {
  return kind === 'audit'
    ? { done: 'Inspected', skipped: 'Skipped', failed: 'Could not be inspected' }
    : { done: 'Removed and verified', skipped: 'Left alone', failed: 'Not removed' };
}

export const EXCLUSION_LABEL: Record<Exclusion, string> = {
  manual: 'Manual',
  unknown: 'Unidentified',
  'in-review-video': 'Automatic, but the video needs review',
  'language-unknown': 'Automatic, language unknown',
  'audit-failed': 'Automatic, latest inspection failed',
  'outdated-rules': 'Audited with older rules',
  'already-simulated': 'Already removed in a simulation',
  'language-not-selected': 'Language not selected',
};

/** What a person can do about each kind of review. */
export const REVIEW_ACTION: Partial<Record<ReasonCode, string>> = {
  'kind-missing': 'Open the video in YouTube Studio and see who added the track.',
  'kind-unrecognized': 'A new track type. Leave it alone until the rules support it.',
  'studio-marker-conflict': 'Two sources disagree. Check in YouTube Studio who added the track.',
  'studio-marker-unvalidated': 'Needs a second source of evidence before it can be trusted.',
  'auto-synced-upload': 'Someone may have uploaded this. Ask whoever manages subtitles.',
  'label-claims-automatic': 'Probably a manual track with a misleading name. Check before acting.',
  'status-not-serving': 'Wait for YouTube to finish processing, then re-check.',
  'video-mismatch': 'The data was inconsistent. Re-check.',
  'duplicate-conflict': 'The data was inconsistent. Re-check.',
};

export function videoLabel(video: Video): { text: string; tone: Tone } {
  return video.auditError
    ? { text: 'Inspection failed', tone: 'danger' }
    : AUDIT_LABEL[video.captionAudit];
}

export const PAUSE_TEXT: Record<PauseReason, string> = {
  user: 'Paused by you.',
  'emergency-stop': 'Halted by the emergency stop. Release it, then resume.',
  interrupted: 'Chrome or the extension restarted. Nothing was lost; resume when ready.',
  'channel-unconfirmed': 'The channel could not be confirmed, so work stopped.',
  'platform-refused': 'Access was refused. Check your permissions before resuming.',
  'rate-limited': 'YouTube asked to slow down. Wait a while before resuming.',
  'too-many-failures': 'Ten items failed in a row, so work stopped.',
  'needs-reconciliation': 'Some outcomes are uncertain and must be checked first.',
  'verification-failed':
    'A check found an unexpected change to another track. Look before doing anything else.',
  'internal-error': 'Something went wrong. Progress is saved; see Activity for details.',
};

export function jobStatus(job: Job): { text: string; tone: Tone } {
  switch (job.state) {
    case 'running':
      return { text: 'Running', tone: 'violet' };
    case 'paused':
      return { text: 'Paused', tone: 'warn' };
    case 'cancelled':
      return { text: 'Cancelled', tone: 'neutral' };
    case 'completed':
      return job.counts.failed > 0
        ? {
            text:
              job.kind === 'audit'
                ? plural(job.counts.failed, 'failure')
                : `${formatCount(job.counts.failed)} not removed`,
            tone: 'warn',
          }
        : { text: 'Completed', tone: 'ok' };
  }
}
