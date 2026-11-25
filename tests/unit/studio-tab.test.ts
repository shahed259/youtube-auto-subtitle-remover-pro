import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readStudioContext } from '@/background/studio-tab';

const query = vi.fn();
const sendMessage = vi.fn();

beforeEach(() => {
  query.mockReset();
  sendMessage.mockReset();
  vi.stubGlobal('chrome', { tabs: { query, sendMessage } });
});

describe('readStudioContext', () => {
  it.each([
    [[]],
    [[{ id: 1 }]],
    [[{ id: 1, url: 'https://www.youtube.com/' }]],
    [[{ id: 1, url: 'https://studio.youtube.com.evil.example/' }]],
  ])('does not message non-Studio tabs %j', async (tabs) => {
    query.mockResolvedValue(tabs);
    await expect(readStudioContext()).rejects.toMatchObject({ code: 'STUDIO_UNAVAILABLE' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('asks for a reload when the content script is absent', async () => {
    query.mockResolvedValue([{ id: 1, url: 'https://studio.youtube.com/' }]);
    sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    await expect(readStudioContext()).rejects.toThrow('Reload the YouTube Studio tab');
  });

  it('rejects malformed replies from the page side', async () => {
    query.mockResolvedValue([{ id: 1, url: 'https://studio.youtube.com/' }]);
    sendMessage.mockResolvedValue({ evidence: 'verified', channelId: 'UCx' });
    await expect(readStudioContext()).rejects.toMatchObject({ code: 'STUDIO_UNAVAILABLE' });
  });

  it('returns a valid context', async () => {
    const context = { evidence: 'url', channelId: null, videoId: 'abcdefghijk', section: 'edit' };
    query.mockResolvedValue([{ id: 1, url: 'https://studio.youtube.com/' }]);
    sendMessage.mockResolvedValue(context);
    expect(await readStudioContext()).toEqual(context);
  });
});
