/**
 * Compile-time feature flags. They are constants, not settings: nothing a user clicks, and nothing
 * a web page sends, can turn them on. Enabling one is a reviewed code change (docs/SECURITY.md).
 */
export interface FeatureFlags {
  /** Read subtitle information from YouTube Studio pages. Needs B6 and B7 cleared. */
  readonly liveStudioRead: boolean;
  /** Use the official YouTube Data API. Needs B1 cleared (channel-owner authorization). */
  readonly youtubeApi: boolean;
}

export const FEATURES: FeatureFlags = { liveStudioRead: false, youtubeApi: false };
