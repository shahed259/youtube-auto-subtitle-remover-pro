/**
 * What is known about removing caption tracks on the real channel, kept as separate questions.
 * Seeing a button, being allowed to use it, and being allowed to have a program use it are different
 * things, and none of them follows from another. Entries change by code review only, from what the
 * user reports or from records they provide.
 */
export type RecordState = 'USER-REPORTED' | 'VERIFIED' | 'NOT VERIFIED' | 'NOT TESTED';

export interface CapabilityRecord {
  question: string;
  state: RecordState;
  /** What was seen or decided, and on which date. Null while nothing is known. */
  finding: string | null;
}

export const CAPABILITY_RECORDS = {
  /** The interface: what Studio shows the user's role. */
  uiDeleteAutomatic: {
    question: 'Studio shows Delete for an automatic track',
    state: 'USER-REPORTED',
    finding: 'Enabled, for Editor / Editor (Limited), 27 November 2026',
  },
  uiDeleteUploaded: {
    question: 'Studio shows Delete for an uploaded or created track',
    state: 'USER-REPORTED',
    finding: 'Enabled, for Editor / Editor (Limited), 27 November 2026',
  },
  /**
   * The account: whether using it works for this role on this channel. One pilot, reported by the
   * user. It says nothing about uploaded tracks, nor about whether the track stays gone.
   */
  removalWorksAutomatic: {
    question: 'Removing an automatic track by hand works for this role',
    state: 'USER-REPORTED',
    finding:
      'One automatic Bangla (bn) track, Editor / Editor (Limited), 27 November 2026: deleted in Studio by the user, absent after reloading, recorded as removed and checked. The other tracks and the video’s details are still to be checked independently.',
  },
  removalWorksUploaded: {
    question: 'Removing an uploaded or created track by hand works for this role',
    state: 'NOT VERIFIED',
    finding: 'No pilot on an uploaded or created track yet.',
  },
  /** Time: whether a removed track stays gone. Not documented by YouTube. */
  staysGone: {
    question: 'A removed track stays gone',
    state: 'NOT VERIFIED',
    finding:
      'Gone right after reloading, once. Needs the later looks: after a day, a week and a month.',
  },
  /** The platform: whether a program may do it. */
  automationAuthorized: {
    question: 'A program may remove tracks in Studio (YouTube’s written permission)',
    state: 'NOT VERIFIED',
    finding: null,
  },
} as const satisfies Record<string, CapabilityRecord>;
