import type { SimState } from '@/adapters/mock/sim-state';
import { MOCK_VIDEO_ID } from '@/core/domain/ids';
import type { AppDatabase } from './db';

/** The pretend platform's memory, kept across restarts. Refuses anything that is not a demo video. */
export class StoredSimState implements SimState {
  readonly #db: AppDatabase;
  constructor(db: AppDatabase) {
    this.#db = db;
  }

  async removedRefs(videoId: string): Promise<ReadonlySet<string>> {
    const rows = await this.#db.simRemovals.where('videoId').equals(videoId).toArray();
    return new Set(rows.map((row) => row.trackRef));
  }

  async remove(videoId: string, trackRef: string): Promise<void> {
    if (!MOCK_VIDEO_ID.test(videoId)) throw new Error('Only demo videos can be simulated.');
    await this.#db.simRemovals.put({ videoId, trackRef, at: new Date().toISOString() });
  }
}
