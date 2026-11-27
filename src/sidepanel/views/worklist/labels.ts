import type { Backup, TrackKind, TrackNote, WorkState } from '@/core/worklist/models';
import type { Tone } from '@/sidepanel/components/ui';

export const STATE: Record<WorkState, { label: string; tone: Tone }> = {
  'to-check': { label: 'To check', tone: 'neutral' },
  pending: { label: 'Pending', tone: 'violet' },
  removed: { label: 'Removed, checked by you', tone: 'ok' },
  failed: { label: 'Failed', tone: 'danger' },
  review: { label: 'Needs a look', tone: 'warn' },
  'no-subtitles': { label: 'No subtitles', tone: 'neutral' },
};

export const KIND: Record<TrackKind, string> = {
  automatic: 'Automatic',
  uploaded: 'Uploaded or created',
  unknown: 'Not sure',
};

export const BACKUP: Record<Backup | 'unset', string> = {
  unset: 'Not said',
  downloaded: 'Downloaded from Studio',
  'own-copy': 'I have my own copy',
  'not-needed': 'Not needed',
  none: 'No copy',
};

/** Shown before every approval. Each point is either documented or stated as unknown. */
export const CONSEQUENCES = [
  'The track disappears from the video for every viewer, including people who rely on subtitles.',
  'YouTube Help describes no way to undo it. Treat it as permanent.',
  'Whether automatic captions come back later is not documented. A later look is part of the plan.',
  'Uploaded and created tracks are someone’s work. Help describes Options, then “Download subtitles”; do that first if you may need it.',
  'The video, its title, description, thumbnail and visibility must not change. Only the one track.',
] as const;

export const STUDIO_STEPS =
  'In Studio, on the row of this track only, in the Subtitles column: Options, then Delete, then confirm “Delete captions”.';

export function trackName(track: Pick<TrackNote, 'n' | 'language' | 'kind' | 'label'>): string {
  const label = track.label.trim() === '' ? '' : `, “${track.label.trim()}”`;
  return `Track ${track.n}: ${track.language}, ${KIND[track.kind].toLowerCase()}${label}`;
}

export function trackStatus(track: TrackNote): string {
  if (track.recheck?.result === 'reappeared') return 'Came back. Remove it again';
  if (!track.removal) return 'Not removed yet';
  const { outcome } = track.removal;
  if (outcome === 'not-removed') return 'Not removed (tried)';
  if (outcome === 'uncertain') return 'Not sure: look again';
  return track.recheck?.result === 'still-absent'
    ? 'Removed, checked, still gone later'
    : 'Removed and checked by you';
}
