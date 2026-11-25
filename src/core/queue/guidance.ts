import { GUIDANCE, type Guidance } from '@/core/domain/item-error';
import type { JobItem, JobKind } from './models';

/**
 * What to tell a person about an item. A removal must never borrow the advice for a failed read:
 * "temporary, try again" is exactly wrong when the outcome of a change is unknown.
 */
export function guidanceFor(
  kind: JobKind,
  item: Pick<JobItem, 'state' | 'error'>,
): Guidance | null {
  const { error, state } = item;
  if (kind === 'audit') return error ? GUIDANCE[error.code] : null;

  if (state === 'uncertain') {
    if (error?.code === 'COLLATERAL_CHANGE') return GUIDANCE.COLLATERAL_CHANGE;
    return {
      title: 'Outcome unknown',
      action: 'Use Check results. Do not assume it was removed, and do not repeat it.',
      retry: 'never',
    };
  }
  if (state === 'failed') {
    if (error?.code === 'ACKNOWLEDGED') return GUIDANCE.ACKNOWLEDGED;
    return error?.code === 'PERMANENT'
      ? { title: 'Removal was refused', action: 'The track was left in place.', retry: 'never' }
      : {
          title: 'Not removed',
          action: 'A check found the track still in place, unchanged.',
          retry: 'never',
        };
  }
  if (state === 'skipped' && error) return GUIDANCE[error.code];
  // Still in line: its checks failed to load before anything was attempted.
  return error
    ? {
        title: 'Waiting to check again',
        action: 'Nothing has been attempted for this track yet.',
        retry: 'likely',
      }
    : null;
}
