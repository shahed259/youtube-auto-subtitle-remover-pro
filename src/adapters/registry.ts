import { MockStudioAdapter, REALISTIC_FAULTS } from '@/adapters/mock/mock-studio-adapter';
import { MockRemover, REALISTIC_REMOVAL_FAULTS } from '@/adapters/mock/mock-remover';
import type { SimState } from '@/adapters/mock/sim-state';
import type { SimulatedRemover } from '@/adapters/simulated-remover';
import {
  createCaptionClassifier,
  type CaptionClassificationAdapter,
} from '@/adapters/caption-classifier';
import type { StudioReadAdapter } from '@/adapters/studio-adapter';
import { AppError } from '@/core/domain/errors';
import type { Source } from '@/core/domain/models';
import { FEATURES, type FeatureFlags } from '@/core/flags';

export const MAX_DEMO_VIDEOS = 10_000;

/**
 * The single place that decides which adapter a job may use. There is no live adapter in this
 * build; when one is written it goes behind these flags and nowhere else.
 */
export function getReadAdapter(
  source: Source,
  simState: SimState,
  flags: FeatureFlags = FEATURES,
): StudioReadAdapter {
  if (source === 'mock') {
    return new MockStudioAdapter(MAX_DEMO_VIDEOS, {
      faults: REALISTIC_FAULTS,
      latencyMs: 12,
      simState,
    });
  }
  if (!flags.liveStudioRead && !flags.youtubeApi) {
    throw new AppError('FEATURE_DISABLED', 'Reading a real channel is switched off in this build.');
  }
  throw new AppError('FEATURE_DISABLED', 'No live channel reader has been built yet.');
}

/**
 * The caption classifier. On demo data, the pretend platform stands in for the official API. A real
 * channel is refused by `getReadAdapter` while the flags are off.
 */
export function getCaptionClassifier(
  source: Source,
  simState: SimState,
  flags: FeatureFlags = FEATURES,
): CaptionClassificationAdapter {
  return createCaptionClassifier(getReadAdapter(source, simState, flags), 'official-api');
}

/** Removal exists only as a simulation on demo data. */
export function getSimulatedRemover(simState: SimState): SimulatedRemover {
  return new MockRemover(simState, REALISTIC_REMOVAL_FAULTS);
}
