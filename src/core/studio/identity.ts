import { LIVE_CHANNEL_ID } from '@/core/domain/ids';

/**
 * Ways a channel's identity could be seen. An address only names a channel; it does not show that
 * the signed-in account may use it, so it is a hint and never counts.
 */
export type IdentitySignalKind = 'address' | 'page-identifier' | 'account-menu' | 'owner-api';

export interface IdentitySignal {
  kind: IdentitySignalKind;
  channelId: string;
  /** Identifies the page view it came from, so signals from different views never combine. */
  viewId: string;
}

export interface IdentityInput {
  signals: readonly IdentitySignal[];
  /** The channel ID the user confirmed by hand for this view, if any. */
  confirmed: { channelId: string; viewId: string } | null;
  viewId: string;
}

export type IdentityVerdict =
  { status: 'VERIFIED'; channelId: string } | { status: 'NOT VERIFIED'; reason: string };

const MIN_SIGNALS = 2;

/**
 * Two independent signals from the current view must agree, and the user must have confirmed that
 * same channel in that same view. Any change of view or channel makes it unverified again at once.
 * Nothing in this build can produce a signal other than the address.
 */
export function verifyIdentity({ signals, confirmed, viewId }: IdentityInput): IdentityVerdict {
  const no = (reason: string): IdentityVerdict => ({ status: 'NOT VERIFIED', reason });
  const current = signals.filter((signal) => signal.viewId === viewId);
  const ids = new Set(current.map((signal) => signal.channelId));
  if (ids.size > 1) return no('Signals disagree about the channel.');
  const proof = new Set(current.filter((s) => s.kind !== 'address').map((s) => s.kind));
  if (proof.size < MIN_SIGNALS) return no('A page address alone is not proof of access.');
  const [channelId] = ids;
  if (!channelId || !LIVE_CHANNEL_ID.test(channelId)) return no('The channel ID is not valid.');
  if (confirmed?.viewId !== viewId || confirmed.channelId !== channelId) {
    return no('The channel has not been confirmed by you.');
  }
  return { status: 'VERIFIED', channelId };
}
