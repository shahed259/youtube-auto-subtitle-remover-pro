import { describe, expect, it } from 'vitest';
import { StudioContextSchema } from '@/core/domain/studio-context';
import { parseStudioUrl } from '@/core/domain/studio-url';

const CHANNEL = `UC${'a1_-'.repeat(5)}zz`;
const studio = (path: string) => `https://studio.youtube.com${path}`;

describe('parseStudioUrl', () => {
  it('reads the channel and section', () => {
    expect(parseStudioUrl(studio(`/channel/${CHANNEL}/videos/upload?filter=%5B%5D`))).toEqual({
      evidence: 'url',
      channelId: CHANNEL,
      videoId: null,
      section: 'videos',
    });
  });

  it('reads the video and section', () => {
    expect(parseStudioUrl(studio('/video/abcdefghi_-/translations'))).toEqual({
      evidence: 'url',
      channelId: null,
      videoId: 'abcdefghi_-',
      section: 'translations',
    });
  });

  it.each(['/', '/channel/UCshort/videos', '/video/too-long-for-an-id/edit', '/channel'])(
    'reports nothing it cannot validate: %s',
    (path) => {
      expect(parseStudioUrl(studio(path))).toEqual({
        evidence: 'url',
        channelId: null,
        videoId: null,
        section: null,
      });
    },
  );

  it.each([
    'not a url',
    'http://studio.youtube.com/channel/x',
    'https://studio.youtube.com.evil.example/channel/x',
    'https://evil.example/?u=https://studio.youtube.com/',
    'https://www.youtube.com/',
  ])('rejects other origins: %s', (href) => {
    expect(parseStudioUrl(href)).toBeNull();
  });

  it('drops hostile section text', () => {
    const context = parseStudioUrl(studio('/video/abcdefghi_-/%3Cscript%3E'));
    expect(context?.section).toBeNull();
  });

  it('always produces schema-valid output', () => {
    const context = parseStudioUrl(studio(`/channel/${CHANNEL}/videos`));
    expect(StudioContextSchema.safeParse(context).success).toBe(true);
  });
});
