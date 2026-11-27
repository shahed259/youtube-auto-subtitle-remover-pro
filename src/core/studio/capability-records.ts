/**
 * What is known about removing caption tracks on the real channel, kept as three separate questions.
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
  /** The account: whether using it works for this role on this channel. */
  removalWorks: {
    question: 'Removing a track by hand works, and the track stays gone',
    state: 'NOT VERIFIED',
    finding: null,
  },
  /** The platform: whether a program may do it. */
  automationAuthorized: {
    question: 'A program may remove tracks in Studio (YouTube’s written permission)',
    state: 'NOT VERIFIED',
    finding: null,
  },
} as const satisfies Record<string, CapabilityRecord>;
