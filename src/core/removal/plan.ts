import { classifyTrack, RULES_VERSION } from '@/core/classification/classify';
import type { Video } from '@/core/domain/models';
import { CaptionTrackSchema, type ApprovedPlan, type CaptionTrack } from '@/core/queue/models';

export interface PlanTarget {
  videoId: string;
  trackRef: string;
  languageTag: string;
}

export interface RemovalPlan {
  targets: PlanTarget[];
  videos: number;
  byLanguage: { languageTag: string; tracks: number }[];
  /** Tracks left out, by the first reason that applies. Every track is counted exactly once. */
  protected: Record<Exclusion, number>;
  approval: ApprovedPlan | null;
}

export type Exclusion =
  | 'manual'
  | 'unknown'
  | 'in-review-video'
  | 'language-unknown'
  | 'audit-failed'
  | 'outdated-rules'
  | 'already-simulated'
  | 'language-not-selected';

/** The only question that matters here: may this track be a target? Null means yes. */
export function exclusionOf(track: CaptionTrack, video: Video | undefined): Exclusion | null {
  if (track.verdict === 'MANUAL') return 'manual';
  if (track.verdict !== 'ASR') return 'unknown';
  if (track.rulesVersion !== RULES_VERSION) return 'outdated-rules';
  if (track.simulatedRemovalAt !== null) return 'already-simulated';
  if (!track.eligible || !track.evidence.languageTag) return 'language-unknown';
  // The stored verdict must follow from the stored evidence, so a damaged row cannot be trusted.
  if (!isSupported(track)) return 'unknown';
  // Nothing recorded for one channel may be acted on through another.
  if (video && (video.channelId !== track.channelId || video.source !== track.source)) {
    return 'audit-failed';
  }
  if (!video || video.auditedAt === null || video.auditError) return 'audit-failed';
  // One unidentified track makes the whole video off limits.
  if (video.captionAudit === 'review') return 'in-review-video';
  return null;
}

function isSupported(track: CaptionTrack): boolean {
  if (!CaptionTrackSchema.safeParse(track).success) return false;
  const { evidence } = track;
  const again = classifyTrack(evidence);
  return (
    again.verdict === 'ASR' &&
    again.eligible &&
    evidence.videoId === track.videoId &&
    evidence.trackRef === track.trackRef &&
    evidence.source === track.source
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

/**
 * Works out what a simulation would do. Pure, so the panel's preview and the service worker's own
 * check cannot disagree. `languages: null` means every language.
 */
export function buildPlan(
  videos: readonly Video[],
  tracks: readonly CaptionTrack[],
  languages: readonly string[] | null,
): RemovalPlan {
  const videoById = new Map(videos.map((video) => [keyOf(video), video]));
  const excluded: RemovalPlan['protected'] = {
    manual: 0,
    unknown: 0,
    'in-review-video': 0,
    'language-unknown': 0,
    'audit-failed': 0,
    'outdated-rules': 0,
    'already-simulated': 0,
    'language-not-selected': 0,
  };
  const available = new Map<string, number>();
  const targets: PlanTarget[] = [];

  for (const track of tracks) {
    const exclusion = exclusionOf(track, videoById.get(keyOf(track)));
    const { languageTag } = track.evidence;
    if (exclusion || !languageTag) {
      excluded[exclusion ?? 'language-unknown'] += 1;
      continue;
    }
    available.set(languageTag, (available.get(languageTag) ?? 0) + 1);
    if (languages && !languages.includes(languageTag)) excluded['language-not-selected'] += 1;
    else targets.push({ videoId: track.videoId, trackRef: track.trackRef, languageTag });
  }

  const key = (t: PlanTarget) => `${t.videoId}\n${t.trackRef}`;
  targets.sort((x, y) => (key(x) < key(y) ? -1 : 1));
  const chosen = [...new Set(targets.map((t) => t.languageTag))].sort();
  const videoCount = new Set(targets.map((t) => t.videoId)).size;
  return {
    targets,
    videos: videoCount,
    byLanguage: [...available]
      .map(([languageTag, count]) => ({ languageTag, tracks: count }))
      .sort((x, y) => y.tracks - x.tracks || x.languageTag.localeCompare(y.languageTag)),
    protected: excluded,
    approval:
      targets.length === 0
        ? null
        : {
            languages: chosen,
            videos: videoCount,
            tracks: targets.length,
            digest: digestOf(targets),
          },
  };
}
