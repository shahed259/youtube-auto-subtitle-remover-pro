/**
 * Port for *pretend* removal. `source` is the literal 'mock', so an adapter for a real platform
 * cannot satisfy this type. There is no port for real removal in this project.
 */
export interface SimulatedRemover {
  readonly source: 'mock';
  removeTrack(videoId: string, trackRef: string, signal?: AbortSignal): Promise<void>;
}
