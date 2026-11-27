import {
  dueCheckpoint,
  HAS_SUBTITLES,
  trackOpen,
  workStateOf,
  type TrackNote,
  type WorkItem,
} from './models';
import type { Session } from './session';

/**
 * Where the work stands, from the person's own records. Nothing here is verified by the extension:
 * "removed" always means removed by a person in Studio and checked by that person after reloading.
 */
export interface WorkSummary {
  videos: number;
  notInspected: number;
  withSubtitles: number;
  noSubtitles: number;
  tracks: number;
  /** Removed by the person and checked after reloading; not since seen to come back. */
  removedChecked: number;
  /** Still to remove: never tried, tried without success, or came back. */
  pendingTracks: number;
  /** Tried, and the track was still there. */
  failed: number;
  /** The person was not sure, right after removing or at a later look. */
  uncertain: number;
  /** Seen again at a later look. Counted in pending as well. */
  reappeared: number;
  /** Set aside by the person, or marked as needing review at a later look. */
  needsReview: number;
  /** Removed tracks whose planned later look is due. */
  looksDue: number;
  /** Removed tracks that were still gone at a later look. */
  stillGoneLater: number;
  /** Nothing left to do: every listed track removed and checked, or no subtitles. */
  videosCompleted: number;
  videosNeedingReview: number;
  remainingVideos: number;
  /** Whole percent of videos completed. */
  percentCompleted: number;
}

const countTracks = (items: readonly WorkItem[], test: (t: TrackNote) => boolean) => {
  let n = 0;
  for (const item of items) for (const t of item.review?.tracks ?? []) if (test(t)) n += 1;
  return n;
};

export function summarize(items: readonly WorkItem[], now: string): WorkSummary {
  const states = items.map(workStateOf);
  const count = (s: (typeof states)[number]) => states.filter((x) => x === s).length;
  const videosCompleted = count('removed') + count('no-subtitles');
  return {
    videos: items.length,
    notInspected: count('to-check'),
    withSubtitles: items.filter((i) => i.review && HAS_SUBTITLES.includes(i.review.finding)).length,
    noSubtitles: count('no-subtitles'),
    tracks: countTracks(items, () => true),
    removedChecked: countTracks(items, (t) => t.removal?.outcome === 'removed'),
    pendingTracks: countTracks(items, (t) => trackOpen(t) && t.aside !== true),
    failed: countTracks(items, (t) => t.removal?.outcome === 'not-removed'),
    uncertain: countTracks(
      items,
      (t) => t.removal?.outcome === 'uncertain' || t.recheck?.result === 'uncertain',
    ),
    reappeared: countTracks(items, (t) => t.recheck?.result === 'reappeared'),
    needsReview: countTracks(
      items,
      (t) => t.aside === true || t.recheck?.result === 'needs-review',
    ),
    looksDue: countTracks(items, (t) => dueCheckpoint(t, now) !== null),
    stillGoneLater: countTracks(
      items,
      (t) => t.removal?.outcome === 'removed' && t.recheck?.result === 'still-absent',
    ),
    videosCompleted,
    videosNeedingReview: count('review'),
    remainingVideos: items.length - videosCompleted,
    percentCompleted: items.length === 0 ? 0 : Math.floor((100 * videosCompleted) / items.length),
  };
}

export interface SessionSummary {
  sessionId: string;
  kind: Session['kind'];
  state: Session['state'];
  createdAt: string;
  updatedAt: string;
  tracks: number;
  videos: number;
  removed: number;
  notRemoved: number;
  uncertain: number;
  /** Approved, and nothing recorded yet. */
  open: number;
}

/**
 * What each session recorded, from the tracks' histories: a removal that later came back still counts
 * for the session that recorded it.
 */
export function sessionHistory(
  sessions: readonly Session[],
  items: readonly WorkItem[],
): SessionSummary[] {
  const tally = new Map<string, { removed: number; notRemoved: number; uncertain: number }>();
  const recorded = new Set<string>();
  for (const item of items) {
    for (const t of item.review?.tracks ?? []) {
      const events = t.history ?? [];
      // Notes from before 0.11.0 have no history; their removal record stands in for it.
      const first =
        events.length > 0
          ? events.filter((e) => ['removed', 'not-removed', 'uncertain'].includes(e.what))
          : t.removal
            ? [{ what: t.removal.outcome, sessionId: t.removal.sessionId }]
            : [];
      for (const e of first) {
        if (!e.sessionId) continue;
        const row = tally.get(e.sessionId) ?? { removed: 0, notRemoved: 0, uncertain: 0 };
        if (e.what === 'removed') row.removed += 1;
        else if (e.what === 'not-removed') row.notRemoved += 1;
        else row.uncertain += 1;
        tally.set(e.sessionId, row);
        recorded.add(`${e.sessionId}\n${item.videoId}#${t.n}`);
      }
    }
  }
  return [...sessions]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((s) => {
      const row = tally.get(s.sessionId) ?? { removed: 0, notRemoved: 0, uncertain: 0 };
      const open = s.targets.filter(
        (t) => !recorded.has(`${s.sessionId}\n${t.videoId}#${t.n}`),
      ).length;
      return {
        sessionId: s.sessionId,
        kind: s.kind,
        state: s.state,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        tracks: s.targets.length,
        videos: s.scope.videos,
        ...row,
        open,
      };
    });
}

/**
 * Records that contradict each other. Changes nothing: each finding is for the person to look at.
 * Empty when everything fits.
 */
export function checkWorklist(
  items: readonly WorkItem[],
  sessions: readonly Session[],
  boundChannel: string | null,
): string[] {
  const tally = new Map<string, number>();
  const problem = (what: string) => tally.set(what, (tally.get(what) ?? 0) + 1);
  const byId = new Map(items.map((item) => [item.videoId, item]));
  const sessionIds = new Set(sessions.map((s) => s.sessionId));

  const open = sessions.filter((s) => s.state === 'active' || s.state === 'paused');
  if (open.length > 1) problem('more than one open session');
  for (const s of open) {
    if (boundChannel !== null && s.channelId !== boundChannel) {
      problem('open session for a channel the list is not tied to');
    }
  }
  for (const s of sessions) {
    const keys = new Set<string>();
    for (const target of s.targets) {
      const key = `${target.videoId}#${target.n}`;
      if (keys.has(key)) problem('session that lists a track twice');
      keys.add(key);
      const track = byId.get(target.videoId)?.review?.tracks?.find((t) => t.n === target.n);
      if (!track) problem('session track that is not in the list');
    }
  }
  for (const item of items) {
    for (const t of item.review?.tracks ?? []) {
      if (t.removal && sessions.length > 0 && !sessionIds.has(t.removal.sessionId)) {
        problem('removal recorded in a session that is not in this browser');
      }
      if (t.removal?.outcome === 'removed' && t.recheck?.result === 'reappeared') {
        problem('track recorded as removed and as come back');
      }
      const events = t.history ?? [];
      if (events.some((e, i) => i > 0 && e.at < (events[i - 1]?.at ?? ''))) {
        problem('track history out of order');
      }
    }
  }
  return [...tally].map(([what, n]) => `${n} × ${what}`);
}
