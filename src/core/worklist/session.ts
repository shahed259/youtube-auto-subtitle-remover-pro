import { LIVE_CHANNEL_ID } from '@/core/domain/ids';
import { z } from '@/core/zod';
import {
  LanguageCodeSchema,
  MAX_TRACKS,
  MAX_WORK_ITEMS,
  TrackKindSchema,
  trackOpen,
  type TrackKind,
  type WorkItem,
} from './models';

/**
 * A session is a scope the person approved: these tracks, of these videos, on this channel. The
 * person removes each one in Studio and records it. Nothing outside the scope can be recorded, and
 * nothing in it twice.
 */
export const SessionFilterSchema = z.strictObject({
  /** Null means every language. */
  languages: z.array(LanguageCodeSchema).max(50).nullable(),
  /** Null means every kind. */
  kinds: z.array(TrackKindSchema).max(3).nullable(),
  /** Leave out tracks without a backup. */
  backedUpOnly: z.boolean(),
  /** Exactly these tracks, for a pilot. Null means every one that fits. */
  only: z
    .array(z.strictObject({ videoId: z.string(), n: z.int().min(1).max(MAX_TRACKS) }))
    .max(1)
    .nullable(),
});
export type SessionFilter = z.infer<typeof SessionFilterSchema>;

export const TargetSchema = z.strictObject({ videoId: z.string(), n: z.int().positive() });
export type Target = z.infer<typeof TargetSchema>;

export const ScopeSchema = z.strictObject({
  videos: z.int().nonnegative(),
  tracks: z.int().nonnegative(),
  kinds: z.strictObject({ automatic: z.int(), uploaded: z.int(), unknown: z.int() }),
  withoutBackup: z.int().nonnegative(),
  digest: z.string().regex(/^[0-9a-f]{14}$/),
});
export type Scope = z.infer<typeof ScopeSchema>;

export const SessionSchema = z.strictObject({
  sessionId: z.uuid(),
  kind: z.enum(['pilot', 'batch']),
  channelId: z.string().regex(LIVE_CHANNEL_ID),
  state: z.enum(['active', 'paused', 'cancelled', 'finished']),
  filter: SessionFilterSchema,
  scope: ScopeSchema,
  targets: z.array(TargetSchema).max(MAX_WORK_ITEMS * MAX_TRACKS),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Session = z.infer<typeof SessionSchema>;

export interface Plan {
  targets: Target[];
  scope: Scope;
  /** Tracks that cannot be planned now, and why. */
  left: { uncertain: number; removed: number; unlisted: number; filtered: number };
}

/** 53-bit content hash: shows that a scope changed. Not a signature. */
function digestOf(targets: readonly Target[]): string {
  let a = 0x9e3779b9;
  let b = 0x85ebca6b;
  for (const char of targets.map((t) => `${t.videoId}#${t.n}`).join('\n')) {
    const code = char.codePointAt(0) ?? 0;
    a = Math.imul(a ^ code, 2_654_435_761);
    b = Math.imul(b ^ code, 1_597_334_677);
  }
  a = Math.imul(a ^ (a >>> 16), 2_246_822_507) ^ Math.imul(b ^ (b >>> 13), 3_266_489_909);
  b = Math.imul(b ^ (b >>> 16), 2_246_822_507) ^ Math.imul(a ^ (a >>> 13), 3_266_489_909);
  return (4_294_967_296 * (2_097_151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

/**
 * What a session would cover. Pure, so the preview and the background's own check cannot differ.
 * Every kind is included alike; kind is counted so the person sees what they approve.
 */
export function planSession(items: readonly WorkItem[], filter: SessionFilter): Plan {
  const targets: Target[] = [];
  const kinds: Record<TrackKind, number> = { automatic: 0, uploaded: 0, unknown: 0 };
  const left = { uncertain: 0, removed: 0, unlisted: 0, filtered: 0 };
  let withoutBackup = 0;
  const only = filter.only && new Set(filter.only.map((t) => `${t.videoId}#${t.n}`));

  for (const item of items) {
    const review = item.review;
    if (!review) continue;
    const tracks = review.tracks ?? [];
    if (tracks.length === 0 && review.languages.length > 0)
      left.unlisted += review.languages.length;
    for (const track of tracks) {
      if (track.removal?.outcome === 'uncertain') {
        left.uncertain += 1;
        continue;
      }
      if (!trackOpen(track)) {
        left.removed += 1;
        continue;
      }
      const fits =
        (!only || only.has(`${item.videoId}#${track.n}`)) &&
        (!filter.languages || filter.languages.includes(track.language)) &&
        (!filter.kinds || filter.kinds.includes(track.kind)) &&
        (!filter.backedUpOnly || (track.backup !== null && track.backup !== 'none'));
      if (!fits) {
        left.filtered += 1;
        continue;
      }
      targets.push({ videoId: item.videoId, n: track.n });
      kinds[track.kind] += 1;
      if (track.backup === null || track.backup === 'none') withoutBackup += 1;
    }
  }
  return {
    targets,
    scope: {
      videos: new Set(targets.map((t) => t.videoId)).size,
      tracks: targets.length,
      kinds,
      withoutBackup,
      digest: digestOf(targets),
    },
    left,
  };
}

/** Targets of the session that nothing has been recorded for yet. */
export function openTargets(session: Session, items: readonly WorkItem[]): Target[] {
  const byId = new Map(items.map((item) => [item.videoId, item]));
  return session.targets.filter(({ videoId, n }) => {
    const track = byId.get(videoId)?.review?.tracks?.find((t) => t.n === n);
    return track !== undefined && track.removal?.sessionId !== session.sessionId;
  });
}

/** Whether a pilot has shown, by the person's own checks, that removal works for them. */
export function pilotPassed(sessions: readonly Session[], items: readonly WorkItem[]): boolean {
  const byId = new Map(items.map((item) => [item.videoId, item]));
  return sessions.some(
    (session) =>
      session.kind === 'pilot' &&
      session.state === 'finished' &&
      session.targets.every(({ videoId, n }) => {
        const removal = byId.get(videoId)?.review?.tracks?.find((t) => t.n === n)?.removal;
        return removal?.sessionId === session.sessionId && removal.outcome === 'removed';
      }),
  );
}
