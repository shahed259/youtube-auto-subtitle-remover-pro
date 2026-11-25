import type { SimulatedRemover } from '@/adapters/simulated-remover';
import { AdapterError } from '@/core/domain/adapter-error';
import { MOCK_VIDEO_ID } from '@/core/domain/ids';
import { SCENARIOS, pickScenario } from './caption-scenarios';
import { mulberry32 } from './random';
import type { SimState } from './sim-state';

/** Share of removals that misbehave. Which ones is fixed, so runs are repeatable. */
export interface RemovalFaults {
  /** The pretend platform clearly refuses. */
  refused: number;
  /** The reply is lost before anything happened. */
  lostBefore: number;
  /** The reply is lost after the track was removed. */
  lostAfter: number;
  /** Reports success but nothing happened. */
  silent: number;
}

export const NO_REMOVAL_FAULTS: RemovalFaults = {
  refused: 0,
  lostBefore: 0,
  lostAfter: 0,
  silent: 0,
};
export const REALISTIC_REMOVAL_FAULTS: RemovalFaults = {
  refused: 0.003,
  lostBefore: 0.0006,
  lostAfter: 0.0006,
  silent: 0.0006,
};

export class MockRemover implements SimulatedRemover {
  readonly source = 'mock' as const;
  readonly #state: SimState;
  readonly #faults: RemovalFaults;

  constructor(state: SimState, faults: RemovalFaults = NO_REMOVAL_FAULTS) {
    this.#state = state;
    this.#faults = faults;
  }

  async removeTrack(videoId: string, trackRef: string): Promise<void> {
    const [, index, n] = /^mock:video-(\d{6})\/track-(\d+)$/.exec(trackRef) ?? [];
    if (!MOCK_VIDEO_ID.test(videoId) || !trackRef.startsWith(`${videoId}/`) || !index || !n) {
      throw new AdapterError('permanent', 'Simulated refusal: not a demo track.');
    }
    // The pretend platform enforces the rule too, from its own data rather than the caller's word.
    const track = SCENARIOS[pickScenario(Number(index))][Number(n) - 1];
    if (track?.trackKind?.toLowerCase() !== 'asr') {
      throw new AdapterError('permanent', 'Simulated refusal: not an automatic track.');
    }

    let roll = mulberry32(Number(index) * 10 + Number(n) + 900_001)();
    const hit = (share: number) => {
      const matched = roll >= 0 && roll < share;
      roll -= share;
      return matched;
    };
    if (hit(this.#faults.refused)) {
      throw new AdapterError('permanent', 'Simulated refusal: track is locked.');
    }
    if (hit(this.#faults.lostBefore)) {
      throw new AdapterError('transient', 'Simulated failure: no reply.');
    }
    if (hit(this.#faults.lostAfter)) {
      await this.#state.remove(videoId, trackRef);
      throw new AdapterError('transient', 'Simulated failure: no reply.');
    }
    if (hit(this.#faults.silent)) return;
    await this.#state.remove(videoId, trackRef);
  }
}
