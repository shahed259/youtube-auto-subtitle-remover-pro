/**
 * Memory of the pretend platform: which demo tracks have been "removed" from it. It stands in for
 * YouTube's own state, so simulations read results back from here rather than trusting themselves.
 */
export interface SimState {
  removedRefs(videoId: string): Promise<ReadonlySet<string>>;
  remove(videoId: string, trackRef: string): Promise<void>;
}

export class MemorySimState implements SimState {
  readonly #removed = new Map<string, Set<string>>();

  removedRefs(videoId: string): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.#removed.get(videoId)));
  }

  remove(videoId: string, trackRef: string): Promise<void> {
    this.#removed.set(videoId, (this.#removed.get(videoId) ?? new Set()).add(trackRef));
    return Promise.resolve();
  }
}
