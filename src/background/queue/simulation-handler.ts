import type { SimulatedRemover } from '@/adapters/simulated-remover';
import type { StudioReadAdapter } from '@/adapters/studio-adapter';
import { classifyVideo, sameEvidence, type ClassifiedTrack } from '@/core/classification/classify';
import { AdapterError } from '@/core/domain/adapter-error';
import type { Video } from '@/core/domain/models';
import type { CaptionTrack } from '@/core/queue/models';
import { SkipItem, VerificationFailed } from '@/core/queue/policy';
import { exclusionOf } from '@/core/removal/plan';
import type { ReconcileAnswer } from '@/data/job-store';
import type { JobHandler } from './engine';

const VERIFY_READS = 3;

export interface SimulationDeps {
  remover: SimulatedRemover;
  getVideo: (channelId: string, videoId: string) => Promise<Video | undefined>;
  getTracks: (channelId: string, videoId: string) => Promise<CaptionTrack[]>;
}

/**
 * Rehearses removing one automatic track from the demo channel.
 *
 * 1. Stored evidence still says confirmed ASR.
 * 2. A fresh look agrees, and the evidence is unchanged.
 * 3. `beginWrite` grants permission and records that a write is starting.
 * 4. Remove.
 * 5. A second fresh look: the track is gone and every other track is exactly as before.
 */
export function createSimulationHandler({
  remover,
  getVideo,
  getTracks,
}: SimulationDeps): JobHandler {
  return {
    effect: 'write',
    batchSize: 1,
    concurrency: 1,

    async run({ job, item, adapter, signal, beginWrite }) {
      assertDemoOnly(job.source, adapter, remover);
      const { videoId, targetRef } = item;

      const video = await getVideo(job.channelId, videoId);
      const stored = (await getTracks(job.channelId, videoId)).find(
        (track) => track.trackRef === targetRef,
      );
      if (!stored) throw new SkipItem('NOT_CONFIRMED_ASR', 'No stored audit result.');
      const exclusion = exclusionOf(stored, video);
      if (exclusion === 'already-simulated') {
        throw new SkipItem('ALREADY_ABSENT', 'Already removed in an earlier simulation.');
      }
      if (exclusion === 'outdated-rules') {
        throw new SkipItem('AUDIT_OUTDATED', 'Audited with older rules.');
      }
      if (exclusion === 'in-review-video') {
        throw new SkipItem('VIDEO_HAS_UNKNOWN', 'The video has an unidentified track.');
      }
      if (exclusion) throw new SkipItem('NOT_CONFIRMED_ASR', 'Not a confirmed automatic track.');

      const before = await look(adapter, videoId, signal);
      const target = before.find((t) => t.observation.trackRef === targetRef);
      if (!target) throw new SkipItem('ALREADY_ABSENT', 'The track is no longer there.');
      if (before.some((t) => t.classification.verdict === 'UNKNOWN')) {
        throw new SkipItem('VIDEO_HAS_UNKNOWN', 'The video has an unidentified track.');
      }
      if (target.classification.verdict !== 'ASR' || !target.classification.eligible) {
        throw new SkipItem('NOT_CONFIRMED_ASR', 'A fresh look did not confirm it as automatic.');
      }
      if (!sameEvidence(target.observation, stored.evidence)) {
        throw new SkipItem('EVIDENCE_CHANGED', 'The track changed since the audit.');
      }

      await beginWrite();
      await remover.removeTrack(videoId, targetRef, signal);

      const after = await lookAgain(adapter, videoId, signal);
      const others = before.filter((t) => t !== target);
      if (
        !unchanged(
          others,
          after.filter((t) => t.observation.trackRef !== targetRef),
        )
      ) {
        throw new VerificationFailed('COLLATERAL_CHANGE', 'Another track changed as well.');
      }
      if (after.some((t) => t.observation.trackRef === targetRef)) {
        throw new VerificationFailed('STILL_PRESENT', 'The track is still there.');
      }
      return {
        proof: {
          simulated: true,
          language: target.observation.languageTag,
          tracksBefore: before.length,
          tracksAfter: after.length,
          manualKept: others.filter((t) => t.classification.verdict === 'MANUAL').length,
        },
      };
    },

    /** Looks only. Answers "applied" or "not-applied" when the whole video fits that story. */
    async reconcile({ job, item, adapter }): Promise<ReconcileAnswer> {
      assertDemoOnly(job.source, adapter, remover);
      const stored = await getTracks(job.channelId, item.videoId);
      const target = stored.find((track) => track.trackRef === item.targetRef);
      if (!target) return 'unknown';
      const now = await look(adapter, item.videoId);
      const expected = stored.filter((t) => t !== target && t.simulatedRemovalAt === null);
      const others = now.filter((t) => t.observation.trackRef !== item.targetRef);
      const intact =
        others.length === expected.length &&
        expected.every((t) => others.some((o) => sameAs(o, t)));
      if (!intact) return 'unknown';
      const still = now.find((t) => t.observation.trackRef === item.targetRef);
      if (!still) return 'applied';
      return sameEvidence(still.observation, target.evidence) ? 'not-applied' : 'unknown';
    },
  };
}

function assertDemoOnly(
  source: string,
  adapter: StudioReadAdapter,
  remover: { readonly source: string },
): void {
  if (source !== 'mock' || adapter.source !== 'mock' || remover.source !== 'mock') {
    throw new SkipItem('WRITE_NOT_AUTHORIZED', 'Simulations run on demo data only.');
  }
}

async function look(
  adapter: StudioReadAdapter,
  videoId: string,
  signal?: AbortSignal,
): Promise<ClassifiedTrack[]> {
  const tracks = classifyVideo(videoId, await adapter.inspectCaptions(videoId, signal));
  if (tracks.some((t) => t.observation.source !== 'mock')) {
    throw new AdapterError('permanent', 'The result came from a different data source.');
  }
  return tracks;
}

/** Looking is harmless, so a check that fails to load is tried again before giving up. */
async function lookAgain(
  adapter: StudioReadAdapter,
  videoId: string,
  signal: AbortSignal,
): Promise<ClassifiedTrack[]> {
  for (let read = 1; ; read += 1) {
    try {
      return await look(adapter, videoId, signal);
    } catch (error) {
      const again = error instanceof AdapterError && error.kind === 'transient';
      if (!again || read >= VERIFY_READS || signal.aborted) {
        throw new VerificationFailed('VERIFY_FAILED', 'The result could not be checked.');
      }
    }
  }
}

function sameAs(seen: ClassifiedTrack, stored: CaptionTrack): boolean {
  return (
    seen.observation.trackRef === stored.trackRef && sameEvidence(seen.observation, stored.evidence)
  );
}

function unchanged(before: readonly ClassifiedTrack[], after: readonly ClassifiedTrack[]): boolean {
  return (
    before.length === after.length &&
    before.every((b) =>
      after.some(
        (a) =>
          a.observation.trackRef === b.observation.trackRef &&
          sameEvidence(a.observation, b.observation),
      ),
    )
  );
}
