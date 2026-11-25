/** Identifier shapes. Kept free of dependencies so the content script stays small. */
export const LIVE_CHANNEL_ID = /^UC[\w-]{22}$/;
export const LIVE_VIDEO_ID = /^[\w-]{11}$/;
export const MOCK_CHANNEL_ID = /^mock:channel-\d{4}$/;
export const MOCK_VIDEO_ID = /^mock:video-\d{6}$/;
