import type { Video, VerdictCounts } from '@/core/domain/models';
import { CaptionTrackSchema, type ApprovedPlan, type CaptionTrack } from '@/core/queue/models';

/**
 * Plans removal of every caption track: automatic, uploaded or unidentified alike. What a track is
 * does not matter. That it is exactly the track that was looked at does: anything not identified
 * beyond doubt, not looked at successfully, or still changing is left alone.
 */
export interface PlanTarget {
  videoId: string;
  trackRef: string;
  languageTag: string;
}

export interface RemovalPlan {
  targets: PlanTarget[];
  videos: number;
  byLanguage: { languageTag: string; tracks: number }[];
  /** What the targets are, for the person approving. Not a reason to include or leave out. */
  byKind: VerdictCounts;
  /** Tracks left out, by the first reason that applies. Every track is counted exactly once. */
  excluded: Record<Exclusion, number>;
  approval: ApprovedPlan | null;
}

export const EXCLUSIONS = [
  'not-identified',
  'audit-failed',
  'processing',
  'already-simulated',
  'language-not-selected',
] as const;
export type Exclusion = (typeof EXCLUSIONS)[number];

/** BCP 47 for "undetermined": tracks without a language can still be chosen, as one group. */
export const NO_LANGUAGE = 'und';

export const languageOf = (track: CaptionTrack): string =>
  track.evidence.languageTag ?? NO_LANGUAGE;

/** Reasons that mean the track itself, not its kind, is in doubt. */
const IDENTITY_DOUBTS = new Set(['video-mismatch', 'duplicate-conflict']);

/** May this track be a target? Null means yes. */
export function exclusionOf(track: CaptionTrack, video: Video | undefined): Exclusion | null {
  if (track.simulatedRemovalAt !== null) return 'already-simulated';
  if (!isIdentified(track)) return 'not-identified';
  // Nothing recorded for one channel may be acted on through another.
  if (!video || video.channelId !== track.channelId || video.source !== track.source) {
    return 'audit-failed';
  }
  if (video.auditedAt === null || video.auditError) return 'audit-failed';
  const status = track.evidence.status?.toLowerCase() ?? null;
  if (status !== null && status !== 'serving') return 'processing';
  return null;
}

/** The stored record must describe exactly one track, the one it says, without contradiction. */
export function isIdentified(track: CaptionTrack): boolean {
  if (!CaptionTrackSchema.safeParse(track).success) return false;
  const { evidence } = track;
  return (
    evidence.videoId === track.videoId &&
    evidence.trackRef === track.trackRef &&
    evidence.source === track.source &&
    !track.reasons.some((reason) => IDENTITY_DOUBTS.has(reason))
  );
}

/** 53-bit content hash. Detects that a plan changed; it is not a security signature. */
export function digestOf(targets: readonly PlanTarget[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const char of targets.map((t) => `${t.videoId}\n${t.trackRef}`).join('\n\n')) {
    const code = char.codePointAt(0) ?? 0;
    a = Math.imul(a ^ code, 2_654_435_761);
    b = Math.imul(b ^ code, 1_597_334_677);
  }
  a = Math.imul(a ^ (a >>> 16), 2_246_822_507) ^ Math.imul(b ^ (b >>> 13), 3_266_489_909);
  b = Math.imul(b ^ (b >>> 16), 2_246_822_507) ^ Math.imul(a ^ (a >>> 13), 3_266_489_909);
  return (4_294_967_296 * (2_097_151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

const keyOf = ({ channelId, videoId }: Pick<Video, 'channelId' | 'videoId'>) =>
  `${channelId}\n${videoId}`;

const KIND_KEY = { ASR: 'asr', MANUAL: 'manual', UNKNOWN: 'unknown' } as const;

/**
 * Works out what a removal would do. Pure, so the panel's preview and the service worker's own
 * check cannot disagree. `languages: null` means every language.
 */
export function buildPlan(
  videos: readonly Video[],
  tracks: readonly CaptionTrack[],
  languages: readonly string[] | null,
): RemovalPlan {
  const videoById = new Map(videos.map((video) => [keyOf(video), video]));
  const excluded = Object.fromEntries(EXCLUSIONS.map((e) => [e, 0])) as Record<Exclusion, number>;
  const available = new Map<string, number>();
  const byKind: VerdictCounts = { asr: 0, manual: 0, unknown: 0 };
  const targets: PlanTarget[] = [];
  const kindOf = new Map<string, CaptionTrack['verdict']>();

  for (const track of tracks) {
    const exclusion = exclusionOf(track, videoById.get(keyOf(track)));
    if (exclusion) {
      excluded[exclusion] += 1;
      continue;
    }
    const languageTag = languageOf(track);
    available.set(languageTag, (available.get(languageTag) ?? 0) + 1);
    if (languages && !languages.includes(languageTag)) {
      excluded['language-not-selected'] += 1;
      continue;
    }
    targets.push({ videoId: track.videoId, trackRef: track.trackRef, languageTag });
    kindOf.set(`${track.videoId}\n${track.trackRef}`, track.verdict);
  }

  const key = (t: PlanTarget) => `${t.videoId}\n${t.trackRef}`;
  targets.sort((x, y) => (key(x) < key(y) ? -1 : 1));
  for (const target of targets) {
    const verdict = kindOf.get(key(target));
    if (verdict) byKind[KIND_KEY[verdict]] += 1;
  }
  const chosen = [...new Set(targets.map((t) => t.languageTag))].sort();
  const videoCount = new Set(targets.map((t) => t.videoId)).size;
  return {
    targets,
    videos: videoCount,
    byLanguage: [...available]
      .map(([languageTag, count]) => ({ languageTag, tracks: count }))
      .sort((x, y) => y.tracks - x.tracks || x.languageTag.localeCompare(y.languageTag)),
    byKind,
    excluded,
    approval:
      targets.length === 0
        ? null
        : {
            languages: chosen,
            videos: videoCount,
            tracks: targets.length,
            kinds: byKind,
            digest: digestOf(targets),
          },
  };
}
