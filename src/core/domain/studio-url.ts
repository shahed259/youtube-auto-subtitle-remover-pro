import { LIVE_CHANNEL_ID, LIVE_VIDEO_ID } from './ids';
import type { StudioContext } from './studio-context';

export function parseStudioUrl(href: string): StudioContext | null {
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  if (url.protocol !== 'https:' || url.hostname !== 'studio.youtube.com') return null;

  const [kind, id, section] = url.pathname.split('/').filter(Boolean);
  const channelId = kind === 'channel' && id && LIVE_CHANNEL_ID.test(id) ? id : null;
  const videoId = kind === 'video' && id && LIVE_VIDEO_ID.test(id) ? id : null;
  const known = channelId !== null || videoId !== null;
  return {
    evidence: 'url',
    channelId,
    videoId,
    section: known && section && /^[a-z-]{1,40}$/.test(section) ? section : null,
  };
}
